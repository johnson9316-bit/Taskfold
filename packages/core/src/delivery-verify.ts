// 交付核对（card-90）：用 git 事实判断「标了完成 / 待验收的卡，它的提交进主分支了没有」，不信
// agent 自述，结果不落盘。关联提交 = submit 的证据提交 + 标题里写了 `card-N`（或完整 uuid）的提交。CLI 的 `taskfold verify`、VS Code 与 OpenClaw 的
// `taskfold.projects.delivery.verify` 共用。git 一律 execFile（不经 shell），调用次数不随卡数增长：
// 一次 log 找提到卡号的提交、一次 cat-file 核对证据提交、一次 rev-list 取主分支集合。
import { execFile } from "node:child_process";
import { parseEvidenceProof } from "./card-evidence.js";
import { cardPhase } from "./card-phase.js";
import type { TaskfoldCard } from "./contract/index.js";
import type { TaskfoldStatusRegistry } from "./status-registry.js";

export type TaskfoldGitRunner = (
  args: readonly string[],
  options: { cwd: string; input?: string },
) => Promise<{ code: number; stdout: string }>;

/** 去掉 GIT_DIR 等变量（在 git hook 里跑时它们会让 git 无视 cwd），不弹凭据提示。 */
export const defaultTaskfoldGitRunner: TaskfoldGitRunner = (args, options) =>
  new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" };
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    delete env.GIT_COMMON_DIR;
    const child = execFile(
      "git",
      ["--no-optional-locks", ...args],
      { cwd: options.cwd, env, maxBuffer: 64 * 1024 * 1024, timeout: 20_000, encoding: "utf8" },
      (error, stdout) => {
        const code = error ? (typeof (error as { code?: unknown }).code === "number" ? (error as { code: number }).code : 1) : 0;
        resolve({ code, stdout: stdout ?? "" });
      },
    );
    // git 不读 stdin 时可能先退出：写入失败（EPIPE）无所谓，结果看退出码。
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.input ?? "");
  });

/**
 * - `merged`：至少一个关联提交在主分支上。
 * - `unmerged`：有关联提交，但都不在主分支上（「标了完成却没进 main」）。
 * - `missing`：证据里的提交在仓库里找不到（被 rebase / 删分支），且没有别的关联提交已合入。
 * - `none`：没有任何关联提交（证据与提交信息里都没提到这张卡）。
 * - `unknown`：不是 git 仓库、没有 git，或找不到主分支。
 */
export type TaskfoldDeliveryState = "merged" | "unmerged" | "missing" | "none" | "unknown";

export type TaskfoldDeliveryCommit = {
  sha: string;
  subject: string;
  /** `evidence`：submit 时交的证据；`message`：提交标题里提到了这张卡。 */
  sources: Array<"evidence" | "message">;
  exists: boolean;
  inBase: boolean | null;
};

export type TaskfoldDeliveryResult = {
  cardId: string;
  state: TaskfoldDeliveryState;
  /** 证据里的提交不在主分支，但同卡号的其他提交已合入（多半是 rebase / squash 之后）。 */
  staleEvidence: boolean;
  commits: TaskfoldDeliveryCommit[];
};

export type TaskfoldDeliveryReport = {
  repoRoot: string | null;
  base: { ref: string; sha: string } | null;
  reason?: "not-a-repository" | "no-base";
  results: TaskfoldDeliveryResult[];
  computedAt: number;
};

/** 要核对的卡：完成或待验收阶段、未归档。 */
export function deliveryTargetCards(cards: readonly TaskfoldCard[], registry: TaskfoldStatusRegistry): TaskfoldCard[] {
  return cards.filter((card) => {
    if (card.metadata?.archivedAt) {
      return false;
    }
    const phase = cardPhase(card, registry);
    return phase === "done" || phase === "review";
  });
}

const DISPLAY_REF = /(?<![A-Za-z0-9_-])card-(\d+)(?!\d)/gi;
const UUID_REF = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** 一段提交信息里提到了哪些卡：`card-N`（大小写不敏感，`card-1` 不会命中 `card-12`）或完整 uuid。 */
export function matchCardReferences(
  message: string,
  index: { byDisplayId: ReadonlyMap<string, string>; byUuid: ReadonlySet<string> },
): string[] {
  const ids = new Set<string>();
  for (const match of message.matchAll(DISPLAY_REF)) {
    const cardId = index.byDisplayId.get(`card-${Number(match[1])}`);
    if (cardId) ids.add(cardId);
  }
  for (const match of message.matchAll(UUID_REF)) {
    const uuid = match[0].toLowerCase();
    if (index.byUuid.has(uuid)) ids.add(uuid);
  }
  return [...ids];
}

