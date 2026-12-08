// `taskfold brief`（card-87）：真实子进程跑构建出来的 CLI bundle，外加 `renderBriefLines` 的纯函数测试。
// 大批量的卡直接用 core 的 store 在临时仓库的 `.taskfold/` 上建（比逐张起子进程快得多；归档要用 Dispatch 层的
// `archive`，CLI 没有对应命令），读一律走 CLI。
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTaskfoldBrief } from "@taskfold/core/board-brief.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import { TaskfoldDispatchStore } from "@taskfold/core/store-dispatch.js";
import { UNCONFIGURED_STATUS_REGISTRY } from "@taskfold/core/status-registry.js";
import { MAX_BRIEF_LINES, renderBriefLines } from "@taskfold/cli/brief.js";
import { TASKFOLD_CLI_SCHEMA_VERSION } from "@taskfold/cli/version.js";
import {
  buildCliBundle,
  cleanupTempDirs,
  makeTempGitRepo,
  runCliProcess,
  runJson,
} from "./helpers/cli-harness.js";

let bundle: string;

beforeAll(() => {
  bundle = buildCliBundle();
}, 60_000);

afterAll(() => {
  cleanupTempDirs();
});

const SECTIONS = ["waiting", "inProgress", "blocked", "mine", "next"] as const;
type Section = (typeof SECTIONS)[number];
const CARD_SUMMARY_KEYS = [
  "agentId",
  "archived",
  "boardId",
  "createdAt",
  "displayId",
  "id",
  "labels",
  "milestoneId",
  "phase",
  "priority",
  "revision",
  "shortId",
  "status",
  "title",
  "updatedAt",
];

type Spec = {
  title: string;
  status?: string;
  agentId?: string;
  priority?: string;
  boardId?: string;
  notes?: string;
  kind?: string;
  parents?: string[];
  /** 建好后打阻塞标记，值是原因。 */
  block?: string;
  /** 建好后记一条未答问题，值是问题文本。 */
  ask?: string;
  archive?: boolean;
};

/** 在 `repo` 的 `.taskfold/` 上按顺序建卡，返回 标题 → 卡。 */
async function seed(repo: string, specs: readonly Spec[]): Promise<Map<string, TaskfoldCard>> {
  const stores = createTaskfoldFileStores({ dataDir: path.join(repo, ".taskfold") });
  const store = new TaskfoldDispatchStore(stores.cards, stores);
  const created = new Map<string, TaskfoldCard>();
  try {
    for (const spec of specs) {
      const parents = spec.parents?.map((title) => created.get(title)!.id);
      let card = await store.create({
        title: spec.title,
        status: spec.status,
        agentId: spec.agentId,
        priority: spec.priority,
        boardId: spec.boardId,
        notes: spec.notes,
        kind: spec.kind,
        ...(parents ? { parents } : {}),
      });
      if (spec.block !== undefined) {
        card = await store.block(card.id, { reason: spec.block });
      }
      if (spec.ask !== undefined) {
        card = (await store.askQuestion(card.id, { text: spec.ask })).card;
      }
      if (spec.archive) {
        card = await store.archive(card.id, true);
      }
      created.set(spec.title, card);
    }
  } finally {
    stores.close();
  }
  return created;
}

async function initRepo(): Promise<string> {
  const repo = makeTempGitRepo();
  await runJson(bundle, ["init"], { cwd: repo });
  return repo;
}

function many<T>(count: number, build: (index: number) => T): T[] {
  return Array.from({ length: count }, (_, index) => build(index));
}

function textLines(stdout: string): string[] {
  return stdout.replace(/\n$/, "").split("\n");
}

type BriefJson = {
  kind: string;
  schemaVersion: number;
  agentId: string | null;
  total: number;
  sections: Record<Section, { total: number; cards: Array<Record<string, any>> }>;
};

async function briefJson(repo: string, ...args: string[]): Promise<BriefJson> {
  return (await runJson(bundle, ["brief", ...args], { cwd: repo })) as BriefJson;
}

