// card-88：`taskfold ask / answer / wait / questions` 的 CLI 契约。
//
// 同 test/cli-contract.test.ts：真实子进程跑构建出来的 bundle（test/helpers/cli-harness.ts），
// 在临时 git 仓库里读真实退出码与 stdout / stderr。`wait` 与 `ask --wait` 会阻塞，所以这里把它们
// 作为后台子进程先起来，再由另一个 CLI 进程回答 / 撤回 / 更新卡片，验证它在几秒内返回。
// 两个不变量要单独盯住：
//   - `wait` 只轮询读文件，不拿任何锁（别的进程照常写这张卡，卡锁被占着也能读）；
//   - TIMEOUT 退出码 9，stderr 恰好一行 JSON。
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { taskfoldCardLockPath } from "@taskfold/core/file-store-locks.js";
import { TASKFOLD_CLI_EXIT_CODES, type TaskfoldCliErrorCode } from "@taskfold/cli/errors.js";
import { TASKFOLD_CLI_SCHEMA_VERSION } from "@taskfold/cli/version.js";
import {
  buildCliBundle,
  cardFilePath,
  cleanupTempDirs,
  holdLockInAnotherProcess,
  makeTempDir,
  makeTempGitRepo,
  runCliProcess,
  runJson,
  type CliRun,
} from "./helpers/cli-harness.js";

const QUESTION_KEYS = [
  "answer",
  "answeredAt",
  "answeredBy",
  "askedAt",
  "askedBy",
  "cardId",
  "displayId",
  "id",
  "shortId",
  "status",
  "text",
  "withdrawnAt",
].toSorted();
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
].toSorted();
const UUID = /^[0-9a-f-]{36}$/;

let bundle: string;

beforeAll(() => {
  bundle = buildCliBundle();
}, 60_000);

afterAll(() => {
  cleanupTempDirs();
});

