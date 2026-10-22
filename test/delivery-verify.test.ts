// card-90：交付核对（packages/core/src/delivery-verify.ts）。在真实的临时 git 仓库里跑，卡片用内存构造的
// TaskfoldCard 对象（核对只读 id / displayId / createdAt / revision / status / metadata.proof）。
//   - 主分支识别：--base > origin/HEAD > main > master；都没有 → no-base，非 git 目录 → not-a-repository；
//   - 提交与卡的关联：只认提交标题里的 `card-N`（大小写不敏感、不误中更长的数字）或完整 uuid，正文里的不算；
//   - 五种状态 merged / unmerged / missing / none / unknown，rebase / squash 后证据提交不在主分支 → staleEvidence；
//   - git 调用次数不随卡数增长；GIT_DIR 等环境变量不影响结果；宿主进程里的缓存。
// CLI 的 `taskfold verify`（输出形状、退出码、--base 报错）在 test/cli-verify.test.ts。
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskfoldCard, TaskfoldProof, TaskfoldStatusDefinition } from "@taskfold/core/contract/index.js";
import {
  createTaskfoldDeliveryCache,
  defaultTaskfoldGitRunner,
  deliveryTargetCards,
  matchCardReferences,
  resolveDeliveryBase,
  verifyTaskfoldDelivery,
  type TaskfoldDeliveryReport,
  type TaskfoldDeliveryResult,
  type TaskfoldGitRunner,
} from "@taskfold/core/delivery-verify.js";
import { resolveStatusRegistry } from "@taskfold/core/status-registry.js";

vi.setConfig({ testTimeout: 30_000 });

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

// --- 夹具 -------------------------------------------------------------------------------------

function tempDir(prefix = "taskfold-delivery-"): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  roots.push(dir);
  return dir;
}

/** 不带 GIT_DIR 等变量（在 git hook 里跑测试时它们会让 git 无视 cwd），不读全局配置里的签名设置。 */
function gitEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env = { ...process.env, ...extra };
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

/** 新仓库，HEAD 指向 `branch`（还没有提交）。 */
function newRepo(branch = "main"): string {
  const repo = tempDir();
  git(repo, "init", "-q", "-b", branch);
  return repo;
}

/** 一个空提交；返回它的 40 位 SHA。`date` 同时作为作者与提交时间。 */
function commit(repo: string, subject: string, options: { body?: string; date?: string } = {}): string {
  const args = ["commit", "-q", "--allow-empty", "-m", subject, ...(options.body ? ["-m", options.body] : [])];
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd: repo,
    stdio: "pipe",
    env: gitEnv(options.date ? { GIT_AUTHOR_DATE: options.date, GIT_COMMITTER_DATE: options.date } : {}),
  });
  return git(repo, "rev-parse", "HEAD");
}

/** main 上有一个初始提交的仓库。 */
function repoWithMain(): { repo: string; initial: string } {
  const repo = newRepo("main");
  return { repo, initial: commit(repo, "initial") };
}

