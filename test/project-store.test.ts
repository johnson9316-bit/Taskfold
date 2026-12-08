import { describe, expect, it } from "vitest";
import type {
  PersistedTaskfoldAttachment,
  PersistedTaskfoldBoard,
  PersistedTaskfoldCard,
  PersistedTaskfoldMilestone,
  PersistedTaskfoldNotificationSubscription,
  PersistedTaskfoldProjectDocument,
} from "@taskfold/core/persistence-types.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TaskfoldStore } from "../packages/openclaw/src/backend/src/store.js";
import { cardRequirementChildIds, cardRequirementId } from "@taskfold/core/store-card-helpers.js";
import { keyedStore } from "./helpers/memory-keyed-store.js";
import { phaseOf } from "./helpers/phase.js";
import { defaultTaskfoldBoardView, activeTaskfoldBoardView } from "../packages/core/src/store-normalizers.js";

function createStore() {
  const cards = keyedStore<PersistedTaskfoldCard>();
  const documents = keyedStore<PersistedTaskfoldProjectDocument>();
  return {
    cards,
    documents,
    store: new TaskfoldStore(cards, {
      boards: keyedStore<PersistedTaskfoldBoard>(),
      milestones: keyedStore<PersistedTaskfoldMilestone>(),
      documents,
      subscriptions: keyedStore<PersistedTaskfoldNotificationSubscription>(),
      attachments: keyedStore<PersistedTaskfoldAttachment>(),
    }),
  };
}