function keys(value: unknown): string[] {
  return Object.keys(value as object).toSorted();
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function initializedRepo(): Promise<string> {
  const repo = makeTempGitRepo();
  await runJson(bundle, ["init"], { cwd: repo });
  return repo;
}

async function repoWithCard(title = "Question card"): Promise<{ repo: string; card: Record<string, any> }> {
  const repo = await initializedRepo();
  const { card } = await runJson(bundle, ["create", title], { cwd: repo });
  return { repo, card };
}

/** 提一个问题，返回 `question` 视图。 */
async function ask(repo: string, cardId: string, text: string, extra: readonly string[] = []): Promise<Record<string, any>> {
  return (await runJson(bundle, ["ask", cardId, text, ...extra], { cwd: repo })).question;
}

async function answer(repo: string, cardId: string, question: string, text: string): Promise<Record<string, any>> {
  return (await runJson(bundle, ["answer", cardId, text, "--question", question], { cwd: repo })).question;
}

function configVersion(repo: string): string {
  const match = /^format_version: *(\S+)$/m.exec(fs.readFileSync(path.join(repo, ".taskfold", "config.yml"), "utf8"));
  return match?.[1] ?? "missing";
}

/** 同 test/cli-contract.test.ts 的 expectError：退出码、stdout 为空、stderr 恰好一行结构化 JSON。 */
function expectErrorRun(result: CliRun, code: TaskfoldCliErrorCode): Record<string, any> {
  expect(result.code).toBe(TASKFOLD_CLI_EXIT_CODES[code]);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe("");
  const lines = result.stderr.trimEnd().split("\n");
  expect(lines).toHaveLength(1);
  const payload = JSON.parse(lines[0]!) as Record<string, any>;
  expect(keys(payload)).toEqual(["error", "kind", "schemaVersion"]);
  expect(payload.schemaVersion).toBe(TASKFOLD_CLI_SCHEMA_VERSION);
  expect(payload.kind).toBe("error");
  expect(payload.error.code).toBe(code);
  expect(typeof payload.error.message).toBe("string");
  expect(payload.error.message.length).toBeGreaterThan(0);
  return payload.error;
}

async function expectError(
  args: readonly string[],
  cwd: string,
  code: TaskfoldCliErrorCode,
  input?: string,
): Promise<Record<string, any>> {
  return expectErrorRun(await runCliProcess(bundle, args, { cwd, input }), code);
}

/** 后台起一个 CLI 子进程（不等它退出），随时可查它是否已退出。 */
function startCli(cwd: string, args: readonly string[]): { isSettled: () => boolean; result: Promise<CliRun> } {
  let settled = false;
  const result = runCliProcess(bundle, args, { cwd }).finally(() => {
    settled = true;
  });
  return { isSettled: () => settled, result };
}

/** 后台起一个会阻塞的命令，等它进入轮询（给足进程启动时间），确认它还没退出。 */
async function startBlocking(cwd: string, args: readonly string[]): Promise<ReturnType<typeof startCli>> {
  const background = startCli(cwd, args);
  await sleep(2000);
  expect(background.isSettled(), `${args.join(" ")} should still be waiting`).toBe(false);
  return background;
}

function parseOk(run: CliRun): Record<string, any> {
  expect(run.code, run.stderr).toBe(0);
  expect(run.stderr).toBe("");
  return JSON.parse(run.stdout) as Record<string, any>;
}

describe("taskfold ask", () => {
  it("输出 kind question，字段集合精确；show --json 带 questions；config.yml 惰性升到 5", async () => {
    const { repo, card } = await repoWithCard();
    expect(configVersion(repo)).toBe("2");

    const asked = await runJson(bundle, ["ask", card.id, "Keep", "the", "old", "route?", "--from", "claude"], { cwd: repo });
    expect(keys(asked)).toEqual(["kind", "question", "schemaVersion"]);
    expect(asked).toMatchObject({ schemaVersion: 1, kind: "question" });
    expect(keys(asked.question)).toEqual(QUESTION_KEYS);
    expect(asked.question).toMatchObject({
      cardId: card.id,
      displayId: card.displayId,
      text: "Keep the old route?",
      status: "open",
      askedBy: "claude",
      answer: null,
      answeredAt: null,
      answeredBy: null,
      withdrawnAt: null,
    });
    expect(asked.question.id).toMatch(UUID);
    expect(asked.question.shortId).toBe(asked.question.id.slice(0, 8));
    expect(Number.isNaN(Date.parse(asked.question.askedAt))).toBe(false);
    expect(configVersion(repo)).toBe("5");

    const shown = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(shown.questions).toEqual([asked.question]);
    // 提问是单卡写入：revision 前进，其余摘要字段不受影响。
    expect(shown.revision).toBe(card.revision + 1);
    expect(shown.status).toBe(card.status);

    // 再问一个：版本保持 5，两条问题按提问先后排列，没给 --from 时 askedBy 为 null。
    const second = await ask(repo, card.id, "Second one");
    expect(second.askedBy).toBeNull();
    expect(configVersion(repo)).toBe("5");
    const again = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(again.questions.map((question: Record<string, any>) => question.text)).toEqual([
      "Keep the old route?",
      "Second one",
    ]);
  });

  it("没问过问题的卡：show --json 里 questions 是空数组", async () => {
    const { repo, card } = await repoWithCard();
    const shown = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(shown.questions).toEqual([]);
    expect(configVersion(repo)).toBe("2");
  });

  it("卡片可用 card-N、uuid 前缀指定；人读输出带 wait 提示，提示里的命令可直接执行", async () => {
    const { repo, card } = await repoWithCard();
    const prefix = card.id.slice(0, 8);
    const asked = await runCliProcess(bundle, ["ask", prefix, "Which", "database?"], { cwd: repo });
    expect(asked.code, asked.stderr).toBe(0);
    expect(asked.stdout).not.toContain("\u001b[");
    expect(asked.stdout).toMatch(new RegExp(`^Asked [0-9a-f]{8} +open +${card.displayId} +Which database\\?$`, "m"));
    const hint = /^Wait for the answer with: taskfold (.+)$/m.exec(asked.stdout);
    expect(hint, asked.stdout).not.toBeNull();
    const hinted = hint![1]!.split(" ");
    expect(hinted.slice(0, 2)).toEqual(["wait", card.displayId]);

    // 提示里的命令：问题没答，--timeout 0 只查一次就 TIMEOUT，说明 --question 前缀解析正确。
    const error = await expectError([...hinted, "--timeout", "0"], repo, "TIMEOUT");
    expect(error.details.cardId).toBe(card.id);
    expect(error.details.questionIds).toHaveLength(1);

    const shownText = await runCliProcess(bundle, ["show", card.displayId], { cwd: repo });
    expect(shownText.stdout).toMatch(/questions +1 unanswered, 1 total/);
    expect(shownText.stdout).toMatch(/^Unanswered: Which database\?/m);
  });

  it("参数与内容校验：卡不存在 NOT_FOUND，空问题 / 超长问题 REJECTED，被拒的提问不升级格式版本", async () => {
    const { repo, card } = await repoWithCard();
    await expectError(["ask", "deadbeef", "anything"], repo, "NOT_FOUND");
    const blank = await expectError(["ask", card.id, "   "], repo, "REJECTED");
    expect(blank.message).toBe("question text is required.");
    await expectError(["ask", card.id, "x".repeat(1001)], repo, "REJECTED");
    await expectError(["ask", card.id], repo, "INVALID_ARGUMENT");
    expect(configVersion(repo)).toBe("2");
    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.questions).toEqual([]);
  });

  it("未答问题最多 5 条，第 6 条被 REJECTED；回答一条后又能再问", async () => {
    const { repo, card } = await repoWithCard();
    const asked: Array<Record<string, any>> = [];
    for (let index = 1; index <= 5; index += 1) {
      asked.push(await ask(repo, card.id, `question ${index}`));
    }
    const error = await expectError(["ask", card.id, "question 6"], repo, "REJECTED");
    expect(error.message).toMatch(/5 unanswered questions/);
    // 被拒的第 6 条什么都没写。
    const shown = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(shown.questions).toHaveLength(5);
    expect(shown.revision).toBe(card.revision + 5);

    await answer(repo, card.id, asked[0]!.id, "done");
    const sixth = await ask(repo, card.id, "question 6");
    expect(sixth.status).toBe("open");
    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.questions).toHaveLength(6);
  }, 60_000);
});