const titles = (section: BriefJson["sections"][Section]) => section.cards.map((card) => card.title as string);

describe("taskfold brief：90 张卡", () => {
  let repo: string;
  beforeAll(async () => {
    repo = await initRepo();
    await seed(repo, [
      ...many(12, (index) => ({ title: `running-${index}`, status: "running", notes: `step ${index}` })),
      ...many(8, (index) => ({ title: `blocked-${index}`, block: `reason ${index}` })),
      ...many(60, (index) => ({ title: `todo-${index}` })),
      ...many(5, (index) => ({ title: `done-${index}`, status: "done" })),
      ...many(3, (index) => ({ title: `cancelled-${index}`, status: "cancelled" })),
      ...many(2, (index) => ({ title: `archived-${index}`, archive: true })),
    ]);
  }, 90_000);

  it("文本输出不超过 25 行，各段溢出显示 +N more", async () => {
    const result = await runCliProcess(bundle, ["brief"], { cwd: repo });
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    const lines = textLines(result.stdout);
    expect(lines.length).toBeLessThanOrEqual(MAX_BRIEF_LINES);
    // 90 张里 2 张归档：88 张参与摘要（完成与取消的卡也算，只是不进任何段）
    expect(lines[0]).toMatch(/^Taskfold brief: 88 card/);
    expect(lines).toContain("In progress (12):");
    expect(lines).toContain("  +6 more");
    expect(lines).toContain("Blocked (8):");
    expect(lines).toContain("  +4 more");
    expect(lines).toContain("Next up (startable now) (60):");
    expect(lines).toContain("  +55 more");
    // 没被截断，也没有没有内容的段
    expect(result.stdout).not.toContain("truncated");
    expect(result.stdout).not.toContain("Waiting for a human answer");
    expect(result.stdout).not.toContain("Assigned to you");
    // 每段的条目数是默认上限：进行中 6、阻塞 4、下一张 5
    expect(lines.filter((line) => /^ {2}card-\d+ {2}running-/.test(line))).toHaveLength(6);
    expect(lines.filter((line) => /^ {2}card-\d+ {2}blocked-/.test(line))).toHaveLength(4);
    expect(lines.filter((line) => /^ {2}card-\d+ {2}todo-/.test(line))).toHaveLength(5);
    // 完成、取消、归档的卡不出现
    expect(result.stdout).not.toMatch(/done-|cancelled-|archived-/);
  }, 30_000);

  it("--json 的 total 与条目数：total 是真实数量，cards 受每段上限限制", async () => {
    const result = await briefJson(repo);
    expect(result.total).toBe(88);
    const counts = Object.fromEntries(SECTIONS.map((id) => [id, [result.sections[id].total, result.sections[id].cards.length]]));
    expect(counts).toEqual({
      waiting: [0, 0],
      inProgress: [12, 6],
      blocked: [8, 4],
      mine: [0, 0],
      next: [60, 5],
    });
    // 进行中的卡补充说明是笔记首行；阻塞的卡是原因
    for (const card of result.sections.inProgress.cards) {
      expect(card.detail).toMatch(/^step \d+$/);
    }
    for (const card of result.sections.blocked.cards) {
      expect(card.detail).toMatch(/^reason \d+$/);
    }
    // 阻塞的卡留在 ready-for-agent 状态，阶段是 blocked，只进 blocked 段
    expect(result.sections.blocked.cards.every((card) => card.phase === "blocked" && card.status === "ready-for-agent")).toBe(true);
    expect(titles(result.sections.next).every((title) => title.startsWith("todo-"))).toBe(true);
  }, 30_000);
});

