// card-88：卡片结构化问题（`metadata.questions`）的格式版本惰性升级。与状态模型（升到 4）、卡片图片
// （升到 3）同一做法：首次写入带问题的卡之前在全局锁内把 `.taskfold/config.yml` 升到 5，没涉及问题的
// 写入不升；config 版本比 core 新时只读不写。问题本身的行为见 card-questions.test.ts。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PersistedTaskfoldCard, TaskfoldKeyedStore } from "@taskfold/core/persistence-types.js";
import {
  createTaskfoldFileStores,
  TASKFOLD_BASE_FORMAT_VERSION,
  TASKFOLD_FORMAT_VERSION,
  TASKFOLD_QUESTIONS_FORMAT_VERSION,
  TaskfoldFormatTooNewError,
} from "@taskfold/core/file-store.js";
import {
  needsQuestionsFormat,
  upgradeFormatForQuestionWrites,
} from "@taskfold/core/file-store-questions-format.js";
import { TaskfoldStore } from "../packages/openclaw/src/backend/src/store.js";

const roots: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function tempRoots(): { dataDir: string; pluginDir: string; configPath: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-questions-format-"));
  roots.push(root);
  const dataDir = path.join(root, "repo", ".taskfold");
  return {
    dataDir,
    pluginDir: path.join(root, "plugin-state", "plugins", "taskfold"),
    configPath: path.join(dataDir, "config.yml"),
  };
}

function openStore(dataDir: string, pluginDir: string): TaskfoldStore {
  return TaskfoldStore.fromStores(createTaskfoldFileStores({ dataDir, pluginDir }));
}

function readFormatVersion(dataDir: string): string {
  return /^format_version:\s*(\S+)/m.exec(fs.readFileSync(path.join(dataDir, "config.yml"), "utf8"))![1]!;
}

/** 目录下每个文件的相对路径 → 内容。 */
function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) {
      const filePath = path.join(entry.parentPath, entry.name);
      files[path.relative(dir, filePath)] = fs.readFileSync(filePath, "utf8");
    }
  }
  return files;
}

function onlyCardFile(dataDir: string): string {
  const [fileName] = fs.readdirSync(path.join(dataDir, "cards")).filter((name) => name.endsWith(".md"));
  return path.join(dataDir, "cards", fileName!);
}

function persistedCard(questions: unknown): PersistedTaskfoldCard {
  return {
    version: 1,
    card: { id: "card-1", title: "t", metadata: questions === undefined ? undefined : { questions } },
  } as unknown as PersistedTaskfoldCard;
}

describe("版本常量", () => {
  it("问题格式是版本 5，且就是本版 core 的当前版本", () => {
    expect(TASKFOLD_QUESTIONS_FORMAT_VERSION).toBe(5);
    expect(TASKFOLD_FORMAT_VERSION).toBe(5);
  });
});