async function revParse(repoRoot: string, ref: string, git: TaskfoldGitRunner): Promise<string | undefined> {
  const result = await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: repoRoot });
  const sha = result.stdout.trim();
  return result.code === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : undefined;
}

/** 主分支：`requested` > origin/HEAD 指向的分支 > main > master。 */
export async function resolveDeliveryBase(
  repoRoot: string,
  requested?: string,
  git: TaskfoldGitRunner = defaultTaskfoldGitRunner,
): Promise<{ ref: string; sha: string } | undefined> {
  const candidates: string[] = [];
  if (requested) {
    candidates.push(requested);
  } else {
    const originHead = await git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { cwd: repoRoot });
    if (originHead.code === 0 && originHead.stdout.trim()) {
      candidates.push(originHead.stdout.trim());
    }
    candidates.push("refs/heads/main", "refs/heads/master");
  }
  for (const ref of candidates) {
    const sha = await revParse(repoRoot, ref, git);
    if (sha) {
      return { ref: ref.replace(/^refs\/heads\//, ""), sha };
    }
  }
  return undefined;
}

export async function verifyTaskfoldDelivery(input: {
  repoRoot: string;
  cards: readonly TaskfoldCard[];
  base?: string;
  git?: TaskfoldGitRunner;
  now?: number;
}): Promise<TaskfoldDeliveryReport> {
  const git = input.git ?? defaultTaskfoldGitRunner;
  const computedAt = input.now ?? Date.now();
  const unknown = (reason: TaskfoldDeliveryReport["reason"], repoRoot: string | null, base: TaskfoldDeliveryReport["base"] = null) => ({
    repoRoot,
    base,
    reason,
    results: input.cards.map((card) => ({ cardId: card.id, state: "unknown" as const, staleEvidence: false, commits: [] })),
    computedAt,
  });
  const top = await git(["rev-parse", "--show-toplevel"], { cwd: input.repoRoot });
  if (top.code !== 0 || !top.stdout.trim()) {
    return unknown("not-a-repository", null);
  }
  const repoRoot = top.stdout.trim();
  const base = await resolveDeliveryBase(repoRoot, input.base, git);
  if (!base) {
    return unknown("no-base", repoRoot);
  }
  if (input.cards.length === 0) {
    return { repoRoot, base, results: [], computedAt };
  }

  // 每张卡的关联提交：sha → 来源。
  const linked = new Map<string, Map<string, Set<"evidence" | "message">>>();
  const link = (cardId: string, sha: string, source: "evidence" | "message") => {
    const commits = linked.get(cardId) ?? new Map<string, Set<"evidence" | "message">>();
    linked.set(cardId, commits);
    const sources = commits.get(sha) ?? new Set();
    commits.set(sha, sources);
    sources.add(source);
  };
  for (const card of input.cards) {
    linked.set(card.id, new Map());
    for (const proof of card.metadata?.proof ?? []) {
      const evidence = parseEvidenceProof(proof);
      if (evidence?.kind === "commit") link(card.id, evidence.sha, "evidence");
    }
  }

  // 证据提交：一次 cat-file 看还在不在，一次 log --no-walk 取提交时间与主题。
  const evidenceShas = [...new Set([...linked.values()].flatMap((commits) => [...commits.keys()]))];
  const exists = new Set<string>();
  const subjects = new Map<string, string>();
  let earliest = Math.min(...input.cards.map((card) => card.createdAt)) - 24 * 60 * 60 * 1000;
  if (evidenceShas.length > 0) {
    const check = await git(["cat-file", "--batch-check=%(objectname) %(objecttype)"], {
      cwd: repoRoot,
      input: `${evidenceShas.join("\n")}\n`,
    });
    for (const line of check.stdout.split("\n")) {
      const [sha, type] = line.trim().split(" ");
      if (sha && type === "commit") exists.add(sha);
    }
    if (exists.size > 0) {
      const details = await git(["log", "--no-walk=unsorted", "--format=%H%x1f%ct%x1f%s", ...exists], { cwd: repoRoot });
      for (const line of details.stdout.split("\n")) {
        const [sha, committedAt, subject] = line.split("\x1f");
        if (!sha || !exists.has(sha)) continue;
        subjects.set(sha, subject ?? "");
        earliest = Math.min(earliest, Number(committedAt) * 1000 - 1000);
      }
    }
  }

  // 一次 log：时间窗内所有分支上提到卡号或 uuid 的提交。窗口起点取最早那张卡建卡前一天与最早的证据提交。
  const since = new Date(earliest).toISOString();
  const byDisplayId = new Map<string, string>();
  for (const card of input.cards) {
    if (card.displayId) byDisplayId.set(card.displayId.toLowerCase(), card.id);
  }
  const index = { byDisplayId, byUuid: new Set(input.cards.map((card) => card.id.toLowerCase())) };
  const log = await git(
    [
      "log",
      "--branches",
      "--remotes",
      "HEAD",
      `--since=${since}`,
      "--regexp-ignore-case",
      "--extended-regexp",
      "--grep=card-[0-9]+",
      "--grep=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-",
      "--format=%H%x1f%s%x1e",
    ],
    { cwd: repoRoot },
  );
  if (log.code === 0) {
    for (const record of log.stdout.split("\x1e")) {
      // 只看标题：正文里顺带列一串卡号的提交（对账、批量整理）不算交付了这些卡。
      const [sha, subject] = record.replace(/^\n/, "").split("\x1f");
      if (!sha || !/^[0-9a-f]{40}$/.test(sha)) continue;
      const cardIds = matchCardReferences(subject ?? "", index);
      if (cardIds.length === 0) continue;
      exists.add(sha);
      subjects.set(sha, subject ?? "");
      for (const cardId of cardIds) {
        link(cardId, sha, "message");
      }
    }
  }

  // 一次 rev-list：主分支在同一时间窗内的提交。窗口覆盖了所有关联提交，成员判断就是查集合。
  const baseCommits = new Set<string>();
  const revList = await git(["rev-list", base.sha, `--since=${since}`], { cwd: repoRoot });
  for (const line of revList.stdout.split("\n")) {
    if (line.trim()) baseCommits.add(line.trim());
  }

  const results: TaskfoldDeliveryResult[] = [];
  for (const card of input.cards) {
    const commits: TaskfoldDeliveryCommit[] = [];
    for (const [sha, sources] of linked.get(card.id) ?? []) {
      const present = exists.has(sha);
      commits.push({
        sha,
        subject: subjects.get(sha) ?? "",
        sources: [...sources].toSorted(),
        exists: present,
        inBase: present ? baseCommits.has(sha) : null,
      });
    }
    const evidence = commits.filter((commit) => commit.sources.includes("evidence"));
    const anyMerged = commits.some((commit) => commit.inBase === true);
    // 已合入优先：rebase 之后旧的证据提交被回收（missing）、同卡号的新提交已在主分支上，算交付了，
    // 用 staleEvidence 标出证据过期。
    const state: TaskfoldDeliveryState = anyMerged
      ? "merged"
      : evidence.some((commit) => !commit.exists)
        ? "missing"
        : commits.length === 0
          ? "none"
          : "unmerged";
    results.push({
      cardId: card.id,
      state,
      staleEvidence: anyMerged && evidence.some((commit) => commit.inBase !== true),
      commits,
    });
  }
  return { repoRoot, base, results, computedAt };
}

/**
 * 宿主进程里的缓存：仓库根、主分支、各卡的 id:revision 与 refs 指纹都没变时直接返回上次的结果，
 * 每次只多一个 `for-each-ref`。看板每次刷新都会调，免得重复跑整套 git。
 */
export function createTaskfoldDeliveryCache(options: { git?: TaskfoldGitRunner } = {}) {
  const git = options.git ?? defaultTaskfoldGitRunner;
  const entries = new Map<string, { key: string; report: TaskfoldDeliveryReport }>();
  return {
    async verify(input: Parameters<typeof verifyTaskfoldDelivery>[0]): Promise<TaskfoldDeliveryReport> {
      const refs = await git(["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/remotes"], {
        cwd: input.repoRoot,
      });
      const head = await git(["rev-parse", "HEAD"], { cwd: input.repoRoot });
      const key = [
        input.base ?? "",
        refs.stdout,
        head.stdout,
        ...input.cards.map((card) => `${card.id}:${card.revision}`).toSorted(),
      ].join("\n");
      // 同一仓库可能对应多个看板（VS Code 按工作区文件夹 × board 拆项目），按卡片集合分开缓存。
      const slot = `${input.repoRoot}\0${input.cards.map((card) => card.id).toSorted().join(",")}`;
      const cached = entries.get(slot);
      if (cached && cached.key === key) {
        return cached.report;
      }
      const report = await verifyTaskfoldDelivery({ ...input, git: input.git ?? git });
      entries.set(slot, { key, report });
      return report;
    },
  };
}
