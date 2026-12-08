// card-90：`taskfold verify`（交付核对）。真实子进程跑构建出来的 CLI bundle，在临时 git 仓库里造出
// 「提交在分支上 / 已合入 main / 被 rebase 掉 / 被 gc 掉」几种局面：
//   - `--json`（kind delivery-check）的形状与各状态；默认只核对完成 / 待验收阶段的卡，`verify <card>` 核对单卡；
//   - 文本输出默认只列 unmerged / missing，`--all` 列全部；
//   - 退出码始终 0；`--base` 指向不存在的 ref → INVALID_ARGUMENT；非 git 目录、找不到主分支只是报告原因。
// 核对算法本身（卡号匹配、窗口、缓存……）在 test/delivery-verify.test.ts。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TASKFOLD_CLI_EXIT_CODES, type TaskfoldCliErrorCode } from "@taskfold/cli/errors.js";
import { TASKFOLD_CLI_SCHEMA_VERSION } from "@taskfold/cli/version.js";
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

const REPORT_KEYS = ["base", "kind", "reason", "repoRoot", "results", "schemaVersion"];
const RESULT_KEYS = ["cardId", "commits", "displayId", "phase", "staleEvidence", "state", "title"];
const COMMIT_KEYS = ["exists", "inBase", "sha", "sources", "subject"];

function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"]) delete env[key];
  return env;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env: gitEnv(),
  }).trim();
}

/** 空提交，返回 40 位 SHA。 */
function commit(repo: string, subject: string): string {
  git(repo, "commit", "-q", "--allow-empty", "-m", subject);
  return git(repo, "rev-parse", "HEAD");
}

/** 已 `init`、HEAD 在 main、有一个初始提交的仓库。 */
async function newRepo(branch = "main"): Promise<{ repo: string; initial: string }> {
  const repo = makeTempGitRepo();
  git(repo, "symbolic-ref", "HEAD", `refs/heads/${branch}`);
  await runJson(bundle, ["init"], { cwd: repo });
  return { repo, initial: commit(repo, "initial") };
}

async function createCard(repo: string, title: string): Promise<string> {
  return (await runJson(bundle, ["create", title], { cwd: repo })).card.displayId;
}

async function submit(repo: string, card: string, ...evidence: string[]): Promise<void> {
  await runJson(bundle, ["submit", card, ...evidence.flatMap((entry) => ["--evidence", entry])], { cwd: repo });
}

function resultOf(report: Record<string, any>, displayId: string): Record<string, any> {
  const result = (report.results as Array<Record<string, any>>).find((entry) => entry.displayId === displayId);
  if (!result) throw new Error(`no result for ${displayId}: ${JSON.stringify(report.results)}`);
  return result;
}

async function expectError(args: readonly string[], cwd: string, code: TaskfoldCliErrorCode): Promise<Record<string, any>> {
  const result = await runCliProcess(bundle, args, { cwd });
  expect(result.code).toBe(TASKFOLD_CLI_EXIT_CODES[code]);
  expect(result.stdout).toBe("");
  const lines = result.stderr.trimEnd().split("\n");
  expect(lines).toHaveLength(1);
  const payload = JSON.parse(lines[0]!) as Record<string, any>;
  expect(payload).toMatchObject({ schemaVersion: TASKFOLD_CLI_SCHEMA_VERSION, kind: "error" });
  expect(payload.error.code).toBe(code);
  return payload.error;
}

