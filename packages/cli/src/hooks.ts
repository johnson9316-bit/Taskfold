// Claude Code / Codex hook（card-86）：把「AI 只走 CLI / MCP」从指引里的文字约定变成强制。
//
// - `taskfold hooks install --target <claude|codex|all>` 往主 checkout 的 `.claude/settings.local.json`
//   与/或 `.codex/hooks.json` 合并三条 hook，命令写成本机 Node 与 CLI bundle 的绝对路径（不进 Git）。
// - PreToolUse：agent 用 apply_patch / Edit / Write / MultiEdit / NotebookEdit 直接写 `.taskfold/` 下
//   Taskfold 管理的文件时拒绝（退出 2，stderr 给出对应的 CLI 命令）；`.scratch/` 与 `documents/` 下的
//   文档正文照常可写。
// - SessionStart：记下会话起点，把 `taskfold brief` 注入会话开头。
// - Stop：本会话改了代码却一张卡都没写过时，提醒一次补进展。
//
// hook 自己出错一律放行（退出 1：宿主视为非阻塞错误），绝不因为 Taskfold 的问题挡住 agent。
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const TASKFOLD_HOOK_EVENTS = ["pre-tool-use", "session-start", "stop"] as const;
export type TaskfoldHookEvent = (typeof TASKFOLD_HOOK_EVENTS)[number];

export const HOOK_TARGETS = ["claude", "codex"] as const;
export type HookTarget = (typeof HOOK_TARGETS)[number];

type HookEventDefinition = { name: string; matcher?: string; timeout: number };

/** Claude Code 的事件名与 matcher。 */
const CLAUDE_EVENTS: Record<TaskfoldHookEvent, HookEventDefinition> = {
  "pre-tool-use": { name: "PreToolUse", matcher: "Edit|Write|MultiEdit|NotebookEdit", timeout: 10 },
  "session-start": { name: "SessionStart", matcher: "startup|resume|clear|compact", timeout: 15 },
  stop: { name: "Stop", timeout: 15 },
};

/** Codex 的事件名与 matcher（含 apply_patch 拦截）。 */
const CODEX_EVENTS: Record<TaskfoldHookEvent, HookEventDefinition> = {
  "pre-tool-use": { name: "PreToolUse", matcher: "apply_patch|Edit|Write|MultiEdit|NotebookEdit", timeout: 10 },
  "session-start": { name: "SessionStart", timeout: 15 },
  stop: { name: "Stop", timeout: 15 },
};

const HOOK_EVENT_CONFIGS: Record<HookTarget, Record<TaskfoldHookEvent, HookEventDefinition>> = {
  claude: CLAUDE_EVENTS,
  codex: CODEX_EVENTS,
};

/** hook 命令里的这一段认出「是我们装的」：`… taskfold.js' hook pre-tool-use`。 */
const OWN_COMMAND = /taskfold[^\s/'"]*['"]?\s+hook\s+(pre-tool-use|session-start|stop)\b/;

export function isTaskfoldHookCommand(command: unknown): TaskfoldHookEvent | undefined {
  if (typeof command !== "string") {
    return undefined;
  }
  return OWN_COMMAND.exec(command)?.[1] as TaskfoldHookEvent | undefined;
}

function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:@%+=-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export function taskfoldHookCommands(
  entry: { node: string; script: string },
  options: { agent?: string } = {},
): Record<TaskfoldHookEvent, string> {
  const base = `${shellQuote(entry.node)} ${shellQuote(entry.script)} hook`;
  return {
    "pre-tool-use": `${base} pre-tool-use`,
    "session-start": `${base} session-start${options.agent ? ` --agent ${shellQuote(options.agent)}` : ""}`,
    stop: `${base} stop`,
  };
}

type HookHandler = { type?: unknown; command?: unknown; [key: string]: unknown };
type HookGroup = { matcher?: unknown; hooks?: unknown; [key: string]: unknown };
type Settings = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** 摘掉所有分组里我们的 handler，删掉因此变空的分组 / 事件 / `hooks` 键；别人的配置原样保留。 */
export function removeTaskfoldHooks(settings: Settings): { settings: Settings; changed: boolean } {
  if (!isRecord(settings.hooks)) {
    return { settings, changed: false };
  }
  let changed = false;
  const hooks: Record<string, unknown> = {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) {
      hooks[event] = groups;
      continue;
    }
    const kept: unknown[] = [];
    for (const group of groups as unknown[]) {
      if (!isRecord(group) || !Array.isArray((group as HookGroup).hooks)) {
        kept.push(group);
        continue;
      }
      const handlers = ((group as HookGroup).hooks as unknown[]).filter(
        (handler) => !(isRecord(handler) && isTaskfoldHookCommand((handler as HookHandler).command)),
      );
      if (handlers.length !== ((group as HookGroup).hooks as unknown[]).length) {
        changed = true;
        if (handlers.length > 0) {
          kept.push({ ...group, hooks: handlers });
        }
      } else {
        kept.push(group);
      }
    }
    if (kept.length > 0) {
      hooks[event] = kept;
    }
  }
  if (!changed) {
    return { settings, changed: false };
  }
  const next: Settings = { ...settings };
  if (Object.keys(hooks).length > 0) {
    next.hooks = hooks;
  } else {
    delete next.hooks;
  }
  return { settings: next, changed: true };
}