describe("首次写入带问题的卡时惰性升级到 5", () => {
  it("新建项目（版本 2）：建卡、改标题都不升；第一次 askQuestion 后升到 5", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    expect(readFormatVersion(dataDir)).toBe(String(TASKFOLD_BASE_FORMAT_VERSION));
    const card = await store.create({ title: "还没有问题" });
    await store.update(card.id, { title: "改个标题" });
    expect(readFormatVersion(dataDir)).toBe("4");

    await store.askQuestion(card.id, { text: "用哪个方案？" });

    expect(readFormatVersion(dataDir)).toBe("5");
  });

  it.each([3, 4])("版本 %i 的项目同样升到 5", async (version) => {
    const { dataDir, pluginDir } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    const card = await store.create({ title: "老项目" });
    fs.writeFileSync(path.join(dataDir, "config.yml"), `format_version: ${version}\n`);

    await store.askQuestion(card.id, { text: "用哪个方案？" });

    expect(readFormatVersion(dataDir)).toBe("5");
  });

  it("包含过时 statuses 字段且版本为 4 的旧项目：askQuestion 仍能升到 5，不丢失 config.yml 原文本，且统一返回标准 7 态", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    fs.writeFileSync(
      path.join(dataDir, "config.yml"),
      [
        "format_version: 4",
        "statuses:",
        "  - id: next",
        "    category: unstarted",
        "    default: true",
        "  - id: dev",
        '    name: "开发中"',
        "    category: started",
        "  - id: shipped",
        "    category: completed",
        "",
      ].join("\n"),
    );
    const card = await store.create({ title: "A", boardId: "demo" });

    await store.askQuestion(card.id, { text: "用哪个方案？" });

    expect(readFormatVersion(dataDir)).toBe("5");
    const config = fs.readFileSync(path.join(dataDir, "config.yml"), "utf8");
    expect(config).toContain("开发中");
    expect((await store.listStatuses("demo")).map((status) => status.id)).toEqual([
      "needs-triage",
      "needs-info",
      "ready-for-agent",
      "ready-for-human",
      "claimed",
      "resolved",
      "wontfix",
    ]);
  });

  it("升级只改版本号那一行：其他配置与行尾注释原样保留", async () => {
    const { dataDir, pluginDir, configPath } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    const card = await store.create({ title: "A" });
    fs.writeFileSync(configPath, 'project_name: "demo"\nformat_version: 2 # 别动\ndefault_status: To Do\n');

    await store.askQuestion(card.id, { text: "用哪个方案？" });

    expect(fs.readFileSync(configPath, "utf8")).toBe(
      'project_name: "demo"\nformat_version: 5 # 别动\ndefault_status: To Do\n',
    );
  });

  it("已经是 5：再问、再答、再撤回都不动 config.yml", async () => {
    const { dataDir, pluginDir, configPath } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    const card = await store.create({ title: "A" });
    const { question } = await store.askQuestion(card.id, { text: "第一问" });
    const upgraded = fs.readFileSync(configPath, "utf8");
    const second = await store.askQuestion(card.id, { text: "第二问" });
    await store.answerQuestions(card.id, { answers: [{ questionId: question.id, answer: "好" }] });
    await store.withdrawQuestion(card.id, { questionId: second.question.id });

    expect(fs.readFileSync(configPath, "utf8")).toBe(upgraded);
    expect(readFormatVersion(dataDir)).toBe("5");
  });

  it("没有版本键的 config.yml：askQuestion 后补成 5，其余内容保留", async () => {
    const { dataDir, pluginDir, configPath } = tempRoots();
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(configPath, 'project_name: "demo"');
    const store = openStore(dataDir, pluginDir);
    const card = await store.create({ title: "A" });

    await store.askQuestion(card.id, { text: "用哪个方案？" });

    expect(readFormatVersion(dataDir)).toBe("5");
    expect(fs.readFileSync(configPath, "utf8")).toContain('project_name: "demo"');
  });
});

describe("不涉及问题的写入不升版本", () => {
  it("create / update / claim / addProof 留在版本 4，不升到 5", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const store = openStore(dataDir, pluginDir);

    const card = await store.create({ title: "没有问题的卡", metadata: { questions: [] } as never });
    await store.update(card.id, { title: "改标题" });
    await store.update(card.id, { notes: "写备注" });
    const claimed = await store.claim(card.id, { ownerId: "worker", ttlSeconds: 60 });
    await store.addProof(card.id, { status: "passed", label: "typecheck" }, { ownerId: "worker", token: claimed.token });

    expect(readFormatVersion(dataDir)).toBe("4");
  });

  it("状态模型的写入（block 带阻塞标记）只升到 4，不会顺带升到 5", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    const card = await store.create({ title: "A" });

    await store.block(card.id, { reason: "等人" });
    expect(readFormatVersion(dataDir)).toBe("4");
    await store.unblock(card.id);

    expect(readFormatVersion(dataDir)).toBe("4");
  });

  it("通用 update 想伪造 questions（被信任门忽略）也不触发升级", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    const card = await store.create({ title: "A" });

    await store.update(card.id, {
      metadata: {
        questions: [{ id: "forged", text: "伪造", status: "open", askedAt: Date.now() }],
      } as never,
    });

    expect(readFormatVersion(dataDir)).toBe("4");
    expect(fs.readFileSync(onlyCardFile(dataDir), "utf8")).not.toContain("forged");
  });

  it("askQuestion 被拒绝（空文本）时不升级", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    const card = await store.create({ title: "A" });

    await expect(store.askQuestion(card.id, { text: "  " })).rejects.toThrow();

    expect(readFormatVersion(dataDir)).toBe("4");
  });
});