function uuidFor(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function commitProof(sha: string): TaskfoldProof {
  return { id: randomUUID(), status: "passed", createdAt: Date.now(), label: `commit ${sha.slice(0, 7)}`, command: `git show ${sha}` };
}

function makeCard(n: number, overrides: Partial<TaskfoldCard> & { evidence?: string[] } = {}): TaskfoldCard {
  const { evidence, ...rest } = overrides;
  const now = Date.now();
  return {
    id: uuidFor(n),
    displayId: `card-${n}`,
    title: `Card ${n}`,
    status: "done",
    priority: "normal",
    labels: [],
    position: n * 1000,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    ...(evidence ? { metadata: { proof: evidence.map(commitProof) } } : {}),
    ...rest,
  };
}

function resultFor(report: TaskfoldDeliveryReport, card: TaskfoldCard): TaskfoldDeliveryResult {
  const result = report.results.find((entry) => entry.cardId === card.id);
  if (!result) throw new Error(`no result for ${card.displayId}`);
  return result;
}

const subjectsOf = (result: TaskfoldDeliveryResult) => result.commits.map((entry) => entry.subject).toSorted();

// --- 主分支识别 --------------------------------------------------------------------------------

describe("resolveDeliveryBase：--base > origin/HEAD > main > master", () => {
  it("只有 main → main；只有 master → master；两个都有 → main", async () => {
    const onlyMain = repoWithMain();
    expect(await resolveDeliveryBase(onlyMain.repo)).toEqual({ ref: "main", sha: onlyMain.initial });

    const onlyMaster = newRepo("master");
    const masterSha = commit(onlyMaster, "initial");
    expect(await resolveDeliveryBase(onlyMaster)).toEqual({ ref: "master", sha: masterSha });

    const both = newRepo("master");
    commit(both, "initial");
    git(both, "branch", "main");
    commit(both, "master moves on");
    expect((await resolveDeliveryBase(both))?.ref).toBe("main");
  });

  it("当前检出的是别的分支也不影响：认的是 main，不是 HEAD", async () => {
    const { repo, initial } = repoWithMain();
    git(repo, "checkout", "-q", "-b", "feature");
    commit(repo, "feature work");
    expect(await resolveDeliveryBase(repo)).toEqual({ ref: "main", sha: initial });
  });

  it("origin/HEAD 指向的分支优先于 main（报告里的 ref 是 origin/<分支>）", async () => {
    const { repo } = repoWithMain();
    git(repo, "checkout", "-q", "-b", "release");
    const releaseSha = commit(repo, "release work");
    git(repo, "checkout", "-q", "main");
    git(repo, "update-ref", "refs/remotes/origin/release", releaseSha);
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release");
    expect(await resolveDeliveryBase(repo)).toEqual({ ref: "origin/release", sha: releaseSha });
  });

  it("origin/HEAD 指向 origin/main（常见情形）→ origin/main，即使本地 main 落后", async () => {
    const { repo, initial } = repoWithMain();
    const ahead = commit(repo, "ahead of local main");
    git(repo, "update-ref", "refs/remotes/origin/main", ahead);
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    git(repo, "reset", "-q", "--hard", initial);
    expect(await resolveDeliveryBase(repo)).toEqual({ ref: "origin/main", sha: ahead });
  });

  it("origin/HEAD 悬空（指向不存在的分支）→ 退回 main", async () => {
    const { repo, initial } = repoWithMain();
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/gone");
    expect(await resolveDeliveryBase(repo)).toEqual({ ref: "main", sha: initial });
  });

  it("requested 优先于 origin/HEAD 与 main；refs/heads/ 前缀去掉；不存在 → undefined，不回退", async () => {
    const { repo, initial } = repoWithMain();
    git(repo, "checkout", "-q", "-b", "release");
    const releaseSha = commit(repo, "release work");
    git(repo, "checkout", "-q", "main");
    git(repo, "update-ref", "refs/remotes/origin/main", initial);
    git(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");

    expect(await resolveDeliveryBase(repo, "release")).toEqual({ ref: "release", sha: releaseSha });
    expect(await resolveDeliveryBase(repo, "refs/heads/release")).toEqual({ ref: "release", sha: releaseSha });
    expect(await resolveDeliveryBase(repo, "origin/main")).toEqual({ ref: "origin/main", sha: initial });
    expect(await resolveDeliveryBase(repo, "nope")).toBeUndefined();
  });

  it("没有 main / master / origin/HEAD（比如只有 trunk），或者仓库还没有任何提交 → undefined", async () => {
    const trunk = newRepo("trunk");
    commit(trunk, "initial");
    expect(await resolveDeliveryBase(trunk)).toBeUndefined();
    expect(await resolveDeliveryBase(trunk, "trunk")).toMatchObject({ ref: "trunk" });

    expect(await resolveDeliveryBase(newRepo("main"))).toBeUndefined();
  });
});

describe("verifyTaskfoldDelivery：不是仓库 / 找不到主分支", () => {
  it("非 git 目录 → not-a-repository，repoRoot 与 base 为 null，每张卡 unknown", async () => {
    const dir = tempDir("taskfold-not-a-repo-");
    const cards = [makeCard(1), makeCard(2)];
    const report = await verifyTaskfoldDelivery({ repoRoot: dir, cards, now: 1234 });
    expect(report).toEqual({
      repoRoot: null,
      base: null,
      reason: "not-a-repository",
      results: cards.map((card) => ({ cardId: card.id, state: "unknown", staleEvidence: false, commits: [] })),
      computedAt: 1234,
    });
  });

  it("没有主分支（只有 trunk）→ no-base，repoRoot 有值、base 为 null，每张卡 unknown；--base 指向 trunk 就能核对", async () => {
    const repo = newRepo("trunk");
    const sha = commit(repo, "card-1: work");
    const card = makeCard(1);
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] });
    expect(report).toMatchObject({ repoRoot: repo, base: null, reason: "no-base" });
    expect(report.results).toEqual([{ cardId: card.id, state: "unknown", staleEvidence: false, commits: [] }]);

    const withBase = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card], base: "trunk" });
    expect(withBase.reason).toBeUndefined();
    expect(withBase.base).toEqual({ ref: "trunk", sha });
    expect(resultFor(withBase, card).state).toBe("merged");
  });

  it("--base 指向不存在的 ref：no-base（即使 main 存在也不回退）", async () => {
    const { repo } = repoWithMain();
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [makeCard(1)], base: "nope" });
    expect(report).toMatchObject({ base: null, reason: "no-base" });
    expect(report.results[0]!.state).toBe("unknown");
  });

  it("空仓库（还没有提交）→ no-base", async () => {
    const report = await verifyTaskfoldDelivery({ repoRoot: newRepo("main"), cards: [makeCard(1)] });
    expect(report).toMatchObject({ base: null, reason: "no-base" });
  });

  it("repoRoot 传子目录：报告里的 repoRoot 是仓库顶层；没有卡 → results 为空但 base 已解析", async () => {
    const { repo, initial } = repoWithMain();
    fs.mkdirSync(path.join(repo, "sub", "deep"), { recursive: true });
    const report = await verifyTaskfoldDelivery({ repoRoot: path.join(repo, "sub", "deep"), cards: [] });
    expect(report).toMatchObject({ repoRoot: repo, base: { ref: "main", sha: initial }, results: [] });
    expect(report.reason).toBeUndefined();
  });

  it("computedAt 取传入的 now，缺省是当前时间", async () => {
    const { repo } = repoWithMain();
    expect((await verifyTaskfoldDelivery({ repoRoot: repo, cards: [], now: 42 })).computedAt).toBe(42);
    const before = Date.now();
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [] });
    expect(report.computedAt).toBeGreaterThanOrEqual(before);
  });
});

