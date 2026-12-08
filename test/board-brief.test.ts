// 会话开头的看板摘要（card-87）的纯函数：`buildTaskfoldBrief` 的归段 / 可开工判定 / 排序 / 截断，
// 以及 `isCardStartableNow`、`latestNoteLine`。不读盘，卡片全部手工构造。
import { describe, expect, it } from "vitest";
import {
  buildTaskfoldBrief,
  isCardStartableNow,
  latestNoteLine,
  TASKFOLD_BRIEF_SECTIONS,
  type TaskfoldBrief,
  type TaskfoldBriefSectionId,
} from "@taskfold/core/board-brief.js";
import type { TaskfoldCard, TaskfoldLink, TaskfoldQuestion } from "@taskfold/core/contract/index.js";
import {
  MATTPOCOCK_STATUSES,
  UNCONFIGURED_STATUS_REGISTRY,
} from "@taskfold/core/status-registry.js";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const registry = UNCONFIGURED_STATUS_REGISTRY;

let sequence = 0;

/** 手工构造一张卡：title 与 id 同名便于断言；position / createdAt / updatedAt 默认随构造顺序递增。 */
function mk(id: string, overrides: Partial<TaskfoldCard> = {}): TaskfoldCard {
  sequence += 1;
  return {
    id,
    title: id,
    status: "ready-for-agent",
    priority: "normal",
    labels: [],
    position: sequence,
    createdAt: NOW - 10_000_000 + sequence,
    updatedAt: NOW - 10_000_000 + sequence,
    revision: 1,
    ...overrides,
  };
}

function meta(card: TaskfoldCard, metadata: NonNullable<TaskfoldCard["metadata"]>): TaskfoldCard {
  return { ...card, metadata: { ...card.metadata, ...metadata } };
}

function openQuestion(text: string, id = "q1"): TaskfoldQuestion {
  return { id, text, status: "open", askedAt: NOW - MINUTE };
}

function parentLink(targetCardId: string): TaskfoldLink {
  return { id: `link-${targetCardId}`, type: "parent", createdAt: NOW - MINUTE, targetCardId };
}

function brief(cards: TaskfoldCard[], options: Parameters<typeof buildTaskfoldBrief>[2] = {}, reg = registry) {
  return buildTaskfoldBrief(cards, reg, { now: NOW, ...options });
}

function ids(result: TaskfoldBrief, section: TaskfoldBriefSectionId): string[] {
  return result.sections[section].items.map((item) => item.card.id);
}

function allIds(result: TaskfoldBrief): string[] {
  return TASKFOLD_BRIEF_SECTIONS.flatMap((section) => ids(result, section));
}

const clearClaim = { ownerId: "worker-1", token: "t", claimedAt: NOW - MINUTE, lastHeartbeatAt: NOW - MINUTE };

