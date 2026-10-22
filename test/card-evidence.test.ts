// card-89：完成需要证据。两部分：
//   1. card-evidence.ts 的纯函数：三种证据（commit / 文件 / 链接）与 TaskfoldProof 的往返、人手加的 proof 不被误认、
//      normalizeEvidence 的形状门。
//   2. store 的 requestCompletion：有 review role 的项目进 review，没有的直接完成；证据为空 / 形状不对 / 超限、
//      卡已结束 / 已归档、有未答问题、依赖未完成时整体拒绝且不改卡；证据落成 metadata.proof，summary 进评论。
// CLI 层（--evidence 的本机核实、门控 --status、worktree）在 test/cli-submit.test.ts。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  evidenceToProofInput,
  MAX_SUBMIT_EVIDENCE,
  normalizeEvidence,
  parseEvidenceProof,
  type TaskfoldEvidence,
} from "@taskfold/core/card-evidence.js";
import { cardPhase } from "@taskfold/core/card-phase.js";
import type { TaskfoldCard, TaskfoldStatusDefinition } from "@taskfold/core/contract/index.js";
import { createTaskfoldFileStores } from "@taskfold/core/file-store.js";
import { resolveStatusRegistry } from "@taskfold/core/status-registry.js";
import { TaskfoldStore } from "../packages/openclaw/src/backend/src/store.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER_SHA = "fedcba9876543210fedcba9876543210fedcba98";

describe("evidenceToProofInput ↔ parseEvidenceProof", () => {
  it("commit：label 是 `commit <sha7>`，command 是 `git show <sha40>`，没有 url", () => {
    const input = evidenceToProofInput({ kind: "commit", sha: SHA });
    expect(input).toEqual({ status: "passed", label: "commit 0123456", command: `git show ${SHA}` });
    expect(parseEvidenceProof(input)).toEqual({ kind: "commit", sha: SHA });
  });

  it("path：label 是 `file ./x`，url 就是 ./x，没有 command", () => {
    const input = evidenceToProofInput({ kind: "path", path: "./docs/login.md" });
    expect(input).toEqual({ status: "passed", label: "file ./docs/login.md", url: "./docs/login.md" });
    expect(parseEvidenceProof(input)).toEqual({ kind: "path", path: "./docs/login.md" });
  });

  it("url：label 是 `link <host>`（带端口），url 原样", () => {
    const input = evidenceToProofInput({ kind: "url", url: "https://example.com:8443/pr/7?x=1#top" });
    expect(input).toEqual({
      status: "passed",
      label: "link example.com:8443",
      url: "https://example.com:8443/pr/7?x=1#top",
    });
    expect(parseEvidenceProof(input)).toEqual({ kind: "url", url: "https://example.com:8443/pr/7?x=1#top" });
  });

  it("url 解析不出 host 时，label 退回整个 url，往返仍成立", () => {
    // `new URL("https://%")` 会抛；normalizeEvidence 只查形状，所以这种串能走到这里。
    const input = evidenceToProofInput({ kind: "url", url: "https://%" });
    expect(input.label).toBe("link https://%");
    expect(parseEvidenceProof(input)).toEqual({ kind: "url", url: "https://%" });
  });

  it("三种证据混在一张卡上，各自往返得到原值；证据的 status 总是 passed", () => {
    const evidence: TaskfoldEvidence[] = [
      { kind: "commit", sha: SHA },
      { kind: "path", path: "./a/b.ts" },
      { kind: "url", url: "http://localhost:3000/x" },
    ];
    for (const entry of evidence) {
      const input = evidenceToProofInput(entry);
      expect(input.status).toBe("passed");
      expect(parseEvidenceProof(input)).toEqual(entry);
    }
  });

  it("只看 command / url 的形状，不依赖 label（人改了 label 也认得出）", () => {
    expect(parseEvidenceProof({ command: `git show ${SHA}` })).toEqual({ kind: "commit", sha: SHA });
    expect(parseEvidenceProof({ url: "./x" })).toEqual({ kind: "path", path: "./x" });
    expect(parseEvidenceProof({ url: "HTTPS://Example.com/x" })).toEqual({ kind: "url", url: "HTTPS://Example.com/x" });
  });

  it("commit 优先于 url（一条 proof 两个都有时认作 commit）", () => {
    expect(parseEvidenceProof({ command: `git show ${SHA}`, url: "https://example.com" })).toEqual({
      kind: "commit",
      sha: SHA,
    });
  });
});