// --- 卡号匹配 -----------------------------------------------------------------------------------

describe("matchCardReferences：标题里的卡号", () => {
  const index = {
    byDisplayId: new Map([
      ["card-1", "id-1"],
      ["card-3", "id-3"],
      ["card-30", "id-30"],
      ["card-12", "id-12"],
    ]),
    byUuid: new Set([uuidFor(7), uuidFor(8)]),
  };

  it("`card-3: x` 关联 card-3，不关联 card-30；`card-30` 只关联 card-30；`card-1` 不误中 card-12", () => {
    expect(matchCardReferences("card-3: add login", index)).toEqual(["id-3"]);
    expect(matchCardReferences("card-30: add login", index)).toEqual(["id-30"]);
    expect(matchCardReferences("card-1: x", index)).toEqual(["id-1"]);
    expect(matchCardReferences("card-12: x", index)).toEqual(["id-12"]);
    expect(matchCardReferences("card-123: x", index)).toEqual([]);
  });

  it("大小写不敏感：CARD-3、Card-3", () => {
    expect(matchCardReferences("CARD-3 shouts", index)).toEqual(["id-3"]);
    expect(matchCardReferences("Card-3: x", index)).toEqual(["id-3"]);
  });

  it("括号、方括号、斜杠、空格、冒号旁边的卡号都认；字母 / 数字 / 下划线 / 连字符紧挨在前面不认", () => {
    for (const subject of ["feat(card-3): x", "[card-3] x", "fix/card-3 x", "Merge branch 'feature/card-3'", "x (card-3)", "see card-3."]) {
      expect(matchCardReferences(subject, index), subject).toEqual(["id-3"]);
    }
    for (const subject of ["subcard-3: x", "my_card-3", "feat-card-3", "1card-3"]) {
      expect(matchCardReferences(subject, index), subject).toEqual([]);
    }
  });

  it("一条标题提到多张卡都关联，同一张卡重复提到只算一次；不在索引里的卡号忽略", () => {
    expect(matchCardReferences("card-1, card-3 and card-1 again, card-999", index).toSorted()).toEqual(["id-1", "id-3"]);
    expect(matchCardReferences("card-999", index)).toEqual([]);
    expect(matchCardReferences("card-: nothing", index)).toEqual([]);
  });

  it("完整 uuid 关联（大小写不敏感）；8 位前缀、不在索引里的 uuid 不关联", () => {
    expect(matchCardReferences(`fix ${uuidFor(7)}: x`, index)).toEqual([uuidFor(7)]);
    expect(matchCardReferences(`fix ${uuidFor(7).toUpperCase()}: x`, index)).toEqual([uuidFor(7)]);
    expect(matchCardReferences(`fix ${uuidFor(7).slice(0, 8)}: x`, index)).toEqual([]);
    expect(matchCardReferences(`fix ${uuidFor(9)}: x`, index)).toEqual([]);
    expect(matchCardReferences(`${uuidFor(7)} ${uuidFor(8)} card-3`, index).toSorted()).toEqual(["id-3", uuidFor(7), uuidFor(8)].toSorted());
  });
});