describe("taskfold brief：五段都溢出时收窄各段，仍不超过 25 行", () => {
  let repo: string;
  beforeAll(async () => {
    repo = await initRepo();
    await seed(repo, [
      ...many(6, (index) => ({ title: `asked-${index}`, ask: `question ${index}?` })),
      ...many(8, (index) => ({ title: `running-${index}`, status: "running" })),
      ...many(6, (index) => ({ title: `blocked-${index}`, block: "stuck" })),
      ...many(6, (index) => ({ title: `mine-${index}`, agentId: "agent-a" })),
      ...many(10, (index) => ({ title: `todo-${index}` })),
    ]);
  }, 60_000);

  it("从条目多的段开始收窄，每段至少留一条，最后一段（下一张可开工）不被挤掉；--json 仍有完整的总数", async () => {
    const result = await runCliProcess(bundle, ["brief", "--agent", "agent-a"], { cwd: repo });
    expect(result.code).toBe(0);
    const lines = textLines(result.stdout);
    expect(lines.length).toBeLessThanOrEqual(MAX_BRIEF_LINES);
    expect(lines[0]).toMatch(/^Taskfold brief: 36 card/);
    expect(lines[0]).toContain("(agent: agent-a)");
    expect(lines.some((line) => line.includes("truncated"))).toBe(false);
    for (const header of [
      "Waiting for a human answer (6):",
      "In progress (8):",
      "Blocked (6):",
      "Assigned to you (6):",
      "Next up (startable now) (10):",
    ]) {
      const at = lines.indexOf(header);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(lines[at + 1]).toMatch(/^ {2}card-\d+ {2}/);
    }

    const json = await briefJson(repo, "--agent", "agent-a");
    expect(json.sections.next.total).toBe(10);
    expect(json.sections.mine.total).toBe(6);
  }, 30_000);
});

describe("taskfold brief --json", () => {
  let repo: string;
  beforeAll(async () => {
    repo = await initRepo();
    await seed(repo, [
      { title: "asked", ask: "Keep the old route?" },
      { title: "running", status: "running", notes: "# Plan\n\n- [ ] wire the hook" },
      { title: "blocked", block: "CI is red" },
      { title: "mine", agentId: "agent-a", priority: "high" },
      { title: "next" },
    ]);
  });

  it("顶层键集合精确匹配：kind、schemaVersion、agentId、total、sections", async () => {
    const json = await briefJson(repo, "--agent", "agent-a");
    expect(Object.keys(json).toSorted()).toEqual(["agentId", "kind", "schemaVersion", "sections", "total"]);
    expect(json.kind).toBe("brief");
    expect(json.schemaVersion).toBe(TASKFOLD_CLI_SCHEMA_VERSION);
    expect(json.agentId).toBe("agent-a");
    expect(json.total).toBe(5);
    expect(Object.keys(json.sections)).toEqual([...SECTIONS]);
  });

  it("每段的键是 total 与 cards，cards 每项是卡片摘要字段再加 detail", async () => {
    const json = await briefJson(repo, "--agent", "agent-a");
    for (const id of SECTIONS) {
      const section = json.sections[id];
      expect(Object.keys(section).toSorted()).toEqual(["cards", "total"]);
      expect(section.total).toBe(1);
      expect(section.cards).toHaveLength(1);
      for (const card of section.cards) {
        expect(Object.keys(card).toSorted()).toEqual([...CARD_SUMMARY_KEYS, "detail"].toSorted());
        expect(card.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(card.shortId).toBe(card.id.slice(0, 8));
        expect(card.displayId).toMatch(/^card-\d+$/);
        expect(card.detail === null || typeof card.detail === "string").toBe(true);
      }
    }
  });

  it("detail：等待的是问题文本，阻塞的是原因，进行中的是笔记首行，其它为 null", async () => {
    const json = await briefJson(repo, "--agent", "agent-a");
    expect(json.sections.waiting.cards[0]).toMatchObject({ title: "asked", detail: "Keep the old route?" });
    expect(json.sections.blocked.cards[0]).toMatchObject({ title: "blocked", detail: "CI is red", phase: "blocked" });
    expect(json.sections.inProgress.cards[0]).toMatchObject({ title: "running", detail: "wire the hook", phase: "running" });
    expect(json.sections.mine.cards[0]).toMatchObject({ title: "mine", detail: null, priority: "high", agentId: "agent-a" });
    expect(json.sections.next.cards[0]).toMatchObject({ title: "next", detail: null, agentId: null, phase: "todo" });
  });

  it("不给 --agent：agentId 为 null，键集合不变，mine 为空", async () => {
    const json = await briefJson(repo);
    expect(Object.keys(json).toSorted()).toEqual(["agentId", "kind", "schemaVersion", "sections", "total"]);
    expect(json.agentId).toBeNull();
    expect(json.sections.mine).toEqual({ total: 0, cards: [] });
    expect(titles(json.sections.next).toSorted()).toEqual(["mine", "next"]);
  });

  it("--json 时 stdout 只有一个 JSON 对象，stderr 为空", async () => {
    const result = await runCliProcess(bundle, ["brief", "--json"], { cwd: repo });
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.endsWith("\n")).toBe(true);
    expect(() => JSON.parse(result.stdout)).not.toThrow();
  });
});