describe("taskfold answer", () => {
  it("卡上只有一条未答问题时可省略 --question；默认 answeredBy 是 cli，--from 可改", async () => {
    const { repo, card } = await repoWithCard();
    const first = await ask(repo, card.id, "Redirect or keep?");
    const answered = await runJson(bundle, ["answer", card.id, "Redirect", "it."], { cwd: repo });
    expect(keys(answered)).toEqual(["kind", "question", "schemaVersion"]);
    expect(answered.kind).toBe("question");
    expect(keys(answered.question)).toEqual(QUESTION_KEYS);
    expect(answered.question).toMatchObject({
      id: first.id,
      text: "Redirect or keep?",
      status: "answered",
      answer: "Redirect it.",
      answeredBy: "cli",
      withdrawnAt: null,
    });
    expect(Number.isNaN(Date.parse(answered.question.answeredAt))).toBe(false);
    const shown = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(shown.questions).toEqual([answered.question]);

    const second = await ask(repo, card.id, "And the docs?");
    const byAlice = await runJson(bundle, ["answer", card.id, "Update them.", "--from", "alice"], { cwd: repo });
    expect(byAlice.question).toMatchObject({ id: second.id, status: "answered", answeredBy: "alice" });
  });

  it("两条未答问题且没给 --question：AMBIGUOUS（退出码 4）并列出候选；--question 可用前缀", async () => {
    const { repo, card } = await repoWithCard();
    const first = await ask(repo, card.id, "First?");
    const second = await ask(repo, card.id, "Second?");
    const error = await expectError(["answer", card.id, "yes"], repo, "AMBIGUOUS");
    expect(TASKFOLD_CLI_EXIT_CODES.AMBIGUOUS).toBe(4);
    expect(error.details.cardId).toBe(card.id);
    expect([...error.details.matches].toSorted()).toEqual([first.id, second.id].toSorted());
    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.questions.map((q: any) => q.status)).toEqual([
      "open",
      "open",
    ]);

    const picked = await runJson(bundle, ["answer", card.id, "yes", "--question", first.shortId], { cwd: repo });
    expect(picked.question).toMatchObject({ id: first.id, status: "answered", answer: "yes" });
    // 现在只剩一条未答，--question 又可以省略。
    const rest = await runJson(bundle, ["answer", card.id, "no"], { cwd: repo });
    expect(rest.question).toMatchObject({ id: second.id, answer: "no" });
  });

  it("没有未答问题、已答再答、问题不存在：REJECTED（8）/ NOT_FOUND", async () => {
    const { repo, card } = await repoWithCard();
    // 卡上根本没有问题。
    const none = await expectError(["answer", card.id, "hello"], repo, "REJECTED");
    expect(TASKFOLD_CLI_EXIT_CODES.REJECTED).toBe(8);
    expect(none.message).toMatch(/no unanswered questions/);

    const question = await ask(repo, card.id, "Ready?");
    await answer(repo, card.id, question.id, "yes");
    // 卡上有问题但都已答。
    await expectError(["answer", card.id, "again"], repo, "REJECTED");
    // 指定已答问题再答。
    const twice = await expectError(["answer", card.id, "again", "--question", question.id], repo, "REJECTED");
    expect(twice.message).toMatch(/already answered/);
    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.questions[0]).toMatchObject({
      status: "answered",
      answer: "yes",
    });

    await expectError(["answer", card.id, "x", "--question", "ffffffff"], repo, "NOT_FOUND");
  });

  it("--text-file - 从 stdin 读回答；--text-file <path> 读文件", async () => {
    const { repo, card } = await repoWithCard();
    const first = await ask(repo, card.id, "Explain?");
    const viaStdin = await runCliProcess(bundle, ["answer", card.id, "--text-file", "-", "--json"], {
      cwd: repo,
      input: "line one\nline two\n",
    });
    const stdinPayload = parseOk(viaStdin);
    expect(stdinPayload.question).toMatchObject({ id: first.id, status: "answered" });
    // 回答首尾空白会被规整，换行保留。
    expect(stdinPayload.question.answer).toBe("line one\nline two");

    const second = await ask(repo, card.id, "And again?");
    const file = path.join(makeTempDir("taskfold-answer-"), "answer.md");
    fs.writeFileSync(file, "from a file\n");
    const viaFile = await runJson(bundle, ["answer", card.id, "--text-file", file], { cwd: repo });
    expect(viaFile.question).toMatchObject({ id: second.id, answer: "from a file" });
  });

  it("文本和 --text-file 同时给、回答为空、文件读不到：INVALID_ARGUMENT，卡片不变", async () => {
    const { repo, card } = await repoWithCard();
    await ask(repo, card.id, "Anything?");
    const before = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;

    await expectError(["answer", card.id, "inline", "--text-file", "-"], repo, "INVALID_ARGUMENT", "from stdin");
    await expectError(["answer", card.id, "--text-file", "-"], repo, "INVALID_ARGUMENT", "  \n");
    await expectError(["answer", card.id, "   "], repo, "INVALID_ARGUMENT");
    await expectError(["answer", card.id, "--text-file", path.join(repo, "missing.md")], repo, "INVALID_ARGUMENT");

    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card).toEqual(before);
  });
});