describe("verifyTaskfoldDelivery：只认提交标题里的卡号", () => {
  it("`card-3: x` 关联 card-3 不关联 card-30；`CARD-3` 也关联；子串（subcard-3）不关联；card-3 与 card-4 同标题都关联", async () => {
    const { repo } = repoWithMain();
    const card3 = makeCard(3);
    const card30 = makeCard(30);
    const card4 = makeCard(4);
    commit(repo, "card-3: add login");
    commit(repo, "CARD-3 shouts");
    commit(repo, "feat(card-3): scoped");
    commit(repo, "card-30: something else");
    commit(repo, "subcard-3: not it");
    commit(repo, "card-31: neither");
    commit(repo, "card-3 and card-4: shared");

    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card3, card30, card4] });
    expect(subjectsOf(resultFor(report, card3))).toEqual(
      ["CARD-3 shouts", "card-3 and card-4: shared", "card-3: add login", "feat(card-3): scoped"].toSorted(),
    );
    expect(subjectsOf(resultFor(report, card30))).toEqual(["card-30: something else"]);
    expect(subjectsOf(resultFor(report, card4))).toEqual(["card-3 and card-4: shared"]);
    for (const result of report.results) {
      for (const entry of result.commits) expect(entry.sources).toEqual(["message"]);
    }
  });

  it("提交正文里的卡号不算（对账、批量整理的提交不代表交付了这些卡）", async () => {
    const { repo } = repoWithMain();
    const card = makeCard(3);
    commit(repo, "chore: board reconciliation", { body: "Touches card-3, card-4 and card-30.\n\ncard-3: done" });
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] });
    expect(resultFor(report, card)).toMatchObject({ state: "none", commits: [] });
  });

  it("完整 uuid 写在标题里关联（含大写），8 位前缀不关联；没有 displayId 的卡只能靠 uuid", async () => {
    const { repo } = repoWithMain();
    const byUuid = makeCard(5);
    const byPrefix = makeCard(6);
    const noDisplayId = makeCard(7, { displayId: undefined });
    commit(repo, `fix ${byUuid.id.toUpperCase()}: by uuid`);
    commit(repo, `fix ${byPrefix.id.slice(0, 8)}: only a prefix`);
    commit(repo, "card-7: its display id is unknown to the card");
    commit(repo, `card-7 and ${noDisplayId.id}`);
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [byUuid, byPrefix, noDisplayId] });
    expect(subjectsOf(resultFor(report, byUuid))).toEqual([`fix ${byUuid.id.toUpperCase()}: by uuid`]);
    expect(resultFor(report, byPrefix).state).toBe("none");
    expect(subjectsOf(resultFor(report, noDisplayId))).toEqual([`card-7 and ${noDisplayId.id}`]);
  });

  it("提交在别的本地分支或 remote-tracking 分支上也找得到（关联不限于 main）", async () => {
    const { repo } = repoWithMain();
    git(repo, "checkout", "-q", "-b", "feature");
    const onBranch = commit(repo, "card-1: on a local branch");
    git(repo, "checkout", "-q", "-b", "scratch", "main");
    const onRemote = commit(repo, "card-2: only on a remote-tracking ref");
    git(repo, "update-ref", "refs/remotes/origin/wip", onRemote);
    git(repo, "checkout", "-q", "main");
    git(repo, "branch", "-q", "-D", "scratch");
    const card1 = makeCard(1);
    const card2 = makeCard(2);
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card1, card2] });
    expect(resultFor(report, card1)).toMatchObject({ state: "unmerged", commits: [{ sha: onBranch, inBase: false, exists: true }] });
    expect(resultFor(report, card2)).toMatchObject({ state: "unmerged", commits: [{ sha: onRemote, inBase: false, exists: true }] });
  });
});

// --- 交付状态 -----------------------------------------------------------------------------------

