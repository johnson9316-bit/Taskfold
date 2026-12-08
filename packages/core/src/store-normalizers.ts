import {
  TASKFOLD_CARD_KINDS,
  TASKFOLD_EVENT_KINDS,
  TASKFOLD_LINK_TYPES,
  TASKFOLD_PRIORITIES,
  TASKFOLD_TEMPLATE_IDS,
  type TaskfoldArtifact,
  type TaskfoldAttachment,
  type TaskfoldCardKind,
  type TaskfoldComment,
  type TaskfoldDiagnostic,
  type TaskfoldEvent,
  type TaskfoldEventKind,
  type TaskfoldLink,
  type TaskfoldLinkType,
  type TaskfoldMetadata,
  type TaskfoldNotification,
  type TaskfoldPriority,
  type TaskfoldProof,
  type TaskfoldQuestion,
  type TaskfoldRunAttempt,
  type TaskfoldStatus,
  type TaskfoldTemplateId,
  type TaskfoldWorkerLog,
} from "./contract/index.js";
import { capCardQuestions, parseTaskfoldQuestion } from "./card-questions.js";
import {
  normalizeBoundedString,
  normalizeOptionalString,
  normalizeTimestamp,
} from "./normalizers-board.js";
import {
  normalizeArtifact,
  normalizeAttachment,
  normalizeAttempt,
  normalizeAutomation,
  normalizeClaim,
  normalizeDiagnostic,
  normalizeNotification,
  normalizeProof,
  normalizeWorkerLog,
  normalizeWorkerProtocol,
} from "./normalizers-execution.js";
import {
  TASKFOLD_STATUS_ID_PATTERN,
  UNCONFIGURED_STATUS_REGISTRY,
  resolveCanonicalTaskfoldStatus,
  type TaskfoldStatusRegistry,
} from "./status-registry.js";
import {
  MAX_CARD_ARTIFACTS,
  MAX_CARD_ATTACHMENTS,
  MAX_CARD_ATTEMPTS,
  MAX_CARD_COMMENTS,
  MAX_CARD_DIAGNOSTICS,
  MAX_CARD_EVENTS,
  MAX_CARD_LINKS,
  MAX_CARD_METADATA_BYTES,
  MAX_CARD_NOTIFICATIONS,
  MAX_CARD_PROOF,
  MAX_CARD_WORKER_LOGS,
} from "./store-constants.js";

// 看板偏好的形状与规范化搬到了 `board-view.ts`（经 `normalizers-board.ts` 转出）：那份实现保持
// 无 Node 依赖，Control UI 的浏览器 bundle 直接 import 它。这里继续转出 board 与 execution
// 子模块的全部导出，保持 core 内部与既有调用方完全兼容。
export {
  MAX_TASKFOLD_BOARD_VIEWS,
  TASKFOLD_BOARD_VIEW_ID_PATTERN,
  TASKFOLD_DEFAULT_BOARD_VIEW_ID,
  activeTaskfoldBoardView,
  defaultTaskfoldBoardView,
  deriveUniqueTaskfoldBoardId,
  nextTaskfoldBoardViewId,
  normalizeBoardId,
  normalizeBoardIdRequired,
  normalizeBoardMetadata,
  normalizeBoardView,
  normalizeBoundedString,
  normalizeExternalUrl,
  normalizeNotificationSubscription,
  normalizeOptionalString,
  normalizePosition,
  normalizeStringList,
  normalizeTimestamp,
  toTaskfoldBoardIdSlug,
} from "./normalizers-board.js";

export {
  appendCompletionProof,
  clearDiagnostics,
  deriveChildIdempotencyKey,
  normalizeArtifact,
  normalizeAttachmentInput,
  normalizeAutomation,
  normalizeCardImageInput,
  normalizeDelivery,
  normalizeExecution,
  normalizeProofInput,
  syncExecutionSessionKey,
} from "./normalizers-execution.js";