describe("先升版本后写卡", () => {
  it("包装层：内层 store 收到带问题的写入时，config.yml 已经是 5", async () => {
    const { dataDir, pluginDir, configPath } = tempRoots();
    createTaskfoldFileStores({ dataDir, pluginDir }); // 初始化 .taskfold/，config.yml 为版本 2
    const seen: Array<{ op: string; version: string }> = [];
    const probe = (op: string) => async () => {
      seen.push({ op, version: readFormatVersion(dataDir) });
      return true;
    };
    const inner = {
      register: async () => {
        seen.push({ op: "register", version: readFormatVersion(dataDir) });
      },
      lookup: async () => undefined,
      delete: async () => false,
      entries: async () => [],
      registerIfAbsent: probe("registerIfAbsent"),
      compareAndSwap: probe("compareAndSwap"),
    } as unknown as TaskfoldKeyedStore<PersistedTaskfoldCard>;
    const wrapped = upgradeFormatForQuestionWrites({ configPath, locksDir: path.join(dataDir, ".locks") }, inner);

    // 没有问题（含空数组）的写入：内层看到的仍是 2，也不升级
    await wrapped.register("card-1", persistedCard(undefined));
    await wrapped.compareAndSwap("card-1", 1, persistedCard([]));
    expect(seen).toEqual([
      { op: "register", version: "2" },
      { op: "compareAndSwap", version: "2" },
    ]);
    expect(readFormatVersion(dataDir)).toBe("2");

    // 第一条带问题的写入：升级发生在内层写入之前
    const question = { id: "q", text: "问", status: "open", askedAt: 1 };
    await wrapped.compareAndSwap("card-1", 1, persistedCard([question]));
    expect(seen.at(-1)).toEqual({ op: "compareAndSwap", version: "5" });
  });

  it.each(["register", "registerIfAbsent"] as const)("包装层：%s 同样先升版本再写", async (op) => {
    const { dataDir, pluginDir, configPath } = tempRoots();
    createTaskfoldFileStores({ dataDir, pluginDir });
    let versionAtWrite: string | undefined;
    const record = async () => {
      versionAtWrite = readFormatVersion(dataDir);
      return true;
    };
    const inner = {
      register: record,
      registerIfAbsent: record,
      compareAndSwap: record,
      lookup: async () => undefined,
      delete: async () => false,
      entries: async () => [],
    } as unknown as TaskfoldKeyedStore<PersistedTaskfoldCard>;
    const wrapped = upgradeFormatForQuestionWrites({ configPath, locksDir: path.join(dataDir, ".locks") }, inner);

    await wrapped[op]!("card-1", persistedCard([{ id: "q", text: "问", status: "open", askedAt: 1 }]));

    expect(versionAtWrite).toBe("5");
  });

  it("包装层：版本已经 >= 5（含比 core 还新的 6）时不动 config.yml，绝不降级；拒绝写入交给外层的只读门", async () => {
    const { dataDir, pluginDir, configPath } = tempRoots();
    createTaskfoldFileStores({ dataDir, pluginDir });
    const compareAndSwap = vi.fn(async () => true);
    const inner = { compareAndSwap } as unknown as TaskfoldKeyedStore<PersistedTaskfoldCard>;
    const wrapped = upgradeFormatForQuestionWrites({ configPath, locksDir: path.join(dataDir, ".locks") }, inner);

    for (const version of [5, 6]) {
      fs.writeFileSync(configPath, `format_version: ${version}\n`);
      await wrapped.compareAndSwap("card-1", 1, persistedCard([{ id: "q", text: "问", status: "open", askedAt: 1 }]));
      expect(fs.readFileSync(configPath, "utf8")).toBe(`format_version: ${version}\n`);
    }
    expect(compareAndSwap).toHaveBeenCalledTimes(2);
  });

  it("真实写盘顺序：config.yml 的改名早于卡片 md 的改名，写卡那一刻 config 已经是 5", async () => {
    const { dataDir, pluginDir, configPath } = tempRoots();
    const store = openStore(dataDir, pluginDir);
    const card = await store.create({ title: "A" });
    expect(readFormatVersion(dataDir)).toBe("4");

    const realRename = fs.renameSync.bind(fs);
    const renames: Array<{ to: string; configVersion: string }> = [];
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      renames.push({ to: String(to), configVersion: readFormatVersion(dataDir) });
      realRename(from, to);
    });
    const cardsDir = path.join(dataDir, "cards") + path.sep;
    const isCardFile = (entry: { to: string }) => entry.to.startsWith(cardsDir) && entry.to.endsWith(".md");

    // 对照：不涉及问题的写入，写卡时 config 仍是 4
    await store.update(card.id, { title: "改标题" });
    expect(renames.filter(isCardFile).map((entry) => entry.configVersion)).toEqual(["4"]);
    renames.length = 0;

    await store.askQuestion(card.id, { text: "用哪个方案？" });

    const configIndex = renames.findIndex((entry) => entry.to === configPath);
    const cardIndex = renames.findIndex(isCardFile);
    expect(configIndex).toBeGreaterThanOrEqual(0);
    expect(cardIndex).toBeGreaterThanOrEqual(0);
    expect(configIndex).toBeLessThan(cardIndex);
    expect(renames[cardIndex]!.configVersion).toBe("5");
    expect(renames.filter((entry) => entry.to === configPath)).toHaveLength(1);
  });
});