describe("verifyTaskfoldDelivery：五种状态", () => {
  it("merged：证据提交在主分支上（提交信息里没写卡号也行），commits 带 sha / subject / sources / exists / inBase", async () => {
    const { repo } = repoWithMain();
    const sha = commit(repo, "add the login redirect");
    const card = makeCard(1, { evidence: [sha] });
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] });
    expect(resultFor(report, card)).toEqual({
      cardId: card.id,
      state: "merged",
      staleEvidence: false,
      commits: [{ sha, subject: "add the login redirect", sources: ["evidence"], exists: true, inBase: true }],
    });
  });

  it("证据提交标题里同时写了卡号：同一条提交 sources 是 [evidence, message]", async () => {
    const { repo } = repoWithMain();
    const sha = commit(repo, "card-1: add the login redirect");
    const card = makeCard(1, { evidence: [sha] });
    const result = resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] }), card);
    expect(result.commits).toEqual([
      { sha, subject: "card-1: add the login redirect", sources: ["evidence", "message"], exists: true, inBase: true },
    ]);
  });

  it("merged：feature 分支 --no-ff 合入 main 后，分支上的证据提交算在主分支里", async () => {
    const { repo } = repoWithMain();
    git(repo, "checkout", "-q", "-b", "feature");
    const sha = commit(repo, "feature work");
    git(repo, "checkout", "-q", "main");
    const card = makeCard(1, { evidence: [sha] });
    expect(resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] }), card).state).toBe("unmerged");

    git(repo, "merge", "-q", "--no-ff", "-m", "Merge feature", "feature");
    const merged = resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] }), card);
    expect(merged).toMatchObject({ state: "merged", staleEvidence: false, commits: [{ sha, inBase: true }] });
  });

  it("unmerged：证据提交只在未合并的分支上", async () => {
    const { repo } = repoWithMain();
    git(repo, "checkout", "-q", "-b", "feature");
    const sha = commit(repo, "feature work");
    git(repo, "checkout", "-q", "main");
    const card = makeCard(1, { evidence: [sha] });
    const result = resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] }), card);
    expect(result).toMatchObject({ state: "unmerged", staleEvidence: false });
    expect(result.commits).toEqual([{ sha, subject: "feature work", sources: ["evidence"], exists: true, inBase: false }]);
  });

  it("unmerged：只有标题里写了卡号的提交、且不在主分支（没有证据）", async () => {
    const { repo } = repoWithMain();
    git(repo, "checkout", "-q", "-b", "feature");
    const sha = commit(repo, "card-1: wip");
    git(repo, "checkout", "-q", "main");
    const card = makeCard(1);
    const result = resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] }), card);
    expect(result).toMatchObject({ state: "unmerged", commits: [{ sha, sources: ["message"], inBase: false }] });
  });

  it("missing：证据里的提交在仓库里不存在，exists=false、inBase=null、subject 为空", async () => {
    const { repo } = repoWithMain();
    const gone = "1".repeat(40);
    const card = makeCard(1, { evidence: [gone] });
    const result = resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] }), card);
    expect(result).toEqual({
      cardId: card.id,
      state: "missing",
      staleEvidence: false,
      commits: [{ sha: gone, subject: "", sources: ["evidence"], exists: false, inBase: null }],
    });
  });

  it("missing：证据 SHA 对应的对象存在但不是提交（blob）也算找不到", async () => {
    const { repo } = repoWithMain();
    fs.writeFileSync(path.join(repo, "f.txt"), "x\n");
    const blob = git(repo, "hash-object", "-w", "f.txt");
    const card = makeCard(1, { evidence: [blob] });
    expect(resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] }), card).state).toBe("missing");
  });

  it("none：证据与提交标题里都没提到这张卡；人手加的 proof（只有 label、或 url 不是 ./ 与 http）也不算证据", async () => {
    const { repo } = repoWithMain();
    commit(repo, "card-2: someone else's work");
    const proof = (overrides: Partial<TaskfoldProof>): TaskfoldProof => ({ id: randomUUID(), status: "passed", createdAt: 1, ...overrides });
    const card = makeCard(1, {
      metadata: {
        proof: [
          proof({ label: "manually verified" }),
          proof({ label: "wiki", url: "ftp://wiki.example.com/page" }),
          proof({ label: "short sha", command: "git show 0123456" }),
        ],
      },
    });
    const result = resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card, makeCard(5)] }), card);
    expect(result).toEqual({ cardId: card.id, state: "none", staleEvidence: false, commits: [] });
  });

  it("rebase / squash：证据提交在旁支（没进 main），main 上另有标题带卡号的提交 → merged 且 staleEvidence", async () => {
    const { repo } = repoWithMain();
    git(repo, "checkout", "-q", "-b", "feature");
    const original = commit(repo, "wip: login redirect");
    git(repo, "checkout", "-q", "main");
    const squashed = commit(repo, "card-1: login redirect (squashed)");
    const card = makeCard(1, { evidence: [original] });
    const result = resultFor(await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] }), card);
    expect(result).toMatchObject({ state: "merged", staleEvidence: true });
    expect(result.commits.toSorted((a, b) => a.sha.localeCompare(b.sha))).toEqual(
      [
        { sha: original, subject: "wip: login redirect", sources: ["evidence"], exists: true, inBase: false },
        { sha: squashed, subject: "card-1: login redirect (squashed)", sources: ["message"], exists: true, inBase: true },
      ].toSorted((a, b) => a.sha.localeCompare(b.sha)),
    );
  });

  it("两条证据一条在 main 一条不在：merged 且 staleEvidence；全部在 main：staleEvidence 为 false", async () => {
    const { repo } = repoWithMain();
    const onMain = commit(repo, "on main");
    git(repo, "checkout", "-q", "-b", "feature");
    const onFeature = commit(repo, "only on feature");
    git(repo, "checkout", "-q", "main");
    const mixed = makeCard(1, { evidence: [onMain, onFeature] });
    const allMain = makeCard(2, { evidence: [onMain] });
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [mixed, allMain] });
    expect(resultFor(report, mixed)).toMatchObject({ state: "merged", staleEvidence: true });
    expect(resultFor(report, allMain)).toMatchObject({ state: "merged", staleEvidence: false });
  });

  it("一次核对里每张卡各自判定，互不串：merged / unmerged / missing / none 同时出现", async () => {
    const { repo } = repoWithMain();
    const mergedSha = commit(repo, "card-1: shipped");
    git(repo, "checkout", "-q", "-b", "feature");
    const unmergedSha = commit(repo, "feature work");
    git(repo, "checkout", "-q", "main");
    const cards = [
      makeCard(1, { evidence: [mergedSha] }),
      makeCard(2, { evidence: [unmergedSha] }),
      makeCard(3, { evidence: ["2".repeat(40)] }),
      makeCard(4),
    ];
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards });
    expect(cards.map((card) => resultFor(report, card).state)).toEqual(["merged", "unmerged", "missing", "none"]);
    expect(report.results.map((entry) => entry.cardId)).toEqual(cards.map((card) => card.id));
  });

  it("两张卡共用一个证据提交：各自都关联到它", async () => {
    const { repo } = repoWithMain();
    const sha = commit(repo, "shared work");
    const first = makeCard(1, { evidence: [sha] });
    const second = makeCard(2, { evidence: [sha] });
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [first, second] });
    expect(resultFor(report, first).state).toBe("merged");
    expect(resultFor(report, second).state).toBe("merged");
  });

  it("时间窗：证据提交比建卡早得多（提交日期在一个月前）也核对得到；建卡前一天以前、只靠标题关联的提交不算", async () => {
    const { repo } = repoWithMain();
    const monthAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    const old = commit(repo, "old but real work", { date: monthAgo });
    commit(repo, "card-2: committed long before the card was created", { date: monthAgo });
    const withEvidence = makeCard(1, { evidence: [old] });
    const onlyMessage = makeCard(2);
    const evidenceReport = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [withEvidence] });
    expect(resultFor(evidenceReport, withEvidence)).toMatchObject({ state: "merged", commits: [{ sha: old, inBase: true }] });
    // 窗口是整次核对共用的（最早的建卡时间 / 证据提交），所以单独核对这张卡
    const messageReport = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [onlyMessage] });
    expect(resultFor(messageReport, onlyMessage).state).toBe("none");
  });
});