describe("taskfold brief --agent", () => {
  let repo: string;
  beforeAll(async () => {
    repo = await initRepo();
    await seed(repo, [
      { title: "a-todo-1", agentId: "agent-a" },
      { title: "a-todo-2", agentId: "agent-a", priority: "urgent" },
      { title: "a-running", agentId: "agent-a", status: "running" },
      { title: "a-done", agentId: "agent-a", status: "done" },
      { title: "b-todo", agentId: "agent-b" },
      { title: "b-running", agentId: "agent-b", status: "running" },
      { title: "free-todo" },
    ]);
  });

  it("分给 a 的未开始卡在 mine，分给 b 的卡不在 next", async () => {
    const json = await briefJson(repo, "--agent", "agent-a");
    expect(json.agentId).toBe("agent-a");
    expect(titles(json.sections.mine)).toEqual(["a-todo-2", "a-todo-1"]);
    expect(titles(json.sections.next)).toEqual(["free-todo"]);
    expect(titles(json.sections.next)).not.toContain("b-todo");
    // 进行中的卡不分负责人，大家都看得到；已完成的不出现
    expect(titles(json.sections.inProgress).toSorted()).toEqual(["a-running", "b-running"]);
    const everything = SECTIONS.flatMap((id) => titles(json.sections[id]));
    expect(everything).not.toContain("a-done");
  });

  it("换成 b，mine 与 next 随之变化", async () => {
    const json = await briefJson(repo, "--agent", "agent-b");
    expect(titles(json.sections.mine)).toEqual(["b-todo"]);
    expect(titles(json.sections.next)).toEqual(["free-todo"]);
  });

  it("不给 --agent：没有 mine，next 含所有可开工的卡", async () => {
    const json = await briefJson(repo);
    expect(json.sections.mine.total).toBe(0);
    expect(titles(json.sections.next).toSorted()).toEqual(["a-todo-1", "a-todo-2", "b-todo", "free-todo"]);
  });

  it("文本输出：标题行带 agent，多一段 Assigned to you", async () => {
    const result = await runCliProcess(bundle, ["brief", "--agent", "agent-a"], { cwd: repo });
    const lines = textLines(result.stdout);
    expect(lines[0]).toMatch(/^Taskfold brief: 7 card/);
    expect(lines[0]).toContain("(agent: agent-a)");
    expect(lines).toContain("Assigned to you (2):");
    const mineAt = lines.indexOf("Assigned to you (2):");
    expect(lines[mineAt + 1]).toMatch(/^ {2}card-\d+ {2}\[urgent\] a-todo-2$/);
    expect(lines[mineAt + 2]).toMatch(/^ {2}card-\d+ {2}a-todo-1$/);
    expect(result.stdout).not.toContain("b-todo");
  });
});