describe("buildTaskfoldBrief：归段", () => {
  it("段的输出顺序固定：waiting、inProgress、blocked、mine、next", () => {
    expect([...TASKFOLD_BRIEF_SECTIONS]).toEqual(["waiting", "inProgress", "blocked", "mine", "next"]);
    expect(Object.keys(brief([]).sections)).toEqual(["waiting", "inProgress", "blocked", "mine", "next"]);
  });

  it("五段分类正确，每张卡只出现一次", () => {
    const cards = [
      meta(mk("wait"), { questions: [openQuestion("Keep the old route?")] }),
      mk("run", { status: "claimed" }),
      mk("rev", { status: "claimed", delivery: { implementationState: "code_complete", updatedAt: NOW } }),
      meta(mk("blk"), { blocked: { at: NOW - MINUTE, reason: "CI is red" } }),
      mk("mine-todo", { agentId: "agent-a" }),
      mk("next-todo"),
      mk("triage-backlog", { status: "backlog" }),
      mk("needs-info-card", { status: "needs-info" }),
      mk("needs-human-card", { status: "ready-for-human" }),
      mk("fin", { status: "resolved" }),
      mk("can", { status: "wontfix" }),
    ];
    const result = brief(cards, { agentId: "agent-a" });

    expect(ids(result, "waiting")).toEqual(["wait"]);
    expect(ids(result, "inProgress").toSorted()).toEqual(["rev", "run"]);
    expect(ids(result, "blocked")).toEqual(["blk"]);
    expect(ids(result, "mine")).toEqual(["mine-todo"]);
    expect(ids(result, "next").toSorted()).toEqual(["next-todo"]);

    const shown = allIds(result);
    expect(new Set(shown).size).toBe(shown.length);
    expect(shown.toSorted()).toEqual(["blk", "mine-todo", "next-todo", "rev", "run", "wait"]);
    expect(result.agentId).toBe("agent-a");
    for (const id of TASKFOLD_BRIEF_SECTIONS) {
      expect(result.sections[id].total).toBe(result.sections[id].items.length);
    }
  });

  it("每项带阶段：review 状态的卡阶段是 review，派发标记的卡是 ready，阻塞的卡是 blocked", () => {
    const result = brief(
      [
        mk("run", { status: "running" }),
        mk("rev", { status: "review" }),
        meta(mk("blk", { status: "running" }), { blocked: { at: NOW } }),
        meta(mk("rdy"), { dispatchReady: true }),
        mk("plain"),
      ],
    );
    const phaseOf = (section: TaskfoldBriefSectionId, id: string) =>
      result.sections[section].items.find((item) => item.card.id === id)?.phase;
    expect(phaseOf("inProgress", "run")).toBe("running");
    expect(phaseOf("inProgress", "rev")).toBe("review");
    expect(phaseOf("blocked", "blk")).toBe("blocked");
    expect(phaseOf("next", "rdy")).toBe("ready");
    expect(phaseOf("next", "plain")).toBe("todo");
  });

  it("完成、取消、归档的卡不进任何段（即使带着未答问题或阻塞标记）", () => {
    const question = { questions: [openQuestion("still open?")] };
    const cards = [
      meta(mk("fin", { status: "done" }), question),
      meta(mk("can", { status: "cancelled" }), question),
      meta(mk("fin-blocked", { status: "done" }), { blocked: { at: NOW } }),
      meta(mk("arch-todo"), { archivedAt: NOW - MINUTE }),
      meta(mk("arch-running", { status: "running" }), { archivedAt: NOW - MINUTE }),
      meta(mk("arch-wait"), { ...question, archivedAt: NOW - MINUTE }),
      meta(mk("arch-mine", { agentId: "agent-a" }), { archivedAt: NOW - MINUTE }),
      mk("alive"),
    ];
    const result = brief(cards, { agentId: "agent-a" });

    expect(allIds(result)).toEqual(["alive"]);
    expect(result.sections.waiting.total).toBe(0);
    expect(result.sections.mine.total).toBe(0);
    // total 是未归档的卡数：完成 / 取消的卡算，归档的不算。
    expect(result.total).toBe(4);
  });

  it("空看板：total 为 0，每段都是空的", () => {
    const result = brief([]);
    expect(result.total).toBe(0);
    expect(result.agentId).toBeUndefined();
    for (const id of TASKFOLD_BRIEF_SECTIONS) {
      expect(result.sections[id]).toEqual({ total: 0, items: [] });
    }
  });

  it("有未答问题且同时 blocked 的卡只进 waiting", () => {
    const result = brief([
      meta(mk("wait-blocked"), {
        questions: [openQuestion("Which database?")],
        blocked: { at: NOW - MINUTE, reason: "needs a decision" },
      }),
    ]);
    expect(ids(result, "waiting")).toEqual(["wait-blocked"]);
    expect(ids(result, "blocked")).toEqual([]);
    expect(allIds(result)).toEqual(["wait-blocked"]);
    // 问题的文本优先于阻塞原因成为补充说明
    expect(result.sections.waiting.items[0]?.detail).toBe("Which database?");
  });

  it("有未答问题的进行中、待办、负责人卡也只进 waiting；已答与撤回的问题不算", () => {
    const answered: TaskfoldQuestion = {
      id: "q-answered",
      text: "Old question",
      status: "answered",
      askedAt: NOW - 2 * MINUTE,
      answer: "Use sqlite",
      answeredAt: NOW - MINUTE,
    };
    const withdrawn: TaskfoldQuestion = {
      id: "q-withdrawn",
      text: "Dropped question",
      status: "withdrawn",
      askedAt: NOW - 2 * MINUTE,
      withdrawnAt: NOW - MINUTE,
    };
    const result = brief(
      [
        meta(mk("wait-running", { status: "running" }), { questions: [openQuestion("A?")] }),
        meta(mk("wait-mine", { agentId: "agent-a" }), { questions: [openQuestion("B?")] }),
        meta(mk("wait-todo"), { questions: [openQuestion("C?")] }),
        meta(mk("answered-blocked"), { questions: [answered], blocked: { at: NOW } }),
        meta(mk("withdrawn-todo"), { questions: [withdrawn] }),
      ],
      { agentId: "agent-a" },
    );
    expect(ids(result, "waiting").toSorted()).toEqual(["wait-mine", "wait-running", "wait-todo"]);
    expect(ids(result, "blocked")).toEqual(["answered-blocked"]);
    expect(ids(result, "next")).toEqual(["withdrawn-todo"]);
    expect(ids(result, "inProgress")).toEqual([]);
    expect(ids(result, "mine")).toEqual([]);
  });

  it("补充说明：等待取问题首条的单行文本，阻塞取原因，进行中取最近一条笔记的首行", () => {
    const longQuestion = "x".repeat(150);
    const result = brief([
      meta(mk("w1"), { questions: [openQuestion("  first line\n  second   line  "), openQuestion("later", "q2")] }),
      meta(mk("w2"), { questions: [openQuestion(longQuestion)] }),
      meta(mk("b1"), { blocked: { at: NOW, reason: "CI is red" } }),
      meta(mk("b2"), { blocked: { at: NOW } }),
      mk("r1", { status: "running", notes: "# Plan\n\n- [ ] wire the hook\ncontinued" }),
      mk("r2", { status: "running" }),
    ]);
    const detail = (section: TaskfoldBriefSectionId, id: string) =>
      result.sections[section].items.find((item) => item.card.id === id)?.detail;
    expect(detail("waiting", "w1")).toBe("first line second line");
    expect(detail("waiting", "w2")).toBe(`${"x".repeat(99)}…`);
    expect(detail("blocked", "b1")).toBe("CI is red");
    expect(detail("blocked", "b2")).toBeUndefined();
    expect(detail("inProgress", "r1")).toBe("wire the hook");
    expect(detail("inProgress", "r2")).toBeUndefined();
  });

  it("waiting / inProgress / blocked 按最近更新在前", () => {
    const result = brief([
      meta(mk("w-old", { updatedAt: NOW - 3 * MINUTE }), { questions: [openQuestion("a")] }),
      meta(mk("w-new", { updatedAt: NOW - MINUTE }), { questions: [openQuestion("b")] }),
      mk("r-old", { status: "running", updatedAt: NOW - 3 * MINUTE }),
      mk("r-new", { status: "review", updatedAt: NOW - MINUTE }),
      mk("r-mid", { status: "running", updatedAt: NOW - 2 * MINUTE }),
      meta(mk("b-old", { updatedAt: NOW - 3 * MINUTE }), { blocked: { at: NOW } }),
      meta(mk("b-new", { updatedAt: NOW - MINUTE }), { blocked: { at: NOW } }),
    ]);
    expect(ids(result, "waiting")).toEqual(["w-new", "w-old"]);
    expect(ids(result, "inProgress")).toEqual(["r-new", "r-mid", "r-old"]);
    expect(ids(result, "blocked")).toEqual(["b-new", "b-old"]);
  });
});