describe("needsQuestionsFormat", () => {
  it("只有 questions 是非空数组才需要", () => {
    const question = { id: "q", text: "问", status: "open", askedAt: 1 };
    expect(needsQuestionsFormat(persistedCard([question]))).toBe(true);
    expect(needsQuestionsFormat(persistedCard([]))).toBe(false);
    expect(needsQuestionsFormat(persistedCard(undefined))).toBe(false);
    expect(needsQuestionsFormat(persistedCard("not-an-array"))).toBe(false);
    expect(needsQuestionsFormat({ version: 1 } as unknown as PersistedTaskfoldCard)).toBe(false);
    expect(needsQuestionsFormat(undefined as unknown as PersistedTaskfoldCard)).toBe(false);
  });
});

describe("config.yml 比 core 新（版本 6）：只读不写", () => {
  it("askQuestion 抛 TaskfoldFormatTooNewError，.taskfold/ 一个字节都不变", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const card = await openStore(dataDir, pluginDir).create({ title: "新格式项目里的卡" });
    fs.writeFileSync(path.join(dataDir, "config.yml"), `format_version: ${TASKFOLD_FORMAT_VERSION + 1}\n`);
    const before = snapshot(dataDir);

    const store = openStore(dataDir, pluginDir);
    await expect(store.askQuestion(card.id, { text: "不该落盘" })).rejects.toThrow(TaskfoldFormatTooNewError);
    await expect(store.askQuestion(card.id, { text: "不该落盘" })).rejects.toThrow(/升级/);

    expect(snapshot(dataDir)).toEqual(before);
    expect(readFormatVersion(dataDir)).toBe("6");
    expect((await store.get(card.id))?.metadata?.questions).toBeUndefined();
  });

  it("已有问题的卡：读照常看得到问题，answer / withdraw / ask 一律被拒，字节不变", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const writer = openStore(dataDir, pluginDir);
    const card = await writer.create({ title: "A" });
    const first = await writer.askQuestion(card.id, { text: "第一问" });
    const second = await writer.askQuestion(card.id, { text: "第二问" });
    fs.writeFileSync(path.join(dataDir, "config.yml"), `format_version: ${TASKFOLD_FORMAT_VERSION + 1}\n`);
    const before = snapshot(dataDir);

    const store = openStore(dataDir, pluginDir);
    expect((await store.get(card.id))?.metadata?.questions).toEqual([first.question, second.question]);
    await expect(
      store.answerQuestions(card.id, { answers: [{ questionId: first.question.id, answer: "好" }] }),
    ).rejects.toThrow(TaskfoldFormatTooNewError);
    await expect(store.withdrawQuestion(card.id, { questionId: second.question.id })).rejects.toThrow(
      TaskfoldFormatTooNewError,
    );
    await expect(store.askQuestion(card.id, { text: "第三问" })).rejects.toThrow(TaskfoldFormatTooNewError);

    expect(snapshot(dataDir)).toEqual(before);
  });
});