export function normalizeTitle(value: unknown): string {
  const title = normalizeOptionalString(value);
  if (!title) {
    throw new Error("title is required.");
  }
  if (title.length > 180) {
    throw new Error("title must be 180 characters or fewer.");
  }
  return title;
}

export function normalizeNotes(value: unknown): string | undefined {
  const notes = normalizeOptionalString(value);
  if (!notes) {
    return undefined;
  }
  if (notes.length > 4000) {
    throw new Error("notes must be 4000 characters or fewer.");
  }
  return notes;
}

/** 补丁里的状态 id 原样取出（交给 updateCard 按项目状态集校验 / 翻译旧值）；空值返回 undefined。 */
export function optionalStatusInput(value: unknown): TaskfoldStatus | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * 状态 id 必须属于该项目的状态集（`registry`，默认是过渡默认集）。`fallback` 在没有给值时使用，
 * 不做校验：调用方传的是卡片现有状态或项目的默认状态。
 */
export function normalizeStatus(
  value: unknown,
  fallback: TaskfoldStatus,
  registry: TaskfoldStatusRegistry = UNCONFIGURED_STATUS_REGISTRY,
): TaskfoldStatus {
  if (typeof value !== "string" || !value.trim()) {
    return fallback;
  }
  const trimmed = value.trim();
  if (registry.has(trimmed)) {
    return trimmed;
  }
  const canonical = resolveCanonicalTaskfoldStatus(trimmed);
  if (canonical && registry.has(canonical)) {
    return canonical;
  }
  throw new Error(`status must be one of: ${registry.ids.join(", ")}.`);
}

export function normalizeCardKind(value: unknown, fallback: TaskfoldCardKind = "task"): TaskfoldCardKind {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (typeof value === "string" && (TASKFOLD_CARD_KINDS as readonly string[]).includes(value)) {
    return value as TaskfoldCardKind;
  }
  throw new Error(`card kind must be one of: ${TASKFOLD_CARD_KINDS.join(", ")}.`);
}

export function normalizePriority(value: unknown, fallback: TaskfoldPriority): TaskfoldPriority {
  if (typeof value !== "string" || !value.trim()) {
    return fallback;
  }
  if ((TASKFOLD_PRIORITIES as readonly string[]).includes(value)) {
    return value as TaskfoldPriority;
  }
  throw new Error(`priority must be one of: ${TASKFOLD_PRIORITIES.join(", ")}.`);
}

export function normalizeLabels(value: unknown, fallback: string[] = []): string[] {
  if (value == null) {
    return fallback;
  }
  const entries =
    typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : undefined;
  if (!entries) {
    throw new Error("labels must be an array or comma-separated string.");
  }
  const labels: string[] = [];
  for (const entry of entries) {
    const label = normalizeOptionalString(entry);
    if (!label || labels.includes(label)) {
      continue;
    }
    if (label.length > 40) {
      throw new Error("labels must be 40 characters or fewer.");
    }
    labels.push(label);
    if (labels.length >= 12) {
      break;
    }
  }
  return labels;
}

export function normalizeLinkType(value: unknown, fallback: TaskfoldLinkType): TaskfoldLinkType {
  if (typeof value === "string" && TASKFOLD_LINK_TYPES.includes(value as TaskfoldLinkType)) {
    return value as TaskfoldLinkType;
  }
  return fallback;
}

export function normalizeTemplateId(value: unknown): TaskfoldTemplateId | undefined {
  return typeof value === "string" && TASKFOLD_TEMPLATE_IDS.includes(value as TaskfoldTemplateId)
    ? (value as TaskfoldTemplateId)
    : undefined;
}