describe("buildTaskfoldBrief：可开工判定", () => {
  it("父卡未完成的卡不是可开工；父卡完成后变为可开工", () => {
    const parent = mk("parent");
    const child = meta(mk("child"), { links: [parentLink("parent")] });
    const before = brief([parent, child]);
    expect(ids(before, "next")).toEqual(["parent"]);

    const after = brief([{ ...parent, status: "done" }, child]);
    expect(ids(after, "next")).toEqual(["child"]);
  });

  it("多个父卡要全部完成；父卡在进行中、被取消同样不算完成", () => {
    const child = meta(mk("child"), { links: [parentLink("p1"), parentLink("p2")] });
    const done = (id: string) => mk(id, { status: "done" });
    expect(ids(brief([done("p1"), mk("p2", { status: "running" }), child]), "next")).toEqual([]);
    expect(ids(brief([done("p1"), mk("p2", { status: "cancelled" }), child]), "next")).toEqual([]);
    expect(ids(brief([done("p1"), done("p2"), child]), "next")).toEqual(["child"]);
  });

  it("只有 type 为 parent 的链接才算依赖，其它链接不阻止开工", () => {
    const other: TaskfoldLink = { id: "l", type: "child", createdAt: NOW, targetCardId: "unfinished" };
    const result = brief([mk("unfinished"), meta(mk("card"), { links: [other] })]);
    expect(ids(result, "next").toSorted()).toEqual(["card", "unfinished"]);
  });

  it("triage（intake 状态）、定时未到的卡不是可开工；定时已到则是", () => {
    const result = brief([
      mk("triaged", { status: "triage" }),
      meta(mk("scheduled-later"), { automation: { scheduledAt: NOW + MINUTE } }),
      meta(mk("scheduled-past"), { automation: { scheduledAt: NOW - 1 } }),
    ]);
    expect(ids(result, "next")).toEqual(["scheduled-past"]);
    expect(allIds(result)).toEqual(["scheduled-past"]);
  });

  it("需求卡不是可开工：kind 为 requirement，或带有 contains 子卡", () => {
    const contains: TaskfoldLink = { id: "c", type: "contains", createdAt: NOW, targetCardId: "leaf" };
    const result = brief([
      mk("req-kind", { kind: "requirement" }),
      meta(mk("req-contains"), { links: [contains] }),
      mk("leaf"),
    ]);
    expect(ids(result, "next")).toEqual(["leaf"]);
    expect(allIds(result)).toEqual(["leaf"]);
  });

  it("有效 claim 的卡不是可开工：未过期、没有 expiresAt 都算有效；过期的不算", () => {
    const result = brief([
      meta(mk("claimed-live"), { claim: { ...clearClaim, expiresAt: NOW + MINUTE } }),
      meta(mk("claimed-forever"), { claim: { ...clearClaim } }),
      meta(mk("claimed-expired"), { claim: { ...clearClaim, expiresAt: NOW - 1 } }),
      meta(mk("claimed-boundary"), { claim: { ...clearClaim, expiresAt: NOW } }),
    ]);
    expect(ids(result, "next").toSorted()).toEqual(["claimed-boundary", "claimed-expired"]);
  });

  it("有未答问题的卡不是可开工（进 waiting）", () => {
    const result = brief([meta(mk("asked"), { questions: [openQuestion("?")] }), mk("free")]);
    expect(ids(result, "next")).toEqual(["free"]);
    expect(ids(result, "waiting")).toEqual(["asked"]);
  });

  it("isCardStartableNow 逐项判定", () => {
    const parent = mk("parent");
    const byId = new Map([parent].map((card) => [card.id, card]));
    const startable = (card: TaskfoldCard, reg = registry, lookup = byId) => isCardStartableNow(card, lookup, reg, NOW);

    expect(startable(mk("plain"))).toBe(true);
    expect(startable(mk("rfa", { status: "ready-for-agent" }))).toBe(true);
    expect(startable(meta(mk("ready"), { dispatchReady: true }))).toBe(true);
    expect(startable(mk("triage", { status: "needs-triage" }))).toBe(false);
    expect(startable(mk("backlog", { status: "backlog" }))).toBe(false);
    expect(startable(mk("needs-info", { status: "needs-info" }))).toBe(false);
    expect(startable(mk("ready-for-human", { status: "ready-for-human" }))).toBe(false);
    expect(startable(mk("running", { status: "claimed" }))).toBe(false);
    expect(startable(mk("review", { status: "review" }))).toBe(false);
    expect(startable(mk("done", { status: "resolved" }))).toBe(false);
    expect(startable(mk("cancelled", { status: "wontfix" }))).toBe(false);
    expect(startable(meta(mk("blocked"), { blocked: { at: NOW } }))).toBe(false);
    expect(startable(meta(mk("archived"), { archivedAt: NOW - 1 }))).toBe(false);
    expect(startable(mk("req", { kind: "requirement" }))).toBe(false);
    expect(startable(meta(mk("scheduled"), { automation: { scheduledAt: NOW + 1 } }))).toBe(false);
    expect(startable(meta(mk("claimed"), { claim: clearClaim }))).toBe(false);
    expect(startable(meta(mk("asked"), { questions: [openQuestion("?")] }))).toBe(false);
    expect(startable(meta(mk("child"), { links: [parentLink("parent")] }))).toBe(false);
    expect(
      startable(meta(mk("child-done"), { links: [parentLink("parent")] }), registry, new Map([[parent.id, { ...parent, status: "done" }]])),
    ).toBe(true);
  });
});