describe("taskfold brief：没有可摘要的内容", () => {
  it("空项目输出 No cards yet", async () => {
    const repo = await initRepo();
    const result = await runCliProcess(bundle, ["brief"], { cwd: repo });
    expect(result.code).toBe(0);
    const lines = textLines(result.stdout);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Taskfold brief: 0 card/);
    expect(lines[1]).toBe("No cards yet. Create one with `taskfold create`.");
    const json = await briefJson(repo);
    expect(json.total).toBe(0);
    for (const id of SECTIONS) {
      expect(json.sections[id]).toEqual({ total: 0, cards: [] });
    }
  });

  it("只有已完成 / 取消 / 归档的卡：提示没有要做的事", async () => {
    const repo = await initRepo();
    await seed(repo, [
      { title: "shipped", status: "done" },
      { title: "dropped", status: "cancelled" },
      { title: "archived", archive: true },
    ]);
    const result = await runCliProcess(bundle, ["brief"], { cwd: repo });
    const lines = textLines(result.stdout);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Taskfold brief: 2 card/);
    expect(lines[1]).toBe("Nothing in progress, blocked or startable.");
  });

  it("没有初始化的仓库：NOT_INITIALIZED，stdout 为空", async () => {
    const repo = makeTempGitRepo();
    const result = await runCliProcess(bundle, ["brief", "--json"], { cwd: repo });
    expect(result.code).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr.trim())).toMatchObject({ kind: "error", error: { code: "NOT_INITIALIZED" } });
  });
});

describe("taskfold brief --board", () => {
  let repo: string;
  beforeAll(async () => {
    repo = await initRepo();
    await seed(repo, [
      { title: "alpha-todo-1", boardId: "alpha" },
      { title: "alpha-todo-2", boardId: "alpha" },
      { title: "alpha-running", boardId: "alpha", status: "running" },
      { title: "alpha-done", boardId: "alpha", status: "done" },
      { title: "beta-todo", boardId: "beta" },
      { title: "beta-blocked", boardId: "beta", block: "waiting on infra" },
      { title: "beta-asked", boardId: "beta", ask: "Which region?" },
    ]);
  });

  it("只统计该看板的卡", async () => {
    const alpha = await briefJson(repo, "--board", "alpha");
    expect(alpha.total).toBe(4);
    expect(titles(alpha.sections.next).toSorted()).toEqual(["alpha-todo-1", "alpha-todo-2"]);
    expect(titles(alpha.sections.inProgress)).toEqual(["alpha-running"]);
    expect(alpha.sections.blocked.total).toBe(0);
    expect(alpha.sections.waiting.total).toBe(0);

    const beta = await briefJson(repo, "--board", "beta");
    expect(beta.total).toBe(3);
    expect(titles(beta.sections.next)).toEqual(["beta-todo"]);
    expect(titles(beta.sections.blocked)).toEqual(["beta-blocked"]);
    expect(titles(beta.sections.waiting)).toEqual(["beta-asked"]);
    expect(beta.sections.inProgress.total).toBe(0);
    for (const id of SECTIONS) {
      expect(beta.sections[id].cards.every((card) => card.boardId === "beta")).toBe(true);
    }
  });

  it("不给 --board 时统计所有看板", async () => {
    const all = await briefJson(repo);
    expect(all.total).toBe(7);
    expect(all.sections.next.total).toBe(3);
    expect(new Set(SECTIONS.flatMap((id) => all.sections[id].cards.map((card) => card.boardId)))).toEqual(
      new Set(["alpha", "beta"]),
    );
  });

  it("文本输出的标题行也只数该看板的卡；看板 id 不合法是 INVALID_ARGUMENT", async () => {
    const text = await runCliProcess(bundle, ["brief", "--board", "beta"], { cwd: repo });
    expect(textLines(text.stdout)[0]).toMatch(/^Taskfold brief: 3 card/);
    expect(text.stdout).not.toContain("alpha-");

    const bad = await runCliProcess(bundle, ["brief", "--board", "Not A Board!"], { cwd: repo });
    expect(bad.code).toBe(2);
    expect(JSON.parse(bad.stderr.trim()).error.code).toBe("INVALID_ARGUMENT");
  });

  it("没有这个看板：当作空项目，不报错", async () => {
    const result = await runCliProcess(bundle, ["brief", "--board", "gamma"], { cwd: repo });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("No cards yet");
  });

  // 看板之间的依赖：按看板过滤后，另一个看板上的父卡看不见，不应因此把「父卡没完成」的子卡当成可开工。
  it("父卡在别的看板且未完成：子卡仍不是可开工", async () => {
    const dependencyRepo = await initRepo();
    const created = await seed(dependencyRepo, [{ title: "parent", boardId: "alpha" }]);
    await seed(dependencyRepo, [{ title: "child", boardId: "beta" }]);
    const stores = createTaskfoldFileStores({ dataDir: path.join(dependencyRepo, ".taskfold") });
    try {
      const store = new TaskfoldDispatchStore(stores.cards, stores);
      const child = (await store.list({ boardId: "beta" })).find((card) => card.title === "child")!;
      await store.linkCards(created.get("parent")!.id, child.id);
    } finally {
      stores.close();
    }
    const everything = await briefJson(dependencyRepo);
    expect(titles(everything.sections.next)).toEqual(["parent"]);
    const beta = await briefJson(dependencyRepo, "--board", "beta");
    expect(titles(beta.sections.next)).toEqual([]);
  });
});

