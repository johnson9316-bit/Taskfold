import { randomUUID } from "node:crypto";
import {
  isValidTaskfoldBoardId,
  TASKFOLD_NOTIFICATION_KINDS,
  type TaskfoldBoardMetadata,
  type TaskfoldNotificationKind,
  type TaskfoldNotificationSubscription,
  type TaskfoldOrchestrationSettings,
  type TaskfoldWorkspace,
} from "./contract/index.js";
import type {
  TaskfoldBoardInput,
  TaskfoldNotificationSubscribeInput,
} from "./store-inputs.js";
import { isAbsoluteWorkspacePath } from "./workspace-path.js";

// 看板偏好的形状与规范化搬到了 `board-view.ts`：那份实现保持无 Node 依赖，Control UI 的
// 浏览器 bundle 直接 import 它（`store-normalizers.ts` 这条链会带进 proper-lockfile）。这里
// 转出，core 内部与既有调用方照旧。
import { normalizeBoardView } from "./board-view.js";

export {
  MAX_TASKFOLD_BOARD_VIEWS,
  TASKFOLD_BOARD_VIEW_ID_PATTERN,
  TASKFOLD_DEFAULT_BOARD_VIEW_ID,
  activeTaskfoldBoardView,
  defaultTaskfoldBoardView,
  nextTaskfoldBoardViewId,
  normalizeBoardView,
} from "./board-view.js";

export function normalizeOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function normalizeOptionalBoundedString(
  value: unknown,
  maxLength: number,
  fieldName: string,
): string | undefined {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }
  if (normalized.length > maxLength) {
    throw new Error(`${fieldName} must be ${maxLength} characters or fewer.`);
  }
  return normalized;
}

export function normalizeBoundedString(
  value: unknown,
  fallback: string | undefined,
  maxLength: number,
  fieldName: string,
): string | undefined {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return fallback;
  }
  if (normalized.length > maxLength) {
    throw new Error(`${fieldName} must be ${maxLength} characters or fewer.`);
  }
  return normalized;
}

export function normalizeExternalUrl(
  value: unknown,
  fallback: string | undefined,
  fieldName: string,
): string | undefined {
  const normalized = normalizeBoundedString(value, fallback, 2000, fieldName);
  if (!normalized) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(`${fieldName} must be a valid http or https URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${fieldName} must be a valid http or https URL.`);
  }
  return parsed.toString();
}

export function normalizeStringList(value: unknown, fieldName: string, maxLength = 80): string[] {
  if (value == null) {
    return [];
  }
  const entries =
    typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : undefined;
  if (!entries) {
    throw new Error(`${fieldName} must be an array or comma-separated string.`);
  }
  const values: string[] = [];
  for (const entry of entries) {
    if (Array.isArray(value) && typeof entry !== "string") {
      throw new Error(`${fieldName} entries must be strings.`);
    }
    const normalized = normalizeBoundedString(entry, undefined, maxLength, fieldName);
    if (normalized && !values.includes(normalized)) {
      values.push(normalized);
    }
    if (values.length > 20) {
      throw new Error(`${fieldName} supports at most 20 entries.`);
    }
  }
  return values;
}

export function normalizePosition(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.trunc(value));
}

