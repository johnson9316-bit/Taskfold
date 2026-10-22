// `taskfold submit --evidence`（card-89）：把命令行上的一条证据在本机核实并规范化。
// URL 只查格式；路径必须存在且在仓库里，记成仓库相对的 `./x`（在 worktree 里也一样）；
// commit 用 git 确认存在，展开成 40 位 SHA。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { TaskfoldEvidence } from "@taskfold/core/card-evidence.js";
import { TaskfoldCliError } from "./errors.js";
import { gitTopLevel } from "./project.js";

export const EVIDENCE_FORMS = "<commit-sha|./path|https://url>";

function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  return env;
}

function resolveCommit(raw: string, cwd: string): string | undefined {
  try {
    const sha = execFileSync("git", ["rev-parse", "--verify", "--quiet", `${raw}^{commit}`], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: gitEnv(),
    }).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : undefined;
  } catch {
    return undefined;
  }
}

export function parseEvidenceArgument(raw: string, context: { cwd: string; projectRoot: string }): TaskfoldEvidence {
  const value = raw.trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (!/\s/.test(value) && value.length <= 2000 && url.host) {
        return { kind: "url", url: value };
      }
    } catch {
      // 落到下面的报错
    }
    throw new TaskfoldCliError("INVALID_ARGUMENT", `--evidence: not a valid URL: ${value}`);
  }
  if (value.startsWith("./") || value.startsWith("../") || path.isAbsolute(value)) {
    const absolute = path.resolve(context.cwd, value);
    if (!fs.existsSync(absolute)) {
      throw new TaskfoldCliError("INVALID_ARGUMENT", `--evidence: file not found: ${value}`);
    }
    const root = gitTopLevel(context.cwd) ?? context.projectRoot;
    const relative = path.relative(root, fs.realpathSync(absolute));
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new TaskfoldCliError("INVALID_ARGUMENT", `--evidence: ${value} is outside the repository.`);
    }
    return { kind: "path", path: `./${relative.split(path.sep).join("/")}` };
  }
  if (/^[0-9a-f]{7,40}$/i.test(value) || value === "HEAD") {
    const sha = resolveCommit(value, context.cwd);
    if (!sha) {
      throw new TaskfoldCliError("INVALID_ARGUMENT", `--evidence: no commit ${value} in this repository.`);
    }
    return { kind: "commit", sha };
  }
  throw new TaskfoldCliError(
    "INVALID_ARGUMENT",
    `--evidence must be a commit SHA (7-40 hex digits, or HEAD), a path starting with ./, or an http(s) URL; got: ${value}`,
  );
}

/** 解析并去重（同一 commit / 路径 / URL 只记一次）。 */
export function parseEvidenceArguments(raws: readonly string[], context: { cwd: string; projectRoot: string }): TaskfoldEvidence[] {
  const seen = new Set<string>();
  const result: TaskfoldEvidence[] = [];
  for (const raw of raws) {
    const evidence = parseEvidenceArgument(raw, context);
    const key = evidence.kind === "commit" ? evidence.sha : evidence.kind === "path" ? evidence.path : evidence.url;
    if (!seen.has(`${evidence.kind}:${key}`)) {
      seen.add(`${evidence.kind}:${key}`);
      result.push(evidence);
    }
  }
  return result;
}
