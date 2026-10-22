// card-89：`taskfold submit` 与「agent 不能直接把卡改成完成 / review」的门控。真实子进程跑构建出来的 CLI bundle
// （test/helpers/cli-harness.ts），在临时 git 仓库里操作。
//   - 门控：`update` / `create` 的 `--status` 指向完成类或 review role 状态 → REJECTED，details.fix 给出 submit 的写法；
//   - 证据核实：commit 展开成 40 位、路径必须存在且在仓库内（记成仓库根相对的 ./x）、URL 只查格式、去重、全有或全无；
//   - worktree 里 submit 路径证据记仓库相对路径、写到主 checkout；
//   - `submission` 的 JSON 形状、`--summary` / `--summary-file -`；
//   - 没有 review role 的项目 submit 直接完成。
// core 层的规则（拒绝条件、proof / 评论落点）在 test/card-evidence.test.ts。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TASKFOLD_CLI_EXIT_CODES, type TaskfoldCliErrorCode } from "@taskfold/cli/errors.js";
import { TASKFOLD_CLI_SCHEMA_VERSION } from "@taskfold/cli/version.js";
import { parseEvidenceProof } from "@taskfold/core/card-evidence.js";
import {
  buildCliBundle,
  cardFilePath,
  cleanupTempDirs,
  makeTempDir,
  makeTempGitRepo,
  runCliProcess,
  runJson,
} from "./helpers/cli-harness.js";

vi.setConfig({ testTimeout: 30_000 });

let bundle: string;
beforeAll(() => {
  bundle = buildCliBundle();
}, 60_000);
afterAll(() => cleanupTempDirs());

const FIX_FORMS = "taskfold submit card-1 --evidence <commit-sha|./path|https://url>";

function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) delete env[key];
  return env;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env: gitEnv(),
  }).trim();
}

function commitFile(repo: string, file: string, content: string, message: string): string {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), content);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

/** 已 `init`、在 main 上有一个初始提交的仓库。 */
async function repoWithCommit(): Promise<{ repo: string; head: string }> {
  const repo = makeTempGitRepo();
  git(repo, "symbolic-ref", "HEAD", "refs/heads/main");
  await runJson(bundle, ["init"], { cwd: repo });
  return { repo, head: commitFile(repo, "README.md", "hello\n", "initial") };
}

async function createCard(repo: string, title = "Feature"): Promise<{ id: string; displayId: string }> {
  const { card } = await runJson(bundle, ["create", title], { cwd: repo });
  return { id: card.id, displayId: card.displayId };
}

async function expectError(
  args: readonly string[],
  cwd: string,
  code: TaskfoldCliErrorCode,
  input?: string,
): Promise<Record<string, any>> {
  const result = await runCliProcess(bundle, args, { cwd, input });
  expect(result.code).toBe(TASKFOLD_CLI_EXIT_CODES[code]);
  expect(result.code).not.toBe(0);
  expect(result.stdout).toBe("");
  const lines = result.stderr.trimEnd().split("\n");
  expect(lines).toHaveLength(1);
  const payload = JSON.parse(lines[0]!) as Record<string, any>;
  expect(payload).toMatchObject({ schemaVersion: TASKFOLD_CLI_SCHEMA_VERSION, kind: "error" });
  expect(payload.error.code).toBe(code);
  expect(payload.error.message.length).toBeGreaterThan(0);
  return payload.error;
}

/** 卡片文件里 TASKFOLD 区块的 JSON（proof / comments 在 metadata 下）。 */
function cardRecord(repo: string, cardId: string): { metadata?: { proof?: any[]; comments?: Array<{ body: string }> } } {
  const text = fs.readFileSync(cardFilePath(repo, cardId), "utf8");
  const block = /TASKFOLD:BEGIN -->\s*([\s\S]*?)\s*<!-- SECTION:TASKFOLD:END/.exec(text);
  return JSON.parse(block![1]!);
}

async function statusOf(repo: string, id: string): Promise<string> {
  return (await runJson(bundle, ["show", id], { cwd: repo })).card.status;
}