export function normalizePositiveInteger(value: unknown, fieldName: string): number | undefined {
  if (value == null || value === "") {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${fieldName} must be a number.`);
  }
  return Math.max(1, Math.trunc(value));
}

export function normalizeTimestamp(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : fallback;
}

export function normalizeBoardId(value: unknown, fallback?: string): string | undefined {
  const raw = normalizeBoundedString(value, fallback, 80, "board id");
  if (!raw) {
    return undefined;
  }
  const boardId = raw.toLowerCase();
  if (!isValidTaskfoldBoardId(boardId)) {
    throw new Error("board id must match [a-z0-9][a-z0-9._-]{0,79}.");
  }
  return boardId;
}

export function normalizeBoardIdRequired(value: unknown): string {
  return normalizeBoardId(value) ?? "default";
}

/** 将目录名或项目名清洗为合法的看板 ID 前缀；无可用 ASCII 字符时返回 undefined。 */
export function toTaskfoldBoardIdSlug(raw: string): string | undefined {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|[-_.]+$/g, "")
    .slice(0, 64)
    .replace(/[-_.]+$/g, "");
  return cleaned && isValidTaskfoldBoardId(cleaned) ? cleaned : undefined;
}

/** 从本地目录名或项目名称派生在 usedIds 中唯一的合法看板 ID。 */
export function deriveUniqueTaskfoldBoardId(params: {
  name: string;
  workspacePath?: string;
  usedIds: ReadonlySet<string>;
}): string {
  const rawWorkspace = params.workspacePath?.trim().replace(/[\\/]+$/, "");
  const folderName = rawWorkspace ? (rawWorkspace.split(/[\\/]/).pop() ?? "") : "";
  const base =
    (folderName ? toTaskfoldBoardIdSlug(folderName) : undefined) ??
    toTaskfoldBoardIdSlug(params.name) ??
    "project";
  let candidate = base;
  for (let suffix = 2; params.usedIds.has(candidate); suffix += 1) {
    const stem = base.slice(0, 72).replace(/[-_.]+$/g, "") || "project";
    candidate = `${stem}-${suffix}`;
  }
  return candidate;
}

export function normalizeWorkspace(
  value: unknown,
  fallback?: TaskfoldWorkspace,
): TaskfoldWorkspace | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fallback;
  }
  const record = value as Record<string, unknown>;
  const kind =
    record.kind === "scratch" || record.kind === "dir" || record.kind === "worktree"
      ? record.kind
      : fallback?.kind;
  if (!kind) {
    throw new Error("workspace kind must be scratch, dir, or worktree.");
  }
  const workspacePath = normalizeBoundedString(record.path, fallback?.path, 2000, "workspace path");
  if (kind === "dir" && (!workspacePath || !isAbsoluteWorkspacePath(workspacePath))) {
    throw new Error("dir workspace path must be absolute.");
  }
  const branch = normalizeBoundedString(record.branch, fallback?.branch, 160, "workspace branch");
  const sourcePath = normalizeBoundedString(
    record.sourcePath,
    fallback?.sourcePath,
    2000,
    "workspace source path",
  );
  if (sourcePath && !isAbsoluteWorkspacePath(sourcePath)) {
    throw new Error("workspace source path must be absolute.");
  }
  const sourceBranch = normalizeBoundedString(
    record.sourceBranch,
    fallback?.sourceBranch,
    160,
    "workspace source branch",
  );
  return {
    kind,
    ...(workspacePath ? { path: workspacePath } : {}),
    ...(branch ? { branch } : {}),
    ...(kind === "worktree" && sourcePath ? { sourcePath } : {}),
    ...(kind === "worktree" && sourceBranch ? { sourceBranch } : {}),
  };
}

function hasExplicitInputField<T extends object>(input: T, key: keyof T): boolean {
  return Object.hasOwn(input, key) && input[key] !== undefined;
}

function resolveOptionalBoardText(
  input: TaskfoldBoardInput,
  fallback: TaskfoldBoardMetadata | undefined,
  key:
    | "description"
    | "icon"
    | "color"
    | "version"
    | "currentObjective"
    | "coreValue"
    | "planningPath",
  maxLength: number,
  fieldName: string,
): string | undefined {
  return hasExplicitInputField(input, key)
    ? normalizeOptionalBoundedString(input[key], maxLength, fieldName)
    : fallback?.[key];
}

function resolveOptionalBoardUrl(
  input: TaskfoldBoardInput,
  fallback: TaskfoldBoardMetadata | undefined,
  key: "sourceOfTruth" | "repositoryUrl" | "homepageUrl",
  fieldName: string,
): string | undefined {
  return hasExplicitInputField(input, key)
    ? normalizeExternalUrl(input[key], undefined, fieldName)
    : fallback?.[key];
}

function normalizeOrchestration(
  value: unknown,
  fallback?: TaskfoldOrchestrationSettings,
): TaskfoldOrchestrationSettings | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fallback;
  }
  const record = value as Record<string, unknown>;
  const autoDecompose =
    typeof record.autoDecompose === "boolean" ? record.autoDecompose : fallback?.autoDecompose;
  const autoDecomposePerDispatch =
    typeof record.autoDecomposePerDispatch === "number" &&
    Number.isFinite(record.autoDecomposePerDispatch)
      ? Math.max(1, Math.min(20, Math.trunc(record.autoDecomposePerDispatch)))
      : fallback?.autoDecomposePerDispatch;
  const defaultAssignee = normalizeBoundedString(
    record.defaultAssignee,
    fallback?.defaultAssignee,
    120,
    "default assignee",
  );
  const orchestratorProfile = normalizeBoundedString(
    record.orchestratorProfile,
    fallback?.orchestratorProfile,
    120,
    "orchestrator profile",
  );
  const next: TaskfoldOrchestrationSettings = {
    ...(autoDecompose !== undefined ? { autoDecompose } : {}),
    ...(autoDecomposePerDispatch ? { autoDecomposePerDispatch } : {}),
    ...(defaultAssignee ? { defaultAssignee } : {}),
    ...(orchestratorProfile ? { orchestratorProfile } : {}),
  };
  return Object.keys(next).length ? next : undefined;
}

export function normalizeBoardMetadata(
  input: TaskfoldBoardInput,
  fallback: TaskfoldBoardMetadata | undefined,
  now = Date.now(),
): TaskfoldBoardMetadata {
  const id = normalizeBoardId(input.id, fallback?.id) ?? "default";
  const name = normalizeBoundedString(input.name, fallback?.name, 120, "board name");
  const description = resolveOptionalBoardText(
    input,
    fallback,
    "description",
    1000,
    "board description",
  );
  const icon = resolveOptionalBoardText(input, fallback, "icon", 40, "board icon");
  const color = resolveOptionalBoardText(input, fallback, "color", 40, "board color");
  const position = hasExplicitInputField(input, "position")
    ? normalizePosition(input.position, fallback?.position ?? 0)
    : fallback?.position;
  const version = resolveOptionalBoardText(input, fallback, "version", 120, "project version");
  const currentObjective = resolveOptionalBoardText(
    input,
    fallback,
    "currentObjective",
    2000,
    "current objective",
  );
  const coreValue = resolveOptionalBoardText(input, fallback, "coreValue", 2000, "core value");
  const sourceOfTruth = resolveOptionalBoardUrl(
    input,
    fallback,
    "sourceOfTruth",
    "source of truth",
  );
  const repositoryUrl = resolveOptionalBoardUrl(
    input,
    fallback,
    "repositoryUrl",
    "repository URL",
  );
  const planningPath = resolveOptionalBoardText(
    input,
    fallback,
    "planningPath",
    2000,
    "planning path",
  );
  const homepageUrl = resolveOptionalBoardUrl(input, fallback, "homepageUrl", "homepage URL");
  const defaultWorkspace = hasExplicitInputField(input, "defaultWorkspace")
    ? normalizeWorkspace(input.defaultWorkspace, fallback?.defaultWorkspace)
    : fallback?.defaultWorkspace;
  const orchestration = hasExplicitInputField(input, "orchestration")
    ? normalizeOrchestration(input.orchestration, fallback?.orchestration)
    : fallback?.orchestration;
  const boardView = hasExplicitInputField(input, "boardView")
    ? normalizeBoardView(input.boardView, fallback?.boardView)
    : fallback?.boardView;
  const archivedAt = hasExplicitInputField(input, "archived")
    ? input.archived === false
      ? undefined
      : now
    : fallback?.archivedAt;
  return {
    id,
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(icon ? { icon } : {}),
    ...(color ? { color } : {}),
    ...(position !== undefined ? { position } : {}),
    ...(version ? { version } : {}),
    ...(currentObjective ? { currentObjective } : {}),
    ...(coreValue ? { coreValue } : {}),
    ...(sourceOfTruth ? { sourceOfTruth } : {}),
    ...(repositoryUrl ? { repositoryUrl } : {}),
    ...(planningPath ? { planningPath } : {}),
    ...(homepageUrl ? { homepageUrl } : {}),
    ...(defaultWorkspace ? { defaultWorkspace } : {}),
    ...(orchestration ? { orchestration } : {}),
    ...(boardView ? { boardView } : {}),
    createdAt: fallback?.createdAt ?? now,
    updatedAt: now,
    ...(archivedAt ? { archivedAt } : {}),
  };
}

function normalizeNotificationKinds(value: unknown): TaskfoldNotificationKind[] | undefined {
  if (value == null) {
    return undefined;
  }
  const entries = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : [];
  const kinds: TaskfoldNotificationKind[] = [];
  for (const entry of entries) {
    const kind = typeof entry === "string" ? entry.trim() : "";
    if (!TASKFOLD_NOTIFICATION_KINDS.includes(kind as TaskfoldNotificationKind)) {
      throw new Error(
        `notification kind must be one of: ${TASKFOLD_NOTIFICATION_KINDS.join(", ")}.`,
      );
    }
    const notificationKind = kind as TaskfoldNotificationKind;
    if (!kinds.includes(notificationKind)) {
      kinds.push(notificationKind);
    }
  }
  return kinds.length ? kinds : undefined;
}

export function normalizeNotificationSubscription(
  input: TaskfoldNotificationSubscribeInput,
  fallback?: TaskfoldNotificationSubscription,
  now = Date.now(),
): TaskfoldNotificationSubscription {
  const boardId = normalizeBoardId(input.boardId, fallback?.boardId) ?? "default";
  const cardId = normalizeBoundedString(input.cardId, fallback?.cardId, 120, "card id");
  const sessionKey = normalizeBoundedString(
    input.sessionKey,
    fallback?.sessionKey,
    240,
    "session key",
  );
  const runId = normalizeBoundedString(input.runId, fallback?.runId, 160, "run id");
  const target = normalizeBoundedString(input.target, fallback?.target, 240, "notification target");
  if (!cardId && !sessionKey && !runId && !target) {
    throw new Error("notification subscription needs cardId, sessionKey, runId, or target.");
  }
  const eventKinds = normalizeNotificationKinds(input.eventKinds);
  const preservedFields: Partial<TaskfoldNotificationSubscription> = {};
  if (fallback) {
    if (fallback.lastEventAt) {
      preservedFields.lastEventAt = fallback.lastEventAt;
    }
    if (fallback.lastEventId) {
      preservedFields.lastEventId = fallback.lastEventId;
    }
    if (fallback.lastEventSequence) {
      preservedFields.lastEventSequence = fallback.lastEventSequence;
    }
    if (fallback.deliveredEventIds?.length) {
      preservedFields.deliveredEventIds = fallback.deliveredEventIds;
    }
  }
  return {
    id: fallback?.id ?? randomUUID(),
    boardId,
    ...(cardId ? { cardId } : {}),
    ...(sessionKey ? { sessionKey } : {}),
    ...(runId ? { runId } : {}),
    ...(target ? { target } : {}),
    ...(eventKinds ? { eventKinds } : {}),
    ...preservedFields,
    createdAt: fallback?.createdAt ?? now,
    updatedAt: now,
  };
}