describe("taskfold verify --json", () => {
  it("提交在分支上、没合入 main → unmerged；合入 main 后 → merged；形状固定，退出码 0", async () => {
    const { repo, initial } = await newRepo();
    const card = await createCard(repo, "Feature");
    git(repo, "checkout", "-q", "-b", "feat");
    const sha = commit(repo, "add feature");
    await submit(repo, card, "HEAD");

    const before = await runCliProcess(bundle, ["verify", "--json"], { cwd: repo });
    expect(before.code).toBe(0);
    expect(before.stderr).toBe("");
    const unmerged = JSON.parse(before.stdout) as Record<string, any>;
    expect(Object.keys(unmerged).toSorted()).toEqual(REPORT_KEYS);
    expect(unmerged).toMatchObject({
      schemaVersion: TASKFOLD_CLI_SCHEMA_VERSION,
      kind: "delivery-check",
      repoRoot: repo,
      base: { ref: "main", sha: initial },
      reason: null,
    });
    expect(unmerged.results).toHaveLength(1);
    const [first] = unmerged.results as Array<Record<string, any>>;
    expect(Object.keys(first!).toSorted()).toEqual(RESULT_KEYS);
    expect(first).toMatchObject({
      displayId: card,
      title: "Feature",
      phase: "review",
      state: "unmerged",
      staleEvidence: false,
      commits: [{ sha, subject: "add feature", sources: ["evidence"], exists: true, inBase: false }],
    });
    expect(first!.cardId).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(first!.commits[0]).toSorted()).toEqual(COMMIT_KEYS);

    git(repo, "checkout", "-q", "main");
    git(repo, "merge", "-q", "--ff-only", "feat");
    const merged = await runJson(bundle, ["verify"], { cwd: repo });
    expect(merged.base).toEqual({ ref: "main", sha });
    expect(resultOf(merged, card)).toMatchObject({
      state: "merged",
      staleEvidence: false,
      commits: [{ sha, sources: ["evidence"], exists: true, inBase: true }],
    });
  });

  it("默认只核对完成 / 待验收阶段的卡；verify <card> 核对指定的单张卡（不论阶段）", async () => {
    const { repo } = await newRepo();
    const reviewed = await createCard(repo, "In review");
    const todo = await createCard(repo, "Still todo");
    const running = await createCard(repo, "In progress");
    await runJson(bundle, ["update", running, "--status", "running"], { cwd: repo });
    await submit(repo, reviewed, "HEAD");

    const all = await runJson(bundle, ["verify"], { cwd: repo });
    expect(all.results.map((entry: Record<string, any>) => entry.displayId)).toEqual([reviewed]);

    const single = await runJson(bundle, ["verify", reviewed], { cwd: repo });
    expect(single.results).toHaveLength(1);
    expect(single.results[0]).toMatchObject({ displayId: reviewed, state: "merged" });

    const todoOnly = await runJson(bundle, ["verify", todo], { cwd: repo });
    expect(todoOnly.results).toHaveLength(1);
    expect(todoOnly.results[0]).toMatchObject({ displayId: todo, phase: "todo", state: "none", commits: [] });

    const byUuid = await runJson(bundle, ["verify", single.results[0].cardId], { cwd: repo });
    expect(byUuid.results[0].displayId).toBe(reviewed);
    await expectError(["verify", "card-999"], repo, "NOT_FOUND");
  });

  it("标题里写了 card-N 的提交也算：没有 commit 证据（只交了 URL）的卡，提交在 main → merged，来源 message", async () => {
    const { repo } = await newRepo();
    const card = await createCard(repo, "Linked by subject");
    const sha = commit(repo, `${card}: implemented`);
    await submit(repo, card, "https://example.com/pr/1");
    const report = await runJson(bundle, ["verify"], { cwd: repo });
    expect(resultOf(report, card)).toMatchObject({
      state: "merged",
      staleEvidence: false,
      commits: [{ sha, subject: `${card}: implemented`, sources: ["message"], exists: true, inBase: true }],
    });
  });

  it("没有关联提交 → none；人在看板上直接标了完成、从没提交过的卡也是 none（阶段 done）", async () => {
    const { repo } = await newRepo();
    const card = await createCard(repo, "No commits");
    await submit(repo, card, "https://example.com/pr/1");
    const manual = await createCard(repo, "Marked done by hand");
    const manualId = (await runJson(bundle, ["show", manual], { cwd: repo })).card.id;
    const file = cardFilePath(repo, manualId);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^status: .*$/m, "status: done"));

    const report = await runJson(bundle, ["verify"], { cwd: repo });
    expect(resultOf(report, card)).toMatchObject({ phase: "review", state: "none", commits: [] });
    expect(resultOf(report, manual)).toMatchObject({ phase: "done", state: "none", commits: [] });
  });

  it("rebase / squash：证据提交在旁支，main 上另有标题带卡号的提交 → merged，staleEvidence true", async () => {
    const { repo } = await newRepo();
    const card = await createCard(repo, "Squashed");
    git(repo, "checkout", "-q", "-b", "feat");
    const original = commit(repo, "wip");
    await submit(repo, card, "HEAD");
    git(repo, "checkout", "-q", "main");
    const squashed = commit(repo, `${card}: squashed`);
    const result = resultOf(await runJson(bundle, ["verify"], { cwd: repo }), card);
    expect(result).toMatchObject({ state: "merged", staleEvidence: true });
    expect(result.commits.map((entry: Record<string, any>) => [entry.sha, entry.inBase, entry.sources]).toSorted()).toEqual(
      [
        [original, false, ["evidence"]],
        [squashed, true, ["message"]],
      ].toSorted(),
    );
  });

  it("证据提交被 gc 掉 → missing（exists false、inBase null）", async () => {
    const { repo } = await newRepo();
    const card = await createCard(repo, "Lost commit");
    git(repo, "checkout", "-q", "-b", "feat");
    const sha = commit(repo, "will be lost");
    await submit(repo, card, "HEAD");
    git(repo, "checkout", "-q", "main");
    git(repo, "branch", "-q", "-D", "feat");
    git(repo, "reflog", "expire", "--expire=now", "--all");
    git(repo, "gc", "-q", "--prune=now");
    expect(() => git(repo, "cat-file", "-e", sha)).toThrow();

    const result = resultOf(await runJson(bundle, ["verify"], { cwd: repo }), card);
    expect(result).toMatchObject({
      state: "missing",
      commits: [{ sha, subject: "", sources: ["evidence"], exists: false, inBase: null }],
    });
  });

  it("origin/HEAD 优先：base 是 origin/<分支>；--base 覆盖它", async () => {
    const { repo, initial } = await newRepo();
    const card = await createCard(repo, "Remote base");
    const sha = commit(repo, "on main only locally");
    await submit(repo, card, "HEAD");
    git(repo, "update-ref", "refs/remotes/origin/main", initial);
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");

    const viaOrigin = await runJson(bundle, ["verify"], { cwd: repo });
    expect(viaOrigin.base).toEqual({ ref: "origin/main", sha: initial });
    expect(resultOf(viaOrigin, card).state).toBe("unmerged");

    const viaMain = await runJson(bundle, ["verify", "--base", "main"], { cwd: repo });
    expect(viaMain.base).toEqual({ ref: "main", sha });
    expect(resultOf(viaMain, card).state).toBe("merged");
  });

  it("已批准完成（status: resolved, phase: done）且带提交证据的卡同样被核对", async () => {
    const { repo } = await newRepo();
    const card = await createCard(repo, "Completed directly");
    git(repo, "checkout", "-q", "-b", "feat");
    const sha = commit(repo, "direct completion");
    await submit(repo, card, "HEAD");
    // 模拟人工在看板上批准完成（移入 resolved）
    const cardUuid = (await runJson(bundle, ["show", card], { cwd: repo })).card.id as string;
    const { createTaskfoldFileStores } = await import("@taskfold/core/file-store.js");
    const { TaskfoldProjectStore } = await import("@taskfold/core/store-projects.js");
    const stores = createTaskfoldFileStores({ dataDir: path.join(repo, ".taskfold") });
    try {
      await new TaskfoldProjectStore(stores.cards, stores).move(cardUuid, "resolved", undefined);
    } finally {
      stores.close();
    }
    git(repo, "checkout", "-q", "main");
    const result = resultOf(await runJson(bundle, ["verify"], { cwd: repo }), card);
    expect(result).toMatchObject({ phase: "done", state: "unmerged", commits: [{ sha, inBase: false }] });
  });
});