describe("门控：--status 不能直接把卡改成完成类或 review", () => {
  it("update --status done → REJECTED，details.fix 给出带卡号的 submit 写法，卡不变", async () => {
    const { repo } = await repoWithCommit();
    const { displayId } = await createCard(repo);
    const error = await expectError(["update", displayId, "--status", "done"], repo, "REJECTED");
    expect(error.details.status).toBe("done");
    expect(error.details.fix).toContain(FIX_FORMS);
    expect(error.message).toContain("taskfold submit card-1 --evidence");
    expect(await statusOf(repo, displayId)).toBe("todo");
  });

  it("update --status review 同样被拒（review 角色也不能直接进）", async () => {
    const { repo } = await repoWithCommit();
    const { displayId } = await createCard(repo);
    const error = await expectError(["update", displayId, "--status", "review"], repo, "REJECTED");
    expect(error.details.fix).toContain(FIX_FORMS);
    expect(await statusOf(repo, displayId)).toBe("todo");
  });

  it("fix 里用的是你传进去的卡号写法（uuid 前缀也一样）", async () => {
    const { repo } = await repoWithCommit();
    const { id } = await createCard(repo);
    const short = id.slice(0, 8);
    const error = await expectError(["update", short, "--status", "done"], repo, "REJECTED");
    expect(error.details.fix).toContain(`taskfold submit ${short} --evidence`);
  });

  it("带别的字段一起改也整条拒绝，别的字段不写", async () => {
    const { repo } = await repoWithCommit();
    const { displayId } = await createCard(repo, "Original");
    await expectError(["update", displayId, "--title", "Renamed", "--add-label", "x", "--status", "done"], repo, "REJECTED");
    const { card } = await runJson(bundle, ["show", displayId], { cwd: repo });
    expect(card).toMatchObject({ title: "Original", labels: [], status: "todo", revision: 1 });
  });

  it("create X --status done / review → REJECTED，fix 里卡号是占位的 <card>，没有建出卡", async () => {
    const { repo } = await repoWithCommit();
    for (const status of ["done", "review"]) {
      const error = await expectError(["create", "Sneaky", "--status", status], repo, "REJECTED");
      expect(error.details.status).toBe(status);
      expect(error.details.fix).toContain("taskfold submit <card> --evidence <commit-sha|./path|https://url>");
    }
    expect((await runJson(bundle, ["list"], { cwd: repo })).cards).toEqual([]);
  });

  it("取消类与普通进行中状态照常：update / create --status cancelled、running 成功", async () => {
    const { repo } = await repoWithCommit();
    const { displayId } = await createCard(repo);
    expect((await runJson(bundle, ["update", displayId, "--status", "running"], { cwd: repo })).card.status).toBe("running");
    const cancelled = await runJson(bundle, ["update", displayId, "--status", "cancelled"], { cwd: repo });
    expect(cancelled.card).toMatchObject({ status: "cancelled", phase: "cancelled" });
    const created = await runJson(bundle, ["create", "Dropped", "--status", "cancelled"], { cwd: repo });
    expect(created.card.status).toBe("cancelled");
  });

  it("门控看类别与 role、不看状态名：自定义完成类状态与 review role 状态被拒，摘掉 role 的 review 就不拦", async () => {
    const { repo } = await repoWithCommit();
    await runJson(bundle, ["statuses", "add", "shipped", "--category", "completed"], { cwd: repo });
    await runJson(bundle, ["statuses", "add", "qa", "--category", "started", "--role", "review"], { cwd: repo });
    const { displayId } = await createCard(repo);
    await expectError(["update", displayId, "--status", "shipped"], repo, "REJECTED");
    await expectError(["update", displayId, "--status", "qa"], repo, "REJECTED");
    await expectError(["create", "X", "--status", "shipped"], repo, "REJECTED");
    // role 已经搬到 qa 上，名叫 review 的状态只是个普通进行中状态
    expect((await runJson(bundle, ["update", displayId, "--status", "review"], { cwd: repo })).card.status).toBe("review");
  });
});