describe("带问题的卡写盘再读回", () => {
  it("metadata.questions 经真实 markdown 文件原样往返（open / answered / withdrawn 各一条）", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const writer = openStore(dataDir, pluginDir);
    const card = await writer.create({ title: "往返" });
    const answered = await writer.askQuestion(card.id, { text: "要不要加缓存？", askedBy: "agent-1" });
    const withdrawn = await writer.askQuestion(card.id, { text: "不用了的问题" });
    await writer.askQuestion(card.id, { text: "还没人回答", askedBy: "agent-2" });
    await writer.answerQuestions(card.id, {
      answers: [{ questionId: answered.question.id, answer: "要，用 Redis" }],
      answeredBy: "john",
    });
    await writer.withdrawQuestion(card.id, { questionId: withdrawn.question.id });
    const expected = (await writer.get(card.id))!.metadata!.questions!;
    expect(expected.map((entry) => entry.status)).toEqual(["answered", "withdrawn", "open"]);

    // 磁盘上确有这些内容，且版本已升到 5
    const markdown = fs.readFileSync(onlyCardFile(dataDir), "utf8");
    expect(markdown).toContain('"questions"');
    expect(markdown).toContain("要不要加缓存？");
    expect(readFormatVersion(dataDir)).toBe("5");

    // 全新的 store 实例从文件读回
    const reader = openStore(dataDir, pluginDir);
    const read = (await reader.get(card.id))!;
    expect(read.metadata?.questions).toEqual(expected);
    expect((await reader.list()).find((entry) => entry.id === card.id)?.metadata?.questions).toEqual(expected);
  });

  it("含换行、引号、反引号、---、HTML 注释哨兵、emoji 的文本往返不变形，也不破坏卡片的其他字段", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const writer = openStore(dataDir, pluginDir);
    const card = await writer.create({ title: "特殊字符", notes: "备注不能被问题冲掉" });
    const nasty = [
      '第一行 "双引号" \'单引号\' `反引号`',
      "---",
      "<!-- SECTION:TASKFOLD:END -->",
      "```json",
      '{"a": [1, 2]}',
      "```",
      "emoji 🚀 与 \\反斜杠\\ 与 中文",
    ].join("\n");
    const { question } = await writer.askQuestion(card.id, { text: nasty, askedBy: 'agent "x"' });
    await writer.answerQuestions(card.id, { answers: [{ questionId: question.id, answer: `答：\n${nasty}` }] });
    const expected = (await writer.get(card.id))!.metadata!.questions!;

    const read = (await openStore(dataDir, pluginDir).get(card.id))!;

    expect(read.metadata?.questions).toEqual(expected);
    expect(read.metadata?.questions?.[0]).toMatchObject({ text: nasty, answer: `答：\n${nasty}` });
    expect(read.title).toBe("特殊字符");
    expect(read.notes).toBe("备注不能被问题冲掉");
  });

  it("读回之后继续写（改标题）不丢问题", async () => {
    const { dataDir, pluginDir } = tempRoots();
    const writer = openStore(dataDir, pluginDir);
    const card = await writer.create({ title: "A" });
    await writer.askQuestion(card.id, { text: "问" });
    const expected = (await writer.get(card.id))!.metadata!.questions!;

    const reader = openStore(dataDir, pluginDir);
    await reader.update(card.id, { title: "B" });

    expect((await openStore(dataDir, pluginDir).get(card.id))?.metadata?.questions).toEqual(expected);
  });
});