describe("buildTaskfoldBrief：与 store 的依赖判定保持一致", () => {
  // store 的 dependencyTargetPhase（store-core.ts）要求每个父卡存在且已完成才放行；摘要不应比调度器更宽松，
  // 否则 agent 会被告知「现在可以开工」的卡，调度器却认为依赖没满足。
  it("父卡未完成但已归档时，子卡仍不是可开工", () => {
    const parent = meta(mk("parent"), { archivedAt: NOW - MINUTE });
    const child = meta(mk("child"), { links: [parentLink("parent")] });
    const result = brief([parent, child]);
    expect(ids(result, "next")).toEqual([]);
  });
});

describe("buildTaskfoldBrief：next 的排序", () => {
  it("派发标记（ready 阶段）在前 → 优先级 → position", () => {
    const cards = [
      mk("backlog-urgent", { status: "backlog", priority: "urgent", position: 1 }),
      mk("todo-normal-late", { status: "ready-for-agent", priority: "normal", position: 5 }),
      meta(mk("ready-low", { status: "ready-for-agent", priority: "low", position: 9 }), { dispatchReady: true }),
      mk("todo-high", { status: "ready-for-agent", priority: "high", position: 7 }),
      mk("todo-normal-early", { status: "ready-for-agent", priority: "normal", position: 2 }),
      mk("todo-urgent", { status: "ready-for-agent", priority: "urgent", position: 99 }),
      mk("todo-low", { status: "ready-for-agent", priority: "low", position: 0 }),
    ];
    const result = brief(cards, { limits: { next: 20 } });
    expect(ids(result, "next")).toEqual([
      // ready 阶段在前
      "ready-low",
      // 默认状态 ready-for-agent：priority 优先于 position
      "todo-urgent",
      "todo-high",
      "todo-normal-early",
      "todo-normal-late",
      "todo-low",
    ]);
  });

  it("优先级与 position 都相同时按创建时间", () => {
    const result = brief([
      mk("later", { position: 1, createdAt: NOW - 1_000 }),
      mk("earlier", { position: 1, createdAt: NOW - 5_000 }),
    ]);
    expect(ids(result, "next")).toEqual(["earlier", "later"]);
  });

  it("mine 与 next 同一套排序（待分诊/非直接开工状态排在可执行卡之后）", () => {
    const result = brief(
      [
        mk("mine-low", { agentId: "agent-a", priority: "low", position: 1 }),
        mk("mine-high", { agentId: "agent-a", priority: "high", position: 2 }),
        meta(mk("mine-ready", { agentId: "agent-a", priority: "low", position: 3 }), { dispatchReady: true }),
        mk("mine-triage-urgent", { agentId: "agent-a", status: "needs-triage", priority: "urgent", position: 4 }),
      ],
      { agentId: "agent-a" },
    );
    expect(ids(result, "mine")).toEqual(["mine-ready", "mine-high", "mine-low", "mine-triage-urgent"]);
  });
});