describe("taskfold wait", () => {
  it("等待中被另一个进程回答：几秒内退出 0，输出 question-wait 与回答", async () => {
    const { repo, card } = await repoWithCard();
    const question = await ask(repo, card.id, "Which port?");
    const waiting = await startBlocking(repo, ["wait", card.id, "--interval", "0.2", "--timeout", "20", "--json"]);

    const startedAnswering = Date.now();
    await runJson(bundle, ["answer", card.id, "Port 8080.", "--from", "human"], { cwd: repo });
    const run = await waiting.result;
    expect(Date.now() - startedAnswering).toBeLessThan(10_000);

    const payload = parseOk(run);
    expect(keys(payload)).toEqual(["card", "kind", "questions", "schemaVersion", "waitedMs"]);
    expect(payload.kind).toBe("question-wait");
    expect(keys(payload.card)).toEqual(CARD_SUMMARY_KEYS);
    expect(payload.card.id).toBe(card.id);
    expect(typeof payload.waitedMs).toBe("number");
    expect(payload.waitedMs).toBeGreaterThan(0);
    expect(payload.questions).toHaveLength(1);
    expect(keys(payload.questions[0])).toEqual(QUESTION_KEYS);
    expect(payload.questions[0]).toMatchObject({
      id: question.id,
      status: "answered",
      answer: "Port 8080.",
      answeredBy: "human",
    });
  }, 60_000);

  it("不带 --question 等卡上全部未答问题：只答一条仍继续等，答完才返回两条", async () => {
    const { repo, card } = await repoWithCard();
    const first = await ask(repo, card.id, "First?");
    const second = await ask(repo, card.id, "Second?");
    const waiting = await startBlocking(repo, ["wait", card.id, "--interval", "0.2", "--timeout", "30", "--json"]);

    await answer(repo, card.id, first.id, "one");
    await sleep(1500);
    expect(waiting.isSettled()).toBe(false);
    await answer(repo, card.id, second.id, "two");

    const payload = parseOk(await waiting.result);
    expect(payload.questions.map((question: Record<string, any>) => [question.id, question.status, question.answer])).toEqual([
      [first.id, "answered", "one"],
      [second.id, "answered", "two"],
    ]);
  }, 60_000);

  it("--question 只等指定那一条，别的问题没答也返回，且只带这一条", async () => {
    const { repo, card } = await repoWithCard();
    const first = await ask(repo, card.id, "First?");
    const second = await ask(repo, card.id, "Second?");
    const waiting = await startBlocking(repo, [
      "wait",
      card.id,
      "--question",
      second.shortId,
      "--interval",
      "0.2",
      "--timeout",
      "20",
      "--json",
    ]);
    await answer(repo, card.id, second.id, "only this");

    const payload = parseOk(await waiting.result);
    expect(payload.questions).toHaveLength(1);
    expect(payload.questions[0]).toMatchObject({ id: second.id, status: "answered", answer: "only this" });
    expect((await runJson(bundle, ["questions"], { cwd: repo })).questions.map((q: any) => q.id)).toEqual([first.id]);
  }, 60_000);

  it("问题已经答过 / 卡上没有未答问题：立即返回", async () => {
    const { repo, card } = await repoWithCard();
    // 没问过任何问题：没有要等的，立即返回空列表。
    const empty = parseOk(await runCliProcess(bundle, ["wait", card.id, "--timeout", "30", "--json"], { cwd: repo }));
    expect(empty.kind).toBe("question-wait");
    expect(empty.questions).toEqual([]);
    expect(empty.waitedMs).toBeLessThan(1000);
    const emptyText = await runCliProcess(bundle, ["wait", card.id, "--timeout", "30"], { cwd: repo });
    expect(emptyText.code).toBe(0);
    expect(emptyText.stdout).toBe("No unanswered questions on this card.\n");

    const question = await ask(repo, card.id, "Ready?");
    await answer(repo, card.id, question.id, "ready");
    // 没有 --question：卡上已无未答问题，立即返回最近答复的那条（先 ask、人答完才 wait 也拿得到回答）。
    const noneOpen = parseOk(await runCliProcess(bundle, ["wait", card.id, "--timeout", "30", "--json"], { cwd: repo }));
    expect(noneOpen.questions).toHaveLength(1);
    expect(noneOpen.questions[0]).toMatchObject({ id: question.id, status: "answered", answer: "ready" });
    expect(noneOpen.waitedMs).toBeLessThan(1000);
    // 指定已答的那条：立即返回它和回答。
    const specific = parseOk(
      await runCliProcess(bundle, ["wait", card.id, "--question", question.id, "--timeout", "30", "--json"], { cwd: repo }),
    );
    expect(specific.waitedMs).toBeLessThan(1000);
    expect(specific.questions).toHaveLength(1);
    expect(specific.questions[0]).toMatchObject({ id: question.id, status: "answered", answer: "ready" });
    const specificText = await runCliProcess(bundle, ["wait", card.id, "--question", question.id], { cwd: repo });
    expect(specificText.code).toBe(0);
    expect(specificText.stdout).toMatch(/^[0-9a-f]{8} +answered +card-\d+ +Ready\?\n +answer: ready\n$/);
  }, 60_000);

  it("超时：退出码 9，stderr 恰好一行 JSON，code TIMEOUT，details 带 waitedMs 与未答问题 id", async () => {
    const { repo, card } = await repoWithCard();
    const first = await ask(repo, card.id, "First?");
    const second = await ask(repo, card.id, "Second?");
    await answer(repo, card.id, first.id, "done");

    const result = await runCliProcess(bundle, ["wait", card.id, "--timeout", "0.5", "--interval", "0.2"], { cwd: repo });
    expect(result.code).toBe(9);
    const error = expectErrorRun(result, "TIMEOUT");
    expect(keys(error)).toEqual(["code", "details", "message"]);
    expect(error.message).toMatch(/no answer after/);
    expect(keys(error.details)).toEqual(["cardId", "questionIds", "waitedMs"]);
    expect(error.details.cardId).toBe(card.id);
    expect(error.details.questionIds).toEqual([second.id]);
    expect(error.details.waitedMs).toBeGreaterThanOrEqual(500);
    expect(error.details.waitedMs).toBeLessThan(10_000);

    // 超时不改变卡片：问题仍然是未答。
    expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.questions.map((q: any) => q.status)).toEqual([
      "answered",
      "open",
    ]);
    // --timeout 0：只查一次，没有回答就立刻 TIMEOUT。
    const once = await expectError(["wait", card.id, "--timeout", "0"], repo, "TIMEOUT");
    expect(once.details.waitedMs).toBeLessThan(1000);
  });

  it("--timeout / --interval 取值非法：INVALID_ARGUMENT；卡或问题不存在：NOT_FOUND", async () => {
    const { repo, card } = await repoWithCard();
    await ask(repo, card.id, "Q?");
    await expectError(["wait", card.id, "--timeout", "abc"], repo, "INVALID_ARGUMENT");
    await expectError(["wait", card.id, "--timeout", "-1"], repo, "INVALID_ARGUMENT");
    await expectError(["wait", card.id, "--timeout", "3601"], repo, "INVALID_ARGUMENT");
    await expectError(["wait", card.id, "--interval", "0.1"], repo, "INVALID_ARGUMENT");
    await expectError(["wait", card.id, "--interval", "61"], repo, "INVALID_ARGUMENT");
    await expectError(["wait", "deadbeef"], repo, "NOT_FOUND");
    await expectError(["wait", card.id, "--question", "ffffffff"], repo, "NOT_FOUND");
  });

  it("等待期间不持锁：wait 在跑时另一个进程照常改这张卡，wait 返回的是最新状态", async () => {
    const { repo, card } = await repoWithCard();
    await ask(repo, card.id, "Blocked on a decision?");
    const waiting = await startBlocking(repo, ["wait", card.id, "--interval", "0.2", "--timeout", "30", "--json"]);

    // 若 wait 持着卡锁，这里会等满约 2 秒后 LOCKED。
    const startedAt = Date.now();
    const updated = await runJson(bundle, ["update", card.id, "--append-notes", "x"], { cwd: repo });
    expect(Date.now() - startedAt).toBeLessThan(1900);
    expect(updated.card.notes).toBe("x");
    // 这个过程里 wait 没有被吵醒：卡片变了但问题还没答。
    await sleep(600);
    expect(waiting.isSettled()).toBe(false);

    await runJson(bundle, ["answer", card.id, "go"], { cwd: repo });
    const payload = parseOk(await waiting.result);
    const shown = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(shown.notes).toBe("x");
    expect(payload.card.revision).toBe(shown.revision);
  }, 60_000);

  it("卡锁被另一个进程占着时 wait 仍能读：已答的立即返回，未答的 TIMEOUT 而不是 LOCKED", async () => {
    const { repo, card } = await repoWithCard();
    const done = await ask(repo, card.id, "Done?");
    const pending = await ask(repo, card.id, "Pending?");
    await answer(repo, card.id, done.id, "yes");

    const locksDir = path.join(repo, ".taskfold", ".locks");
    const holder = await holdLockInAnotherProcess(cardFilePath(repo, card.id), taskfoldCardLockPath(locksDir, card.id));
    try {
      // 对照：写入确实被锁住了（回答要拿卡锁），说明这把锁真的有效。
      await expectError(["answer", card.id, "no", "--question", pending.id], repo, "LOCKED");

      const finished = parseOk(
        await runCliProcess(bundle, ["wait", card.id, "--question", done.id, "--timeout", "10", "--json"], { cwd: repo }),
      );
      expect(finished.questions[0]).toMatchObject({ id: done.id, status: "answered", answer: "yes" });
      const timedOut = await expectError(["wait", card.id, "--timeout", "0.5", "--interval", "0.2"], repo, "TIMEOUT");
      expect(timedOut.details.questionIds).toEqual([pending.id]);
    } finally {
      await holder.release();
    }
  }, 60_000);
});

