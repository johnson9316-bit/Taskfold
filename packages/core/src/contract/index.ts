// Taskfold contract declarations define the plugin and Control UI data model.
export const TASKFOLD_STATUSES = [
  "triage",
  "backlog",
  "todo",
  "scheduled",
  "ready",
  "running",
  "review",
  "blocked",
  "done",
] as const;

/**
 * 状态模型（需求/22-状态模型）：类别固定，状态名由项目在 `.taskfold/config.yml` 的 `statuses`
 * 里自定义。引擎只认类别（与少量 role），不认状态名。
 *
 * `TASKFOLD_STATUSES` 是改造前的九个固定状态，现在只作为未配置 `statuses` 的项目的过渡默认集
 * 与迁移时的旧值清单（见 status-registry.ts）；新代码不要再用它校验状态。
 */
export const TASKFOLD_STATUS_CATEGORIES = ["unstarted", "started", "completed", "cancelled"] as const;
/** `review`：run 成功结束后卡移到哪；`intake`：自动拆解与 specify 的入口。 */
export const TASKFOLD_STATUS_ROLES = ["review", "intake"] as const;

export const TASKFOLD_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
/** Built-in launch choices. Persisted execution engines remain an open runtime identifier. */
export const TASKFOLD_EXECUTION_ENGINES = ["codex", "claude"] as const;
export const TASKFOLD_EXECUTION_MODES = ["autonomous", "manual"] as const;
export const TASKFOLD_EXECUTION_STATUSES = [
  "idle",
  "running",
  "review",
  "blocked",
  "done",
] as const;
export const TASKFOLD_EVENT_KINDS = [
  "created",
  "edited",
  "moved",
  "milestone_moved",
  "linked",
  "specified",
  "decomposed",
  "claimed",
  "heartbeat",
  "execution_updated",
  "attempt_started",
  "attempt_updated",
  "comment_added",
  "link_added",
  "proof_added",
  "artifact_added",
  "attachment_added",
  "diagnostic",
  "notification",
  "dispatch",
  "orchestration",
  "protocol_violation",
  "archived",
  "unarchived",
  "stale",
  "blocked",
  "unblocked",
  "queued",
  "unqueued",
] as const;
export const TASKFOLD_ATTEMPT_STATUSES = [
  "running",
  "succeeded",
  "failed",
  "blocked",
  "stopped",
] as const;
export const TASKFOLD_LINK_TYPES = [
  "parent",
  "child",
  "contains",
  "contained_by",
  "blocks",
  "blocked_by",
  "relates_to",
] as const;
export const TASKFOLD_CARD_KINDS = ["task", "requirement"] as const;
export const TASKFOLD_BOARD_GROUP_BY = ["status", "milestone", "requirement", "assignee"] as const;
export const TASKFOLD_BOARD_SORT_BY = ["manual", "priority", "createdAt", "updatedAt"] as const;
export const TASKFOLD_BOARD_SORT_DIRECTIONS = ["asc", "desc"] as const;
/** 看板页的呈现方式：分列看板或卡片列表。同一份 cards 的两种渲染，不是两份数据。 */
export const TASKFOLD_BOARD_VIEW_LAYOUTS = ["board", "list"] as const;
export const TASKFOLD_PROOF_STATUSES = ["passed", "failed", "skipped", "unknown"] as const;
/** 卡片上结构化问题的状态（card-88）：`open` 等人回答，`answered` 已答，`withdrawn` 提问方撤回。 */
export const TASKFOLD_QUESTION_STATUSES = ["open", "answered", "withdrawn"] as const;
export const TASKFOLD_TEMPLATE_IDS = ["bugfix", "docs", "release", "pr_review", "plugin"] as const;
export const TASKFOLD_DIAGNOSTIC_KINDS = [
  "stranded_ready",
  "running_without_heartbeat",
  "blocked_too_long",
  "repeated_failures",
  "missing_proof",
  "orphaned_session",
  "archived_but_active",
] as const;
export const TASKFOLD_DIAGNOSTIC_SEVERITIES = ["warning", "error", "critical"] as const;
export const TASKFOLD_NOTIFICATION_KINDS = ["completed", "failed", "stale"] as const;
export const TASKFOLD_MILESTONE_STATES = ["active", "completed", "archived"] as const;
export const TASKFOLD_PROJECT_DOCUMENT_SECTIONS = [
  "project",
  "codebase",
  "environment",
  "knowledge",
] as const;
export const TASKFOLD_PROJECT_DOCUMENT_TYPES = [
  "markdown",
  "json",
  "link",
  "path",
  "secret_ref",
] as const;
export const TASKFOLD_PROJECT_DOCUMENT_SOURCES = ["project", "ai_system"] as const;
export const TASKFOLD_DELIVERY_IMPLEMENTATION_STATES = [
  "not_started",
  "in_progress",
  "code_complete",
  "not_applicable",
  "unknown",
] as const;
export const TASKFOLD_DELIVERY_VERIFICATION_STATES = [
  "not_started",
  "partial",
  "passed",
  "failed",
  "human_required",
  "not_required",
  "unknown",
] as const;
export const TASKFOLD_DELIVERY_RELEASE_STATES = [
  "not_started",
  "pending",
  "released",
  "not_required",
  "unknown",
] as const;
export const TASKFOLD_BOARD_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,79}$/;