describe("人手加的 proof 不会被当成证据", () => {
  it("只有 label / note 的 proof（没有 command 与 url）→ undefined", () => {
    expect(parseEvidenceProof({})).toBeUndefined();
  });

  it("url 不是 ./ 开头也不是 http(s)：绝对路径、../、ftp、裸域名、file: → undefined", () => {
    for (const url of ["/etc/passwd", "../x", "ftp://example.com/x", "example.com", "file:///tmp/x", "javascript:alert(1)", ""]) {
      expect(parseEvidenceProof({ url }), url).toBeUndefined();
    }
  });

  it("command 不是精确的 `git show <sha40>`：短 SHA、大写、多余参数、别的命令 → undefined", () => {
    for (const command of [
      "git show 0123456",
      `git show ${SHA.toUpperCase()}`,
      `git show ${SHA} --stat`,
      `git show ${SHA}0`,
      `git log ${SHA}`,
      `npm test && git show ${SHA}`,
      "npm test",
      "",
    ]) {
      expect(parseEvidenceProof({ command }), command).toBeUndefined();
    }
  });

  it("command 不是证据形状时，url 还是单独判断", () => {
    expect(parseEvidenceProof({ command: "npm test", url: "https://ci.example.com/run/1" })).toEqual({
      kind: "url",
      url: "https://ci.example.com/run/1",
    });
  });
});

