import { describe, expect, it } from "vitest";
import type { TaskfoldCard, TaskfoldProjectView } from "@taskfold/core/contract/index.js";
import { buildGraphModel, type GraphFilter } from "../packages/ui/src/pages/projects/graph-model.ts";
import { buildMindTree, MIND_GROUP_CAP, resolveMindCreate, type MindTreeOptions } from "../packages/ui/src/pages/projects/graph-mind-tree.ts";

const filter: GraphFilter = { query: "", milestoneId: "", status: "", tag: "", relation: "all", focusCardId: "" };
const labels = { requirements: "Requirements", noMilestone: "Unassigned", status: (value: string) => value };
const options: MindTreeOptions = { expandedMore: new Set<string>(), toggled: new Set<string>(), isDone: (status: string) => status === "done", moreLabel: (count: number) => `+${count}` };
function card(id: string, extra: Partial<TaskfoldCard> = {}): TaskfoldCard {
  return { id, title: id, status: "todo", priority: "normal", labels: [], position: 1, createdAt: 1, updatedAt: 1, revision: 1, ...extra };
}
function project(cards: TaskfoldCard[]): TaskfoldProjectView {
  return {
    board: { id: "project", name: "Project", position: 1, createdAt: 1, updatedAt: 1, boardView: { views: [{ id: "view-1", groupBy: "milestone", sortBy: "manual", sortDirection: "asc" }], activeViewId: "view-1" } },
    milestones: [{ id: "m1", title: "M1", position: 1, createdAt: 1, updatedAt: 1 }],
    cards, statuses: [], statusesConfigured: false,
  } as unknown as TaskfoldProjectView;
}
const tree = (cards: TaskfoldCard[], overrides: Partial<MindTreeOptions> = {}) =>
  buildMindTree(buildGraphModel(project(cards), "mindmap", filter, labels), { ...options, ...overrides });
const under = (requirementId: string): TaskfoldCard["metadata"] =>
  ({ links: [{ id: `l-${requirementId}`, type: "contained_by", targetCardId: requirementId, createdAt: 1 }] }) as TaskfoldCard["metadata"];

describe("mind tree", () => {
  it("expands a group without requirements up to the cap and folds the rest into one 'more' node", () => {
    const cards = Array.from({ length: MIND_GROUP_CAP + 5 }, (_, index) => card(`c${index}`, { milestoneId: "m1" }));
    const result = tree(cards);
    const group = result.nodes.find((node) => node.id === "milestone:m1")!;
    expect(group.childIds).toHaveLength(MIND_GROUP_CAP + 1);
    expect(result.nodes.find((node) => node.id === "milestone:m1:more")).toMatchObject({ kind: "more", hidden: 5, moreOf: "milestone:m1" });
    const all = tree(cards, { expandedMore: new Set(["milestone:m1"]) });
    expect(all.nodes.filter((node) => node.kind === "card")).toHaveLength(MIND_GROUP_CAP + 5);
    expect(all.nodes.some((node) => node.kind === "more")).toBe(false);
  });

  it("keeps requirements visible and hides plain cards behind 'more' when the group has requirements", () => {
    const requirement = card("req", { kind: "requirement", milestoneId: "m1" });
    const result = tree([requirement, card("child", { milestoneId: "m1", metadata: under("req") }), card("loose", { milestoneId: "m1" })]);
    const group = result.nodes.find((node) => node.id === "milestone:m1")!;
    expect(group.childIds).toEqual(["req", "milestone:m1:more"]);
    expect(result.nodes.find((node) => node.id === "milestone:m1:more")?.hidden).toBe(1);
  });

  it("folds a requirement by default, reports progress, and lets the user flip the default", () => {
    const requirement = card("req", { kind: "requirement", milestoneId: "m1" });
    const cards = [requirement, card("a", { milestoneId: "m1", status: "done", metadata: under("req") }), card("b", { milestoneId: "m1", metadata: under("req") })];
    const result = tree(cards);
    const node = result.nodes.find((entry) => entry.id === "req")!;
    expect(node.collapsed).toBe(true);
    expect(node.progress).toEqual({ done: 1, total: 2 });
    expect(node.childCount).toBe(2);
    // 折叠的节点不输出子孙：不画出来，也就不会在画布上留下叠在一起的残影
    expect(result.nodes.map((entry) => entry.id)).not.toContain("a");
    const opened = tree(cards, { toggled: new Set(["req"]) });
    expect(opened.nodes.find((entry) => entry.id === "req")?.collapsed).toBe(false);
    expect(opened.nodes.map((entry) => entry.id)).toEqual(expect.arrayContaining(["a", "b"]));
  });

  it("expands to the requested level and numbers the branches", () => {
    const requirement = card("req", { kind: "requirement", milestoneId: "m1" });
    const cards = [requirement, card("a", { milestoneId: "m1", metadata: under("req") }), card("b", { milestoneId: "m1" })];
    const ids = (limit?: number) => tree(cards, { levelLimit: limit }).nodes.map((node) => node.id);
    expect(ids(1)).toEqual(["project", "milestone:m1"]);
    expect(ids(2)).toContain("req");
    expect(ids(2)).not.toContain("a");
    expect(ids(3)).toContain("a");
    expect(ids(Infinity)).toContain("a");
    const full = tree(cards, { levelLimit: Infinity });
    expect(full.nodes.find((node) => node.id === "project")).toMatchObject({ depth: 0, branch: -1 });
    expect(full.nodes.find((node) => node.id === "milestone:m1")).toMatchObject({ depth: 1, branch: 0 });
    expect(full.nodes.find((node) => node.id === "a")).toMatchObject({ depth: 3, branch: 0 });
  });

  it("gives every node exactly one parent edge", () => {
    const result = tree([card("a", { milestoneId: "m1" }), card("b")]);
    expect(result.edges.map((edge) => edge.target).toSorted()).toEqual(result.nodes.filter((node) => node.parentId).map((node) => node.id).toSorted());
  });
});

describe("mind create context", () => {
  const view = project([card("req", { kind: "requirement", milestoneId: "m1" }), card("task")]);
  it("derives the owning field from where the node is added", () => {
    expect(resolveMindCreate(view, "project")).toEqual({});
    expect(resolveMindCreate(view, "milestone:m1")).toEqual({ milestoneId: "m1" });
    expect(resolveMindCreate(view, "milestone:none")).toEqual({});
    expect(resolveMindCreate(view, "status:review")).toEqual({ status: "review" });
    expect(resolveMindCreate(view, "req")).toEqual({ requirementId: "req", milestoneId: "m1" });
  });
  it("refuses to add children under a plain task card", () => {
    expect(resolveMindCreate(view, "task")).toBeNull();
    expect(resolveMindCreate(view, "missing")).toBeNull();
  });
});
