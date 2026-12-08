import { describe, expect, it } from "vitest";
import type {
  TaskfoldBoardView,
  TaskfoldCard,
  TaskfoldMilestone,
  TaskfoldPriority,
  TaskfoldProjectView,
} from "@taskfold/core/contract/index.js";
import { UNCONFIGURED_TASKFOLD_STATUSES } from "@taskfold/core/status-registry.js";
import {
  applyRequirementFocus,
  projectBoard,
  projectBoardFromUiState,
  resolveRequirementFocus,
  visibleRequirementTree,
} from "../packages/ui/src/pages/projects/board-projection.ts";
import { createTaskfoldProjectUiState } from "../packages/ui/src/pages/projects/project-view-types.ts";

function makeCard(
  id: string,
  options: {
    title?: string;
    displayId?: string;
    status?: string;
    priority?: TaskfoldPriority;
    milestoneId?: string;
    agentId?: string;
    labels?: string[];
    notes?: string;
    kind?: "task" | "requirement";
    under?: string;
    contains?: string[];
    archivedAt?: number;
    openQuestion?: boolean;
    position?: number;
    createdAt?: number;
  } = {},
): TaskfoldCard {
  const links = [
    ...(options.under
      ? [{ id: `l-up-${id}`, type: "contained_by", targetCardId: options.under, createdAt: 1 }]
      : []),
    ...(options.contains ?? []).map((target, index) => ({
      id: `l-down-${id}-${index}`,
      type: "contains",
      targetCardId: target,
      createdAt: 1,
    })),
  ];
  return {
    id,
    displayId: options.displayId ?? `card-${id}`,
    title: options.title ?? id,
    notes: options.notes,
    status: options.status ?? "ready-for-agent",
    priority: options.priority ?? "normal",
    labels: options.labels ?? [],
    milestoneId: options.milestoneId,
    agentId: options.agentId,
    position: options.position ?? 1000,
    createdAt: options.createdAt ?? 1000,
    updatedAt: 1000,
    revision: 1,
    ...(options.kind ? { kind: options.kind } : {}),
    metadata: {
      ...(links.length ? { links } : {}),
      ...(options.archivedAt ? { archivedAt: options.archivedAt } : {}),
      ...(options.openQuestion
        ? { questions: [{ id: `q-${id}`, text: "Confirm?", status: "open", askedAt: 100 }] }
        : {}),
    },
  } as TaskfoldCard;
}

function makeProject(
  cards: TaskfoldCard[],
  view: Partial<TaskfoldBoardView> = {},
  milestones: TaskfoldMilestone[] = [],
): TaskfoldProjectView {
  return {
    board: {
      id: "alpha",
      name: "Alpha",
      position: 1000,
      createdAt: 1000,
      updatedAt: 1000,
      boardView: {
        views: [
          {
            id: "view-1",
            groupBy: "status",
            sortBy: "priority",
            sortDirection: "asc",
            ...view,
          },
        ],
        activeViewId: "view-1",
      },
    },
    milestones,
    cards,
    statuses: [...UNCONFIGURED_TASKFOLD_STATUSES],
  };
}