describe("renderBriefLines", () => {
  let sequence = 0;
  function card(title: string, overrides: Partial<TaskfoldCard> = {}): TaskfoldCard {
    sequence += 1;
    return {
      id: `${String(sequence).padStart(8, "0")}-0000-4000-8000-000000000000`,
      title,
      status: "todo",
      priority: "normal",
      labels: [],
      position: sequence,
      createdAt: 1_800_000_000_000 + sequence,
      updatedAt: 1_800_000_000_000 + sequence,
      revision: 1,
      ...overrides,
    };
  }
  const question = (text: string) => ({ id: "q", text, status: "open" as const, askedAt: 1_800_000_000_000 });
  const build = (cards: TaskfoldCard[], agentId?: string) =>
    buildTaskfoldBrief(cards, UNCONFIGURED_STATUS_REGISTRY, { agentId, now: 1_800_000_000_000 });
  const displayIds = (cards: TaskfoldCard[]) => new Map(cards.map((entry, index) => [entry.id, `card-${index + 1}`]));

  function fullBoard(): TaskfoldCard[] {
    return [
      ...many(6, (index) => card(`asked-${index}`, { metadata: { questions: [question("why?")] } })),
      ...many(8, (index) => card(`running-${index}`, { status: "running" })),
      ...many(6, (index) => card(`blocked-${index}`, { metadata: { blocked: { at: 1_800_000_000_000 } } })),
      ...many(6, (index) => card(`mine-${index}`, { agentId: "agent-a" })),
      ...many(9, (index) => card(`todo-${index}`)),
    ];
  }

  it("默认上限是 25 行：5 段都满时收窄条目多的段，每段至少一条，不截尾", () => {
    expect(MAX_BRIEF_LINES).toBe(25);
    const cards = fullBoard();
    const lines = renderBriefLines(build(cards, "agent-a"), displayIds(cards));
    expect(lines.length).toBeLessThanOrEqual(25);
    expect(lines.some((line) => line.includes("truncated"))).toBe(false);
    const headers = lines.filter((line) => /^[A-Z].*\(\d+\):$/.test(line));
    expect(headers).toHaveLength(5);
    for (const header of headers) {
      expect(lines[lines.indexOf(header) + 1]).toMatch(/^ {2}card-\d+ {2}/);
    }
  });

  it("maxLines 可调；刚好放得下时不截断", () => {
    const cards = fullBoard();
    const brief = build(cards, "agent-a");
    const full = renderBriefLines(brief, displayIds(cards), { maxLines: 1000 });
    expect(full.length).toBeGreaterThan(25);
    expect(full.some((line) => line.includes("truncated"))).toBe(false);
    expect(renderBriefLines(brief, displayIds(cards), { maxLines: full.length })).toEqual(full);
    // 每段收到一条仍放不下（5 段至少要 16 行）时才截尾。
    const shorter = renderBriefLines(brief, displayIds(cards), { maxLines: 10 });
    expect(shorter).toHaveLength(10);
    expect(shorter[0]).toBe(full[0]);
    expect(shorter.at(-1)).toContain("truncated");
  });

  it("段溢出时 +N more 的 N 是 total 减去已列出的条数；没溢出的段没有这一行", () => {
    const cards = [...many(7, (index) => card(`todo-${index}`)), card("running", { status: "running" })];
    const lines = renderBriefLines(build(cards), displayIds(cards));
    expect(lines).toContain("In progress (1):");
    expect(lines).toContain("Next up (startable now) (7):");
    expect(lines.filter((line) => line.includes("more"))).toEqual(["  +2 more"]);
    expect(lines.indexOf("  +2 more")).toBe(lines.length - 1);
  });

  it("空的段不出现；段按 waiting、inProgress、blocked、mine、next 的顺序", () => {
    const cards = fullBoard();
    const headers = renderBriefLines(build(cards, "agent-a"), displayIds(cards), { maxLines: 1000 }).filter((line) =>
      /^[A-Z].*\(\d+\):$/.test(line),
    );
    expect(headers).toEqual([
      "Waiting for a human answer (6):",
      "In progress (8):",
      "Blocked (6):",
      "Assigned to you (6):",
      "Next up (startable now) (9):",
    ]);
    const onlyNext = renderBriefLines(build([card("only")]), displayIds([card("only")]));
    expect(onlyNext.filter((line) => /^[A-Z].*\(\d+\):$/.test(line))).toEqual(["Next up (startable now) (1):"]);
  });

  it("条目行：展示编号、非 normal 优先级、review 标记与补充说明", () => {
    const cards = [
      card("Fix login", { priority: "high" }),
      card("Plain"),
      card("In QA", { status: "review", notes: "tests pending" }),
      card("Why?", { metadata: { questions: [question("Keep the old route?")] } }),
      card("Stuck", { metadata: { blocked: { at: 1, reason: "CI is red" } } }),
    ];
    const lines = renderBriefLines(build(cards), displayIds(cards));
    expect(lines).toContain("  card-1  [high] Fix login");
    expect(lines).toContain("  card-2  Plain");
    expect(lines).toContain("  card-3  In QA  (in review)  -- tests pending");
    expect(lines).toContain("  card-4  Why?  -- Keep the old route?");
    expect(lines).toContain("  card-5  Stuck  -- CI is red");
  });

  it("没有展示编号时退回 uuid 前 8 位", () => {
    const only = card("No display id");
    const lines = renderBriefLines(build([only]), new Map());
    expect(lines).toContain(`  ${only.id.slice(0, 8)}  No display id`);
  });

  it("标题行：带 agent 时标出，空项目与无事可做各有提示", () => {
    const empty = renderBriefLines(build([], "agent-a"), new Map());
    expect(empty).toHaveLength(2);
    expect(empty[0]).toMatch(/^Taskfold brief: 0 card/);
    expect(empty[0]).toContain("(agent: agent-a)");
    expect(empty[1]).toBe("No cards yet. Create one with `taskfold create`.");
    const finished = [card("done", { status: "done" })];
    const idle = renderBriefLines(build(finished), displayIds(finished));
    expect(idle).toHaveLength(2);
    expect(idle[0]).toMatch(/^Taskfold brief: 1 card/);
    expect(idle[1]).toBe("Nothing in progress, blocked or startable.");
  });
});