function normalizeEvent(value: unknown): TaskfoldEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id);
  const kind = TASKFOLD_EVENT_KINDS.includes(record.kind as TaskfoldEventKind)
    ? (record.kind as TaskfoldEventKind)
    : null;
  const at = normalizeTimestamp(record.at, 0);
  if (!id || !kind || !at) {
    return null;
  }
  // 事件是历史记录：状态可能后来被项目删除或改名，所以只校验形状，不要求仍在当前状态集里。
  const fromStatus =
    typeof record.fromStatus === "string" && TASKFOLD_STATUS_ID_PATTERN.test(record.fromStatus)
      ? record.fromStatus
      : undefined;
  const toStatus =
    typeof record.toStatus === "string" && TASKFOLD_STATUS_ID_PATTERN.test(record.toStatus)
      ? record.toStatus
      : undefined;
  const fromMilestoneId = normalizeBoundedString(
    record.fromMilestoneId,
    undefined,
    120,
    "event source milestone",
  );
  const toMilestoneId = normalizeBoundedString(
    record.toMilestoneId,
    undefined,
    120,
    "event target milestone",
  );
  const sessionKey = normalizeOptionalString(record.sessionKey);
  const runId = normalizeOptionalString(record.runId);
  return {
    id,
    kind,
    at,
    ...(fromStatus ? { fromStatus } : {}),
    ...(toStatus ? { toStatus } : {}),
    ...(fromMilestoneId ? { fromMilestoneId } : {}),
    ...(toMilestoneId ? { toMilestoneId } : {}),
    ...(sessionKey ? { sessionKey } : {}),
    ...(runId ? { runId } : {}),
  };
}

export function normalizeEvents(value: unknown): TaskfoldEvent[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map(normalizeEvent)
    .filter((event): event is TaskfoldEvent => event !== null)
    .slice(-MAX_CARD_EVENTS);
}

function normalizeComment(value: unknown): TaskfoldComment | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id);
  const body = normalizeBoundedString(record.body, undefined, 2000, "comment body");
  const createdAt = normalizeTimestamp(record.createdAt, 0);
  if (!id || !body || !createdAt) {
    return null;
  }
  const updatedAt = normalizeTimestamp(record.updatedAt, 0);
  return { id, body, createdAt, ...(updatedAt ? { updatedAt } : {}) };
}

function normalizeLink(value: unknown): TaskfoldLink | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = normalizeOptionalString(record.id);
  const createdAt = normalizeTimestamp(record.createdAt, 0);
  if (!id || !createdAt) {
    return null;
  }
  const targetCardId = normalizeBoundedString(record.targetCardId, undefined, 120, "link target");
  const title = normalizeBoundedString(record.title, undefined, 180, "link title");
  const url = normalizeBoundedString(record.url, undefined, 2000, "link URL");
  if (!targetCardId && !url) {
    return null;
  }
  return {
    id,
    type: normalizeLinkType(record.type, "relates_to"),
    createdAt,
    ...(targetCardId ? { targetCardId } : {}),
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
  };
}

function isDependencyLink(link: TaskfoldLink): boolean {
  return (
    link.type === "parent" ||
    link.type === "child" ||
    link.type === "contains" ||
    link.type === "contained_by"
  );
}

export function normalizeQuestions(value: readonly unknown[]): TaskfoldQuestion[] {
  return capCardQuestions(
    value.map(parseTaskfoldQuestion).filter((question): question is TaskfoldQuestion => question !== null),
  );
}