describe("deliveryTargetCards：要核对哪些卡", () => {
  it("只要完成与待验收阶段的卡，已归档的不要", () => {
    const registry = resolveStatusRegistry(undefined);
    const archived = makeCard(6, { status: "done", metadata: { archivedAt: Date.now() } });
    const cards = [
      makeCard(1, { status: "done" }),
      makeCard(2, { status: "review" }),
      makeCard(3, { status: "todo" }),
      makeCard(4, { status: "running" }),
      makeCard(5, { status: "cancelled" }),
      archived,
    ];
    expect(deliveryTargetCards(cards, registry).map((card) => card.displayId)).toEqual(["card-1", "card-2"]);
  });

  it("按类别与 role 判断、不看状态名：自定义完成类状态与 review role 状态都算", () => {
    const statuses: TaskfoldStatusDefinition[] = [
      { id: "todo", category: "unstarted", default: true },
      { id: "doing", category: "started" },
      { id: "qa", category: "started", role: "review" },
      { id: "shipped", category: "completed" },
      { id: "dropped", category: "cancelled" },
    ];
    const registry = resolveStatusRegistry(statuses);
    const cards = ["todo", "doing", "qa", "shipped", "dropped"].map((status, index) => makeCard(index + 1, { status }));
    expect(deliveryTargetCards(cards, registry).map((card) => card.status)).toEqual(["qa", "shipped"]);
  });
});