describe("taskfold questions withdraw", () => {
  it("撤回未答问题：kind question、status withdrawn；wait 立即返回它", async () => {
    const { repo, card } = await repoWithCard();
    const question = await ask(repo, card.id, "No longer needed?");
    const withdrawn = await runJson(bundle, ["questions", "withdraw", card.id, "--question", question.shortId], { cwd: repo });
    expect(keys(withdrawn)).toEqual(["kind", "question", "schemaVersion"]);
    expect(withdrawn.kind).toBe("question");
    expect(keys(withdrawn.question)).toEqual(QUESTION_KEYS);
    expect(withdrawn.question).toMatchObject({
      id: question.id,
      status: "withdrawn",
      answer: null,
      answeredAt: null,
      answeredBy: null,
    });
    expect(Number.isNaN(Date.parse(withdrawn.question.withdrawnAt))).toBe(false);

    // 指定这一条：被撤回也算结束，立即返回，status withdrawn。
    const waited = parseOk(
      await runCliProcess(bundle, ["wait", card.id, "--question", question.id, "--timeout", "30", "--json"], { cwd: repo }),
    );
    expect(waited.waitedMs).toBeLessThan(1000);
    expect(waited.questions).toHaveLength(1);
    expect(waited.questions[0]).toMatchObject({ id: question.id, status: "withdrawn", answer: null });
    // 不指定：卡上已无未答问题，同样立即返回。
    const none = parseOk(await runCliProcess(bundle, ["wait", card.id, "--timeout", "30", "--json"], { cwd: repo }));
    expect(none.questions).toEqual([]);
    // 撤回后默认列表里没有它，--all 里有。
    expect((await runJson(bundle, ["questions"], { cwd: repo })).questions).toEqual([]);
    expect((await runJson(bundle, ["questions", "--all"], { cwd: repo })).questions[0]).toMatchObject({
      id: question.id,
      status: "withdrawn",
    });
  });

  it("wait 正在等时被撤回：wait 返回，问题 status withdrawn", async () => {
    const { repo, card } = await repoWithCard();
    const question = await ask(repo, card.id, "Will be withdrawn?");
    const waiting = await startBlocking(repo, ["wait", card.id, "--interval", "0.2", "--timeout", "20", "--json"]);
    await runJson(bundle, ["questions", "withdraw", card.id, "--question", question.id], { cwd: repo });

    const payload = parseOk(await waiting.result);
    expect(payload.kind).toBe("question-wait");
    expect(payload.questions).toHaveLength(1);
    expect(payload.questions[0]).toMatchObject({ id: question.id, status: "withdrawn", answer: null });
  }, 60_000);

  it("撤回已答 / 已撤回的问题 REJECTED；问题不存在 NOT_FOUND；缺 --question 是参数错误", async () => {
    const { repo, card } = await repoWithCard();
    const answered = await ask(repo, card.id, "Answered one");
    const gone = await ask(repo, card.id, "Withdrawn one");
    await answer(repo, card.id, answered.id, "ok");
    await runJson(bundle, ["questions", "withdraw", card.id, "--question", gone.id], { cwd: repo });

    const onAnswered = await expectError(["questions", "withdraw", card.id, "--question", answered.id], repo, "REJECTED");
    expect(onAnswered.message).toMatch(/already answered/);
    const onWithdrawn = await expectError(["questions", "withdraw", card.id, "--question", gone.id], repo, "REJECTED");
    expect(onWithdrawn.message).toMatch(/already withdrawn/);
    await expectError(["questions", "withdraw", card.id, "--question", "ffffffff"], repo, "NOT_FOUND");
    await expectError(["questions", "withdraw", card.id], repo, "INVALID_ARGUMENT");

    // 已答问题的回答没被撤回动作破坏。
    const questions = (await runJson(bundle, ["show", card.id], { cwd: repo })).card.questions;
    expect(questions.map((q: any) => [q.id, q.status])).toEqual([
      [answered.id, "answered"],
      [gone.id, "withdrawn"],
    ]);
  });
});