export function normalizeMetadata(
  value: unknown,
  fallback: TaskfoldMetadata = {},
  options: {
    allowDependencyLinks?: boolean;
    preserveProofId?: string;
    /** See {@link normalizeAutomation}'s trust gate for `automation.launch`. */
    allowAutomationLaunch?: boolean;
    /**
     * 信任门（card-88）：只有 askQuestion / answerQuestions / withdrawQuestion 传 true。通用的
     * update / create / bulk 补丁里带的 `questions` 一律忽略，保留现有值。
     */
    allowQuestionWrites?: boolean;
  } = {},
): TaskfoldMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return trimMetadataToBudget(fallback, options);
  }
  const record = value as Record<string, unknown>;
  const stale =
    record.stale && typeof record.stale === "object" && !Array.isArray(record.stale)
      ? (record.stale as Record<string, unknown>)
      : null;
  const hasArchivedAt = Object.hasOwn(record, "archivedAt");
  const hasStale = Object.hasOwn(record, "stale");
  const hasBlocked = Object.hasOwn(record, "blocked");
  const hasDispatchReady = Object.hasOwn(record, "dispatchReady");
  const blocked =
    record.blocked && typeof record.blocked === "object" && !Array.isArray(record.blocked)
      ? (record.blocked as Record<string, unknown>)
      : null;
  const hasLifecycleStatusSourceUpdatedAt = Object.hasOwn(record, "lifecycleStatusSourceUpdatedAt");
  const links = Array.isArray(record.links)
    ? record.links.map(normalizeLink).filter((link): link is TaskfoldLink => link !== null)
    : undefined;
  const normalizedLinks =
    links === undefined
      ? fallback.links
      : options.allowDependencyLinks === false
        ? (() => {
            const dependencyLinks = (fallback.links ?? []).filter(isDependencyLink);
            const ordinaryCapacity = Math.max(0, MAX_CARD_LINKS - dependencyLinks.length);
            return [
              ...dependencyLinks.slice(-MAX_CARD_LINKS),
              ...(ordinaryCapacity > 0
                ? links.filter((link) => !isDependencyLink(link)).slice(-ordinaryCapacity)
                : []),
            ];
          })()
        : links.slice(-MAX_CARD_LINKS);
  const normalized = {
    attempts: Array.isArray(record.attempts)
      ? record.attempts
          .map(normalizeAttempt)
          .filter((attempt): attempt is TaskfoldRunAttempt => attempt !== null)
          .slice(-MAX_CARD_ATTEMPTS)
      : fallback.attempts,
    comments: Array.isArray(record.comments)
      ? record.comments
          .map(normalizeComment)
          .filter((comment): comment is TaskfoldComment => comment !== null)
          .slice(-MAX_CARD_COMMENTS)
      : fallback.comments,
    links: normalizedLinks,
    proof: Array.isArray(record.proof)
      ? record.proof
          .map(normalizeProof)
          .filter((proof): proof is TaskfoldProof => proof !== null)
          .slice(-MAX_CARD_PROOF)
      : fallback.proof,
    artifacts: Array.isArray(record.artifacts)
      ? record.artifacts
          .map(normalizeArtifact)
          .filter((artifact): artifact is TaskfoldArtifact => artifact !== null)
          .slice(-MAX_CARD_ARTIFACTS)
      : fallback.artifacts,
    attachments: Array.isArray(record.attachments)
      ? record.attachments
          .map(normalizeAttachment)
          .filter((attachment): attachment is TaskfoldAttachment => attachment !== null)
          .slice(-MAX_CARD_ATTACHMENTS)
      : fallback.attachments,
    workerLogs: Array.isArray(record.workerLogs)
      ? record.workerLogs
          .map(normalizeWorkerLog)
          .filter((log): log is TaskfoldWorkerLog => log !== null)
          .slice(-MAX_CARD_WORKER_LOGS)
      : fallback.workerLogs,
    workerProtocol: Object.hasOwn(record, "workerProtocol")
      ? normalizeWorkerProtocol(record.workerProtocol, fallback.workerProtocol)
      : fallback.workerProtocol,
    automation: Object.hasOwn(record, "automation")
      ? normalizeAutomation(record.automation, fallback.automation, {
          allowLaunchState: options.allowAutomationLaunch,
        })
      : fallback.automation,
    claim: Object.hasOwn(record, "claim")
      ? record.claim
        ? normalizeClaim(record.claim, fallback.claim)
        : undefined
      : fallback.claim,
    diagnostics: Array.isArray(record.diagnostics)
      ? record.diagnostics
          .map(normalizeDiagnostic)
          .filter(
            (diagnosticLocal): diagnosticLocal is TaskfoldDiagnostic => diagnosticLocal !== null,
          )
          .slice(-MAX_CARD_DIAGNOSTICS)
      : fallback.diagnostics,
    notifications: Array.isArray(record.notifications)
      ? record.notifications
          .map(normalizeNotification)
          .filter((notification): notification is TaskfoldNotification => notification !== null)
          .slice(-MAX_CARD_NOTIFICATIONS)
      : fallback.notifications,
    templateId: normalizeTemplateId(record.templateId) ?? fallback.templateId,
    archivedAt: hasArchivedAt
      ? normalizeTimestamp(record.archivedAt, 0) || undefined
      : fallback.archivedAt,
    stale: hasStale
      ? stale
        ? {
            detectedAt: normalizeTimestamp(stale.detectedAt, Date.now()),
            lastSessionUpdatedAt: normalizeTimestamp(stale.lastSessionUpdatedAt, 0) || undefined,
            reason:
              normalizeBoundedString(stale.reason, fallback.stale?.reason, 240, "stale reason") ??
              "Session has not reported recent activity.",
          }
        : undefined
      : fallback.stale,
    lifecycleStatusSourceUpdatedAt: hasLifecycleStatusSourceUpdatedAt
      ? normalizeTimestamp(record.lifecycleStatusSourceUpdatedAt, 0)
      : fallback.lifecycleStatusSourceUpdatedAt,
    failureCount:
      typeof record.failureCount === "number" && Number.isFinite(record.failureCount)
        ? Math.max(0, Math.trunc(record.failureCount))
        : fallback.failureCount,
    // 键存在即表示要改：值为空（undefined / null / false）清除标记。
    blocked: hasBlocked
      ? blocked
        ? {
            at: normalizeTimestamp(blocked.at, Date.now()),
            ...(normalizeBoundedString(blocked.reason, undefined, 400, "blocked reason")
              ? { reason: normalizeBoundedString(blocked.reason, undefined, 400, "blocked reason")! }
              : {}),
          }
        : undefined
      : fallback.blocked,
    dispatchReady: hasDispatchReady ? (record.dispatchReady === true ? true : undefined) : fallback.dispatchReady,
    questions:
      options.allowQuestionWrites && Array.isArray(record.questions)
        ? normalizeQuestions(record.questions)
        : fallback.questions,
  };
  return trimMetadataToBudget(normalized, options);
}