export function isValidTaskfoldBoardId(value: unknown): value is string {
  return typeof value === "string" && TASKFOLD_BOARD_ID_PATTERN.test(value);
}

/** 项目自定义状态的 id（`.taskfold/config.yml` 的 `statuses[].id`）；合法取值随项目而变。 */
export type TaskfoldStatus = string;
export type TaskfoldStatusCategory = (typeof TASKFOLD_STATUS_CATEGORIES)[number];
export type TaskfoldStatusRole = (typeof TASKFOLD_STATUS_ROLES)[number];
export type TaskfoldStatusDefinition = {
  id: TaskfoldStatus;
  /** 缺省时由界面按内置 id 取译名；用户改过才写。 */
  name?: string;
  category: TaskfoldStatusCategory;
  /** 看板列的强调色（CSS 颜色字面量）。 */
  color?: string;
  role?: TaskfoldStatusRole;
  /** 新建卡片的默认状态，只能设在 `unstarted` 类别里，至多一个；没设时取第一个非 intake 的 unstarted。 */
  default?: boolean;
};
export type TaskfoldPriority = (typeof TASKFOLD_PRIORITIES)[number];
export type TaskfoldExecutionEngine = string;
export type TaskfoldExecutionMode = (typeof TASKFOLD_EXECUTION_MODES)[number];
export type TaskfoldExecutionStatus = (typeof TASKFOLD_EXECUTION_STATUSES)[number];
export type TaskfoldEventKind = (typeof TASKFOLD_EVENT_KINDS)[number];
export type TaskfoldAttemptStatus = (typeof TASKFOLD_ATTEMPT_STATUSES)[number];
export type TaskfoldLinkType = (typeof TASKFOLD_LINK_TYPES)[number];
export type TaskfoldCardKind = (typeof TASKFOLD_CARD_KINDS)[number];
export type TaskfoldBoardGroupBy = (typeof TASKFOLD_BOARD_GROUP_BY)[number];
export type TaskfoldBoardSortBy = (typeof TASKFOLD_BOARD_SORT_BY)[number];
export type TaskfoldBoardSortDirection = (typeof TASKFOLD_BOARD_SORT_DIRECTIONS)[number];
export type TaskfoldBoardViewLayout = (typeof TASKFOLD_BOARD_VIEW_LAYOUTS)[number];
export type TaskfoldProofStatus = (typeof TASKFOLD_PROOF_STATUSES)[number];
export type TaskfoldQuestionStatus = (typeof TASKFOLD_QUESTION_STATUSES)[number];
export type TaskfoldTemplateId = (typeof TASKFOLD_TEMPLATE_IDS)[number];
export type TaskfoldDiagnosticKind = (typeof TASKFOLD_DIAGNOSTIC_KINDS)[number];
export type TaskfoldDiagnosticSeverity = (typeof TASKFOLD_DIAGNOSTIC_SEVERITIES)[number];
export type TaskfoldNotificationKind = (typeof TASKFOLD_NOTIFICATION_KINDS)[number];
export type TaskfoldMilestoneState = (typeof TASKFOLD_MILESTONE_STATES)[number];
export type TaskfoldProjectDocumentSection =
  (typeof TASKFOLD_PROJECT_DOCUMENT_SECTIONS)[number];
