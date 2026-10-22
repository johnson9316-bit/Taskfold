// 完成证据（card-89）：agent 用 `taskfold submit --evidence` 交的 commit / 文件 / 链接。沿用现有的
// `TaskfoldProof` 结构存（不改格式）：commit 记在 command（`git show <sha40>`），文件与链接记在 url。
// 解析只看 command / url 的形状，不依赖 label，人手加的证明解析为 `undefined`。
// **这个模块必须保持无 Node 依赖**：Control UI 与交付核对（delivery-verify.ts）都用它。
import type { TaskfoldProof, TaskfoldProofStatus } from "./contract/index.js";

export type TaskfoldEvidence =
  | { kind: "commit"; sha: string }
  | { kind: "path"; path: string }
  | { kind: "url"; url: string };

/** 一次 submit 最多带几条证据。 */
export const MAX_SUBMIT_EVIDENCE = 10;

const COMMIT_COMMAND = /^git show ([0-9a-f]{40})$/;
const FULL_SHA = /^[0-9a-f]{40}$/;

export function evidenceToProofInput(evidence: TaskfoldEvidence): {
  status: TaskfoldProofStatus;
  label: string;
  command?: string;
  url?: string;
} {
  switch (evidence.kind) {
    case "commit":
      return { status: "passed", label: `commit ${evidence.sha.slice(0, 7)}`, command: `git show ${evidence.sha}` };
    case "path":
      return { status: "passed", label: `file ${evidence.path}`, url: evidence.path };
    case "url": {
      let host = evidence.url;
      try {
        host = new URL(evidence.url).host || evidence.url;
      } catch {
        // 原样当 label
      }
      return { status: "passed", label: `link ${host}`, url: evidence.url };
    }
  }
}

export function parseEvidenceProof(proof: Pick<TaskfoldProof, "command" | "url">): TaskfoldEvidence | undefined {
  const commit = proof.command ? COMMIT_COMMAND.exec(proof.command) : null;
  if (commit) {
    return { kind: "commit", sha: commit[1]! };
  }
  if (proof.url?.startsWith("./")) {
    return { kind: "path", path: proof.url };
  }
  if (proof.url && /^https?:\/\//i.test(proof.url)) {
    return { kind: "url", url: proof.url };
  }
  return undefined;
}

/** 校验一条（未经检查的）证据的形状；路径与 SHA 是否真实存在由调用方（CLI）在本机确认。 */
export function normalizeEvidence(value: unknown): TaskfoldEvidence | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "commit" && typeof record.sha === "string" && FULL_SHA.test(record.sha)) {
    return { kind: "commit", sha: record.sha };
  }
  if (record.kind === "path" && typeof record.path === "string" && /^\.\/\S/.test(record.path) && record.path.length <= 2000) {
    return { kind: "path", path: record.path };
  }
  if (record.kind === "url" && typeof record.url === "string" && /^https?:\/\/\S+$/i.test(record.url) && record.url.length <= 2000) {
    return { kind: "url", url: record.url };
  }
  return undefined;
}
