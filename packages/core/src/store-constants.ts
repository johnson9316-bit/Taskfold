import type { TaskfoldClaim } from "./contract/index.js";
import {
  MAX_DATE_TIMESTAMP_MS,
  resolveExpiresAtMsFromDurationMs,
} from "./sdk-utils.js";

export const POSITION_STEP = 1000;
export const MAX_CARDS = 2000;
export const MAX_CARD_EVENTS = 50;
export const MAX_CARD_ATTEMPTS = 30;
export const MAX_CARD_COMMENTS = 50;
export const MAX_CARD_LINKS = 50;
export const MAX_CARD_PROOF = 40;
export const MAX_CARD_ARTIFACTS = 40;
export const MAX_CARD_ATTACHMENTS = 20;
export const MAX_ATTACHMENT_ENTRIES = MAX_CARDS * (MAX_CARD_ATTACHMENTS + 1);
export const MAX_CARD_WORKER_LOGS = 40;
export const MAX_ATTACHMENT_BYTES = 256 * 1024;
export const MAX_CARD_DIAGNOSTICS = 12;
export const MAX_CARD_NOTIFICATIONS = 20;
export const MAX_CARD_METADATA_BYTES = 24 * 1024;
/**
 * 需求子树的最大层数（需求/24 §三 R2，对齐 GitHub 的 8 层）：最顶层需求是第 1 层，
 * 它的最深后代不得超过这一层。挂载是唯一能加深层级的入口，校验在
 * `store-core.ts` 的 `assertRequirementMountAllowed`。
 */
export const MAX_REQUIREMENT_DEPTH = 8;
export const DEFAULT_CLAIM_TTL_MS = 30 * 60 * 1000;
export const READY_STRANDED_MS = 60 * 60 * 1000;
export const RUNNING_HEARTBEAT_STALE_MS = 20 * 60 * 1000;
export const BLOCKED_TOO_LONG_MS = 24 * 60 * 60 * 1000;
const CLAIM_RECLAIM_MS = 5 * 60 * 1000;

/** Revision assigned to a freshly created card before its first update. */
export const TASKFOLD_INITIAL_CARD_REVISION = 1;

/**
 * Worker-prompt version, recorded on every run attempt so runs stay attributable
 * to the prompt that drove them. Bump it from `worker-prompt.ts` — which owns the
 * prompt itself — on any change that could alter worker behavior. It lives here
 * only because both the prompt builder and the attempt recorder need it, and this
 * is the module neither of them depends on transitively.
 */
export const TASKFOLD_PROMPT_VERSION = 2;

/**
 * Next monotonic revision for a card write. Rows persisted before the revision
 * column existed read back as 0, so an absent or non-finite value still advances.
 */
export function nextTaskfoldCardRevision(current: number | undefined): number {
  return Number.isSafeInteger(current) && (current as number) > 0
    ? (current as number) + 1
    : TASKFOLD_INITIAL_CARD_REVISION;
}

export function isTaskfoldClaimReclaimable(
  claim: TaskfoldClaim | undefined,
  now: number,
): boolean {
  return Boolean(claim?.expiresAt && now - claim.expiresAt > CLAIM_RECLAIM_MS);
}

export function secondsToDurationMs(seconds: number): number {
  const ms = Math.trunc(seconds) * 1000;
  return Number.isFinite(ms)
    ? Math.min(MAX_DATE_TIMESTAMP_MS, Math.max(1, ms))
    : MAX_DATE_TIMESTAMP_MS;
}

export function addTaskfoldDurationMs(now: number, durationMs: number): number {
  return resolveExpiresAtMsFromDurationMs(durationMs, { nowMs: now }) ?? MAX_DATE_TIMESTAMP_MS;
}