export function removeUndefinedMetadataFields(metadata: TaskfoldMetadata): TaskfoldMetadata {
  const next = { ...metadata };
  for (const key of [
    "attempts",
    "comments",
    "links",
    "proof",
    "artifacts",
    "attachments",
    "workerLogs",
    "workerProtocol",
    "automation",
    "claim",
    "diagnostics",
    "notifications",
    "templateId",
    "archivedAt",
    "stale",
    "lifecycleStatusSourceUpdatedAt",
    "failureCount",
    "blocked",
    "dispatchReady",
    "questions",
  ] as const) {
    const value = next[key];
    if (
      value === undefined ||
      (Array.isArray(value) && value.length === 0) ||
      (typeof value === "number" && value === 0 && key === "failureCount")
    ) {
      delete next[key];
    }
  }
  return next;
}

export function metadataIsEmpty(metadata: TaskfoldMetadata | undefined): boolean {
  return !metadata || Object.keys(metadata).length === 0;
}

function metadataByteSize(metadata: TaskfoldMetadata): number {
  return Buffer.byteLength(JSON.stringify(metadata), "utf8");
}

function dropFirst<T>(items: readonly T[] | undefined): T[] | undefined {
  if (!items?.length) {
    return undefined;
  }
  const next = items.slice(1);
  return next.length ? next : undefined;
}