export type TaskfoldProjectDocumentType = (typeof TASKFOLD_PROJECT_DOCUMENT_TYPES)[number];
export type TaskfoldProjectDocumentSource =
  (typeof TASKFOLD_PROJECT_DOCUMENT_SOURCES)[number];
export type TaskfoldDeliveryImplementationState =
  (typeof TASKFOLD_DELIVERY_IMPLEMENTATION_STATES)[number];
export type TaskfoldDeliveryVerificationState =
  (typeof TASKFOLD_DELIVERY_VERIFICATION_STATES)[number];
export type TaskfoldDeliveryReleaseState = (typeof TASKFOLD_DELIVERY_RELEASE_STATES)[number];

export type TaskfoldExecution = {
  id: string;
  kind: "agent-session";
  engine?: TaskfoldExecutionEngine;
  mode: TaskfoldExecutionMode;
  status: TaskfoldExecutionStatus;
  model?: string;
  sessionKey?: string;
  runId?: string;
  startedAt: number;
  updatedAt: number;
};

export type TaskfoldEvent = {
  id: string;
  kind: TaskfoldEventKind;
  at: number;
  fromStatus?: TaskfoldStatus;
  toStatus?: TaskfoldStatus;
  fromMilestoneId?: string;
  toMilestoneId?: string;
  sessionKey?: string;
  runId?: string;
};

export type TaskfoldRunAttempt = {
  id: string;
  status: TaskfoldAttemptStatus;
  startedAt: number;
  endedAt?: number;
  engine?: TaskfoldExecutionEngine;
  mode?: TaskfoldExecutionMode;
  model?: string;
  sessionKey?: string;
  runId?: string;
  error?: string;
  /**
   * Worker-prompt version that drove this attempt. Without it, changing the
   * prompt silently changes how past attempts should be read.
   */
  promptVersion?: number;
};

export type TaskfoldComment = {
  id: string;
  body: string;
  createdAt: number;
  updatedAt?: number;
};

export type TaskfoldLink = {
  id: string;
  type: TaskfoldLinkType;
  createdAt: number;
  targetCardId?: string;
  title?: string;
  url?: string;
};

export type TaskfoldProof = {
  id: string;
  status: TaskfoldProofStatus;
  createdAt: number;
  label?: string;
  command?: string;
  url?: string;
  note?: string;
};

/**
 * 卡片上的结构化问题（card-88）：agent 用 CLI `ask` 记下，人在看板上回答，`wait` 轮询拿到回答。
 * 存在卡片 md 的 `metadata.questions` 里（随 Git 走）；首次写入把项目升到格式版本 5。
 */
export type TaskfoldQuestion = {
  id: string;
  text: string;
  status: TaskfoldQuestionStatus;
  askedAt: number;
  askedBy?: string;
  /** 只在 `answered` 时有。 */
  answer?: string;
  answeredAt?: number;
  answeredBy?: string;
  withdrawnAt?: number;
};

export type TaskfoldArtifact = {
  id: string;
  createdAt: number;
  label?: string;
  url?: string;
  path?: string;
  mimeType?: string;
};

export type TaskfoldDelivery = {
  objective?: string;
  deliverySummary?: string;
  openItems?: string;
  implementationState?: TaskfoldDeliveryImplementationState;
  verificationState?: TaskfoldDeliveryVerificationState;
  releaseState?: TaskfoldDeliveryReleaseState;
  updatedAt: number;
};

export type TaskfoldSourceReference = {
  id: string;
  label: string;
  target: string;
  position: number;
  createdAt: number;
  updatedAt: number;
  note?: string;
};

export type TaskfoldAttachment = {
  id: string;
  cardId: string;
  createdAt: number;
  fileName: string;
  byteSize: number;
  mimeType?: string;
  note?: string;
};

export type TaskfoldWorkerLog = {
  id: string;
  createdAt: number;
  level: "info" | "warning" | "error";
  message: string;
  sessionKey?: string;
  runId?: string;
};

