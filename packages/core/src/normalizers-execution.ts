import { randomUUID } from "node:crypto";
import {
  TASKFOLD_ATTEMPT_STATUSES,
  TASKFOLD_DELIVERY_IMPLEMENTATION_STATES,
  TASKFOLD_DELIVERY_RELEASE_STATES,
  TASKFOLD_DELIVERY_VERIFICATION_STATES,
  TASKFOLD_DIAGNOSTIC_KINDS,
  TASKFOLD_DIAGNOSTIC_SEVERITIES,
  TASKFOLD_EXECUTION_MODES,
  TASKFOLD_EXECUTION_STATUSES,
  TASKFOLD_NOTIFICATION_KINDS,
  TASKFOLD_PROOF_STATUSES,
  type TaskfoldArtifact,
  type TaskfoldAttachment,
  type TaskfoldAttemptStatus,
  type TaskfoldAutomation,
  type TaskfoldClaim,
  type TaskfoldDelivery,
  type TaskfoldDeliveryImplementationState,
  type TaskfoldDeliveryReleaseState,
  type TaskfoldDeliveryVerificationState,
  type TaskfoldDiagnostic,
  type TaskfoldDiagnosticAction,
  type TaskfoldDiagnosticKind,
  type TaskfoldDiagnosticSeverity,
  type TaskfoldExecution,
  type TaskfoldExecutionMode,
  type TaskfoldExecutionStatus,
  type TaskfoldLaunchState,
  type TaskfoldMetadata,
  type TaskfoldNotification,
  type TaskfoldNotificationKind,
  type TaskfoldProof,
  type TaskfoldProofStatus,
  type TaskfoldRunAttempt,
  type TaskfoldWorkerLog,
  type TaskfoldWorkerProtocol,
} from "./contract/index.js";
import { taskfoldCardImageExtensionForMime, taskfoldCardImageMimeType } from "./file-store-card-images.js";
import {
  normalizeBoardId,
  normalizeBoundedString,
  normalizeOptionalBoundedString,
  normalizeOptionalString,
  normalizePositiveInteger,
  normalizeStringList,
  normalizeTimestamp,
  normalizeWorkspace,
} from "./normalizers-board.js";
import { MAX_ATTACHMENT_BYTES, MAX_CARD_PROOF } from "./store-constants.js";
import type {
  TaskfoldAttachmentInput,
  TaskfoldCardImageInput,
  TaskfoldProofInput,
} from "./store-inputs.js";