/** 先摘掉旧的（路径可能变了），再给每个事件追加一个只含我们 handler 的分组。结果与原来一样时 `changed` 为假。 */
export function mergeTaskfoldHooks(
  settings: Settings,
  commands: Record<TaskfoldHookEvent, string>,
  target: HookTarget = "claude",
): { settings: Settings; changed: boolean } {
  const base = removeTaskfoldHooks(settings).settings;
  const hooks: Record<string, unknown> = isRecord(base.hooks) ? { ...base.hooks } : {};
  const eventConfig = HOOK_EVENT_CONFIGS[target];
  for (const event of TASKFOLD_HOOK_EVENTS) {
    const { name, matcher, timeout } = eventConfig[event];
    const groups = Array.isArray(hooks[name]) ? [...(hooks[name] as unknown[])] : [];
    groups.push({
      ...(matcher ? { matcher } : {}),
      hooks: [{ type: "command", command: commands[event], timeout }],
    });
    hooks[name] = groups;
  }
  const next = { ...base, hooks };
  return { settings: next, changed: JSON.stringify(next) !== JSON.stringify(settings) };
}

/** 装了哪些事件（按命令认）。 */
export function installedTaskfoldHooks(settings: Settings): Partial<Record<TaskfoldHookEvent, string>> {
  const found: Partial<Record<TaskfoldHookEvent, string>> = {};
  if (!isRecord(settings.hooks)) {
    return found;
  }
  for (const groups of Object.values(settings.hooks)) {
    for (const group of Array.isArray(groups) ? (groups as unknown[]) : []) {
      for (const handler of isRecord(group) && Array.isArray(group.hooks) ? (group.hooks as unknown[]) : []) {
        const command = isRecord(handler) ? handler.command : undefined;
        const event = isTaskfoldHookCommand(command);
        if (event) found[event] = command as string;
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// PreToolUse：拦截直写
// ---------------------------------------------------------------------------

export type PreToolUseVerdict = { block: false } | { block: true; reason: string };

const APPLY_PATCH_HEADER = /^\s*\*\*\*\s+(?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/;

function extractPatchHeaderPaths(patchText: string): string[] {
  const paths: string[] = [];
  for (const line of patchText.split(/\r?\n/)) {
    const match = APPLY_PATCH_HEADER.exec(line);
    if (!match) {
      continue;
    }
    const normalized = match[1]!.trim().replace(/^[ab]\//, "");
    if (normalized) {
      paths.push(normalized);
    }
  }
  return paths;
}

/** 从 PreToolUse 事件里提取所有写入目标路径（兼容 Claude Code 工具字段与 Codex `apply_patch` 载荷）。 */
export function extractPreToolUsePaths(input: Record<string, unknown>): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string): void => {
    if (!candidate || !candidate.trim() || seen.has(candidate)) {
      return;
    }
    seen.add(candidate);
    paths.push(candidate);
  };

  const toolInput = isRecord(input.tool_input) ? input.tool_input : undefined;
  if (toolInput) {
    if (typeof toolInput.file_path === "string") {
      add(toolInput.file_path);
    }
    if (typeof toolInput.notebook_path === "string") {
      add(toolInput.notebook_path);
    }
  }

  const patchSources: unknown[] = [
    typeof input.tool_input === "string" ? input.tool_input : undefined,
    toolInput?.patch,
    toolInput?.input,
    toolInput?.cmd,
    input.patch,
  ];
  for (const source of patchSources) {
    if (typeof source !== "string" || !source) {
      continue;
    }
    for (const target of extractPatchHeaderPaths(source)) {
      add(target);
    }
  }

  return paths;
}

/**
 * `filePath` 指向 Taskfold 管理的文件吗？看路径里最后一个 `.taskfold` 段之后的部分，且那个目录确实是
 * Taskfold 数据目录（有 config.yml）。主 checkout 与 worktree 里的副本一视同仁。
 */
export function checkTaskfoldWrite(filePath: string, cwd: string): PreToolUseVerdict {
  const absolute = path.resolve(cwd, filePath);
  if (!absolute.includes(".taskfold")) {
    return { block: false };
  }
  const segments = absolute.split(path.sep);
  const at = segments.lastIndexOf(".taskfold");
  if (at < 0) {
    return { block: false };
  }
  const dataDir = segments.slice(0, at + 1).join(path.sep) || path.sep;
  if (!fs.existsSync(path.join(dataDir, "config.yml"))) {
    return { block: false };
  }
  const rest = segments.slice(at + 1);
  const shown = `.taskfold/${rest.join("/")}`;
  const why = "direct writes bypass Taskfold's locks and revision checks and can overwrite a concurrent write";
  const block = (cli: string) => ({ block: true as const, reason: `Taskfold: don't edit ${shown} directly -- ${why}. ${cli}` });
  const [head, ...tail] = rest;
  if (head === "cards" || head === "archive") {
    const card = /^(card-\d+)/i.exec(tail.at(-1) ?? "")?.[1]?.toLowerCase();
    if (card && fs.existsSync(absolute)) {
      return block(
        `Use the CLI: \`taskfold update ${card} --append-notes "..."\` for progress, \`taskfold update ${card} --title/--status/...\` for fields, ` +
          `\`taskfold submit ${card} --evidence <commit|./path|url>\` to finish (see \`taskfold instructions\`).`,
      );
    }
    return block("Create cards with `taskfold create \"<title>\"` (see `taskfold instructions`).");
  }
  if (head === "milestones") {
    return block("Use `taskfold milestone ...` (see `taskfold milestone --help`).");
  }
  if (head === "config.yml" && tail.length === 0) {
    return block(".taskfold/config.yml is managed by Taskfold (stores format_version).");
  }
  if (head === "documents" && tail.length === 1 && tail[0]!.endsWith(".json")) {
    return block("Use `taskfold docs ...` to change the document library registry.");
  }
  if (head === "scratch-meta") {
    return block("Use the Taskfold board UI or CLI (`taskfold claim` / `taskfold ask` / `taskfold comment`) for .scratch/ sidecar metadata.");
  }
  if (head === ".runtime" || head === ".locks" || head === "attachments") {
    return block("These files are managed by Taskfold; images go in with `taskfold attach <card> <file>`.");
  }
  return { block: false };
}

// ---------------------------------------------------------------------------
// SessionStart / Stop：会话起点与「改了代码却没写卡」提醒
// ---------------------------------------------------------------------------

export type SessionRecord = {
  version: 1;
  startedAt: number;
  head: string | null;
  fingerprint: string;
  changesLogSize: number;
  scratchDigest?: string;
  remindedAt?: number;
};

const SESSION_RECORD_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function gitOutput(cwd: string, args: string[]): string | undefined {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env, maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}

/** `.scratch/` 内所有 files 的内容指纹：会话内代理直接写 `.scratch/` 视作已更新进度。 */
export function scratchStateDigest(cwd: string): string {
  const top = gitOutput(cwd, ["rev-parse", "--show-toplevel"])?.trim() || path.resolve(cwd);
  const scratchDir = path.join(top, ".scratch");
  if (!fs.existsSync(scratchDir)) {
    return "";
  }
  const hash = createHash("sha256");
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }).toSorted((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        try {
          const content = fs.readFileSync(full);
          hash.update(path.relative(scratchDir, full));
          hash.update("\0");
          hash.update(content);
          hash.update("\0");
        } catch {
          // ignore
        }
      }
    }
  };
  walk(scratchDir);
  return hash.digest("hex");
}

/** 工作区快照：HEAD 加上 `.taskfold/` 与 `.scratch/` 之外的改动（`git status`），以及改动文件数。 */
export function workTreeSnapshot(cwd: string): { head: string | null; fingerprint: string; changedFiles: number } {
  const head = gitOutput(cwd, ["rev-parse", "HEAD"])?.trim() || null;
  // `-z` 格式：每项 `XY <路径>`；改名 / 复制（X 或 Y 为 R / C）后面再跟一项不带前缀的原路径。
  const tokens = (gitOutput(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]) ?? "").split("\0");
  const inIgnoredTracking = (file: string) => /(?:^|\/)(?:\.taskfold|\.scratch)\//.test(file);
  const entries: string[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const entry = tokens[at]!;
    if (entry.length < 4) continue;
    const renamed = /[RC]/.test(entry.slice(0, 2));
    const original = renamed ? (tokens[(at += 1)] ?? "") : "";
    if (!inIgnoredTracking(entry.slice(3)) || (renamed && !inIgnoredTracking(original))) {
      entries.push(renamed ? `${entry}\0${original}` : entry);
    }
  }
  const fingerprint = createHash("sha256").update(entries.join("\0")).digest("hex");
  return { head, fingerprint, changedFiles: entries.length };
}