describe("buildTaskfoldBrief：agentId", () => {
  const cards = () => [
    mk("a-todo", { agentId: "agent-a" }),
    mk("a-running", { agentId: "agent-a", status: "running" }),
    mk("a-done", { agentId: "agent-a", status: "done" }),
    mk("b-todo", { agentId: "agent-b" }),
    mk("free-todo"),
    meta(mk("b-asked", { agentId: "agent-b" }), { questions: [openQuestion("?")] }),
    meta(mk("b-blocked", { agentId: "agent-b" }), { blocked: { at: NOW } }),
  ];

  it("mine 只含负责人匹配的未开始卡；进行中、已完成的卡各归各段", () => {
    const result = brief(cards(), { agentId: "agent-a" });
    expect(result.agentId).toBe("agent-a");
    expect(ids(result, "mine")).toEqual(["a-todo"]);
    expect(ids(result, "inProgress")).toEqual(["a-running"]);
    expect(allIds(result)).not.toContain("a-done");
  });

  it("next 排除分给别人的卡，保留没分配的卡", () => {
    const result = brief(cards(), { agentId: "agent-a" });
    expect(ids(result, "next")).toEqual(["free-todo"]);
  });

  it("等待回答与被阻塞的卡不按负责人过滤", () => {
    const result = brief(cards(), { agentId: "agent-a" });
    expect(ids(result, "waiting")).toEqual(["b-asked"]);
    expect(ids(result, "blocked")).toEqual(["b-blocked"]);
  });

  it("换一个 agent，mine 与 next 随之换", () => {
    const result = brief(cards(), { agentId: "agent-b" });
    expect(ids(result, "mine")).toEqual(["b-todo"]);
    expect(ids(result, "next").toSorted()).toEqual(["free-todo"]);
    expect(ids(result, "inProgress")).toEqual(["a-running"]);
  });

  it("不给 agentId：mine 为空，next 包含所有可开工的卡（不论负责人）", () => {
    const result = brief(cards());
    expect(result.agentId).toBeUndefined();
    expect(result.sections.mine).toEqual({ total: 0, items: [] });
    expect(ids(result, "next").toSorted()).toEqual(["a-todo", "b-todo", "free-todo"]);
  });

  it("agentId 为空白串等同于没给；两侧空白会被去掉", () => {
    for (const blank of ["", "   "]) {
      const result = brief(cards(), { agentId: blank });
      expect(result.agentId).toBeUndefined();
      expect(result.sections.mine.total).toBe(0);
      expect(ids(result, "next").toSorted()).toEqual(["a-todo", "b-todo", "free-todo"]);
    }
    const trimmed = brief(cards(), { agentId: "  agent-a  " });
    expect(trimmed.agentId).toBe("agent-a");
    expect(ids(trimmed, "mine")).toEqual(["a-todo"]);
  });

  it("没有任何卡分给它的 agent：mine 为空，next 只剩没分配的卡", () => {
    const result = brief(cards(), { agentId: "agent-z" });
    expect(result.sections.mine.total).toBe(0);
    expect(ids(result, "next")).toEqual(["free-todo"]);
  });

  it("mine 按负责人归段，不要求现在能开工（父卡未完成、triage 的分配卡也在 mine）", () => {
    const parent = mk("parent");
    const result = brief(
      [
        parent,
        meta(mk("mine-blocked-by-parent", { agentId: "agent-a" }), { links: [parentLink("parent")] }),
        mk("mine-triage", { agentId: "agent-a", status: "triage" }),
      ],
      { agentId: "agent-a" },
    );
    expect(ids(result, "mine").toSorted()).toEqual(["mine-blocked-by-parent", "mine-triage"]);
    expect(ids(result, "next")).toEqual(["parent"]);
  });
});

  it("支持标准 7 态、别名状态及交付阶段（review 阶段由 delivery 推导）", () => {
    const result = brief([
      mk("rfa", { status: "ready-for-agent" }),
      mk("ni", { status: "needs-info" }),
      mk("rfh", { status: "ready-for-human" }),
      mk("nt", { status: "needs-triage" }),
      mk("cl", { status: "claimed" }),
      mk("rev", { status: "claimed", delivery: { implementationState: "code_complete", updatedAt: NOW } }),
      mk("res", { status: "resolved" }),
      mk("wf", { status: "wontfix" }),
      // 历史别名同样被兼容归类
      mk("legacy-done", { status: "done" }),
      mk("legacy-cancelled", { status: "cancelled" }),
    ]);
    expect(ids(result, "inProgress").toSorted()).toEqual(["cl", "rev"]);
    expect(result.sections.inProgress.items.find((item) => item.card.id === "cl")?.phase).toBe("running");
    expect(result.sections.inProgress.items.find((item) => item.card.id === "rev")?.phase).toBe("review");
    // needs-triage / needs-info / ready-for-human 均不可被 agent 直接开工
    expect(allIds(result).toSorted()).toEqual(["cl", "rev", "rfa"]);
    expect(ids(result, "next")).toEqual(["rfa"]);
    expect(result.total).toBe(10);
  });

  it("标准状态与阻塞、等待、派发标记照常生效", () => {
    const result = brief([
      meta(mk("blocked-rev", { status: "claimed", delivery: { implementationState: "code_complete", updatedAt: NOW } }), {
        blocked: { at: NOW, reason: "waiting on design" },
      }),
      meta(mk("asked-claimed", { status: "claimed" }), { questions: [openQuestion("scope?")] }),
      meta(mk("ready-rfa", { status: "ready-for-agent" }), { dispatchReady: true }),
      mk("urgent-rfa", { status: "ready-for-agent", priority: "urgent" }),
    ]);
    expect(ids(result, "blocked")).toEqual(["blocked-rev"]);
    expect(ids(result, "waiting")).toEqual(["asked-claimed"]);
    expect(ids(result, "next")).toEqual(["ready-rfa", "urgent-rfa"]);
  });

  it("父卡状态决定子卡是否解锁：resolved（或别名 done）算完成，wontfix 不算", () => {
    const child = meta(mk("child", { status: "ready-for-agent" }), { links: [parentLink("p")] });
    expect(ids(brief([mk("p", { status: "resolved" }), child]), "next")).toEqual(["child"]);
    expect(ids(brief([mk("p", { status: "done" }), child]), "next")).toEqual(["child"]);
    expect(ids(brief([mk("p", { status: "wontfix" }), child]), "next")).toEqual([]);
    expect(ids(brief([mk("p", { status: "claimed" }), child]), "next")).toEqual([]);
  });

  it("固定 7 态注册表默认未开始态为 ready-for-agent", () => {
    expect(MATTPOCOCK_STATUSES.map((s) => s.id)).toEqual([
      "needs-triage",
      "needs-info",
      "ready-for-agent",
      "ready-for-human",
      "claimed",
      "resolved",
      "wontfix",
    ]);
    expect(registry.defaultStatus).toBe("ready-for-agent");
  });