function dropFirstProofExcept(
  items: readonly TaskfoldProof[] | undefined,
  preserveProofId: string | undefined,
): TaskfoldProof[] | undefined {
  if (!items?.length) {
    return undefined;
  }
  const index = preserveProofId ? items.findIndex((proof) => proof.id !== preserveProofId) : 0;
  if (index < 0) {
    return items.slice();
  }
  const next = items.filter((_, itemIndex) => itemIndex !== index);
  return next.length ? next : undefined;
}

function dropFirstNonDependencyLink(
  items: readonly TaskfoldLink[] | undefined,
): TaskfoldLink[] | undefined {
  if (!items?.length) {
    return undefined;
  }
  const index = items.findIndex((link) => !isDependencyLink(link));
  if (index < 0) {
    return items.slice();
  }
  const next = items.filter((_, itemIndex) => itemIndex !== index);
  return next.length ? next : undefined;
}

export function appendLinkPreservingDependencies(
  links: readonly TaskfoldLink[],
  link: TaskfoldLink,
): TaskfoldLink[] {
  const next = [...links, link];
  if (next.length <= MAX_CARD_LINKS) {
    return next;
  }
  const dropIndex = next.findIndex((entry) => !isDependencyLink(entry));
  if (dropIndex < 0 || dropIndex === next.length - 1) {
    throw new Error("card link limit reached.");
  }
  return next.filter((_, index) => index !== dropIndex);
}

export function trimMetadataToBudget(
  metadata: TaskfoldMetadata,
  options: { preserveProofId?: string } = {},
): TaskfoldMetadata {
  let next = removeUndefinedMetadataFields(metadata);
  while (metadataByteSize(next) > MAX_CARD_METADATA_BYTES) {
    const currentSize = metadataByteSize(next);
    if (next.attempts?.length) {
      next = removeUndefinedMetadataFields({ ...next, attempts: dropFirst(next.attempts) });
    } else if (next.diagnostics?.length) {
      next = removeUndefinedMetadataFields({ ...next, diagnostics: dropFirst(next.diagnostics) });
    } else if (next.notifications?.length) {
      next = removeUndefinedMetadataFields({
        ...next,
        notifications: dropFirst(next.notifications),
      });
    } else if (
      next.proof?.some((proof) => !options.preserveProofId || proof.id !== options.preserveProofId)
    ) {
      next = removeUndefinedMetadataFields({
        ...next,
        proof: dropFirstProofExcept(next.proof, options.preserveProofId),
      });
    } else if (next.artifacts?.length) {
      next = removeUndefinedMetadataFields({ ...next, artifacts: dropFirst(next.artifacts) });
    } else if (next.attachments?.length) {
      next = removeUndefinedMetadataFields({
        ...next,
        attachments: dropFirst(next.attachments),
      });
    } else if (next.workerLogs?.length) {
      next = removeUndefinedMetadataFields({ ...next, workerLogs: dropFirst(next.workerLogs) });
    } else if (next.questions?.some((question) => question.status !== "open")) {
      // 未答问题从不丢：丢了 `wait` 就永远等不到回答。
      const index = next.questions.findIndex((question) => question.status !== "open");
      next = removeUndefinedMetadataFields({
        ...next,
        questions: next.questions.filter((_, at) => at !== index),
      });
    } else if (next.links?.length) {
      const links = dropFirstNonDependencyLink(next.links);
      if (links?.length === next.links.length) {
        next = removeUndefinedMetadataFields({ ...next, comments: dropFirst(next.comments) });
      } else {
        next = removeUndefinedMetadataFields({ ...next, links });
      }
    } else if (next.comments?.length) {
      next = removeUndefinedMetadataFields({ ...next, comments: dropFirst(next.comments) });
    } else if (options.preserveProofId) {
      throw new Error(`card metadata cannot retain proof: ${options.preserveProofId}`);
    }
    if (metadataByteSize(next) >= currentSize) {
      if (options.preserveProofId) {
        throw new Error(`card metadata cannot retain proof: ${options.preserveProofId}`);
      }
      break;
    }
  }
  return next;
}