describe("taskfold ask --wait", () => {
  it("提问并等待：另一个进程回答后，输出 kind question-wait（不再是 question）", async () => {
    const { repo, card } = await repoWithCard();
    const asking = await startBlocking(repo, [
      "ask",
      card.id,
      "Ship",
      "it?",
      "--from",
      "claude",
      "--wait",
      "--interval",
      "0.2",
      "--timeout",
      "20",
      "--json",
    ]);
    // ask 已经落盘：别的进程这时就能看到这条未答问题。
    const open = (await runJson(bundle, ["questions"], { cwd: repo })).questions;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ text: "Ship it?", askedBy: "claude", status: "open" });

    const startedAnswering = Date.now();
    await runJson(bundle, ["answer", card.id, "Ship it.", "--from", "human"], { cwd: repo });
    const payload = parseOk(await asking.result);
    expect(Date.now() - startedAnswering).toBeLessThan(10_000);
    expect(keys(payload)).toEqual(["card", "kind", "questions", "schemaVersion", "waitedMs"]);
    expect(payload.kind).toBe("question-wait");
    expect(payload.card.id).toBe(card.id);
    expect(payload.questions).toHaveLength(1);
    expect(payload.questions[0]).toMatchObject({
      id: open[0].id,
      text: "Ship it?",
      status: "answered",
      answer: "Ship it.",
      answeredBy: "human",
    });
  }, 60_000);

  it("只等自己刚问的那条：卡上另有未答问题时不被它们拖住", async () => {
    const { repo, card } = await repoWithCard();
    await ask(repo, card.id, "Earlier question, nobody answers");
    const asking = await startBlocking(repo, [
      "ask",
      card.id,
      "Mine?",
      "--wait",
      "--interval",
      "0.2",
      "--timeout",
      "20",
      "--json",
    ]);
    const mine = (await runJson(bundle, ["questions"], { cwd: repo })).questions.find((q: any) => q.text === "Mine?");
    await answer(repo, card.id, mine.id, "yes");
    const payload = parseOk(await asking.result);
    expect(payload.questions.map((q: any) => q.text)).toEqual(["Mine?"]);
  }, 60_000);

  it("ask --wait 超时：TIMEOUT（9），问题已经写进卡片、仍是未答", async () => {
    const { repo, card } = await repoWithCard();
    const result = await runCliProcess(
      bundle,
      ["ask", card.id, "Anyone there?", "--wait", "--timeout", "0.5", "--interval", "0.2"],
      { cwd: repo },
    );
    const error = expectErrorRun(result, "TIMEOUT");
    expect(result.code).toBe(9);
    expect(error.details.cardId).toBe(card.id);
    const open = (await runJson(bundle, ["questions"], { cwd: repo })).questions;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ text: "Anyone there?", status: "open" });
    expect(error.details.questionIds).toEqual([open[0].id]);
  });
});