function sessionRecordPath(dataDir: string, sessionId: string): string {
  const safe = sessionId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 128) || "unknown";
  return path.join(dataDir, ".runtime", "hooks", `${safe}.json`);
}

function changesLogSize(dataDir: string): number {
  try {
    return fs.statSync(path.join(dataDir, ".runtime", "changes.log")).size;
  } catch {
    return 0;
  }
}

export function readSessionRecord(dataDir: string, sessionId: string): SessionRecord | undefined {
  try {
    const record = JSON.parse(fs.readFileSync(sessionRecordPath(dataDir, sessionId), "utf8")) as SessionRecord;
    return record?.version === 1 ? record : undefined;
  } catch {
    return undefined;
  }
}

export function writeSessionRecord(dataDir: string, sessionId: string, record: SessionRecord): void {
  const file = sessionRecordPath(dataDir, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(record)}\n`);
}

/** 记下会话起点，顺手清掉两周前的旧记录。 */
export function startSession(dataDir: string, sessionId: string, cwd: string, now: number = Date.now()): SessionRecord {
  const snapshot = workTreeSnapshot(cwd);
  const record: SessionRecord = {
    version: 1,
    startedAt: now,
    head: snapshot.head,
    fingerprint: snapshot.fingerprint,
    changesLogSize: changesLogSize(dataDir),
    scratchDigest: scratchStateDigest(cwd),
  };
  writeSessionRecord(dataDir, sessionId, record);
  const dir = path.dirname(sessionRecordPath(dataDir, sessionId));
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      if (now - fs.statSync(file).mtimeMs > SESSION_RECORD_TTL_MS) fs.rmSync(file, { force: true });
    } catch {
      // 并发清理，忽略
    }
  }
  return record;
}

/**
 * Stop 时要不要提醒：会话起点之后工作区有 `.taskfold/` 之外的改动（或有新提交），而 `changes.log`
 * 没有增长（本会话没写过任何卡），且本会话还没提醒过。要提醒时返回提醒文字并记下 `remindedAt`。
 */
export function stopReminder(
  dataDir: string,
  sessionId: string,
  cwd: string,
  options: { stopHookActive?: boolean; now?: number } = {},
): string | undefined {
  if (options.stopHookActive) {
    return undefined;
  }
  const record = readSessionRecord(dataDir, sessionId);
  if (!record) {
    // 会话中途才装的 hook：现在补记起点，这一回合判断不了。
    startSession(dataDir, sessionId, cwd, options.now);
    return undefined;
  }
  if (record.remindedAt) {
    return undefined;
  }
  const snapshot = workTreeSnapshot(cwd);
  if (snapshot.fingerprint === record.fingerprint && snapshot.head === record.head) {
    return undefined;
  }
  if (changesLogSize(dataDir) > record.changesLogSize) {
    return undefined;
  }
  if (record.scratchDigest !== undefined && scratchStateDigest(cwd) !== record.scratchDigest) {
    return undefined;
  }
  writeSessionRecord(dataDir, sessionId, { ...record, remindedAt: options.now ?? Date.now() });
  const files = snapshot.changedFiles > 0 ? `changed ${snapshot.changedFiles} file(s)` : "made commits";
  return (
    `Taskfold: this session ${files} but did not update any card. If the work belongs to a card, record progress with ` +
    '`taskfold update <card> --append-notes "..."` (and `taskfold submit <card> --evidence <commit|./path|url>` when it is done). ' +
    "If it belongs to no card, ignore this; you will not be reminded again in this session."
  );
}

/** `taskfold` 在 PATH 上吗？不在时提示用 bundle 的绝对路径跑。 */
export function taskfoldOnPath(env: NodeJS.ProcessEnv): boolean {
  for (const dir of (env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    try {
      fs.accessSync(path.join(dir, "taskfold"), fs.constants.X_OK);
      return true;
    } catch {
      // 下一个
    }
  }
  return false;
}
