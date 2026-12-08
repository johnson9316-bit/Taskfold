// Taskfold core：`.taskfold/config.yml` 的格式版本（需求/18 §3.9）。
//
// VS Code 扩展内置的 core、全局安装的 CLI、OpenClaw 插件可能是不同版本，却读写同一份
// `.taskfold/`。config.yml 记下这份数据的格式版本；core 遇到比自己新的版本就只读不写：
// 读照常，任何会改动 `.taskfold/` 的操作一律拒绝并提示升级。每次写入前都重读一次
// config.yml，所以别的进程在本进程运行期间升级了格式，本进程下一次写入就会被拦下。
//
// 只管 `.taskfold/` 本身。宿主自己目录里的东西（OpenClaw 的 projects.json、通知订阅）不归
// 这个版本号管。
import fs from "node:fs";
import { createFileExclusive, readFileIfExists, writeFileAtomic } from "./file-store-atomic.js";

/**
 * 本版 core 读写的 `.taskfold/` 格式版本。旧版 core 照旧写下去会写坏数据的改动都要 +1：
 * 目录布局，卡片 md、运行态、changes.log 的格式，以及锁参数——`file-store-locks.ts` 的
 * `TASKFOLD_LOCK_STALE_MS` / `TASKFOLD_LOCK_UPDATE_MS` 改动一次就视为一次格式升级
 * （参数不一致 proper-lockfile 检测不到，只能靠版本号把旧 core 挡在只读模式里）。
 */
export const TASKFOLD_FORMAT_VERSION = 5;

/**
 * 新项目、以及没用到新格式特性的项目所写的版本。版本 3（`attachments/<卡uuid>/` 卡片图片目录）
 * 是惰性升级：只在某个项目第一次写图片时才升（{@link TASKFOLD_CARD_IMAGES_FORMAT_VERSION}），
 * 在此之前其他客户端的旧版 core 照常读写。
 */
export const TASKFOLD_BASE_FORMAT_VERSION = 2;

/** 卡片图片目录（`attachments/<卡uuid>/<文件>`）所需的格式版本；旧版 core 删卡不会清这个目录。 */
export const TASKFOLD_CARD_IMAGES_FORMAT_VERSION = 3;

/**
 * 7 态状态模型与阻塞/派发卡片标记（需求/22-状态模型）所需的格式版本：卡片状态不再限于旧的九个值，
 * 还带了阻塞 / 派发标记。旧版 core 不认这些，会写坏数据，所以首次写入相关状态或标记时才通过
 * `file-store.ts` 的 `upgradeFormatForStatusModelWrites` 惰性升到 4，在此之前其他客户端的旧版 core 照常读写。
 */
export const TASKFOLD_STATUS_MODEL_FORMAT_VERSION = 4;

/**
 * 卡片结构化问题（card-88，`metadata.questions`）所需的格式版本：旧版 core 的 metadata 白名单
 * 不认这个键，任何带 metadata 的写入都会把问题悄悄丢掉。首次写入问题时才惰性升到 5。
 */
export const TASKFOLD_QUESTIONS_FORMAT_VERSION = 5;

const FORMAT_VERSION_KEY = "format_version";
const FORMAT_VERSION_LINE = /^format_version:(.*)$/m;

/** config.yml 的格式版本高于本版 core（或无法识别）：本进程对这份 `.taskfold/` 只读。 */
export class TaskfoldFormatTooNewError extends Error {
  readonly code = "EFORMATTOONEW";

  constructor(configPath: string, found: string) {
    super(
      `taskfold file store: ${configPath} 的 ${FORMAT_VERSION_KEY} 是 ${found}，本版 Taskfold 只支持到 ` +
        `${TASKFOLD_FORMAT_VERSION}。为免写坏更新格式的数据，已转为只读，写入一律拒绝。` +
        "请把 Taskfold（CLI、VS Code 扩展、OpenClaw 插件）升级到支持该格式的版本。",
    );
    this.name = "TaskfoldFormatTooNewError";
  }
}

/** 读出 config.yml 里的格式版本：文件或键不存在为 `undefined`；值不是非负整数时原样返回字符串。 */
export function readFormatVersion(configPath: string): number | string | undefined {
  const content = readFileIfExists(configPath);
  const match = content === undefined ? null : FORMAT_VERSION_LINE.exec(content);
  if (!match) {
    return undefined;
  }
  const raw = match[1]!.replace(/\s#.*$/, "").trim();
  const unquoted = raw.replace(/^(["'])(.*)\1$/, "$2");
  return /^\d+$/.test(unquoted) ? Number(unquoted) : raw;
}

/** config.yml 的格式版本是否已经 >= `target`（没有 config.yml / 没有版本键 / 无法识别都算没到）。 */
export function taskfoldFormatVersionAtLeast(configPath: string, target: number): boolean {
  const version = readFormatVersion(configPath);
  return typeof version === "number" && version >= target;
}

/** 本版 core 写不了的版本（原样的字符串）；能写（含没有 config.yml、没有版本键，按当前版本处理）为 `undefined`。 */
function unsupportedFormatVersion(configPath: string): string | undefined {
  const version = readFormatVersion(configPath);
  if (version === undefined || (typeof version === "number" && version <= TASKFOLD_FORMAT_VERSION)) {
    return undefined;
  }
  return String(version);
}

/** 本版 core 能不能写这份 `.taskfold/`。 */
export function isTaskfoldFormatWritable(configPath: string): boolean {
  return unsupportedFormatVersion(configPath) === undefined;
}

/** 写入前调用：格式比本版 core 新（或无法识别）时抛 {@link TaskfoldFormatTooNewError}。 */
export function assertTaskfoldFormatWritable(configPath: string): void {
  const found = unsupportedFormatVersion(configPath);
  if (found !== undefined) {
    throw new TaskfoldFormatTooNewError(configPath, found);
  }
}

/** 初始化：config.yml 不存在就建一份，存在但没有版本键就补一行。已有版本键时不动。 */
export function ensureTaskfoldFormatVersion(configPath: string): void {
  const line = `${FORMAT_VERSION_KEY}: ${TASKFOLD_BASE_FORMAT_VERSION}\n`;
  if (createFileExclusive(configPath, line)) {
    return;
  }
  const existing = readFileIfExists(configPath) ?? "";
  if (FORMAT_VERSION_LINE.test(existing)) {
    return;
  }
  const separator = existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
  fs.appendFileSync(configPath, `${separator}${line}`);
}

/** 调用方持有全局锁；在写入新格式阶段之前升级到 `target`（默认 {@link TASKFOLD_BASE_FORMAT_VERSION}），
 * 保留其他配置及行尾注释。已经 >= `target` 时不动，绝不降级。 */
export function upgradeTaskfoldFormatVersion(
  configPath: string,
  assertHeld: () => void,
  target: number = TASKFOLD_BASE_FORMAT_VERSION,
): void {
  assertTaskfoldFormatWritable(configPath);
  const current = readFormatVersion(configPath);
  if (typeof current === "number" && current >= target) return;
  const existing = readFileIfExists(configPath) ?? "";
  const line = `${FORMAT_VERSION_KEY}: ${target}`;
  const content = FORMAT_VERSION_LINE.test(existing)
    ? existing.replace(FORMAT_VERSION_LINE, (match) => line + (match.match(/\s+#.*$/)?.[0] ?? ""))
    : `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${line}\n`;
  writeFileAtomic(configPath, content, undefined, assertHeld);
}