export type TaskfoldWorkerProtocol = {
  state: "idle" | "running" | "completed" | "blocked" | "violated";
  updatedAt: number;
  detail?: string;
};

export type TaskfoldStaleState = {
  detectedAt: number;
  lastSessionUpdatedAt?: number;
  reason: string;
};

export type TaskfoldClaim = {
  ownerId: string;
  token: string;
  claimedAt: number;
  lastHeartbeatAt: number;
  expiresAt?: number;
};

export type TaskfoldDiagnosticAction = {
  kind: "claim" | "unblock" | "promote" | "reclaim" | "reassign" | "add_proof" | "open_session";
  label: string;
};

export type TaskfoldDiagnostic = {
  kind: TaskfoldDiagnosticKind;
  severity: TaskfoldDiagnosticSeverity;
  title: string;
  detail: string;
  firstSeenAt: number;
  lastSeenAt: number;
  count: number;
  actions: TaskfoldDiagnosticAction[];
};

export type TaskfoldNotification = {
  id: string;
  kind: TaskfoldNotificationKind;
  createdAt: number;
  sequence?: number;
  message: string;
  sessionKey?: string;
  runId?: string;
};

export const TASKFOLD_CHANGED_EVENT = "plugin.taskfold.changed";

export type TaskfoldChange = {
  epoch: string;
  revision: number;
};

export type TaskfoldWorkspace = {
  kind: "scratch" | "dir" | "worktree";
  path?: string;
  branch?: string;
  sourcePath?: string;
  sourceBranch?: string;
};

export type TaskfoldWorkspaceAccess =
  | { unrestricted: true }
  | { unrestricted: false; roots: string[]; writable: boolean };

export const TASKFOLD_LAUNCH_PHASES = ["prepared", "accepted", "failed"] as const;
export type TaskfoldLaunchPhase = (typeof TASKFOLD_LAUNCH_PHASES)[number];

/**
 * Identity shared by every phase of a launch. This also carries `preparedBy` —
 * the process instance id that opened the launch — which the extension this
 * codebase was adapted from (see UPSTREAM.md) does not track. It exists
 * purely for `sqlite3 json_extract(...)` forensics (which Gateway process
 * started this run) and must never be used to judge liveness: the same
 * SQLite file can be opened by more than one Gateway process at once, so
 * "not my instance id" does not mean "that process died" (see 需求
 * /15.7-会话生命周期设计.md §4.2).
 */
type TaskfoldLaunchIdentity = {
  requestedSessionKey: string;
  provisionalRunId: string;
  preparedAt: number;
  preparedBy: string;
};

/**
 * `prepared -> accepted -> failed` launch-window state machine (路线 C, see
 * 需求/15.7-会话生命周期设计.md). It answers only "did the host accept this
 * dispatch attempt" for the window between winning a claim and `subagent.run()`
 * returning; it does not replace `reconciler.ts` / `lifecycle.ts`'s local-evidence
 * liveness judgment for a run the host already accepted.
 */
export type TaskfoldLaunchState =
  | (TaskfoldLaunchIdentity & { phase: "prepared" })
  | (TaskfoldLaunchIdentity & {
      phase: "accepted";
      acceptedAt: number;
      acceptedSessionKey: string;
      acceptedRunId?: string;
    })
  | (TaskfoldLaunchIdentity & {
      phase: "failed";
      failedAt: number;
      reason: string;
    });

export type TaskfoldAutomation = {
  tenant?: string;
  boardId?: string;
  createdByCardId?: string;
  idempotencyKey?: string;
  skills?: string[];
  workspace?: TaskfoldWorkspace;
  workspaceAccess?: TaskfoldWorkspaceAccess;
  maxRuntimeSeconds?: number;
  maxRetries?: number;
  scheduledAt?: number;
  summary?: string;
  createdCardIds?: string[];
  dispatchCount?: number;
  lastDispatchAt?: number;
  launch?: TaskfoldLaunchState;
};

export type TaskfoldBoardMetadata = {
  id: string;
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  position?: number;
  version?: string;
  currentObjective?: string;
  coreValue?: string;
  sourceOfTruth?: string;
  repositoryUrl?: string;
  planningPath?: string;
  homepageUrl?: string;
  defaultWorkspace?: TaskfoldWorkspace;
  orchestration?: TaskfoldOrchestrationSettings;
  boardView?: TaskfoldBoardViewSettings;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
};