describe("taskfold verify：文本输出", () => {
  async function scenario() {
    const { repo, initial } = await newRepo();
    const unmerged = await createCard(repo, "Feature");
    const merged = await createCard(repo, "Shipped");
    const none = await createCard(repo, "No trace");
    git(repo, "checkout", "-q", "-b", "feat");
    const featSha = commit(repo, "add feature");
    await submit(repo, unmerged, "HEAD");
    git(repo, "checkout", "-q", "main");
    commit(repo, `${merged}: shipped`);
    await submit(repo, merged, "https://example.com/pr/2");
    await submit(repo, none, "https://example.com/pr/3");
    const mainSha = git(repo, "rev-parse", "HEAD");
    return { repo, initial, unmerged, merged, none, featSha, mainSha };
  }

  it("默认只列 unmerged / missing：表头统计、unmerged 那一行带提交与主分支名，merged 与 none 不逐行列出，末尾提示怎么关联", async () => {
    const { repo, unmerged, merged, none, featSha, mainSha } = await scenario();
    const run = await runCliProcess(bundle, ["verify"], { cwd: repo });
    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");
    const lines = run.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe(
      `Delivery check against main (${mainSha.slice(0, 7)}): 3 card(s) checked, 1 need attention, 1 without linked commits.`,
    );
    expect(run.stdout).toMatch(new RegExp(`^ {2}${unmerged} {2}unmerged {2}Feature {2}-- ${featSha.slice(0, 7)} "add feature" is not on main$`, "m"));
    expect(run.stdout).not.toContain(`  ${merged} `);
    expect(run.stdout).not.toContain(`  ${none} `);
    expect(lines.at(-1)).toBe("Put the card in commit subjects (card-12: ...) or submit with --evidence; --all lists every card.");
    expect(lines).toHaveLength(3);
    expect(run.stdout).not.toContain("\u001b[");
  });

  it("--all 列出全部（merged 带「N commit(s) on main」，none 说明没有提交提到它），不再给末尾提示", async () => {
    const { repo, unmerged, merged, none } = await scenario();
    const run = await runCliProcess(bundle, ["verify", "--all"], { cwd: repo });
    expect(run.code).toBe(0);
    expect(run.stdout).toMatch(new RegExp(`^ {2}${unmerged} {2}unmerged `, "m"));
    expect(run.stdout).toMatch(new RegExp(`^ {2}${merged} {2}merged {4}Shipped {2}-- 1 commit\\(s\\) on main$`, "m"));
    expect(run.stdout).toMatch(new RegExp(`^ {2}${none} {2}none {6}No trace {2}-- no commit mentions this card$`, "m"));
    expect(run.stdout).not.toContain("--all lists every card");
  });

  it("missing 与 rewritten：missing 在默认输出里列出（点名丢失的证据提交），squash 过的 merged 卡在 --all 里标注", async () => {
    const { repo } = await newRepo();
    const lost = await createCard(repo, "Lost");
    const squashed = await createCard(repo, "Squashed");
    git(repo, "checkout", "-q", "-b", "gone");
    const lostSha = commit(repo, "will be lost");
    await submit(repo, lost, "HEAD");
    git(repo, "checkout", "-q", "-b", "feat", "main");
    commit(repo, "wip");
    await submit(repo, squashed, "HEAD");
    git(repo, "checkout", "-q", "main");
    commit(repo, `${squashed}: squashed`);
    git(repo, "branch", "-q", "-D", "gone");
    git(repo, "reflog", "expire", "--expire=now", "--all");
    git(repo, "gc", "-q", "--prune=now");

    const byDefault = await runCliProcess(bundle, ["verify"], { cwd: repo });
    expect(byDefault.code).toBe(0);
    expect(byDefault.stdout).toContain("2 card(s) checked, 1 need attention.");
    expect(byDefault.stdout).toMatch(new RegExp(`^ {2}${lost} {2}missing {3}Lost {2}-- evidence commit ${lostSha.slice(0, 7)} no longer exists$`, "m"));
    expect(byDefault.stdout).not.toContain(`  ${squashed} `);

    const all = await runCliProcess(bundle, ["verify", "--all"], { cwd: repo });
    expect(all.stdout).toMatch(new RegExp(`^ {2}${squashed} {2}merged {4}Squashed {2}-- 1 commit\\(s\\) on main \\(evidence commit was rewritten\\)$`, "m"));
  });

  it("没有需要核对的卡：表头统计 0，没有逐行输出", async () => {
    const { repo, initial } = await newRepo();
    await createCard(repo, "Only a todo");
    const run = await runCliProcess(bundle, ["verify"], { cwd: repo });
    expect(run.code).toBe(0);
    expect(run.stdout).toBe(`Delivery check against main (${initial.slice(0, 7)}): 0 card(s) checked, 0 need attention.\n`);
  });
});