function normalizeDeliveryState<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fieldName: string,
): T | undefined {
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }
  if (!allowed.includes(value as T)) {
    throw new Error(`${fieldName} must be one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}

export function normalizeDelivery(
  value: unknown,
  fallback?: TaskfoldDelivery,
  now = Date.now(),
): TaskfoldDelivery | undefined {
  if (value === null) {
    return undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fallback;
  }
  const record = value as Record<string, unknown>;
  const readText = (
    key: "objective" | "deliverySummary" | "openItems",
    maxLength: number,
    fieldName: string,
  ) =>
    Object.hasOwn(record, key)
      ? normalizeOptionalBoundedString(record[key], maxLength, fieldName)
      : fallback?.[key];
  const implementationState = Object.hasOwn(record, "implementationState")
    ? normalizeDeliveryState(
        record.implementationState,
        TASKFOLD_DELIVERY_IMPLEMENTATION_STATES,
        "implementation state",
      )
    : fallback?.implementationState;
  const verificationState = Object.hasOwn(record, "verificationState")
    ? normalizeDeliveryState(
        record.verificationState,
        TASKFOLD_DELIVERY_VERIFICATION_STATES,
        "verification state",
      )
    : fallback?.verificationState;
  const releaseState = Object.hasOwn(record, "releaseState")
    ? normalizeDeliveryState(
        record.releaseState,
        TASKFOLD_DELIVERY_RELEASE_STATES,
        "release state",
      )
    : fallback?.releaseState;
  const delivery: Omit<TaskfoldDelivery, "updatedAt"> = {
    ...(readText("objective", 2000, "delivery objective")
      ? { objective: readText("objective", 2000, "delivery objective") }
      : {}),
    ...(readText("deliverySummary", 4000, "delivery summary")
      ? { deliverySummary: readText("deliverySummary", 4000, "delivery summary") }
      : {}),
    ...(readText("openItems", 4000, "delivery open items")
      ? { openItems: readText("openItems", 4000, "delivery open items") }
      : {}),
    ...(implementationState
      ? { implementationState: implementationState as TaskfoldDeliveryImplementationState }
      : {}),
    ...(verificationState
      ? { verificationState: verificationState as TaskfoldDeliveryVerificationState }
      : {}),
    ...(releaseState ? { releaseState: releaseState as TaskfoldDeliveryReleaseState } : {}),
  };
  return Object.keys(delivery).length ? { ...delivery, updatedAt: now } : undefined;
}

function normalizeLaunchTimestamp(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined;
}

function normalizeLaunchString(value: unknown, maxLength: number): string | undefined {
  const normalized = normalizeOptionalString(value);
  return normalized && normalized.length <= maxLength ? normalized : undefined;
}

/**
 * Normalizes `card.metadata.automation.launch` (需求/15.7 §4.1). A malformed
 * payload for any phase normalizes to `undefined` rather than throwing —
 * launch state is trusted-internal-writer-only (see the trust gate in
 * {@link normalizeAutomation}), so a bad payload here means a bug in that
 * writer, not a hostile external input worth surfacing as a thrown error.
 */
function normalizeLaunchState(value: unknown): TaskfoldLaunchState | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const requestedSessionKey = normalizeLaunchString(record.requestedSessionKey, 240);
  const provisionalRunId = normalizeLaunchString(record.provisionalRunId, 160);
  const preparedAt = normalizeLaunchTimestamp(record.preparedAt);
  const preparedBy = normalizeLaunchString(record.preparedBy, 160);
  if (!requestedSessionKey || !provisionalRunId || preparedAt === undefined || !preparedBy) {
    return undefined;
  }
  const identity = { requestedSessionKey, provisionalRunId, preparedAt, preparedBy };
  if (record.phase === "prepared") {
    return { phase: "prepared", ...identity };
  }
  if (record.phase === "accepted") {
    const acceptedAt = normalizeLaunchTimestamp(record.acceptedAt);
    const acceptedSessionKey = normalizeLaunchString(record.acceptedSessionKey, 240);
    const acceptedRunId = normalizeLaunchString(record.acceptedRunId, 160);
    return acceptedAt === undefined || !acceptedSessionKey
      ? undefined
      : {
          phase: "accepted",
          ...identity,
          acceptedAt,
          acceptedSessionKey,
          ...(acceptedRunId ? { acceptedRunId } : {}),
        };
  }
  if (record.phase === "failed") {
    const failedAt = normalizeLaunchTimestamp(record.failedAt);
    const reason = normalizeLaunchString(record.reason, 800);
    return failedAt === undefined || !reason
      ? undefined
      : { phase: "failed", ...identity, failedAt, reason };
  }
  return undefined;
}

function removeUndefinedAutomationFields(automation: TaskfoldAutomation): TaskfoldAutomation {
  const next = { ...automation };
  for (const key of [
    "tenant",
    "boardId",
    "createdByCardId",
    "idempotencyKey",
    "skills",
    "workspace",
    "workspaceAccess",
    "maxRuntimeSeconds",
    "maxRetries",
    "scheduledAt",
    "summary",
    "createdCardIds",
    "dispatchCount",
    "lastDispatchAt",
    "launch",
  ] as const) {
    const value = next[key];
    if (
      value === undefined ||
      (Array.isArray(value) && value.length === 0) ||
      (typeof value === "object" && value !== null && Object.keys(value).length === 0)
    ) {
      delete next[key];
    }
  }
  return next;
}

export function normalizeAutomation(
  value: unknown,
  fallback: TaskfoldAutomation = {},
  options: { allowLaunchState?: boolean } = {},
): TaskfoldAutomation | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return Object.keys(fallback).length ? fallback : undefined;
  }
  const record = value as Record<string, unknown>;
  const tenant = normalizeBoundedString(record.tenant, fallback.tenant, 80, "tenant");
  const boardId = Object.hasOwn(record, "boardId")
    ? normalizeBoardId(record.boardId, fallback.boardId)
    : fallback.boardId;
  const createdByCardId = normalizeBoundedString(
    record.createdByCardId,
    fallback.createdByCardId,
    120,
    "created by card id",
  );
  const idempotencyKey = normalizeBoundedString(
    record.idempotencyKey,
    fallback.idempotencyKey,
    160,
    "idempotency key",
  );
  const summary = normalizeBoundedString(record.summary, fallback.summary, 2000, "summary");
  const skills = Object.hasOwn(record, "skills")
    ? normalizeStringList(record.skills, "skills")
    : fallback.skills;
  const createdCardIds = Object.hasOwn(record, "createdCardIds")
    ? normalizeStringList(record.createdCardIds, "created card ids", 120)
    : fallback.createdCardIds;
  const scheduledAt = Object.hasOwn(record, "scheduledAt")
    ? normalizeTimestamp(record.scheduledAt, 0) || undefined
    : fallback.scheduledAt;
  const maxRuntimeSeconds = Object.hasOwn(record, "maxRuntimeSeconds")
    ? normalizePositiveInteger(record.maxRuntimeSeconds, "max runtime seconds")
    : fallback.maxRuntimeSeconds;
  const maxRetries = Object.hasOwn(record, "maxRetries")
    ? normalizePositiveInteger(record.maxRetries, "max retries")
    : fallback.maxRetries;
  const dispatchCount = Object.hasOwn(record, "dispatchCount")
    ? normalizeTimestamp(record.dispatchCount, 0) || undefined
    : fallback.dispatchCount;
  const lastDispatchAt = Object.hasOwn(record, "lastDispatchAt")
    ? normalizeTimestamp(record.lastDispatchAt, 0) || undefined
    : fallback.lastDispatchAt;
  const workspace = Object.hasOwn(record, "workspace")
    ? normalizeWorkspace(record.workspace, fallback.workspace)
    : fallback.workspace;
  // Raw metadata preserves host-issued authority but cannot mint or widen it.
  const workspaceAccess = fallback.workspaceAccess;
  // Trust gate for launch state: only the internal write paths that pass
  // `allowLaunchState: true` (store-core.ts's `updateCard`, gated in turn by
  // `allowAutomationLaunch`) may set `launch` from the incoming record. Every
  // other caller — including the public `store.update()` gateway/tool entry
  // point — silently carries the existing value forward instead, so an
  // external write can never mint or clobber a launch phase (需求/15.7 §4.1).
  const launch = normalizeLaunchState(
    options.allowLaunchState && Object.hasOwn(record, "launch") ? record.launch : fallback.launch,
  );
  const next = removeUndefinedAutomationFields({
    ...(tenant ? { tenant } : {}),
    ...(boardId ? { boardId } : {}),
    ...(createdByCardId ? { createdByCardId } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
    ...(skills?.length ? { skills } : {}),
    ...(workspace ? { workspace } : {}),
    ...(workspaceAccess ? { workspaceAccess } : {}),
    ...(maxRuntimeSeconds ? { maxRuntimeSeconds } : {}),
    ...(maxRetries ? { maxRetries } : {}),
    ...(scheduledAt ? { scheduledAt } : {}),
    ...(summary ? { summary } : {}),
    ...(createdCardIds?.length ? { createdCardIds } : {}),
    ...(dispatchCount ? { dispatchCount } : {}),
    ...(lastDispatchAt ? { lastDispatchAt } : {}),
    ...(launch ? { launch } : {}),
  });
  return Object.keys(next).length ? next : undefined;
}

export function deriveChildIdempotencyKey(
  parentKey: string | undefined,
  index: number,
): string | undefined {
  if (!parentKey) {
    return undefined;
  }
  const key = `${parentKey}:child:${index}`;
  return key.length <= 160 ? key : undefined;
}

function normalizeExecutionMode(
  value: unknown,
  fallback: TaskfoldExecutionMode,
): TaskfoldExecutionMode {
  if (
    typeof value === "string" &&
    TASKFOLD_EXECUTION_MODES.includes(value as TaskfoldExecutionMode)
  ) {
    return value as TaskfoldExecutionMode;
  }
  return fallback;
}

function normalizeExecutionStatus(
  value: unknown,
  fallback: TaskfoldExecutionStatus,
): TaskfoldExecutionStatus {
  if (
    typeof value === "string" &&
    TASKFOLD_EXECUTION_STATUSES.includes(value as TaskfoldExecutionStatus)
  ) {
    return value as TaskfoldExecutionStatus;
  }
  return fallback;
}

function normalizeAttemptStatus(
  value: unknown,
  fallback: TaskfoldAttemptStatus,
): TaskfoldAttemptStatus {
  if (
    typeof value === "string" &&
    TASKFOLD_ATTEMPT_STATUSES.includes(value as TaskfoldAttemptStatus)
  ) {
    return value as TaskfoldAttemptStatus;
  }
  return fallback;
}

function normalizeProofStatus(
  value: unknown,
  fallback: TaskfoldProofStatus,
): TaskfoldProofStatus {
  if (
    typeof value === "string" &&
    TASKFOLD_PROOF_STATUSES.includes(value as TaskfoldProofStatus)
  ) {
    return value as TaskfoldProofStatus;
  }
  return fallback;
}

export function normalizeAttempt(value: unknown): TaskfoldRunAttempt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id);
  const startedAt = normalizeTimestamp(record.startedAt, 0);
  if (!id || !startedAt) {
    return null;
  }
  const endedAt = normalizeTimestamp(record.endedAt, 0);
  const sessionKey = normalizeOptionalString(record.sessionKey);
  const runId = normalizeOptionalString(record.runId);
  const error = normalizeBoundedString(record.error, undefined, 800, "attempt error");
  const engine = normalizeBoundedString(record.engine, undefined, 160, "attempt engine");
  const model = normalizeBoundedString(record.model, undefined, 160, "attempt model");
  const promptVersion =
    typeof record.promptVersion === "number" &&
    Number.isSafeInteger(record.promptVersion) &&
    record.promptVersion > 0
      ? record.promptVersion
      : undefined;
  return {
    id,
    status: normalizeAttemptStatus(record.status, "running"),
    startedAt,
    ...(endedAt ? { endedAt } : {}),
    ...(engine ? { engine } : {}),
    ...(typeof record.mode === "string" &&
    TASKFOLD_EXECUTION_MODES.includes(record.mode as TaskfoldExecutionMode)
      ? { mode: record.mode as TaskfoldExecutionMode }
      : {}),
    ...(model ? { model } : {}),
    ...(sessionKey ? { sessionKey } : {}),
    ...(runId ? { runId } : {}),
    ...(error ? { error } : {}),
    ...(promptVersion !== undefined ? { promptVersion } : {}),
  };
}

export function normalizeProof(value: unknown): TaskfoldProof | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id);
  const createdAt = normalizeTimestamp(record.createdAt, 0);
  if (!id || !createdAt) {
    return null;
  }
  const label = normalizeBoundedString(record.label, undefined, 160, "proof label");
  const command = normalizeBoundedString(record.command, undefined, 1000, "proof command");
  const url = normalizeBoundedString(record.url, undefined, 2000, "proof URL");
  const note = normalizeBoundedString(record.note, undefined, 2000, "proof note");
  return {
    id,
    status: normalizeProofStatus(record.status, "unknown"),
    createdAt,
    ...(label ? { label } : {}),
    ...(command ? { command } : {}),
    ...(url ? { url } : {}),
    ...(note ? { note } : {}),
  };
}

export function normalizeArtifact(value: unknown): TaskfoldArtifact | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id) ?? randomUUID();
  const createdAt = normalizeTimestamp(record.createdAt, Date.now());
  const label = normalizeBoundedString(record.label, undefined, 160, "artifact label");
  const url = normalizeBoundedString(record.url, undefined, 2000, "artifact URL");
  const artifactPath = normalizeBoundedString(record.path, undefined, 2000, "artifact path");
  const mimeType = normalizeBoundedString(record.mimeType, undefined, 160, "artifact MIME type");
  if (!url && !artifactPath) {
    return null;
  }
  return {
    id,
    createdAt,
    ...(label ? { label } : {}),
    ...(url ? { url } : {}),
    ...(artifactPath ? { path: artifactPath } : {}),
    ...(mimeType ? { mimeType } : {}),
  };
}

export function normalizeAttachment(value: unknown): TaskfoldAttachment | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id);
  const cardId = normalizeBoundedString(record.cardId, undefined, 120, "card id");
  const fileName = normalizeBoundedString(record.fileName, undefined, 240, "attachment file name");
  const createdAt = normalizeTimestamp(record.createdAt, 0);
  const byteSize =
    typeof record.byteSize === "number" && Number.isFinite(record.byteSize)
      ? Math.max(0, Math.trunc(record.byteSize))
      : 0;
  if (!id || !cardId || !fileName || !createdAt || byteSize <= 0) {
    return null;
  }
  const mimeType = normalizeBoundedString(record.mimeType, undefined, 160, "attachment MIME type");
  const note = normalizeBoundedString(record.note, undefined, 400, "attachment note");
  return {
    id,
    cardId,
    createdAt,
    fileName,
    byteSize,
    ...(mimeType ? { mimeType } : {}),
    ...(note ? { note } : {}),
  };
}

export function normalizeWorkerLog(value: unknown): TaskfoldWorkerLog | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id);
  const message = normalizeBoundedString(record.message, undefined, 800, "worker log message");
  const createdAt = normalizeTimestamp(record.createdAt, 0);
  if (!id || !message || !createdAt) {
    return null;
  }
  const level =
    record.level === "warning" || record.level === "error" || record.level === "info"
      ? record.level
      : "info";
  const sessionKey = normalizeBoundedString(record.sessionKey, undefined, 240, "session key");
  const runId = normalizeBoundedString(record.runId, undefined, 160, "run id");
  return {
    id,
    level,
    message,
    createdAt,
    ...(sessionKey ? { sessionKey } : {}),
    ...(runId ? { runId } : {}),
  };
}

export function normalizeWorkerProtocol(
  value: unknown,
  fallback?: TaskfoldWorkerProtocol,
): TaskfoldWorkerProtocol | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fallback;
  }
  const record = value as Record<string, unknown>;
  const state =
    record.state === "idle" ||
    record.state === "running" ||
    record.state === "completed" ||
    record.state === "blocked" ||
    record.state === "violated"
      ? record.state
      : fallback?.state;
  if (!state) {
    return undefined;
  }
  const updatedAt = normalizeTimestamp(record.updatedAt, fallback?.updatedAt ?? Date.now());
  const detail = normalizeBoundedString(record.detail, fallback?.detail, 800, "protocol detail");
  return {
    state,
    updatedAt,
    ...(detail ? { detail } : {}),
  };
}

export function normalizeAttachmentInput(
  cardId: string,
  input: TaskfoldAttachmentInput,
  now: number,
): { attachment: TaskfoldAttachment; contentBase64: string } {
  const fileName = normalizeBoundedString(input.fileName, undefined, 240, "attachment file name");
  if (!fileName) {
    throw new Error("attachment fileName is required.");
  }
  const contentBase64 =
    typeof input.contentBase64 === "string" && input.contentBase64
      ? input.contentBase64
      : undefined;
  if (!contentBase64) {
    throw new Error("attachment contentBase64 is required.");
  }
  if (
    !/^[A-Za-z0-9+/]*={0,2}$/.test(contentBase64) ||
    contentBase64.length % 4 !== 0 ||
    contentBase64.length > Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4
  ) {
    throw new Error("attachment contentBase64 must be canonical base64.");
  }
  const decoded = Buffer.from(contentBase64, "base64");
  if (decoded.toString("base64") !== contentBase64) {
    throw new Error("attachment contentBase64 must be canonical base64.");
  }
  const byteSize = decoded.length;
  if (byteSize <= 0 || byteSize > MAX_ATTACHMENT_BYTES) {
    throw new Error(`attachment must be between 1 and ${MAX_ATTACHMENT_BYTES} bytes.`);
  }
  const mimeType = normalizeBoundedString(input.mimeType, undefined, 160, "attachment MIME type");
  const note = normalizeBoundedString(input.note, undefined, 400, "attachment note");
  const attachment: TaskfoldAttachment = {
    id: randomUUID(),
    cardId,
    createdAt: now,
    fileName,
    byteSize,
    ...(mimeType ? { mimeType } : {}),
    ...(note ? { note } : {}),
  };
  return { attachment, contentBase64 };
}

/** 卡片图片入参：不设大小上限（传输层自有限制），只校验 base64 规范与图片类型白名单。 */
export function normalizeCardImageInput(input: TaskfoldCardImageInput): {
  extension: string;
  mimeType: string;
  bytes: Buffer;
} {
  const contentBase64 =
    typeof input.contentBase64 === "string" && input.contentBase64 ? input.contentBase64 : undefined;
  if (!contentBase64) {
    throw new Error("card image contentBase64 is required.");
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(contentBase64) || contentBase64.length % 4 !== 0) {
    throw new Error("card image contentBase64 must be canonical base64.");
  }
  const bytes = Buffer.from(contentBase64, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== contentBase64) {
    throw new Error("card image contentBase64 must be canonical base64.");
  }
  const declaredMime = typeof input.mimeType === "string" ? input.mimeType.trim() : "";
  const fileName = typeof input.fileName === "string" ? input.fileName.trim() : "";
  const fileExtension = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase() : "";
  const extension =
    (declaredMime ? taskfoldCardImageExtensionForMime(declaredMime) : undefined) ??
    (taskfoldCardImageMimeType(fileExtension) ? fileExtension : undefined);
  if (!extension) {
    throw new Error(
      "card image must be png, jpeg, gif, webp, avif or bmp (set mimeType or a matching fileName extension).",
    );
  }
  return { extension, mimeType: taskfoldCardImageMimeType(extension)!, bytes };
}

export function normalizeClaim(value: unknown, fallback?: TaskfoldClaim): TaskfoldClaim | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fallback;
  }
  const record = value as Record<string, unknown>;
  const ownerId = normalizeBoundedString(record.ownerId, fallback?.ownerId, 120, "claim owner");
  const token = normalizeBoundedString(record.token, fallback?.token, 160, "claim token");
  const claimedAt = normalizeTimestamp(record.claimedAt, fallback?.claimedAt ?? Date.now());
  const lastHeartbeatAt = normalizeTimestamp(
    record.lastHeartbeatAt,
    fallback?.lastHeartbeatAt ?? claimedAt,
  );
  const expiresAt = normalizeTimestamp(record.expiresAt, fallback?.expiresAt ?? 0);
  if (!ownerId || !token || !claimedAt || !lastHeartbeatAt) {
    return undefined;
  }
  return {
    ownerId,
    token,
    claimedAt,
    lastHeartbeatAt,
    ...(expiresAt ? { expiresAt } : {}),
  };
}

function normalizeDiagnosticAction(value: unknown): TaskfoldDiagnosticAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const kind =
    record.kind === "claim" ||
    record.kind === "unblock" ||
    record.kind === "reassign" ||
    record.kind === "add_proof" ||
    record.kind === "open_session"
      ? record.kind
      : undefined;
  const label = normalizeBoundedString(record.label, undefined, 120, "diagnostic action label");
  return kind && label ? { kind, label } : null;
}

export function normalizeDiagnostic(value: unknown): TaskfoldDiagnostic | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const kind = TASKFOLD_DIAGNOSTIC_KINDS.includes(record.kind as TaskfoldDiagnosticKind)
    ? (record.kind as TaskfoldDiagnosticKind)
    : undefined;
  const severity = TASKFOLD_DIAGNOSTIC_SEVERITIES.includes(
    record.severity as TaskfoldDiagnosticSeverity,
  )
    ? (record.severity as TaskfoldDiagnosticSeverity)
    : "warning";
  const title = normalizeBoundedString(record.title, undefined, 160, "diagnostic title");
  const detail = normalizeBoundedString(record.detail, undefined, 800, "diagnostic detail");
  const firstSeenAt = normalizeTimestamp(record.firstSeenAt, Date.now());
  const lastSeenAt = normalizeTimestamp(record.lastSeenAt, firstSeenAt);
  if (!kind || !title || !detail) {
    return null;
  }
  return {
    kind,
    severity,
    title,
    detail,
    firstSeenAt,
    lastSeenAt,
    count:
      typeof record.count === "number" && Number.isFinite(record.count)
        ? Math.max(1, Math.trunc(record.count))
        : 1,
    actions: Array.isArray(record.actions)
      ? record.actions
          .map(normalizeDiagnosticAction)
          .filter((action): action is TaskfoldDiagnosticAction => action !== null)
          .slice(0, 4)
      : [],
  };
}

export function normalizeNotification(value: unknown): TaskfoldNotification | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id) ?? randomUUID();
  const kind = TASKFOLD_NOTIFICATION_KINDS.includes(record.kind as TaskfoldNotificationKind)
    ? (record.kind as TaskfoldNotificationKind)
    : undefined;
  const createdAt = normalizeTimestamp(record.createdAt, Date.now());
  const sequence = normalizeTimestamp(record.sequence, 0) || undefined;
  const message = normalizeBoundedString(record.message, undefined, 240, "notification message");
  if (!kind || !message) {
    return null;
  }
  const sessionKey = normalizeBoundedString(record.sessionKey, undefined, 240, "session key");
  const runId = normalizeBoundedString(record.runId, undefined, 120, "run id");
  return {
    id,
    kind,
    createdAt,
    ...(sequence ? { sequence } : {}),
    message,
    ...(sessionKey ? { sessionKey } : {}),
    ...(runId ? { runId } : {}),
  };
}

export function normalizeProofInput(input: TaskfoldProofInput, now: number): TaskfoldProof {
  const label = normalizeBoundedString(input.label, undefined, 160, "proof label");
  const command = normalizeBoundedString(input.command, undefined, 1000, "proof command");
  const url = normalizeBoundedString(input.url, undefined, 2000, "proof URL");
  const note = normalizeBoundedString(input.note, undefined, 2000, "proof note");
  return {
    id: randomUUID(),
    status: normalizeProofStatus(input.status, "unknown"),
    createdAt: now,
    ...(label ? { label } : {}),
    ...(command ? { command } : {}),
    ...(url ? { url } : {}),
    ...(note ? { note } : {}),
  };
}

function completionProofConflicts(existing: TaskfoldProof, completion: TaskfoldProof): boolean {
  return (["label", "command", "url", "note"] as const).some(
    (field) => completion[field] !== undefined && completion[field] !== existing[field],
  );
}

export function appendCompletionProof(
  existing: readonly TaskfoldProof[] | undefined,
  proof: TaskfoldProof,
  proofId?: string,
): TaskfoldProof[] {
  const entries = [...(existing ?? [])];
  if (!proofId) {
    return [...entries, proof].slice(-MAX_CARD_PROOF);
  }
  const index = entries.findIndex((entry) => entry.id === proofId);
  const pending = index >= 0 ? entries[index] : undefined;
  if (!pending) {
    throw new Error(`proof not found: ${proofId}`);
  }
  if (proof.status === "unknown") {
    throw new Error("completion proof status must be passed, failed, or skipped.");
  }
  if (completionProofConflicts(pending, proof)) {
    throw new Error(`completion proof does not match pending proof: ${proofId}`);
  }
  if (pending.status !== "unknown") {
    if (pending.status !== proof.status) {
      throw new Error(`completion proof status does not match existing proof: ${proofId}`);
    }
    return entries.slice(-MAX_CARD_PROOF);
  }
  // A proof id is the durable correlation boundary between a separately recorded check and its
  // completion. Preserve the original evidence identity and timestamp while resolving its status.
  entries[index] = { ...pending, status: proof.status };
  return entries.slice(-MAX_CARD_PROOF);
}

function removeUndefinedExecutionFields(execution: TaskfoldExecution): TaskfoldExecution {
  const next = { ...execution };
  if (next.engine === undefined) {
    delete next.engine;
  }
  if (next.model === undefined) {
    delete next.model;
  }
  if (next.sessionKey === undefined) {
    delete next.sessionKey;
  }
  if (next.runId === undefined) {
    delete next.runId;
  }
  return next;
}

export function normalizeExecution(value: unknown): TaskfoldExecution | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const now = Date.now();
  // Preserve historical labels as written; old hardcoded "codex" rows cannot be inferred safely.
  const engine = normalizeBoundedString(record.engine, undefined, 160, "execution engine");
  const model = normalizeBoundedString(record.model, undefined, 160, "execution model");
  const normalizedId = normalizeOptionalString(record.id);
  const sessionKey = normalizeOptionalString(record.sessionKey);
  const runId = normalizeOptionalString(record.runId);
  if (!normalizedId && !engine && !model && !sessionKey && !runId) {
    return undefined;
  }
  const id = normalizedId ?? randomUUID();
  const startedAt = normalizeTimestamp(record.startedAt, now);
  const updatedAt = normalizeTimestamp(record.updatedAt, startedAt);
  return {
    id,
    kind: "agent-session",
    mode: normalizeExecutionMode(record.mode, "autonomous"),
    status: normalizeExecutionStatus(record.status, "idle"),
    startedAt,
    updatedAt,
    ...(engine ? { engine } : {}),
    ...(model ? { model } : {}),
    ...(sessionKey ? { sessionKey } : {}),
    ...(runId ? { runId } : {}),
  };
}

export function syncExecutionSessionKey(
  execution: TaskfoldExecution | undefined,
  sessionKey: string | undefined,
): TaskfoldExecution | undefined {
  if (!execution) {
    return undefined;
  }
  return removeUndefinedExecutionFields({
    ...execution,
    sessionKey,
    updatedAt: Date.now(),
  });
}

export function clearDiagnostics(
  metadata: TaskfoldMetadata | undefined,
  kinds: readonly TaskfoldDiagnosticKind[],
): TaskfoldMetadata {
  if (!metadata?.diagnostics) {
    return metadata ?? {};
  }
  return {
    ...metadata,
    diagnostics: metadata.diagnostics.filter((entry) => !kinds.includes(entry.kind)),
  };
}