describe("taskfold questions（list）", () => {
  it("默认只列未答；--all 含已答与已撤回；按提问先后排序；questions 等价于 questions list", async () => {
    const { repo, card } = await repoWithCard();
    const answered = await ask(repo, card.id, "Answered");
    const withdrawn = await ask(repo, card.id, "Withdrawn");
    const open = await ask(repo, card.id, "Still open");
    await answer(repo, card.id, answered.id, "done");
    await runJson(bundle, ["questions", "withdraw", card.id, "--question", withdrawn.id], { cwd: repo });

    const listed = await runJson(bundle, ["questions"], { cwd: repo });
    expect(keys(listed)).toEqual(["kind", "questions", "schemaVersion"]);
    expect(listed.kind).toBe("question-list");
    expect(listed.questions).toHaveLength(1);
    expect(keys(listed.questions[0])).toEqual(QUESTION_KEYS);
    expect(listed.questions[0]).toMatchObject({ id: open.id, status: "open", displayId: card.displayId });
    expect(await runJson(bundle, ["questions", "list"], { cwd: repo })).toEqual(listed);

    const all = await runJson(bundle, ["questions", "list", "--all"], { cwd: repo });
    expect(all.kind).toBe("question-list");
    expect(all.questions.map((q: any) => [q.id, q.status])).toEqual([
      [answered.id, "answered"],
      [withdrawn.id, "withdrawn"],
      [open.id, "open"],
    ]);
    expect(all.questions[0]).toMatchObject({ answer: "done", answeredBy: "cli" });
  });

  it("--card 只看这张卡；--board 只看这个 board 上的卡；跨卡按提问先后合并", async () => {
    const repo = await initializedRepo();
    const a = (await runJson(bundle, ["create", "Card A", "--board", "alpha"], { cwd: repo })).card;
    const b = (await runJson(bundle, ["create", "Card B", "--board", "beta"], { cwd: repo })).card;
    const aFirst = await ask(repo, a.id, "A first");
    const bOnly = await ask(repo, b.id, "B only");
    const aSecond = await ask(repo, a.displayId, "A second");
    await answer(repo, a.id, aFirst.id, "answered");

    const everything = await runJson(bundle, ["questions"], { cwd: repo });
    expect(everything.questions.map((q: any) => q.text)).toEqual(["B only", "A second"]);

    const onlyA = await runJson(bundle, ["questions", "--card", a.displayId], { cwd: repo });
    expect(onlyA.questions.map((q: any) => q.id)).toEqual([aSecond.id]);
    const onlyAAll = await runJson(bundle, ["questions", "--card", a.shortId, "--all"], { cwd: repo });
    expect(onlyAAll.questions.map((q: any) => q.id)).toEqual([aFirst.id, aSecond.id]);
    const onlyB = await runJson(bundle, ["questions", "list", "--card", b.id, "--all"], { cwd: repo });
    expect(onlyB.questions.map((q: any) => q.id)).toEqual([bOnly.id]);

    const boardBeta = await runJson(bundle, ["questions", "--all", "--board", "beta"], { cwd: repo });
    expect(boardBeta.questions.map((q: any) => q.id)).toEqual([bOnly.id]);
    const boardAlpha = await runJson(bundle, ["questions", "--all", "--board", "alpha"], { cwd: repo });
    expect(boardAlpha.questions.map((q: any) => q.id)).toEqual([aFirst.id, aSecond.id]);
    expect((await runJson(bundle, ["questions", "--board", "nonexistent"], { cwd: repo })).questions).toEqual([]);

    await expectError(["questions", "--card", "deadbeef"], repo, "NOT_FOUND");
  });

  it("人读输出：未答问题一行一条；没有问题时给出提示；已答问题另起一行带回答", async () => {
    const { repo, card } = await repoWithCard();
    const empty = await runCliProcess(bundle, ["questions"], { cwd: repo });
    expect(empty.code).toBe(0);
    expect(empty.stdout).toBe("No unanswered questions.\n");
    expect((await runCliProcess(bundle, ["questions", "--all"], { cwd: repo })).stdout).toBe("No questions.\n");

    const question = await ask(repo, card.id, "What now?");
    const text = await runCliProcess(bundle, ["questions"], { cwd: repo });
    expect(text.stdout).not.toContain("\u001b[");
    expect(text.stdout).toMatch(new RegExp(`^${question.shortId} +open +${card.displayId} +What now\\?\\n$`));

    await answer(repo, card.id, question.id, "Do the thing");
    expect((await runCliProcess(bundle, ["questions"], { cwd: repo })).stdout).toBe("No unanswered questions.\n");
    const all = await runCliProcess(bundle, ["questions", "--all"], { cwd: repo });
    expect(all.stdout).toMatch(/answered +card-\d+ +What now\?\n +answer: Do the thing\n$/);
  });
});