// --- git 调用次数 / 环境 -----------------------------------------------------------------------

describe("verifyTaskfoldDelivery：git 调用次数不随卡数增长", () => {
  it("10 张卡与 90 张卡（每张都有证据提交、标题也写了卡号）调用 git 的次数相同，且是个小常数", async () => {
    const { repo } = repoWithMain();
    const cards: TaskfoldCard[] = [];
    for (let n = 1; n <= 90; n += 1) {
      cards.push(makeCard(n, { evidence: [commit(repo, `card-${n}: work`)] }));
    }
    const counted = (): { runner: TaskfoldGitRunner; calls: string[][] } => {
      const calls: string[][] = [];
      return {
        calls,
        runner: (args, options) => {
          calls.push([...args]);
          return defaultTaskfoldGitRunner(args, options);
        },
      };
    };
    const few = counted();
    const fewReport = await verifyTaskfoldDelivery({ repoRoot: repo, cards: cards.slice(0, 10), git: few.runner });
    const many = counted();
    const manyReport = await verifyTaskfoldDelivery({ repoRoot: repo, cards, git: many.runner });

    expect(many.calls.length).toBe(few.calls.length);
    expect(many.calls.length).toBeLessThanOrEqual(10);
    expect(fewReport.results.map((entry) => entry.state)).toEqual(Array(10).fill("merged"));
    expect(manyReport.results.map((entry) => entry.state)).toEqual(Array(90).fill("merged"));
    // 全是只读的 git 子命令
    for (const [subcommand] of many.calls) {
      expect(["rev-parse", "symbolic-ref", "cat-file", "log", "rev-list"]).toContain(subcommand);
    }
  });

  it("没有卡：只解析主分支，不跑 log / rev-list", async () => {
    const { repo } = repoWithMain();
    const calls: string[][] = [];
    await verifyTaskfoldDelivery({
      repoRoot: repo,
      cards: [],
      git: (args, options) => {
        calls.push([...args]);
        return defaultTaskfoldGitRunner(args, options);
      },
    });
    expect(calls.map(([subcommand]) => subcommand)).not.toContain("log");
    expect(calls.map(([subcommand]) => subcommand)).not.toContain("rev-list");
  });
});

describe("defaultTaskfoldGitRunner：不受外部 GIT_DIR 等环境变量影响", () => {
  it("进程里设了指向别的仓库的 GIT_DIR / GIT_WORK_TREE，核对结果仍是 repoRoot 那个仓库的", async () => {
    const { repo } = repoWithMain();
    const sha = commit(repo, "card-1: real repo");
    const decoy = newRepo("main");
    commit(decoy, "card-1: decoy repo");
    commit(decoy, "decoy only");

    vi.stubEnv("GIT_DIR", path.join(decoy, ".git"));
    vi.stubEnv("GIT_WORK_TREE", decoy);
    // 对照：不清环境变量的 git 在 repo 里读到的确实是 decoy 的历史
    const naive = execFileSync("git", ["log", "-1", "--format=%s"], { cwd: repo, encoding: "utf8", env: process.env }).trim();
    expect(naive).toBe("decoy only");

    const card = makeCard(1);
    const report = await verifyTaskfoldDelivery({ repoRoot: repo, cards: [card] });
    expect(report.repoRoot).toBe(repo);
    expect(report.reason).toBeUndefined();
    expect(resultFor(report, card)).toMatchObject({ state: "merged", commits: [{ sha, subject: "card-1: real repo" }] });
    expect(await resolveDeliveryBase(repo)).toMatchObject({ ref: "main" });
  });
});

// --- 缓存 ---------------------------------------------------------------------------------------