describe("buildTaskfoldBrief：limits", () => {
  it("items 数不超过 limit，total 保留真实数量", () => {
    const cards = Array.from({ length: 10 }, (_, index) => mk(`t${index}`));
    const result = brief(cards, { limits: { next: 3 } });
    expect(result.sections.next.items).toHaveLength(3);
    expect(result.sections.next.total).toBe(10);
    expect(ids(result, "next")).toEqual(["t0", "t1", "t2"]);
  });

  it("limit 为 0 时不列条目，total 仍是真实数量；未指定的段用默认上限", () => {
    const cards = [
      ...Array.from({ length: 3 }, (_, index) => mk(`t${index}`)),
      ...Array.from({ length: 3 }, (_, index) => mk(`r${index}`, { status: "running" })),
    ];
    const result = brief(cards, { limits: { next: 0 } });
    expect(result.sections.next).toEqual({ total: 3, items: [] });
    expect(result.sections.inProgress.items).toHaveLength(3);
  });

  it("默认上限：waiting 4、inProgress 6、blocked 4、mine 4、next 5（摘要文本的 25 行预算按它定）", () => {
    const many = (prefix: string, build: (id: string) => TaskfoldCard) =>
      Array.from({ length: 12 }, (_, index) => build(`${prefix}${index}`));
    const cards = [
      ...many("w", (id) => meta(mk(id), { questions: [openQuestion("?")] })),
      ...many("r", (id) => mk(id, { status: "running" })),
      ...many("b", (id) => meta(mk(id), { blocked: { at: NOW } })),
      ...many("m", (id) => mk(id, { agentId: "agent-a" })),
      ...many("n", (id) => mk(id)),
    ];
    const result = brief(cards, { agentId: "agent-a" });
    expect(TASKFOLD_BRIEF_SECTIONS.map((id) => result.sections[id].items.length)).toEqual([4, 6, 4, 4, 5]);
    expect(TASKFOLD_BRIEF_SECTIONS.map((id) => result.sections[id].total)).toEqual([12, 12, 12, 12, 12]);
    expect(result.total).toBe(60);
  });

  it("limits 可以只覆盖一部分段", () => {
    const cards = Array.from({ length: 8 }, (_, index) => mk(`t${index}`));
    expect(brief(cards).sections.next.items).toHaveLength(5);
    expect(brief(cards, { limits: { next: 8 } }).sections.next.items).toHaveLength(8);
    expect(brief(cards, { limits: { waiting: 1 } }).sections.next.items).toHaveLength(5);
  });
});

