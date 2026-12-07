// `.scratch/` 目录定位、特性枚举与旁路键计算；兼容 git worktree 优先 + 主 checkout 回退。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveTaskfoldMainCheckoutPath } from "./file-store-path-resolver.js";

export const SCRATCH_DIR_NAME = ".scratch";
export const SCRATCH_ISSUES_DIR_NAME = "issues";
export const SCRATCH_VIRTUAL_MILESTONE_PREFIX = "scratch-feature:";

function safeRealpath(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

export type ResolvedScratchRoot = {
  scratchRoot: string;
  /** true 表示直接命中当前工作区（与主 checkout 不同的 git worktree 内）的自有 `.scratch/`。 */
  worktreeScoped: boolean;
};

/**
 * 解析当前生效的 `.scratch/` 根目录：
 * 1. 当前工作区存在 `.scratch/` 时优先读取它（与运行中 `mattpocock/skills` 代理视角一致）；
 * 2. 若当前 worktree 没有 `.scratch/`，回退主 checkout 的 `.scratch/`。
 */
export function resolveTaskfoldScratchRoot(options: {
  workspacePath?: string;
  mainCheckoutRoot?: string;
}): ResolvedScratchRoot | undefined {
  const mainRoot = options.mainCheckoutRoot
    ? safeRealpath(options.mainCheckoutRoot)
    : options.workspacePath
      ? safeRealpath(resolveTaskfoldMainCheckoutPath(options.workspacePath))
      : undefined;

  if (options.workspacePath) {
    const workspaceRoot = safeRealpath(options.workspacePath);
    const candidate = path.join(workspaceRoot, SCRATCH_DIR_NAME);
    if (isDirectory(candidate)) {
      return {
        scratchRoot: safeRealpath(candidate),
        worktreeScoped: mainRoot !== undefined && workspaceRoot !== mainRoot,
      };
    }
  }

  if (mainRoot) {
    const mainCandidate = path.join(mainRoot, SCRATCH_DIR_NAME);
    if (isDirectory(mainCandidate)) {
      return {
        scratchRoot: safeRealpath(mainCandidate),
        worktreeScoped: false,
      };
    }
  }

  return undefined;
}

/** 枚举 `.scratch/<feature>/` 直接子目录（忽略 `.hidden` 与非目录项）。 */
export function listScratchFeatures(scratchRoot: string): string[] {
  try {
    return fs
      .readdirSync(scratchRoot, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules",
      )
      .map((entry) => entry.name)
      .toSorted((left, right) => left.localeCompare(right));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export type ParsedScratchIssueFileName = {
  issueNumber?: number;
  token?: string;
  slug: string;
};

export function parseScratchIssueFileName(fileName: string): ParsedScratchIssueFileName {
  const stem = fileName.replace(/\.(?:md|markdown)$/i, "");
  const numbered = /^(\d+)(?:-(.+))?$/i.exec(stem);
  if (numbered) {
    return {
      issueNumber: Number.parseInt(numbered[1]!, 10),
      token: numbered[1]!,
      slug: (numbered[2] ?? numbered[1]!).trim(),
    };
  }
  return { slug: stem };
}

/** 枚举 `.scratch/<feature>/issues/*.md` 并按序号升序排列。 */
export function listScratchIssueFiles(scratchRoot: string, feature: string): string[] {
  const issuesDir = path.join(scratchRoot, feature, SCRATCH_ISSUES_DIR_NAME);
  try {
    return fs
      .readdirSync(issuesDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:md|markdown)$/i.test(entry.name))
      .map((entry) => entry.name)
      .toSorted((left, right) => {
        const a = parseScratchIssueFileName(left);
        const b = parseScratchIssueFileName(right);
        const numDiff =
          (a.issueNumber ?? Number.MAX_SAFE_INTEGER) - (b.issueNumber ?? Number.MAX_SAFE_INTEGER);
        return numDiff !== 0 ? numDiff : left.localeCompare(right);
      });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

/** 基于 SHA-256 生成确定性的 lowercase UUID（RFC 4122 v5 兼容形态），满足卡 ID 校验。 */
export function scratchDeterministicUuid(seed: string): string {
  const bytes = Buffer.from(createHash("sha256").update(seed).digest().subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** 按「规范化 `.scratch` 根 + 相对路径」生成文件名安全的旁路隔离键，防止多 worktree 同名冲突。 */
export function scratchEntityKey(scratchRoot: string, relativePath: string): string {
  const normalizedRoot = safeRealpath(scratchRoot);
  const normalizedRelative = relativePath.split(path.sep).join("/");
  return createHash("sha256")
    .update(`${normalizedRoot}\0${normalizedRelative}`)
    .digest("hex")
    .slice(0, 32);
}

export function scratchCardUuid(scratchRoot: string, relativePath: string): string {
  const normalizedRoot = safeRealpath(scratchRoot);
  const normalizedRelative = relativePath.split(path.sep).join("/");
  return scratchDeterministicUuid(`taskfold:scratch-card\0${normalizedRoot}\0${normalizedRelative}`);
}

export function scratchMilestoneId(feature: string): string {
  return `${SCRATCH_VIRTUAL_MILESTONE_PREFIX}${feature}`;
}

export function isScratchVirtualMilestoneId(id: string): boolean {
  return id.startsWith(SCRATCH_VIRTUAL_MILESTONE_PREFIX);
}

export function parseScratchMilestoneFeature(id: string): string | undefined {
  return isScratchVirtualMilestoneId(id)
    ? id.slice(SCRATCH_VIRTUAL_MILESTONE_PREFIX.length) || undefined
    : undefined;
}