export type TaskfoldBoardSummary = {
  id: string;
  name?: string;
  description?: string;
  icon?: string;
  color?: string;
  position?: number;
  version?: string;
  currentObjective?: string;
  coreValue?: string;
  sourceOfTruth?: string;
  repositoryUrl?: string;
  planningPath?: string;
  homepageUrl?: string;
  defaultWorkspace?: TaskfoldWorkspace;
  orchestration?: TaskfoldOrchestrationSettings;
  boardView?: TaskfoldBoardViewSettings;
  total: number;
  active: number;
  archived: number;
  byStatus: Partial<Record<TaskfoldStatus, number>>;
  updatedAt?: number;
  archivedAt?: number;
};

export type TaskfoldOrchestrationSettings = {
  autoDecompose?: boolean;
  autoDecomposePerDispatch?: number;
  defaultAssignee?: string;
  orchestratorProfile?: string;
};

export type TaskfoldMilestone = {
  id: string;
  boardId: string;
  title: string;
  description?: string;
  color?: string;
  position: number;
  state: TaskfoldMilestoneState;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  archivedAt?: number;
};

export type TaskfoldProjectDocument = {
  id: string;
  boardId: string;
  key: string;
  section: TaskfoldProjectDocumentSection;
  source: TaskfoldProjectDocumentSource;
  type: TaskfoldProjectDocumentType;
  title: string;
  summary?: string;
  target?: string;
  content?: string;
  position: number;
  hiddenAt?: number;
  system?: boolean;
  createdAt: number;
  updatedAt: number;
};

export type TaskfoldProjectDocumentRead = {
  document: TaskfoldProjectDocument;
  content: string;
  source: "stored" | "path";
  revision: string;
  path?: string;
  modifiedAt?: number;
};

export type TaskfoldNotificationSubscription = {
  id: string;
  boardId: string;
  cardId?: string;
  sessionKey?: string;
  runId?: string;
  target?: string;
  eventKinds?: TaskfoldNotificationKind[];
  lastEventAt?: number;
  lastEventId?: string;
  lastEventSequence?: number;
  deliveredEventIds?: string[];
  createdAt: number;
  updatedAt: number;
};

/**
 * 阻塞标记（需求/22-状态模型）：run 失败 / 超时 / 重试耗尽时由系统设置，也可以人工设置；
 * 卡片留在原来的状态列里，不再有 `blocked` 状态。
 */
export type TaskfoldBlockedState = {
  at: number;
  reason?: string;
};

export type TaskfoldMetadata = {
  attempts?: TaskfoldRunAttempt[];
  comments?: TaskfoldComment[];
  links?: TaskfoldLink[];
  proof?: TaskfoldProof[];
  artifacts?: TaskfoldArtifact[];
  attachments?: TaskfoldAttachment[];
  workerLogs?: TaskfoldWorkerLog[];
  workerProtocol?: TaskfoldWorkerProtocol;
  automation?: TaskfoldAutomation;
  claim?: TaskfoldClaim;
  diagnostics?: TaskfoldDiagnostic[];
  notifications?: TaskfoldNotification[];
  templateId?: TaskfoldTemplateId;
  archivedAt?: number;
  stale?: TaskfoldStaleState;
  lifecycleStatusSourceUpdatedAt?: number;
  failureCount?: number;
  /** 阻塞标记；没有表示未阻塞。 */
  blocked?: TaskfoldBlockedState;
  /**
   * 派发标记（原 `ready` 状态）：调度器只拾取带此标记的未开始卡。`promote()`（人工批准给 agent
   * 执行）与"所有父卡已完成"都会设置它；卡片开始执行时清除。
   */
  dispatchReady?: boolean;
  /** 结构化问题（card-88）；只经 askQuestion / answerQuestions / withdrawQuestion 写入。 */
  questions?: TaskfoldQuestion[];
};

/** `.scratch/<feature>/issues/*.md` 映射卡片上的只读派生来源元信息（不写回 `.taskfold/cards/`）。 */
export type TaskfoldScratchCardMeta = {
  source: "scratch";
  feature: string;
  issueNumber?: number;
  relativePath: string;
  scratchRoot: string;
  blockedByRefs?: string[];
  typeTag?: string;
};