describe("latestNoteLine", () => {
  const note = (notes: string | undefined, maxLength?: number) => latestNoteLine({ notes }, maxLength);

  it("没有笔记返回 undefined（缺省、空串、只有空白）", () => {
    expect(note(undefined)).toBeUndefined();
    expect(note("")).toBeUndefined();
    expect(note("  \n\n \t\n")).toBeUndefined();
  });

  it("取最后一段的首行", () => {
    expect(note("only line")).toBe("only line");
    expect(note("first paragraph\nsecond line\n\nlast paragraph\nits second line")).toBe("last paragraph");
    expect(note("a\n\nb\n\nc")).toBe("c");
    expect(note("a\n   \nb")).toBe("b");
    expect(note("done\n\n\n\n")).toBe("done");
  });

  it("兼容 CRLF 换行", () => {
    expect(note("a\r\n\r\nb\r\nc")).toBe("b");
  });

  it.each([
    ["# Heading", "Heading"],
    ["### Deep heading", "Deep heading"],
    ["- bullet", "bullet"],
    ["* star bullet", "star bullet"],
    ["+ plus bullet", "plus bullet"],
    ["- [ ] open task", "open task"],
    ["- [x] closed task", "closed task"],
    ["- [X] closed task", "closed task"],
    ["> quote", "quote"],
    [">quote", "quote"],
    ["1. first step", "first step"],
    ["12) numbered", "numbered"],
    ["  - indented bullet", "indented bullet"],
  ])("去掉 Markdown 前缀：%j → %j", (raw, expected) => {
    expect(note(`earlier paragraph\n\n${raw}`)).toBe(expected);
  });

  it("没有后续空白的 # / - 不是前缀，原样保留", () => {
    expect(note("#hashtag")).toBe("#hashtag");
    expect(note("-5 degrees")).toBe("-5 degrees");
    expect(note("2024 was a year")).toBe("2024 was a year");
  });

  it("超长截断：总长不超过上限，末尾是省略号", () => {
    const long = "a".repeat(150);
    const truncated = note(long);
    expect(truncated).toHaveLength(100);
    expect(truncated).toBe(`${"a".repeat(99)}…`);
    expect(note("b".repeat(100))).toBe("b".repeat(100));
    expect(note("c".repeat(101))).toBe(`${"c".repeat(99)}…`);
    expect(note("0123456789abcdef", 10)).toBe("012345678…");
  });

  it("截断发生在去掉前缀之后", () => {
    expect(note(`- [ ] ${"d".repeat(100)}`)).toBe("d".repeat(100));
  });
});