describe("Taskfold M2 project store", () => {
  it("creates a blank project without a milestone", async () => {
    const { store } = createStore();

    const project = await store.createProject({
      id: "blank",
      name: "Blank",
    });

    expect(project.board).toMatchObject({ id: "blank", name: "Blank" });
    expect(project.milestones).toEqual([]);
  });

  it("keeps an optional initial milestone compatible for automated callers", async () => {
    const { store } = createStore();

    const project = await store.createProject({
      id: "alpha",
      name: "Alpha",
      initialMilestoneTitle: "Foundation",
    });
    const documents = await store.listProjectDocuments("alpha");

    expect(project.board).toMatchObject({ id: "alpha", name: "Alpha" });
    expect(project.milestones).toHaveLength(1);
    expect(project.milestones[0]).toMatchObject({ boardId: "alpha", state: "active" });
    expect(documents.documents).toEqual([]);

    await expect(
      store.createProject({
        id: "missing-name",
        initialMilestoneTitle: "First",
      }),
    ).rejects.toThrow("title is required");
  });

  it("derives unique board ids from workspace directory or project name when id is omitted", async () => {
    const { store } = createStore();
    const workspace = await mkdtemp(path.join(os.tmpdir(), "taskfold-auto-id-"));
    try {
      const fromName = await store.createProject({ name: "My Cool Board" });
      const fromSameName = await store.createProject({ name: "My Cool Board" });
      const fromChinese = await store.createProject({ name: "纯中文看板" });
      const fromWorkspace = await store.createProject({
        name: "中文名称",
        projectMode: "existing",
        defaultWorkspace: { kind: "dir", path: workspace },
      });

      expect(fromName.board.id).toBe("my-cool-board");
      expect(fromSameName.board.id).toBe("my-cool-board-2");
      expect(fromChinese.board.id).toBe("project");
      expect(fromWorkspace.board.id).toBe(path.basename(workspace).toLowerCase());
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it("initializes an existing project only from a real local directory", async () => {
    const { store } = createStore();
    const workspace = await mkdtemp(path.join(os.tmpdir(), "taskfold-project-"));
    try {
      const project = await store.createProject({
        id: "existing",
        name: "Existing",
        projectMode: "existing",
        defaultWorkspace: { kind: "dir", path: workspace },
      });

      expect(project.board.defaultWorkspace).toEqual({ kind: "dir", path: workspace });
      await expect(
        store.createProject({
          id: "missing-directory",
          name: "Missing directory",
          projectMode: "existing",
          defaultWorkspace: { kind: "dir", path: path.join(workspace, "missing") },
        }),
      ).rejects.toThrow("existing project directory is unavailable");
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it("will not claim a legacy card namespace as a newly-created project", async () => {
    const { cards, store } = createStore();
    await cards.register("legacy-card", {
      version: 1,
      card: {
        id: "legacy-card",
        title: "Legacy",
        status: "todo",
        priority: "normal",
        labels: [],
        position: 1024,
        createdAt: 1,
        updatedAt: 1,
        revision: 1,
        metadata: { automation: { boardId: "legacy" } },
      },
    });

    await expect(
      store.createProject({
        id: "legacy",
        name: "Legacy",
        initialMilestoneTitle: "Migration",
      }),
    ).rejects.toThrow("existing cards");
  });

  it("keeps execution state intact while moving cards across milestones and projects", async () => {
    const { store } = createStore();
    const alpha = await store.createProject({
      id: "alpha",
      name: "Alpha",
      initialMilestoneTitle: "Build",
    });
    const beta = await store.createProject({
      id: "beta",
      name: "Beta",
      initialMilestoneTitle: "Launch",
    });
    const card = await store.create({
      title: "Run deployment",
      boardId: "alpha",
      milestoneId: alpha.milestones[0]?.id,
      status: "running",
      execution: {
        id: "run-1",
        kind: "agent-session",
        mode: "autonomous",
        status: "running",
        startedAt: 10,
        updatedAt: 20,
      },
    });

    const unassigned = await store.moveMilestone(card.id, {});
    await expect(store.moveProject(card.id, { boardId: "beta" })).rejects.toThrow(
      "target milestone is required",
    );
    const moved = await store.moveProject(card.id, {
      boardId: "beta",
      milestoneId: beta.milestones[0]?.id,
    });

    expect(unassigned).toMatchObject({
      id: card.id,
      status: "claimed",
      execution: card.execution,
    });
    expect(unassigned.milestoneId).toBeUndefined();
    expect(unassigned.events?.at(-1)).toMatchObject({
      kind: "milestone_moved",
      fromMilestoneId: alpha.milestones[0]?.id,
    });
    expect(moved).toMatchObject({
      id: card.id,
      status: "claimed",
      execution: card.execution,
      metadata: { automation: { boardId: "beta" } },
    });
    expect(moved.milestoneId).toBe(beta.milestones[0]?.id);
  });

  it("uses Unassigned by default, inherits a parent milestone, and enforces milestone completion", async () => {
    const { store } = createStore();
    const project = await store.createProject({
      id: "alpha",
      name: "Alpha",
      initialMilestoneTitle: "Build",
    });
    const milestone = project.milestones[0];
    if (!milestone) {
      throw new Error("missing initial milestone");
    }
    const unassigned = await store.create({ title: "Inbox item", boardId: "alpha" });
    const parent = await store.create({
      title: "Parent",
      boardId: "alpha",
      milestoneId: milestone.id,
    });
    const decomposed = await store.decompose(parent.id, {
      completeParent: false,
      children: [{ title: "Child task" }],
    });

    expect(unassigned.milestoneId).toBeUndefined();
    expect(decomposed.children[0]).toMatchObject({
      milestoneId: milestone.id,
      metadata: { automation: { boardId: "alpha" } },
    });
    await expect(store.completeMilestone(milestone.id)).rejects.toThrow("unfinished cards");

    for (const card of [parent, ...decomposed.children]) {
      await store.move(card.id, "done", undefined);
    }
    const completed = await store.completeMilestone(milestone.id);

    expect(completed.state).toBe("completed");
    await expect(
      store.create({
        title: "Late card",
        boardId: "alpha",
        milestoneId: milestone.id,
      }),
    ).rejects.toThrow("active milestone");
  });

  it("keeps requirement hierarchy separate from execution dependencies", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });
    const requirement = await store.create({
      boardId: "alpha",
      title: "Requirement",
      kind: "requirement",
    });
    const task = await store.create({
      boardId: "alpha",
      title: "Implement requirement",
      requirementId: requirement.id,
    });

    expect(requirement).toMatchObject({ kind: "requirement" });
    expect((await store.get(requirement.id))?.metadata?.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "contains", targetCardId: task.id }),
      ]),
    );
    expect(task.metadata?.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "contained_by", targetCardId: requirement.id }),
      ]),
    );
    const readied = await store.move(task.id, "ready", undefined);
    expect(readied.id).toBe(task.id);
    // `ready` 不再是状态：旧值被翻译成"待办 + 派发标记"。
    expect(readied.status).toBe("ready-for-agent");
    expect(phaseOf(readied)).toBe("ready");
    // 需求/24 R2：嵌套放开——子需求与普通子卡走同一套 `contains` / `contained_by` 成对链接。
    const nested = await store.create({
      boardId: "alpha",
      title: "Nested requirement",
      kind: "requirement",
      requirementId: requirement.id,
    });
    expect(nested.kind).toBe("requirement");
    expect(cardRequirementId(nested)).toBe(requirement.id);
    expect((await store.get(requirement.id))?.metadata?.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "contains", targetCardId: nested.id }),
      ]),
    );
  });

  it("nests requirements up to 8 levels and rejects the 9th", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });
    // 第 1 层是顶层需求，第 8 层是允许的最深层。
    let parent = await store.create({ boardId: "alpha", title: "L1", kind: "requirement" });
    for (let level = 2; level <= 8; level += 1) {
      const child = await store.create({
        boardId: "alpha",
        title: `L${level}`,
        kind: "requirement",
        requirementId: parent.id,
      });
      expect(cardRequirementId(child)).toBe(parent.id);
      parent = child;
    }
    // 第 9 层（子需求）拒绝，报错指明深度限制。
    await expect(
      store.create({
        boardId: "alpha",
        title: "L9",
        kind: "requirement",
        requirementId: parent.id,
      }),
    ).rejects.toThrow("cannot exceed 8 levels");
    // 叶子任务卡同样占一层。
    await expect(
      store.create({ boardId: "alpha", title: "too deep task", requirementId: parent.id }),
    ).rejects.toThrow("cannot exceed 8 levels");
    // 拒绝的两次都没留下半截链接：第 8 层那张卡下面仍旧没有子卡。
    expect(cardRequirementChildIds((await store.get(parent.id))!)).toEqual([]);
  });

  it("counts the whole mounted subtree against the 8-level limit", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });
    // 独立的四层子树：Deep1 → Deep2 → Deep3 → Deep4。
    const deepRoot = await store.create({ boardId: "alpha", title: "Deep1", kind: "requirement" });
    let deep = deepRoot;
    for (const title of ["Deep2", "Deep3", "Deep4"]) {
      deep = await store.create({ boardId: "alpha", title, kind: "requirement", requirementId: deep.id });
    }
    // 五层目标：T1（第 1 层）→ … → T5（第 5 层）。
    const tops: TaskfoldCard[] = [];
    let target = await store.create({ boardId: "alpha", title: "T1", kind: "requirement" });
    tops.push(target);
    for (const title of ["T2", "T3", "T4", "T5"]) {
      target = await store.create({ boardId: "alpha", title, kind: "requirement", requirementId: target.id });
      tops.push(target);
    }
    // 挂到第 5 层下会到第 9 层：整棵子树一起算，拒绝（只算被挂卡自己会漏过）。
    await expect(store.setCardRequirement(deepRoot.id, tops[4]!.id)).rejects.toThrow(
      "cannot exceed 8 levels",
    );
    // 挂到第 4 层下：4 + 4 = 8，正好通过，子树跟着一起走。
    const mounted = await store.setCardRequirement(deepRoot.id, tops[3]!.id);
    expect(cardRequirementId(mounted)).toBe(tops[3]!.id);
    expect(cardRequirementChildIds((await store.get(deep.id))!)).toEqual([]);
    // 换父回顶层（detach），子树本身不受影响。
    await store.setCardRequirement(deepRoot.id, undefined);
    expect(cardRequirementId((await store.get(deepRoot.id))!)).toBeUndefined();
  });

  it("rejects requirement links that would create a cycle and re-parents cleanly", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });
    const first = await store.create({ boardId: "alpha", title: "First", kind: "requirement" });
    const second = await store.create({ boardId: "alpha", title: "Second", kind: "requirement" });
    const branch = await store.create({
      boardId: "alpha",
      title: "Branch",
      kind: "requirement",
      requirementId: first.id,
    });
    const sub = await store.create({
      boardId: "alpha",
      title: "Sub branch",
      kind: "requirement",
      requirementId: branch.id,
    });
    const leaf = await store.create({ boardId: "alpha", title: "Leaf", requirementId: sub.id });

    // 直接环：First 挂到自己的后代 Branch 下。
    await expect(store.setCardRequirement(first.id, branch.id)).rejects.toThrow("cycle");
    // 深层环：First 挂到 Branch 的子孙 Sub branch 下也拒绝。
    await expect(store.setCardRequirement(first.id, sub.id)).rejects.toThrow("cycle");
    // 自己挂自己（另有更明确的报错）；任务卡不能当父（本来就不是需求卡）。
    await expect(store.setCardRequirement(first.id, first.id)).rejects.toThrow("own requirement");
    await expect(store.setCardRequirement(first.id, leaf.id)).rejects.toThrow("not a requirement");
    // 拒绝后层级原样：First 仍是顶层，Branch 仍挂在 First 下。
    expect(cardRequirementId((await store.get(first.id))!)).toBeUndefined();
    expect(cardRequirementId((await store.get(branch.id))!)).toBe(first.id);

    // 换父：Branch 移到 Second 下，旧父的 contains 清掉、新父挂上，子树不动。
    const moved = await store.setCardRequirement(branch.id, second.id);
    expect(cardRequirementId(moved)).toBe(second.id);
    expect(cardRequirementId((await store.get(leaf.id))!)).toBe(sub.id);
    expect(cardRequirementChildIds((await store.get(first.id))!)).toEqual([]);
    expect(cardRequirementChildIds((await store.get(second.id))!)).toEqual([branch.id]);

    // 换父回顶层：detach，两张父卡都不再引用它。
    await store.setCardRequirement(branch.id, undefined);
    expect(cardRequirementId((await store.get(branch.id))!)).toBeUndefined();
    expect(cardRequirementChildIds((await store.get(second.id))!)).toEqual([]);
  });

  it("persists the current board grouping and automatic sort settings (old single-view shape)", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });

    // 旧形状（单份设置）仍然接受：读旧写新，规范化成一个默认视图。
    const board = await store.updateProject({
      id: "alpha",
      boardView: { groupBy: "status", sortBy: "updatedAt", sortDirection: "desc" },
    });

    expect(board.boardView).toEqual({
      views: [{ id: "view-1", groupBy: "status", sortBy: "updatedAt", sortDirection: "desc" }],
      activeViewId: "view-1",
    });
    await expect(
      store.updateProject({
        id: "alpha",
        boardView: { groupBy: "requirement", sortBy: "manual", sortDirection: "asc" },
      }),
    ).rejects.toThrow("manual sorting");
  });

  it("keeps every named view and switches the active one", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });
    const requirement = await store.create({
      boardId: "alpha",
      title: "Billing",
      kind: "requirement",
    });

    const created = await store.updateProject({
      id: "alpha",
      boardView: {
        views: [{ id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" }],
        activeViewId: "view-1",
      },
    });
    expect(created.boardView?.views).toHaveLength(1);

    // 新增第二个视图（只看需求子树）并切过去。
    const withSecond = await store.updateProject({
      id: "alpha",
      boardView: {
        views: [
          { id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" },
          {
            id: "billing",
            name: "Billing",
            filter: { requirementId: requirement.id },
            groupBy: "requirement",
            sortBy: "updatedAt",
            sortDirection: "desc",
            layout: "list",
          },
        ],
        activeViewId: "billing",
      },
    });
    expect(withSecond.boardView).toEqual({
      views: [
        { id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" },
        {
          id: "billing",
          name: "Billing",
          filter: { requirementId: requirement.id },
          groupBy: "requirement",
          sortBy: "updatedAt",
          sortDirection: "desc",
          layout: "list",
        },
      ],
      activeViewId: "billing",
    });

    // 旧形状的增量改动只动当前视图，其它视图原样保留。
    const patched = await store.updateProject({
      id: "alpha",
      boardView: { groupBy: "milestone", sortBy: "manual", sortDirection: "asc" },
    });
    expect(patched.boardView?.views).toHaveLength(2);
    expect(patched.boardView?.views[0]).toEqual({
      id: "view-1",
      groupBy: "status",
      sortBy: "priority",
      sortDirection: "asc",
    });
    expect(patched.boardView?.views[1]).toMatchObject({
      id: "billing",
      filter: { requirementId: requirement.id },
      groupBy: "milestone",
      sortBy: "manual",
      sortDirection: "asc",
    });

    // 整份提交时可选字段是绝对的：删掉的过滤不会被 fallback 填回来。
    const cleared = await store.updateProject({
      id: "alpha",
      boardView: {
        views: [{ id: "billing", groupBy: "milestone", sortBy: "manual", sortDirection: "asc" }],
        activeViewId: "billing",
      },
    });
    expect(cleared.boardView?.views).toEqual([
      { id: "billing", groupBy: "milestone", sortBy: "manual", sortDirection: "asc" },
    ]);
  });

  it("repairs broken view settings instead of failing (id, activeViewId, unknown fields)", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });

    // id 非法 / 重复 → 换成确定的 `view-N`；activeViewId 指不到 → 取第一个。
    const repaired = await store.updateProject({
      id: "alpha",
      boardView: {
        views: [
          { id: "BAD ID", groupBy: "status", sortBy: "priority", sortDirection: "asc" },
          { id: "BAD ID", groupBy: "assignee", sortBy: "priority", sortDirection: "asc" },
        ],
        activeViewId: "missing",
      },
    });
    expect(repaired.boardView?.views.map((view) => view.id)).toEqual(["view-1", "view-2"]);
    expect(repaired.boardView?.activeViewId).toBe("view-1");

    // 空 views / 超过上限：拒绝，不写坏偏好。
    await expect(
      store.updateProject({ id: "alpha", boardView: { views: [], activeViewId: "view-1" } }),
    ).rejects.toThrow("at least one view");
    await expect(
      store.updateProject({
        id: "alpha",
        boardView: {
          views: Array.from({ length: 21 }, (_, index) => ({
            id: `view-${index + 1}`,
            groupBy: "status",
            sortBy: "priority",
            sortDirection: "asc",
          })),
          activeViewId: "view-1",
        },
      }),
    ).rejects.toThrow("at most 20 views");
  });

  it("accepts assignee grouping and defaults new views to status columns", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });

    const board = await store.updateProject({
      id: "alpha",
      boardView: { groupBy: "assignee", sortBy: "priority", sortDirection: "asc" },
    });

    expect(board.boardView?.views[0]).toEqual({
      id: "view-1",
      groupBy: "assignee",
      sortBy: "priority",
      sortDirection: "asc",
    });
    expect(defaultTaskfoldBoardView()).toEqual({
      views: [{ id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" }],
      activeViewId: "view-1",
    });
    expect(activeTaskfoldBoardView(board.boardView)).toMatchObject({ groupBy: "assignee" });
  });

  it("persists the list layout and ignores unknown layout values", async () => {
    const { store } = createStore();
    await store.createProject({ id: "alpha", name: "Alpha" });
    await store.createProject({ id: "beta", name: "Beta" });

    const board = await store.updateProject({
      id: "alpha",
      boardView: { groupBy: "status", sortBy: "priority", sortDirection: "asc", layout: "list" },
    });
    expect(activeTaskfoldBoardView(board.boardView)).toMatchObject({
      groupBy: "status",
      sortBy: "priority",
      sortDirection: "asc",
      layout: "list",
    });

    // 未知 layout 不报错：已有设置时保留上一值（与其他字段的 fallback 语义一致）。
    const kept = await store.updateProject({
      id: "alpha",
      boardView: { groupBy: "status", sortBy: "priority", sortDirection: "asc", layout: "grid" },
    });
    expect(activeTaskfoldBoardView(kept.boardView).layout).toBe("list");

    // 首次写入就是非法值：按缺失处理，不落字段（缺省即 "board"）。
    const first = await store.updateProject({
      id: "beta",
      boardView: { groupBy: "status", sortBy: "priority", sortDirection: "asc", layout: "grid" },
    });
    expect(activeTaskfoldBoardView(first.boardView)).toEqual({
      id: "view-1",
      groupBy: "status",
      sortBy: "priority",
      sortDirection: "asc",
    });
  });

  it("protects placement fields and archived project entry points", async () => {
    const { store } = createStore();
    const project = await store.createProject({
      id: "alpha",
      name: "Alpha",
      initialMilestoneTitle: "Build",
    });
    const card = await store.create({ title: "Card", boardId: "alpha" });
    await expect(
      store.update(card.id, { milestoneId: project.milestones[0]?.id } as never),
    ).rejects.toThrow("dedicated project or milestone move");

    await store.archiveProject("alpha");
    await expect(store.create({ title: "Blocked", boardId: "alpha" })).rejects.toThrow("project is archived");
    await expect(
      store.claim(card.id, { ownerId: "operator" }),
    ).rejects.toThrow("project is archived");
  });

  it("keeps legacy generated records as deletable historical documents", async () => {
    const { documents, store } = createStore();
    await store.createProject({
      id: "alpha",
      name: "Alpha",
      initialMilestoneTitle: "Build",
    });
    await documents.register("legacy-stack", {
      version: 1,
      document: {
        id: "legacy-stack",
        boardId: "alpha",
        key: "stack",
        section: "codebase",
        source: "project",
        type: "path",
        title: "Technology Stack",
        target: "/workspace/STACK.md",
        position: 99999,
        system: true,
        createdAt: 1,
        updatedAt: 1,
      },
    });

    const listed = await store.listProjectDocuments("alpha", { includeHidden: true });

    const legacy = listed.documents.find((document) => document.id === "legacy-stack");
    expect(legacy).toMatchObject({ id: "legacy-stack", key: "stack", source: "project" });
    expect(legacy?.system).toBeUndefined();
    await expect(store.deleteProjectDocument("legacy-stack")).resolves.toEqual({ deleted: true });
  });

  it("reserves automatic document key prefixes for discovery", async () => {
    const { store } = createStore();
    await store.createProject({
      id: "alpha",
      name: "Alpha",
      initialMilestoneTitle: "Build",
    });

    await expect(
      store.createProjectDocument({
        boardId: "alpha",
        key: "file.manual",
        section: "project",
        type: "text",
        title: "Manual",
        content: "Notes",
      }),
    ).rejects.toThrow("reserved for automatic documents");
    await expect(
      store.createProjectDocument({
        boardId: "alpha",
        key: "ai.manual",
        section: "project",
        type: "text",
        title: "Manual",
        content: "Notes",
      }),
    ).rejects.toThrow("reserved for automatic documents");
  });

  it("keeps delivery facts and source references independent from execution state", async () => {
    const { store } = createStore();
    const project = await store.createProject({
      id: "alpha",
      name: "Alpha",
      initialMilestoneTitle: "Build",
    });
    const card = await store.create({
      title: "Validate production",
      boardId: "alpha",
      milestoneId: project.milestones[0]?.id,
      status: "running",
      execution: {
        id: "run-1",
        kind: "agent-session",
        mode: "autonomous",
        status: "running",
        startedAt: 10,
        updatedAt: 20,
      },
    });
    const claimed = await store.claim(card.id, { ownerId: "operator" });

    const delivered = await store.update(card.id, {
      delivery: {
        objective: "Run the real environment check.",
        deliverySummary: "Code is complete.",
        openItems: "Human verification remains.",
        implementationState: "code_complete",
        verificationState: "human_required",
        releaseState: "pending",
      },
    });
    const referenced = await store.addSourceReference(card.id, {
      label: "Verification checklist",
      target: "/workspace/docs/verification.md",
      note: "Use during acceptance.",
    });

    expect(delivered).toMatchObject({
      status: "claimed",
      execution: card.execution,
      milestoneId: project.milestones[0]?.id,
      metadata: { claim: claimed.card.metadata?.claim },
      delivery: {
        implementationState: "code_complete",
        verificationState: "human_required",
        releaseState: "pending",
      },
    });
    expect(referenced).toMatchObject({
      status: "claimed",
      execution: card.execution,
      milestoneId: project.milestones[0]?.id,
      metadata: { claim: claimed.card.metadata?.claim },
      sourceReferences: [
        expect.objectContaining({
          label: "Verification checklist",
          target: "/workspace/docs/verification.md",
        }),
      ],
    });
    await expect(
      store.addSourceReference(card.id, {
        label: "Invalid",
        target: "/workspace/docs/one\nsecond.md",
      }),
    ).rejects.toThrow("single line");
  });

  it("clears optional board metadata on empty string or null while keeping omitted/undefined fields", async () => {
    const { store } = createStore();
    await store.createProject({
      id: "alpha",
      name: "Alpha",
      description: "Initial description",
      icon: "rocket",
      color: "#225588",
      version: "1.0.0",
      currentObjective: "Ship milestone 1",
      coreValue: "Fast reliable planning",
      sourceOfTruth: "https://example.com/truth",
      repositoryUrl: "https://example.com/repo",
      planningPath: "./docs/plan.md",
      homepageUrl: "https://example.com/home",
    });

    const partial = await store.updateProject({
      id: "alpha",
      version: undefined,
      currentObjective: "Ship milestone 2",
    });
    expect(partial).toMatchObject({
      id: "alpha",
      name: "Alpha",
      description: "Initial description",
      icon: "rocket",
      color: "#225588",
      version: "1.0.0",
      currentObjective: "Ship milestone 2",
      coreValue: "Fast reliable planning",
      sourceOfTruth: "https://example.com/truth",
      repositoryUrl: "https://example.com/repo",
      planningPath: "./docs/plan.md",
      homepageUrl: "https://example.com/home",
    });

    const optionalFields = [
      "version",
      "currentObjective",
      "coreValue",
      "sourceOfTruth",
      "repositoryUrl",
      "planningPath",
      "homepageUrl",
      "description",
      "icon",
      "color",
    ] as const;

    const clearedByEmpty = await store.updateProject({
      id: "alpha",
      version: "",
      currentObjective: "   ",
      coreValue: "",
      sourceOfTruth: "",
      repositoryUrl: "",
      planningPath: "",
      homepageUrl: "",
      description: "",
      icon: "",
      color: "",
    });
    for (const key of optionalFields) {
      expect(clearedByEmpty[key]).toBeUndefined();
      expect(Object.hasOwn(clearedByEmpty, key)).toBe(false);
    }
    expect(clearedByEmpty.name).toBe("Alpha");
    const persistedAfterEmpty = await store.getProject("alpha");
    for (const key of optionalFields) {
      expect(Object.hasOwn(persistedAfterEmpty.board, key)).toBe(false);
    }

    await store.updateProject({
      id: "alpha",
      description: "Restored",
      icon: "star",
      color: "#112233",
      version: "2.0.0",
      currentObjective: "Objective",
      coreValue: "Value",
      sourceOfTruth: "https://example.com/truth-2",
      repositoryUrl: "https://example.com/repo-2",
      planningPath: "PLAN.md",
      homepageUrl: "https://example.com/home-2",
    });
    const clearedByNull = await store.updateProject({
      id: "alpha",
      version: null,
      currentObjective: null,
      coreValue: null,
      sourceOfTruth: null,
      repositoryUrl: null,
      planningPath: null,
      homepageUrl: null,
      description: null,
      icon: null,
      color: null,
    });
    for (const key of optionalFields) {
      expect(clearedByNull[key]).toBeUndefined();
      expect(Object.hasOwn(clearedByNull, key)).toBe(false);
    }

    await expect(
      store.updateProject({ id: "alpha", sourceOfTruth: "not-a-url" }),
    ).rejects.toThrow("valid http or https URL");
  });
});