describe("submit：证据核实", () => {
  it("HEAD 展开成 40 位 SHA；短 SHA、中等长度、大写缩写、完整 SHA 都展开 / 规整成同一个 40 位 SHA", async () => {
    const { repo, head } = await repoWithCommit();
    for (const ref of ["HEAD", head.slice(0, 7), head.slice(0, 12), head.slice(0, 7).toUpperCase(), head]) {
      const { displayId } = await createCard(repo, `via ${ref}`);
      const result = await runJson(bundle, ["submit", displayId, "--evidence", ref], { cwd: repo });
      expect(result.evidence, ref).toEqual([{ kind: "commit", value: head }]);
      expect(head).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it("commit 证据落成 proof：label 用前 7 位，command 是 git show <sha40>，能被 parseEvidenceProof 认回来", async () => {
    const { repo, head } = await repoWithCommit();
    const { id, displayId } = await createCard(repo);
    await runJson(bundle, ["submit", displayId, "--evidence", head.slice(0, 9)], { cwd: repo });
    const proof = cardRecord(repo, id).metadata!.proof!;
    expect(proof).toHaveLength(1);
    expect(proof[0]).toMatchObject({ status: "passed", label: `commit ${head.slice(0, 7)}`, command: `git show ${head}` });
    expect(parseEvidenceProof(proof[0])).toEqual({ kind: "commit", sha: head });
  });

  it("不存在的 SHA、过短的 SHA、分支名、blob 的 SHA、空仓库里的 HEAD → INVALID_ARGUMENT", async () => {
    const { repo } = await repoWithCommit();
    const { displayId } = await createCard(repo);
    const blob = git(repo, "rev-parse", "HEAD:README.md");
    for (const ref of ["deadbeefdeadbeef", "abcdef", "main", blob, "v1.0.0"]) {
      const error = await expectError(["submit", displayId, "--evidence", ref], repo, "INVALID_ARGUMENT");
      expect(error.message, ref).toContain("--evidence");
    }
    expect(await statusOf(repo, displayId)).toBe("todo");

    const empty = makeTempGitRepo();
    await runJson(bundle, ["init"], { cwd: empty });
    const emptyCard = await createCard(empty);
    await expectError(["submit", emptyCard.displayId, "--evidence", "HEAD"], empty, "INVALID_ARGUMENT");
  });

  it("路径证据：存在才行；记成仓库根相对的 ./x；绝对路径、带 .. 的路径、在子目录里写相对路径都规整到同一个形式", async () => {
    const { repo } = await repoWithCommit();
    fs.mkdirSync(path.join(repo, "src", "deep"), { recursive: true });
    fs.writeFileSync(path.join(repo, "src", "a.ts"), "export {};\n");
    fs.writeFileSync(path.join(repo, "src", "my file.md"), "x\n");

    const cases: Array<{ cwd: string; ref: string; expected: string }> = [
      { cwd: repo, ref: "./src/a.ts", expected: "./src/a.ts" },
      { cwd: repo, ref: "./src/deep/../a.ts", expected: "./src/a.ts" },
      { cwd: repo, ref: path.join(repo, "src", "a.ts"), expected: "./src/a.ts" },
      { cwd: path.join(repo, "src"), ref: "./a.ts", expected: "./src/a.ts" },
      { cwd: path.join(repo, "src", "deep"), ref: "../a.ts", expected: "./src/a.ts" },
      { cwd: repo, ref: "./src/my file.md", expected: "./src/my file.md" },
    ];
    for (const { cwd, ref, expected } of cases) {
      const { displayId } = await createCard(repo, `path ${ref}`);
      const result = await runJson(bundle, ["submit", displayId, "--evidence", ref], { cwd });
      expect(result.evidence, `${ref} from ${path.relative(repo, cwd) || "."}`).toEqual([{ kind: "path", value: expected }]);
    }
  });

  it("路径证据落成 proof：label `file ./x`，url 是 ./x", async () => {
    const { repo } = await repoWithCommit();
    const { id, displayId } = await createCard(repo);
    await runJson(bundle, ["submit", displayId, "--evidence", "./README.md"], { cwd: repo });
    const proof = cardRecord(repo, id).metadata!.proof!;
    expect(proof[0]).toMatchObject({ status: "passed", label: "file ./README.md", url: "./README.md" });
    expect(proof[0].command).toBeUndefined();
    expect(parseEvidenceProof(proof[0])).toEqual({ kind: "path", path: "./README.md" });
  });

  it("路径不存在、在仓库外（绝对路径到别的目录、..、符号链接指向仓库外）、仓库根本身 → INVALID_ARGUMENT", async () => {
    const { repo } = await repoWithCommit();
    const { displayId } = await createCard(repo);
    const elsewhere = makeTempDir("taskfold-outside-");
    fs.writeFileSync(path.join(elsewhere, "secret.txt"), "x\n");
    fs.symlinkSync(path.join(elsewhere, "secret.txt"), path.join(repo, "link-out.txt"));
    fs.mkdirSync(path.join(repo, "sub"));

    const missing = await expectError(["submit", displayId, "--evidence", "./nope.md"], repo, "INVALID_ARGUMENT");
    expect(missing.message).toContain("file not found");
    const secret = path.join(elsewhere, "secret.txt");
    const outside: Array<[string, string]> = [
      [secret, repo],
      [path.relative(repo, secret), repo],
      [path.relative(path.join(repo, "sub"), secret), path.join(repo, "sub")],
      ["./link-out.txt", repo],
      ["./", repo],
      [repo, repo],
    ];
    for (const [ref, cwd] of outside) {
      const error = await expectError(["submit", displayId, "--evidence", ref], cwd, "INVALID_ARGUMENT");
      expect(error.message, ref).toContain("--evidence");
    }
    expect(await statusOf(repo, displayId)).toBe("todo");
  });

  it("URL：http / https 合法（大小写不敏感、原样记录）；缺主体、带空白、不是 http 的 → INVALID_ARGUMENT", async () => {
    const { repo } = await repoWithCommit();
    const { id, displayId } = await createCard(repo);
    const good = ["https://example.com/pr/7", "http://localhost:3000/x?y=1#z", "HTTPS://Example.com/Upper"];
    const result = await runJson(bundle, ["submit", displayId, "--evidence", good[0]!, "--evidence", good[1]!, "--evidence", good[2]!], {
      cwd: repo,
    });
    expect(result.evidence).toEqual(good.map((value) => ({ kind: "url", value })));
    const proof = cardRecord(repo, id).metadata!.proof!;
    expect(proof.map((entry) => entry.label)).toEqual(["link example.com", "link localhost:3000", "link example.com"]);
    expect(proof.map((entry) => entry.url)).toEqual(good);

    const other = await createCard(repo, "other");
    for (const bad of ["https://", "https://example.com/a b", "http://", `https://example.com/${"a".repeat(2000)}`, "ftp://example.com/x", "example.com", "nope"]) {
      const error = await expectError(["submit", other.displayId, "--evidence", bad], repo, "INVALID_ARGUMENT");
      expect(error.message, bad).toContain("--evidence");
    }
    expect(await statusOf(repo, other.displayId)).toBe("todo");
  });

  it("同一条证据重复给只记一次（commit 的不同写法、./x 的不同写法、同一个 URL）", async () => {
    const { repo, head } = await repoWithCommit();
    const { id, displayId } = await createCard(repo);
    const result = await runJson(
      bundle,
      [
        "submit",
        displayId,
        "--evidence", "HEAD",
        "--evidence", head,
        "--evidence", head.slice(0, 7),
        "--evidence", "./README.md",
        "--evidence", "./src/../README.md",
        "--evidence", path.join(repo, "README.md"),
        "--evidence", "https://example.com/a",
        "--evidence", "https://example.com/a",
        "--evidence", "https://example.com/b",
      ],
      { cwd: repo },
    );
    expect(result.evidence).toEqual([
      { kind: "commit", value: head },
      { kind: "path", value: "./README.md" },
      { kind: "url", value: "https://example.com/a" },
      { kind: "url", value: "https://example.com/b" },
    ]);
    expect(cardRecord(repo, id).metadata!.proof).toHaveLength(4);
  });

  it("多条证据里有一条不合法：整体 INVALID_ARGUMENT，合法的那几条也不写，卡不动", async () => {
    const { repo } = await repoWithCommit();
    const { id, displayId } = await createCard(repo);
    await expectError(
      ["submit", displayId, "--evidence", "HEAD", "--evidence", "https://example.com/ok", "--evidence", "./missing.md"],
      repo,
      "INVALID_ARGUMENT",
    );
    const { card } = await runJson(bundle, ["show", displayId], { cwd: repo });
    expect(card).toMatchObject({ status: "todo", revision: 1 });
    expect(cardRecord(repo, id).metadata?.proof).toBeUndefined();
  });

  it("不带 --evidence → INVALID_ARGUMENT；--evidence 给空串 → INVALID_ARGUMENT", async () => {
    const { repo } = await repoWithCommit();
    const { displayId } = await createCard(repo);
    await expectError(["submit", displayId], repo, "INVALID_ARGUMENT");
    await expectError(["submit", displayId, "--summary", "done"], repo, "INVALID_ARGUMENT");
    await expectError(["submit", displayId, "--evidence", ""], repo, "INVALID_ARGUMENT");
    await expectError(["submit", displayId, "--evidence", "   "], repo, "INVALID_ARGUMENT");
    expect(await statusOf(repo, displayId)).toBe("todo");
  });

  it("证据条数上限 10：10 条（去重后）通过，11 条 → REJECTED", async () => {
    const { repo } = await repoWithCommit();
    const urls = (count: number) =>
      Array.from({ length: count }, (_, index) => ["--evidence", `https://example.com/${index}`]).flat();
    const over = await createCard(repo, "over");
    const error = await expectError(["submit", over.displayId, ...urls(11)], repo, "REJECTED");
    expect(error.message).toContain("at most 10");
    expect(await statusOf(repo, over.displayId)).toBe("todo");

    const exact = await createCard(repo, "exact");
    const result = await runJson(bundle, ["submit", exact.displayId, ...urls(10)], { cwd: repo });
    expect(result.evidence).toHaveLength(10);
    // 去重发生在计数之前：12 个参数里 2 个重复 = 10 条
    const dup = await createCard(repo, "dup");
    const deduped = await runJson(bundle, ["submit", dup.displayId, ...urls(10), "--evidence", "https://example.com/0", "--evidence", "https://example.com/1"], {
      cwd: repo,
    });
    expect(deduped.evidence).toHaveLength(10);
  });
});

describe("submit：结果与 core 拒绝", () => {
  it("--json：kind submission，键集合固定；target review；evidence 是 {kind, value}；card 与 show 同形，状态是 review", async () => {
    const { repo, head } = await repoWithCommit();
    const { displayId } = await createCard(repo);
    const result = await runJson(
      bundle,
      ["submit", displayId, "--evidence", "HEAD", "--evidence", "./README.md", "--evidence", "https://example.com/pr/7"],
      { cwd: repo },
    );
    expect(Object.keys(result).toSorted()).toEqual(["card", "evidence", "kind", "schemaVersion", "target"]);
    expect(result).toMatchObject({ schemaVersion: TASKFOLD_CLI_SCHEMA_VERSION, kind: "submission", target: "review" });
    expect(result.evidence).toEqual([
      { kind: "commit", value: head },
      { kind: "path", value: "./README.md" },
      { kind: "url", value: "https://example.com/pr/7" },
    ]);
    for (const entry of result.evidence) expect(Object.keys(entry).toSorted()).toEqual(["kind", "value"]);
    const shown = (await runJson(bundle, ["show", displayId], { cwd: repo })).card;
    expect(Object.keys(result.card).toSorted()).toEqual(Object.keys(shown).toSorted());
    expect(result.card).toMatchObject({ displayId, status: "review", phase: "review", revision: 2 });
    expect(result.card).toEqual(shown);
  });

  it("文本输出：review 项目说明已提交等人批准，证据条数对", async () => {
    const { repo } = await repoWithCommit();
    const { displayId } = await createCard(repo);
    const run = await runCliProcess(bundle, ["submit", displayId, "--evidence", "HEAD", "--evidence", "./README.md"], { cwd: repo });
    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.stdout).toBe(`Submitted ${displayId} for review with 2 piece(s) of evidence; a human approves it on the board.\n`);
  });

  it("按 uuid、uuid 前缀、card-N 都能定位卡", async () => {
    const { repo } = await repoWithCommit();
    for (const pick of [(card: { id: string; displayId: string }) => card.id, (card: { id: string }) => card.id.slice(0, 8), (card: { displayId: string }) => card.displayId]) {
      const card = await createCard(repo);
      const result = await runJson(bundle, ["submit", pick(card as any), "--evidence", "HEAD"], { cwd: repo });
      expect(result.card.id).toBe(card.id);
    }
  });

  it("--summary 记成一条评论；--summary-file - 从 stdin 读；--summary-file 读文件", async () => {
    const { repo } = await repoWithCommit();
    const bySummary = await createCard(repo, "by summary");
    await runJson(bundle, ["submit", bySummary.displayId, "--evidence", "HEAD", "--summary", "Redirect /login to /signin."], { cwd: repo });
    expect(cardRecord(repo, bySummary.id).metadata!.comments!.map((entry) => entry.body)).toEqual(["Redirect /login to /signin."]);

    const byStdin = await createCard(repo, "by stdin");
    await runJson(bundle, ["submit", byStdin.displayId, "--evidence", "HEAD", "--summary-file", "-"], {
      cwd: repo,
      input: "Summary from stdin.\n\nSecond paragraph.\n",
    });
    expect(cardRecord(repo, byStdin.id).metadata!.comments!.map((entry) => entry.body)).toEqual([
      "Summary from stdin.\n\nSecond paragraph.",
    ]);

    const byFile = await createCard(repo, "by file");
    const file = path.join(makeTempDir("taskfold-summary-"), "summary.txt");
    fs.writeFileSync(file, "Summary from a file.\n");
    await runJson(bundle, ["submit", byFile.displayId, "--evidence", "HEAD", "--summary-file", file], { cwd: repo });
    expect(cardRecord(repo, byFile.id).metadata!.comments!.map((entry) => entry.body)).toEqual(["Summary from a file."]);
  });

  it("没给 summary 不产生评论；--summary 与 --summary-file 同时给 → INVALID_ARGUMENT；summary 超过 2000 字 → REJECTED", async () => {
    const { repo } = await repoWithCommit();
    const quiet = await createCard(repo, "quiet");
    await runJson(bundle, ["submit", quiet.displayId, "--evidence", "HEAD"], { cwd: repo });
    expect(cardRecord(repo, quiet.id).metadata!.comments).toBeUndefined();

    const other = await createCard(repo, "other");
    await expectError(["submit", other.displayId, "--evidence", "HEAD", "--summary", "a", "--summary-file", "-"], repo, "INVALID_ARGUMENT", "b");
    await expectError(["submit", other.displayId, "--evidence", "HEAD", "--summary", "x".repeat(2001)], repo, "REJECTED");
    expect(await statusOf(repo, other.displayId)).toBe("todo");
  });

  it("卡不存在 → NOT_FOUND；已完成 / 已取消的卡 → REJECTED；有未答问题的卡 → REJECTED（回答前不能交）", async () => {
    const { repo } = await repoWithCommit();
    await expectError(["submit", "card-999", "--evidence", "HEAD"], repo, "NOT_FOUND");

    const cancelled = await createCard(repo, "cancelled");
    await runJson(bundle, ["update", cancelled.displayId, "--status", "cancelled"], { cwd: repo });
    const error = await expectError(["submit", cancelled.displayId, "--evidence", "HEAD"], repo, "REJECTED");
    expect(error.message).toContain("already done or cancelled");

    const asked = await createCard(repo, "asked");
    await runJson(bundle, ["ask", asked.displayId, "Keep", "the", "old", "route?"], { cwd: repo });
    const blocked = await expectError(["submit", asked.displayId, "--evidence", "HEAD"], repo, "REJECTED");
    expect(blocked.message).toContain("unanswered questions");
    expect(await statusOf(repo, asked.displayId)).toBe("todo");
  });
});

describe("submit：没有 review role 的项目直接完成", () => {
  async function repoWithoutReviewRole(): Promise<{ repo: string; head: string }> {
    const fixture = await repoWithCommit();
    // review 状态还在，只是不再是 review 角色
    await runJson(bundle, ["statuses", "edit", "review", "--role", "none"], { cwd: fixture.repo });
    return fixture;
  }

  it("target done：卡进完成类状态，phase done，文本输出说明没有 review 状态", async () => {
    const { repo, head } = await repoWithoutReviewRole();
    const first = await createCard(repo);
    const result = await runJson(bundle, ["submit", first.displayId, "--evidence", "HEAD", "--summary", "shipped it"], { cwd: repo });
    expect(result).toMatchObject({ kind: "submission", target: "done", evidence: [{ kind: "commit", value: head }] });
    expect(result.card).toMatchObject({ status: "done", phase: "done" });
    expect(cardRecord(repo, first.id).metadata!.comments!.map((entry) => entry.body)).toEqual(["shipped it"]);

    const second = await createCard(repo, "second");
    const text = await runCliProcess(bundle, ["submit", second.displayId, "--evidence", "HEAD"], { cwd: repo });
    expect(text.code).toBe(0);
    expect(text.stdout).toBe(`Completed ${second.displayId} with 1 piece(s) of evidence (this project has no review status).\n`);
  });

  it("完成后再 submit → REJECTED；摘掉 role 后 update --status review 不再被门控（它只是个普通进行中状态）", async () => {
    const { repo } = await repoWithoutReviewRole();
    const first = await createCard(repo);
    await runJson(bundle, ["submit", first.displayId, "--evidence", "HEAD"], { cwd: repo });
    const error = await expectError(["submit", first.displayId, "--evidence", "HEAD"], repo, "REJECTED");
    expect(error.message).toContain("already done or cancelled");

    const second = await createCard(repo, "second");
    expect((await runJson(bundle, ["update", second.displayId, "--status", "review"], { cwd: repo })).card.status).toBe("review");
    // 完成类状态仍然被门控
    await expectError(["update", second.displayId, "--status", "done"], repo, "REJECTED");
  });

  it("review role 搬到自定义状态 qa：submit 进 qa，target review", async () => {
    const { repo } = await repoWithCommit();
    await runJson(bundle, ["statuses", "edit", "review", "--role", "none"], { cwd: repo });
    await runJson(bundle, ["statuses", "add", "qa", "--category", "started", "--role", "review"], { cwd: repo });
    const { displayId } = await createCard(repo);
    const result = await runJson(bundle, ["submit", displayId, "--evidence", "HEAD"], { cwd: repo });
    expect(result).toMatchObject({ target: "review" });
    expect(result.card).toMatchObject({ status: "qa", phase: "review" });
  });
});

describe("submit：在 git worktree 里", () => {
  async function mainWithWorktree(): Promise<{ main: string; worktree: string }> {
    const { repo: main } = await repoWithCommit();
    const worktree = path.join(makeTempDir("taskfold-submit-wt-"), "wt");
    git(main, "worktree", "add", "-q", worktree, "-b", "feature");
    return { main, worktree };
  }

  it("路径证据记成 worktree 根相对的 ./x，写到主 checkout 的 .taskfold，worktree 里不生成副本", async () => {
    const { main, worktree } = await mainWithWorktree();
    const { id, displayId } = await createCard(main);
    fs.mkdirSync(path.join(worktree, "some"), { recursive: true });
    fs.writeFileSync(path.join(worktree, "some", "file"), "from the worktree\n");
    const featureHead = commitFile(worktree, "some/other.txt", "x\n", "work in the worktree");

    // 从 worktree 的子目录里写相对路径：记成 worktree 根相对的 ./some/file
    const result = await runJson(bundle, ["submit", displayId, "--evidence", "./file", "--evidence", "HEAD"], {
      cwd: path.join(worktree, "some"),
    });
    expect(result.evidence).toEqual([
      { kind: "path", value: "./some/file" },
      { kind: "commit", value: featureHead },
    ]);
    expect(fs.existsSync(path.join(worktree, ".taskfold"))).toBe(false);

    const proof = cardRecord(main, id).metadata!.proof!;
    expect(proof.map((entry) => parseEvidenceProof(entry))).toEqual([
      { kind: "path", path: "./some/file" },
      { kind: "commit", sha: featureHead },
    ]);
    expect((await runJson(bundle, ["show", displayId], { cwd: main })).card.status).toBe("review");
  });

  it("worktree 根目录下写 ./some/file 同样记成 ./some/file；只存在于主 checkout 的文件不算 worktree 里的证据", async () => {
    const { main, worktree } = await mainWithWorktree();
    const { displayId } = await createCard(main);
    fs.mkdirSync(path.join(main, "only-main"));
    fs.writeFileSync(path.join(main, "only-main", "x.txt"), "x\n");
    fs.mkdirSync(path.join(worktree, "some"), { recursive: true });
    fs.writeFileSync(path.join(worktree, "some", "file"), "x\n");

    const result = await runJson(bundle, ["submit", displayId, "--evidence", "./some/file"], { cwd: worktree });
    expect(result.evidence).toEqual([{ kind: "path", value: "./some/file" }]);

    const other = await createCard(main, "other");
    await expectError(["submit", other.displayId, "--evidence", "./only-main/x.txt"], worktree, "INVALID_ARGUMENT");
  });

  it("在 worktree 里 submit 的 HEAD 是 worktree 分支的提交，不是主 checkout 的", async () => {
    const { main, worktree } = await mainWithWorktree();
    const { displayId } = await createCard(main);
    const mainHead = git(main, "rev-parse", "HEAD");
    const featureHead = commitFile(worktree, "feature.txt", "x\n", "feature work");
    expect(featureHead).not.toBe(mainHead);
    const result = await runJson(bundle, ["submit", displayId, "--evidence", "HEAD"], { cwd: worktree });
    expect(result.evidence).toEqual([{ kind: "commit", value: featureHead }]);
  });
});