describe("normalizeEvidence", () => {
  it("接受三种合法形状，并且只返回规范字段（多余字段丢掉）", () => {
    expect(normalizeEvidence({ kind: "commit", sha: SHA, extra: 1 })).toEqual({ kind: "commit", sha: SHA });
    expect(normalizeEvidence({ kind: "path", path: "./a b/c.md", note: "x" })).toEqual({ kind: "path", path: "./a b/c.md" });
    expect(normalizeEvidence({ kind: "url", url: "https://example.com/a" })).toEqual({
      kind: "url",
      url: "https://example.com/a",
    });
    expect(normalizeEvidence({ kind: "url", url: "HTTP://EXAMPLE.COM" })).toEqual({ kind: "url", url: "HTTP://EXAMPLE.COM" });
  });

  it("拒绝短 SHA、大写 SHA、41 位、非十六进制、非字符串的 commit", () => {
    for (const sha of ["0123456", SHA.slice(0, 39), `${SHA}0`, SHA.toUpperCase(), `${SHA.slice(0, 39)}g`, "HEAD", "", 123, null, undefined]) {
      expect(normalizeEvidence({ kind: "commit", sha }), String(sha)).toBeUndefined();
    }
  });

  it("拒绝非 ./ 开头的路径（绝对、../、裸相对、`.` ）、空路径、./ 后面是空白、超 2000 字符", () => {
    for (const value of ["/etc/passwd", "../x", "x/y.ts", ".", "./", "./ x", ".\\x", "", 42]) {
      expect(normalizeEvidence({ kind: "path", path: value }), String(value)).toBeUndefined();
    }
    expect(normalizeEvidence({ kind: "path", path: `./${"a".repeat(1998)}` })).toBeDefined();
    expect(normalizeEvidence({ kind: "path", path: `./${"a".repeat(1999)}` })).toBeUndefined();
  });

  it("拒绝非 http(s) 的 URL、没有主体的 `https://`、带空白的、超 2000 字符", () => {
    for (const value of ["ftp://example.com", "example.com", "file:///x", "https://", "https://a b", "http:/x", "", 42]) {
      expect(normalizeEvidence({ kind: "url", url: value }), String(value)).toBeUndefined();
    }
    const prefix = "https://e.com/";
    expect(normalizeEvidence({ kind: "url", url: prefix + "a".repeat(2000 - prefix.length) })).toBeDefined();
    expect(normalizeEvidence({ kind: "url", url: prefix + "a".repeat(2001 - prefix.length) })).toBeUndefined();
  });

  it("拒绝不是对象的值、数组、未知 kind，以及 kind 与字段对不上", () => {
    for (const value of [null, undefined, "commit", 42, [], [{ kind: "commit", sha: SHA }], {}, { kind: "file", path: "./x" }]) {
      expect(normalizeEvidence(value)).toBeUndefined();
    }
    expect(normalizeEvidence({ kind: "commit", path: "./x" })).toBeUndefined();
    expect(normalizeEvidence({ kind: "path", sha: SHA })).toBeUndefined();
    expect(normalizeEvidence({ kind: "url", path: "./x" })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// store.requestCompletion

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

/** 有 review 状态但没有 role=review 之外的任何特殊之处的自定义集：删掉了 review role。 */
const NO_REVIEW: TaskfoldStatusDefinition[] = [
  { id: "todo", category: "unstarted", default: true },
  { id: "doing", category: "started" },
  { id: "shipped", category: "completed" },
  { id: "dropped", category: "cancelled" },
];
/** review role 落在一个自定义名字的状态上。 */
const QA_REVIEW: TaskfoldStatusDefinition[] = [
  { id: "todo", category: "unstarted", default: true },
  { id: "doing", category: "started" },
  { id: "qa", category: "started", role: "review" },
  { id: "shipped", category: "completed" },
  { id: "dropped", category: "cancelled" },
];

async function setup(statuses?: TaskfoldStatusDefinition[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "taskfold-card-evidence-"));
  roots.push(root);
  const store = TaskfoldStore.fromStores(createTaskfoldFileStores({ dataDir: path.join(root, "repo", ".taskfold") }));
  if (statuses) await store.saveStatuses(undefined, statuses);
  const registry = resolveStatusRegistry(statuses);
  const phase = (card: TaskfoldCard) => cardPhase(card, registry);
  return { store, phase };
}

const COMMIT: TaskfoldEvidence = { kind: "commit", sha: SHA };

describe("requestCompletion：目标状态", () => {
  it("默认状态集有 review role：卡进 review 阶段（不是完成），返回 target=review", async () => {
    const { store, phase } = await setup();
    const card = await store.create({ title: "A" });
    const { card: submitted, target } = await store.requestCompletion(card.id, { evidence: [COMMIT] });
    expect(target).toBe("review");
    expect(submitted.status).toBe("review");
    expect(phase(submitted)).toBe("review");
    expect(submitted.completedAt).toBeUndefined();
    expect(submitted.revision).toBe(card.revision + 1);
    expect((await store.get(card.id))?.status).toBe("review");
  });

  it("自定义状态集里 review role 在别的名字上：进那个状态", async () => {
    const { store, phase } = await setup(QA_REVIEW);
    const card = await store.create({ title: "A" });
    const { card: submitted, target } = await store.requestCompletion(card.id, { evidence: [COMMIT] });
    expect(target).toBe("review");
    expect(submitted.status).toBe("qa");
    expect(phase(submitted)).toBe("review");
  });

  it("项目没有 review role：直接进第一个完成类状态，记 completedAt，返回 target=done", async () => {
    const { store, phase } = await setup(NO_REVIEW);
    const card = await store.create({ title: "A" });
    const { card: submitted, target } = await store.requestCompletion(card.id, { evidence: [COMMIT] });
    expect(target).toBe("done");
    expect(submitted.status).toBe("shipped");
    expect(phase(submitted)).toBe("done");
    expect(submitted.completedAt).toBeTypeOf("number");
  });

  it("进行中的卡也能提交；review 里的卡可以再提交一次补证据（仍在 review）", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    await store.update(card.id, { status: "running" });
    await store.requestCompletion(card.id, { evidence: [COMMIT] });
    const again = await store.requestCompletion(card.id, { evidence: [{ kind: "url", url: "https://example.com/pr/1" }] });
    expect(again.target).toBe("review");
    expect(again.card.metadata?.proof).toHaveLength(2);
    // 重复提交已记过的证据不再追加一条；同一摘要也只记一次评论。
    const repeated = await store.requestCompletion(card.id, { evidence: [COMMIT, { kind: "url", url: "https://example.com/pr/2" }], summary: "same" });
    expect(repeated.card.metadata?.proof).toHaveLength(3);
    const twice = await store.requestCompletion(card.id, { evidence: [COMMIT], summary: "same" });
    expect(twice.card.metadata?.proof).toHaveLength(3);
    expect(twice.card.metadata?.comments?.filter((comment) => comment.body === "same")).toHaveLength(1);
  });
});

describe("requestCompletion：证据与摘要的落点", () => {
  it("每条证据追加成一条 status=passed 的 proof，按 evidenceToProofInput 的形状，原有 proof 保留", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    await store.addProof(card.id, { status: "passed", label: "unit tests", command: "npm test" });
    const evidence: TaskfoldEvidence[] = [
      COMMIT,
      { kind: "path", path: "./docs/login.md" },
      { kind: "url", url: "https://example.com/pr/7" },
    ];
    const { card: submitted } = await store.requestCompletion(card.id, { evidence });
    const proof = submitted.metadata?.proof ?? [];
    expect(proof).toHaveLength(4);
    expect(proof[0]).toMatchObject({ label: "unit tests", command: "npm test" });
    expect(proof.slice(1).map((entry) => ({ status: entry.status, label: entry.label, command: entry.command, url: entry.url }))).toEqual([
      { status: "passed", label: "commit 0123456", command: `git show ${SHA}`, url: undefined },
      { status: "passed", label: "file ./docs/login.md", command: undefined, url: "./docs/login.md" },
      { status: "passed", label: "link example.com", command: undefined, url: "https://example.com/pr/7" },
    ]);
    // 落盘后读回来仍能解析回证据（交付核对读的就是它）
    const stored = (await store.get(card.id))?.metadata?.proof ?? [];
    expect(stored.slice(1).map((entry) => parseEvidenceProof(entry))).toEqual(evidence);
    expect(parseEvidenceProof(stored[0]!)).toBeUndefined();
  });

  it("summary 记为一条评论；没给 summary（或只有空白）不加评论", async () => {
    const { store } = await setup();
    const withSummary = await store.create({ title: "A" });
    const { card } = await store.requestCompletion(withSummary.id, { evidence: [COMMIT], summary: "  Redirect /login to /signin.  " });
    expect(card.metadata?.comments).toHaveLength(1);
    expect(card.metadata?.comments?.[0]?.body).toBe("Redirect /login to /signin.");

    const noSummary = await store.create({ title: "B" });
    expect((await store.requestCompletion(noSummary.id, { evidence: [COMMIT] })).card.metadata?.comments).toBeUndefined();
    const blank = await store.create({ title: "C" });
    expect((await store.requestCompletion(blank.id, { evidence: [COMMIT], summary: "   " })).card.metadata?.comments).toBeUndefined();
  });

  it("评论追加在已有评论后面", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    await store.addComment(card.id, { body: "earlier" });
    const { card: submitted } = await store.requestCompletion(card.id, { evidence: [COMMIT], summary: "later" });
    expect(submitted.metadata?.comments?.map((comment) => comment.body)).toEqual(["earlier", "later"]);
  });
});

describe("requestCompletion：拒绝（整体拒绝，卡一个字都不改）", () => {
  async function expectUntouched(store: TaskfoldStore, id: string, revision: number, status: string) {
    const after = await store.get(id);
    expect(after?.revision).toBe(revision);
    expect(after?.status).toBe(status);
    expect(after?.metadata?.proof).toBeUndefined();
  }

  it("证据为空数组 / 缺失 / 不是数组 → evidence is required", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    for (const evidence of [[], undefined, null, "HEAD", { kind: "commit", sha: SHA }]) {
      await expect(store.requestCompletion(card.id, { evidence }), JSON.stringify(evidence)).rejects.toThrow(/evidence is required/);
    }
    await expectUntouched(store, card.id, card.revision, "todo");
  });

  it("任何一条证据形状不合法就整体拒绝（短 SHA、非 ./ 路径、非 http URL、未知 kind），合法的那几条也不写", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    const bad: unknown[] = [
      { kind: "commit", sha: "0123456" },
      { kind: "path", path: "/etc/passwd" },
      { kind: "path", path: "docs/x.md" },
      { kind: "url", url: "ftp://example.com" },
      { kind: "note", text: "trust me" },
      "HEAD",
      null,
    ];
    for (const entry of bad) {
      await expect(store.requestCompletion(card.id, { evidence: [COMMIT, entry] }), JSON.stringify(entry)).rejects.toThrow(
        /evidence is required/,
      );
    }
    await expectUntouched(store, card.id, card.revision, "todo");
  });

  it(`最多 ${MAX_SUBMIT_EVIDENCE} 条：${MAX_SUBMIT_EVIDENCE} 条通过，${MAX_SUBMIT_EVIDENCE + 1} 条拒绝`, async () => {
    const { store } = await setup();
    const evidence = (count: number): TaskfoldEvidence[] =>
      Array.from({ length: count }, (_, index) => ({ kind: "url" as const, url: `https://example.com/${index}` }));
    const over = await store.create({ title: "over" });
    await expect(store.requestCompletion(over.id, { evidence: evidence(MAX_SUBMIT_EVIDENCE + 1) })).rejects.toThrow(/at most 10/);
    await expectUntouched(store, over.id, over.revision, "todo");

    const exact = await store.create({ title: "exact" });
    const { card } = await store.requestCompletion(exact.id, { evidence: evidence(MAX_SUBMIT_EVIDENCE) });
    expect(card.metadata?.proof).toHaveLength(MAX_SUBMIT_EVIDENCE);
  });

  it("summary 超过 2000 字符 → 拒绝", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    await expect(store.requestCompletion(card.id, { evidence: [COMMIT], summary: "x".repeat(2001) })).rejects.toThrow(/summary/);
    await expectUntouched(store, card.id, card.revision, "todo");
  });

  it("卡不存在 → card not found", async () => {
    const { store } = await setup();
    await expect(store.requestCompletion("no-such-card", { evidence: [COMMIT] })).rejects.toThrow(/card not found/);
  });

  it("已完成或已取消的卡 → 拒绝（默认集与自定义集都一样）", async () => {
    const { store } = await setup();
    const done = await store.create({ title: "done" });
    await store.update(done.id, { status: "done" });
    await expect(store.requestCompletion(done.id, { evidence: [COMMIT] })).rejects.toThrow(/already done or cancelled/);
    const cancelled = await store.create({ title: "cancelled" });
    await store.update(cancelled.id, { status: "cancelled" });
    await expect(store.requestCompletion(cancelled.id, { evidence: [COMMIT] })).rejects.toThrow(/already done or cancelled/);

    const custom = await setup(NO_REVIEW);
    const first = await custom.store.create({ title: "A" });
    await custom.store.requestCompletion(first.id, { evidence: [COMMIT] });
    await expect(custom.store.requestCompletion(first.id, { evidence: [COMMIT] })).rejects.toThrow(/already done or cancelled/);
    const dropped = await custom.store.create({ title: "B" });
    await custom.store.update(dropped.id, { status: "dropped" });
    await expect(custom.store.requestCompletion(dropped.id, { evidence: [COMMIT] })).rejects.toThrow(/already done or cancelled/);
  });

  it("已归档的卡 → card is archived", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    const archived = await store.archive(card.id, true);
    await expect(store.requestCompletion(card.id, { evidence: [COMMIT] })).rejects.toThrow(/archived/);
    await expectUntouched(store, card.id, archived.revision, "todo");
  });

  it("有未答问题 → 拒绝；回答之后可以提交", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    const { question } = await store.askQuestion(card.id, { text: "用 Redis 还是内存缓存？" });
    const asked = await store.get(card.id);
    await expect(store.requestCompletion(card.id, { evidence: [COMMIT] })).rejects.toThrow(/unanswered questions/);
    await expectUntouched(store, card.id, asked!.revision, "todo");

    await store.answerQuestions(card.id, { answers: [{ questionId: question.id, answer: "内存缓存" }] });
    const { target } = await store.requestCompletion(card.id, { evidence: [COMMIT] });
    expect(target).toBe("review");
  });

  it("撤回的问题不拦提交", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    const { question } = await store.askQuestion(card.id, { text: "还需要吗？" });
    await store.withdrawQuestion(card.id, { questionId: question.id });
    const { target } = await store.requestCompletion(card.id, { evidence: [COMMIT] });
    expect(target).toBe("review");
  });

  it("依赖（前置卡）未完成 → 拒绝；前置完成后可以提交（review 与直接完成两种项目一样）", async () => {
    for (const statuses of [undefined, NO_REVIEW]) {
      const { store } = await setup(statuses);
      const prerequisite = await store.create({ title: "前置" });
      const card = await store.create({ title: "依赖前置" });
      await store.createGraphRelation(prerequisite.id, card.id, "parent");
      const linked = await store.get(card.id);
      await expect(store.requestCompletion(card.id, { evidence: [COMMIT] })).rejects.toThrow(/dependencies are not done/);
      await expectUntouched(store, card.id, linked!.revision, "todo");

      await store.update(prerequisite.id, { status: statuses ? "shipped" : "done" });
      const { target } = await store.requestCompletion(card.id, { evidence: [COMMIT] });
      expect(target).toBe(statuses ? "done" : "review");
    }
  });

  it("拒绝之后再用合法证据提交仍然成功（失败不留半截状态）", async () => {
    const { store } = await setup();
    const card = await store.create({ title: "A" });
    await expect(store.requestCompletion(card.id, { evidence: [{ kind: "commit", sha: "abc" }] })).rejects.toThrow();
    const { card: submitted } = await store.requestCompletion(card.id, {
      evidence: [{ kind: "commit", sha: OTHER_SHA }],
      summary: "ok",
    });
    expect(submitted.metadata?.proof).toHaveLength(1);
    expect(submitted.metadata?.comments).toHaveLength(1);
  });
});