describe("taskfold verify：--base、非仓库与没有主分支", () => {
  it("--base 指向不存在的 ref → INVALID_ARGUMENT（stdout 为空，message 点名这个 ref），文本与 --json 一样", async () => {
    const { repo } = await newRepo();
    const card = await createCard(repo, "Anything");
    await submit(repo, card, "HEAD");
    const error = await expectError(["verify", "--base", "nope"], repo, "INVALID_ARGUMENT");
    expect(error.message).toContain("nope");
    await expectError(["verify", "--base", "nope", "--json"], repo, "INVALID_ARGUMENT");
    await expectError(["verify", card, "--base", "origin/missing"], repo, "INVALID_ARGUMENT");
  });

  it("--base <ref> 改变「算作已交付」的分支：证据在 feat 上时，base=main 是 unmerged、base=feat 是 merged", async () => {
    const { repo, initial } = await newRepo();
    const card = await createCard(repo, "Against another base");
    git(repo, "checkout", "-q", "-b", "feat");
    const sha = commit(repo, "feature work");
    await submit(repo, card, "HEAD");
    git(repo, "checkout", "-q", "main");

    const againstMain = await runJson(bundle, ["verify", "--base", "main"], { cwd: repo });
    expect(againstMain.base).toEqual({ ref: "main", sha: initial });
    expect(resultOf(againstMain, card).state).toBe("unmerged");
    const againstFeat = await runJson(bundle, ["verify", "--base", "feat"], { cwd: repo });
    expect(againstFeat.base).toEqual({ ref: "feat", sha });
    expect(resultOf(againstFeat, card).state).toBe("merged");
  });

  it("找不到主分支（只有 trunk）：退出码 0，reason no-base、base null、每张卡 unknown；文本提示传 --base；--base trunk 就能核对", async () => {
    const { repo } = await newRepo("trunk");
    const card = await createCard(repo, "On trunk");
    await submit(repo, card, "HEAD");

    const json = await runCliProcess(bundle, ["verify", "--json"], { cwd: repo });
    expect(json.code).toBe(0);
    const report = JSON.parse(json.stdout) as Record<string, any>;
    expect(report).toMatchObject({ kind: "delivery-check", repoRoot: repo, base: null, reason: "no-base" });
    expect(resultOf(report, card)).toMatchObject({ state: "unknown", staleEvidence: false, commits: [] });

    const text = await runCliProcess(bundle, ["verify"], { cwd: repo });
    expect(text.code).toBe(0);
    expect(text.stdout).toBe("No main branch found (origin/HEAD, main or master); pass --base <ref>.\n");

    expect(resultOf(await runJson(bundle, ["verify", "--base", "trunk"], { cwd: repo }), card).state).toBe("merged");
  });

  it("不在 git 仓库里：退出码 0，reason not-a-repository、repoRoot 与 base 为 null、卡 unknown；文本说明没有可核对的", async () => {
    const dir = makeTempDir("taskfold-verify-nogit-");
    await runJson(bundle, ["init"], { cwd: dir });
    const card = await createCard(dir, "Outside git");
    await submit(dir, card, "https://example.com/pr/1");

    const json = await runCliProcess(bundle, ["verify", "--json"], { cwd: dir });
    expect(json.code).toBe(0);
    const report = JSON.parse(json.stdout) as Record<string, any>;
    expect(report).toMatchObject({ kind: "delivery-check", repoRoot: null, base: null, reason: "not-a-repository" });
    expect(resultOf(report, card)).toMatchObject({ phase: "review", state: "unknown", commits: [] });

    const text = await runCliProcess(bundle, ["verify"], { cwd: dir });
    expect(text.code).toBe(0);
    expect(text.stdout).toBe("Not a git repository: nothing to check.\n");
  });

  it("只读：核对前后卡片文件一个字节都不变", async () => {
    const { repo } = await newRepo();
    const card = await createCard(repo, "Read only");
    await submit(repo, card, "HEAD");
    const snapshot = () =>
      Object.fromEntries(
        fs
          .readdirSync(path.join(repo, ".taskfold", "cards"), { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => {
            const file = path.join(entry.parentPath, entry.name);
            return [path.relative(repo, file), fs.readFileSync(file, "utf8")];
          }),
      );
    const before = snapshot();
    await runJson(bundle, ["verify"], { cwd: repo });
    await runCliProcess(bundle, ["verify", "--all"], { cwd: repo });
    expect(snapshot()).toEqual(before);
  });
});