export type TaskfoldCard = {
  id: string;
  title: string;
  kind?: TaskfoldCardKind;
  /**
   * 展示编号（小写 `card-42`，与文件名段一致；CLI 的 `displayId` 同形）。
   * **只读派生字段**：由文件存储在读取时从文件名/frontmatter 解析后附加，不进
   * `TaskfoldCard` 的持久化序列化（见 markdown-card-format.ts 的显式字段白名单），
   * 写入方传回它也不会被写回磁盘。占位 JSON 编解码器与手工构造的卡可能没有它。
   */
  displayId?: string;
  /** 仅当卡片源自 `.scratch/` 原生 issue 文件时附带的只读来源标识（不持久化进 `.taskfold/cards/`）。 */
  scratch?: TaskfoldScratchCardMeta;
  notes?: string;
  status: TaskfoldStatus;
  priority: TaskfoldPriority;
  labels: string[];
  agentId?: string;
  sessionKey?: string;
  runId?: string;
  taskId?: string;
  sourceUrl?: string;
  execution?: TaskfoldExecution;
  delivery?: TaskfoldDelivery;
  sourceReferences?: TaskfoldSourceReference[];
  milestoneId?: string;
  position: number;
  createdAt: number;
  updatedAt: number;
  /**
   * Monotonic write counter. Bumped on every persisted card write and used as
   * the optimistic-concurrency token for cross-process compare-and-swap. Unlike
   * `updatedAt` it never collides within a millisecond and never changes without
   * an actual write.
   */
  revision: number;
  startedAt?: number;
  completedAt?: number;
  events?: TaskfoldEvent[];
  metadata?: TaskfoldMetadata;
};

export type TaskfoldProjectView = {
  board: TaskfoldBoardMetadata;
  milestones: TaskfoldMilestone[];
  cards: TaskfoldCard[];
  /** 该项目的状态定义（按看板列顺序）；看板的列与状态下拉都来自它。 */
  statuses: TaskfoldStatusDefinition[];
  /** 项目是否有自己保存的状态集；false 表示在用"未配置"默认集，界面据此提示迁移。 */
  statusesConfigured: boolean;
};

/**
 * 项目看板的一个命名视图（需求/24 §四 P5，「子看板」的正式形态）：过滤 + 分组 + 排序 + 布局。
 * 视图不持有卡片：它只是同一份 `cards` 的一种渲染方式（过滤维度目前只有「某需求子树」）。
 */
export type TaskfoldBoardView = {
  /** 视图 id（`[a-z0-9][a-z0-9._-]*`），项目内唯一，用于 `activeViewId`。 */
  id: string;
  /** 切换器上显示的名字；缺省由界面给个默认名（「视图 N」）。 */
  name?: string;
  /** 过滤：只渲染这个需求卡（含子需求）的子树。 */
  filter?: TaskfoldBoardViewFilter;
  groupBy: TaskfoldBoardGroupBy;
  sortBy: TaskfoldBoardSortBy;
  sortDirection: TaskfoldBoardSortDirection;
  /** 缺省视为 `"board"`（旧数据没有这个字段）。 */
  layout?: TaskfoldBoardViewLayout;
};

export type TaskfoldBoardViewFilter = {
  /** 只看这个需求卡（需求/24 §四 P4/P5）；目标被删 / 归档时视图退回不聚焦，而不是变空板。 */
  requirementId?: string;
};

/**
 * 项目的看板偏好（需求/24 §四 P5）：多命名视图 + 当前视图。存在插件级 `projects.json`
 * （OpenClaw）或 `workspaceState`（VS Code）里，不落 `.taskfold/`，所以不涉及格式版本。
 * 旧数据只有单份设置（没有 `views`）→ 读旧写新：规范化成一个默认视图，之后的增量改动只动当前视图。
 */
export type TaskfoldBoardViewSettings = {
  views: TaskfoldBoardView[];
  activeViewId: string;
};

export type TaskfoldListResult = {
  cards: TaskfoldCard[];
  statuses: readonly TaskfoldStatusDefinition[];
};