describe("并发写入与其他命令不破坏问题", () => {
  it("多个进程同时对一张卡提问（含首次升级格式版本的竞争）：一条都不丢，版本最终是 5", async () => {
    const { repo, card } = await repoWithCard();
    expect(configVersion(repo)).toBe("2");
    const texts = ["alpha", "bravo", "charlie", "delta"];
    const runs = await Promise.all(
      texts.map((text) => runCliProcess(bundle, ["ask", card.id, `concurrent ${text}`, "--json"], { cwd: repo })),
    );
    const ids = runs.map((run) => parseOk(run).question.id as string);
    expect(new Set(ids).size).toBe(texts.length);

    const shown = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(shown.questions.map((question: Record<string, any>) => question.text).toSorted()).toEqual(
      texts.map((text) => `concurrent ${text}`),
    );
    expect(shown.questions.map((question: Record<string, any>) => question.id).toSorted()).toEqual(ids.toSorted());
    expect(configVersion(repo)).toBe("5");
  }, 60_000);

  it("多个进程同时回答同一张卡上的不同问题：全部生效，互不覆盖", async () => {
    const { repo, card } = await repoWithCard();
    const asked = [await ask(repo, card.id, "Q1"), await ask(repo, card.id, "Q2"), await ask(repo, card.id, "Q3")];
    const runs = await Promise.all(
      asked.map((question, index) =>
        runCliProcess(bundle, ["answer", card.id, `answer ${index + 1}`, "--question", question.id, "--json"], { cwd: repo }),
      ),
    );
    runs.forEach((run) => parseOk(run));
    const shown = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(shown.questions.map((question: Record<string, any>) => [question.id, question.status, question.answer])).toEqual(
      asked.map((question, index) => [question.id, "answered", `answer ${index + 1}`]),
    );
  }, 60_000);

  it("两个进程同时回答同一条问题：恰好一个成功，另一个 REJECTED，最终回答是成功者写的", async () => {
    const { repo, card } = await repoWithCard();
    const question = await ask(repo, card.id, "Race?");
    const runs = await Promise.all(
      ["first", "second"].map((text) =>
        runCliProcess(bundle, ["answer", card.id, text, "--question", question.id, "--json"], { cwd: repo }),
      ),
    );
    const winners = runs.filter((run) => run.code === 0);
    const losers = runs.filter((run) => run.code !== 0);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expectErrorRun(losers[0]!, "REJECTED");
    const winnerAnswer = JSON.parse(winners[0]!.stdout).question.answer as string;
    const shown = (await runJson(bundle, ["show", card.id], { cwd: repo })).card;
    expect(shown.questions[0]).toMatchObject({ id: question.id, status: "answered", answer: winnerAnswer });
  }, 60_000);

  it("问题在别的命令改这张卡之后原样保留（update / source add / milestone move-card），wait 仍视为未答", async () => {
    const { repo, card } = await repoWithCard();
    const answered = await ask(repo, card.id, "Answered one", ["--from", "claude"]);
    const open = await ask(repo, card.id, "Still open");
    await answer(repo, card.id, answered.id, "yes");
    const before = (await runJson(bundle, ["show", card.id], { cwd: repo })).card.questions;
    expect(before).toHaveLength(2);

    const { milestone } = await runJson(bundle, ["milestone", "create", "default", "Beta"], { cwd: repo });
    const commands: string[][] = [
      ["update", card.id, "--title", "Renamed"],
      ["update", card.id, "--status", "running", "--priority", "high", "--add-label", "a", "--add-label", "b"],
      ["update", card.id, "--append-notes", "more"],
      ["update", card.id, "--agent", "someone"],
      ["source", "add", card.id, "--label", "Doc", "--target", "./docs/x.md"],
      ["milestone", "move-card", card.id, "--milestone", milestone.id],
      ["update", card.id, "--status", "todo"],
    ];
    for (const args of commands) {
      await runJson(bundle, args, { cwd: repo });
      expect((await runJson(bundle, ["show", card.id], { cwd: repo })).card.questions, args.join(" ")).toEqual(before);
    }
    const timedOut = await expectError(["wait", card.id, "--timeout", "0"], repo, "TIMEOUT");
    expect(timedOut.details.questionIds).toEqual([open.id]);
  }, 60_000);

  it("等待期间卡片被删除：wait 以 NOT_FOUND 退出，而不是一直等到超时", async () => {
    const { repo, card } = await repoWithCard();
    await ask(repo, card.id, "Will vanish?");
    const waiting = await startBlocking(repo, ["wait", card.id, "--interval", "0.2", "--timeout", "30", "--json"]);
    await runJson(bundle, ["delete", card.id], { cwd: repo });
    expectErrorRun(await waiting.result, "NOT_FOUND");
  }, 60_000);
});

describe("TIMEOUT 错误码", () => {
  it("在错误码表里：退出码 9，根 --help 的 Exit codes 列出它", async () => {
    expect(TASKFOLD_CLI_EXIT_CODES.TIMEOUT).toBe(9);
    const help = await runCliProcess(bundle, ["--help"], { cwd: makeTempDir("taskfold-questions-help-") });
    expect(help.code).toBe(0);
    expect(help.stdout).toMatch(/^ {2}9 {2}TIMEOUT$/m);
  });
});