describe("board-projection filtering & focus", () => {
  it("excludes archived cards from visible tree and supports milestone, priority, search, showResolved, question, and frontier filters", () => {
    const m1: TaskfoldMilestone = {
      id: "m1",
      boardId: "alpha",
      title: "M1",
      position: 1000,
      state: "active",
      createdAt: 1,
      updatedAt: 1,
    };
    const readyUrgent = makeCard("c1", {
      title: "Fix login crash",
      priority: "urgent",
      milestoneId: "m1",
      labels: ["auth"],
    });
    const resolvedCard = makeCard("c2", {
      title: "Old resolved work",
      status: "resolved",
      priority: "high",
      milestoneId: "m1",
    });
    const questionCard = makeCard("c3", {
      title: "Need API choice",
      priority: "normal",
      openQuestion: true,
    });
    const archivedCard = makeCard("c4", {
      title: "Archived card",
      archivedAt: 2000,
    });

    const project = makeProject([readyUrgent, resolvedCard, questionCard, archivedCard], {}, [m1]);

    const base = projectBoard({ project });
    expect(base.visible.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    expect(base.frontierCount).toBe(1);
    expect(base.waitingCount).toBe(1);

    expect(projectBoard({ project, showResolved: false }).cards.map((c) => c.id)).toEqual([
      "c1",
      "c3",
    ]);
    expect(projectBoard({ project, milestoneId: "m1" }).cards.map((c) => c.id)).toEqual([
      "c1",
      "c2",
    ]);
    expect(projectBoard({ project, milestoneId: "unassigned" }).cards.map((c) => c.id)).toEqual([
      "c3",
    ]);
    expect(projectBoard({ project, priority: "urgent" }).cards.map((c) => c.id)).toEqual(["c1"]);
    expect(projectBoard({ project, search: "auth" }).cards.map((c) => c.id)).toEqual(["c1"]);
    expect(projectBoard({ project, questionFilter: true }).cards.map((c) => c.id)).toEqual(["c3"]);
    expect(projectBoard({ project, frontierFilter: true }).cards.map((c) => c.id)).toEqual(["c1"]);
  });

  it("resolves and applies requirement focus cleanly", () => {
    const cards = [
      makeCard("R", { kind: "requirement", contains: ["S", "T"] }),
      makeCard("S", { kind: "requirement", under: "R", contains: ["T2"] }),
      makeCard("T", { under: "R" }),
      makeCard("T2", { under: "S" }),
      makeCard("Loose"),
    ];
    const { tree } = visibleRequirementTree(cards);
    expect(resolveRequirementFocus("S", tree)).toBe("S");
    expect(resolveRequirementFocus("T", tree)).toBeUndefined();
    expect(applyRequirementFocus(cards, tree, "S").map((c) => c.id)).toEqual(["S", "T2"]);
  });
});

describe("board-projection grouping and requirement order parity", () => {
  it("orders requirement columns and orderedCards identically without appending collapsed children at the end", () => {
    const cards = [
      makeCard("loose", { title: "Loose Task", priority: "normal", createdAt: 10 }),
      makeCard("r-low", {
        title: "Low Requirement",
        kind: "requirement",
        priority: "low",
        contains: ["t-low"],
        createdAt: 1,
      }),
      makeCard("t-low", { title: "Task in Low", under: "r-low", priority: "high", createdAt: 2 }),
      makeCard("r-urgent", {
        title: "Urgent Requirement",
        kind: "requirement",
        priority: "urgent",
        contains: ["sub-req", "t-direct"],
        createdAt: 3,
      }),
      makeCard("sub-req", {
        title: "Sub Requirement",
        kind: "requirement",
        under: "r-urgent",
        priority: "urgent",
        contains: ["t-hidden", "t-hidden-2"],
        createdAt: 4,
      }),
      makeCard("t-hidden", { title: "Nested Task B", under: "sub-req", priority: "low", createdAt: 5 }),
      makeCard("t-hidden-2", { title: "Nested Task A", under: "sub-req", priority: "high", createdAt: 6 }),
      makeCard("t-direct", { title: "Direct Task", under: "r-urgent", priority: "normal", createdAt: 7 }),
    ];
    const project = makeProject(cards, { groupBy: "requirement", sortBy: "priority", sortDirection: "asc" });

    // Uncollapsed: unassigned first, then urgent requirement tree (DFS + priority), then low requirement tree.
    const expanded = projectBoard({ project });
    expect(expanded.groups.map((g) => g.id)).toEqual(["unassigned", "r-urgent", "r-low"]);
    expect(expanded.groups[0]?.cards.map((c) => c.id)).toEqual(["loose"]);
    expect(expanded.groups[1]?.cards.map((c) => c.id)).toEqual([
      "sub-req",
      "t-hidden-2",
      "t-hidden",
      "t-direct",
    ]);
    expect(expanded.groups[2]?.cards.map((c) => c.id)).toEqual(["t-low"]);
    expect(expanded.orderedCards.map((c) => c.id)).toEqual([
      "loose",
      "r-urgent",
      "sub-req",
      "t-hidden-2",
      "t-hidden",
      "t-direct",
      "r-low",
      "t-low",
    ]);

    // Collapsed sub-req: hidden descendants stay omitted from visible board & orderedCards (not dumped at the end!).
    const state = createTaskfoldProjectUiState();
    state.collapsedCardIds.add("sub-req");
    const collapsed = projectBoardFromUiState(project, state);
    expect(collapsed.groups[1]?.cards.map((c) => c.id)).toEqual(["sub-req", "t-direct"]);
    expect(collapsed.orderedCards.map((c) => c.id)).toEqual([
      "loose",
      "r-urgent",
      "sub-req",
      "t-direct",
      "r-low",
      "t-low",
    ]);
  });

  it("keeps filtered child tasks visible under unassigned or nearest surviving ancestor when parent is filtered out", () => {
    const cards = [
      makeCard("req", {
        title: "Parent Requirement",
        kind: "requirement",
        status: "claimed",
        contains: ["sub", "child-ready"],
      }),
      makeCard("sub", {
        title: "Intermediate SubReq",
        kind: "requirement",
        status: "claimed",
        under: "req",
        contains: ["grandchild-ready"],
      }),
      makeCard("child-ready", { title: "Direct Ready Task", under: "req", status: "ready-for-agent" }),
      makeCard("grandchild-ready", { title: "Grandchild Ready Task", under: "sub", status: "ready-for-agent" }),
      makeCard("archived-req", {
        title: "Archived Req",
        kind: "requirement",
        archivedAt: 100,
        contains: ["under-archived"],
      }),
      makeCard("under-archived", { title: "Task under archived req", under: "archived-req", status: "ready-for-agent" }),
    ];

    // When frontierFilter hides claimed req & sub, surviving ready tasks fall back to unassigned,
    // while tasks under an archived requirement remain hidden in requirement grouping (R4).
    const filteredProject = makeProject(cards, { groupBy: "requirement", sortBy: "priority", sortDirection: "asc" });
    const filtered = projectBoard({ project: filteredProject, frontierFilter: true });
    expect(filtered.groups.map((g) => g.id)).toEqual(["unassigned"]);
    expect(filtered.groups[0]?.cards.map((c) => c.id)).toEqual([
      "child-ready",
      "grandchild-ready",
    ]);
    expect(filtered.orderedCards.map((c) => c.id)).toEqual(["child-ready", "grandchild-ready"]);

    // When req itself matches search alongside grandchild-ready (with intermediate sub excluded),
    // grandchild-ready attaches under req.
    const partial = projectBoard({
      project: filteredProject,
      search: "Parent Requirement",
    });
    expect(partial.groups.map((g) => g.id)).toEqual(["unassigned", "req"]);
  });

  it("supports status, milestone, assignee, priority, none, and list projections cleanly", () => {
    const m1: TaskfoldMilestone = {
      id: "m1",
      boardId: "alpha",
      title: "Milestone 1",
      position: 1000,
      state: "active",
      createdAt: 1,
      updatedAt: 1,
    };
    const cards = [
      makeCard("c1", { status: "ready-for-agent", priority: "low", milestoneId: "m1", agentId: "bob" }),
      makeCard("c2", { status: "claimed", priority: "urgent", agentId: "alice" }),
    ];

    const byPriority = projectBoard({
      project: makeProject(cards, {}, [m1]),
      groupByOverride: "priority",
    });
    expect(byPriority.groups.map((g) => g.id)).toEqual([
      "priority:urgent",
      "priority:high",
      "priority:normal",
      "priority:low",
    ]);
    expect(byPriority.orderedCards.map((c) => c.id)).toEqual(["c2", "c1"]);

    const byNone = projectBoard({
      project: makeProject(cards, {}, [m1]),
      groupByOverride: "none",
    });
    expect(byNone.groups).toHaveLength(1);
    expect(byNone.groups[0]?.cards.map((c) => c.id)).toEqual(["c2", "c1"]);
    expect(byNone.orderedCards.map((c) => c.id)).toEqual(["c2", "c1"]);

    const byAssignee = projectBoard({
      project: makeProject(cards, { groupBy: "assignee" }, [m1]),
    });
    expect(byAssignee.groups.map((g) => g.id)).toEqual(["unassigned", "agent:alice", "agent:bob"]);
    expect(byAssignee.orderedCards.map((c) => c.id)).toEqual(["c2", "c1"]);

    const byMilestone = projectBoard({
      project: makeProject(cards, { groupBy: "milestone", sortBy: "manual" }, [m1]),
    });
    expect(byMilestone.groups.map((g) => g.id)).toEqual(["unassigned", "m1"]);
    expect(byMilestone.groups[1]?.progress).toEqual({ done: 0, total: 1 });
    expect(byMilestone.orderedCards.map((c) => c.id)).toEqual(["c2", "c1"]);

    const listProj = projectBoard({
      project: makeProject(cards, { layout: "list" }, [m1]),
    });
    expect(listProj.listRows.map((r) => r.card.id)).toEqual(["c2", "c1"]);
    expect(listProj.orderedCards.map((c) => c.id)).toEqual(["c2", "c1"]);
  });
});