describe("createTaskfoldDeliveryCache", () => {
  function countingRunner(): { runner: TaskfoldGitRunner; calls: string[][]; since(mark: number): string[][] } {
    const calls: string[][] = [];
    return {
      calls,
      since: (mark) => calls.slice(mark),
      runner: (args, options) => {
        calls.push([...args]);
        return defaultTaskfoldGitRunner(args, options);
      },
    };
  }

  it("refs 与卡的 revision 都没变：第二次直接返回上次的结果，只多 for-each-ref 与 rev-parse HEAD 两次调用", async () => {
    const { repo } = repoWithMain();
    const sha = commit(repo, "card-1: work");
    const cards = [makeCard(1, { evidence: [sha] }), makeCard(2)];
    const counter = countingRunner();
    const cache = createTaskfoldDeliveryCache({ git: counter.runner });

    const first = await cache.verify({ repoRoot: repo, cards });
    expect(first.results.map((entry) => entry.state)).toEqual(["merged", "none"]);
    const afterFirst = counter.calls.length;
    expect(afterFirst).toBeGreaterThan(2);

    const second = await cache.verify({ repoRoot: repo, cards });
    expect(second).toBe(first);
    expect(counter.since(afterFirst)).toEqual([
      ["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/remotes"],
      ["rev-parse", "HEAD"],
    ]);

    // 卡的顺序不同也命中缓存
    const reordered = await cache.verify({ repoRoot: repo, cards: [...cards].reverse() });
    expect(reordered).toBe(first);
    expect(counter.calls.length).toBe(afterFirst + 4);
  });

  it("卡的 revision 变了：重算", async () => {
    const { repo } = repoWithMain();
    const sha = commit(repo, "work");
    const card = makeCard(1, { evidence: [sha] });
    const counter = countingRunner();
    const cache = createTaskfoldDeliveryCache({ git: counter.runner });
    const first = await cache.verify({ repoRoot: repo, cards: [card] });
    const mark = counter.calls.length;

    const second = await cache.verify({ repoRoot: repo, cards: [{ ...card, revision: 2 }] });
    expect(second).not.toBe(first);
    expect(second.results).toEqual(first.results);
    expect(counter.since(mark).length).toBeGreaterThan(2);

    const mark2 = counter.calls.length;
    expect(await cache.verify({ repoRoot: repo, cards: [{ ...card, revision: 2 }] })).toBe(second);
    expect(counter.since(mark2)).toHaveLength(2);
  });

  it("新提交（refs 变了）：重算，结果跟着变", async () => {
    const { repo } = repoWithMain();
    const card = makeCard(1);
    const counter = countingRunner();
    const cache = createTaskfoldDeliveryCache({ git: counter.runner });
    const first = await cache.verify({ repoRoot: repo, cards: [card] });
    expect(resultFor(first, card).state).toBe("none");
    const mark = counter.calls.length;

    commit(repo, "card-1: now it is on main");
    const second = await cache.verify({ repoRoot: repo, cards: [card] });
    expect(second).not.toBe(first);
    expect(resultFor(second, card).state).toBe("merged");
    expect(counter.since(mark).length).toBeGreaterThan(2);
  });

  it("新建分支（HEAD 与 main 都没动，只是 refs 多了一条）也重算", async () => {
    const { repo } = repoWithMain();
    const card = makeCard(1);
    const cache = createTaskfoldDeliveryCache();
    const first = await cache.verify({ repoRoot: repo, cards: [card] });
    git(repo, "branch", "other");
    expect(await cache.verify({ repoRoot: repo, cards: [card] })).not.toBe(first);
  });

  it("--base 不同：重算；不同仓库各缓存各的", async () => {
    const { repo } = repoWithMain();
    git(repo, "branch", "release");
    const other = repoWithMain();
    const card = makeCard(1);
    const cache = createTaskfoldDeliveryCache();
    const first = await cache.verify({ repoRoot: repo, cards: [card] });
    const withBase = await cache.verify({ repoRoot: repo, cards: [card], base: "release" });
    expect(withBase).not.toBe(first);
    expect(withBase.base?.ref).toBe("release");

    const otherReport = await cache.verify({ repoRoot: other.repo, cards: [card] });
    expect(otherReport.repoRoot).toBe(other.repo);
    // 另一个仓库的缓存不会挤掉这个仓库的：再用 release 查一次仍命中
    expect(await cache.verify({ repoRoot: repo, cards: [card], base: "release" })).toBe(withBase);
  });
});
