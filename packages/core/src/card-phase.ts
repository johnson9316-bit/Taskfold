// Taskfold core：卡片阶段（对齐 mattpocock 7 态 + 卡片标记）。纯函数，无 IO。
//
// 引擎真正关心的"这张卡现在处在工作流的哪个阶段"，由 7 个标准状态类别 + 交付/执行/阻塞/派发/定时
// 标记共同推导：
//
//   triage     未开始（needs-triage）
//   todo       未开始（ready-for-agent / needs-info / ready-for-human）
//   scheduled  未开始，定时还没到（`automation.scheduledAt > now`）
//   ready      未开始，带派发标记：调度器可以拾取
//   running    进行中（claimed，且未进入待核验态）
//   review     待核验（claimed 且 delivery.implementationState === "code_complete"）
//   blocked    带阻塞标记（在任何未结束的状态里）
//   done       已完成（resolved）
//   cancelled  已取消（wontfix）
import type {
  TaskfoldBlockedState,
  TaskfoldCard,
  TaskfoldDelivery,
  TaskfoldStatus,
} from "./contract/index.js";
import {
  isRetiredTaskfoldStatusId,
  resolveCanonicalTaskfoldStatus,
  UNCONFIGURED_STATUS_REGISTRY,
  type TaskfoldStatusRegistry,
} from "./status-registry.js";

export const TASKFOLD_CARD_PHASES = [
  "triage",
  "todo",
  "scheduled",
  "ready",
  "running",
  "review",
  "blocked",
  "done",
  "cancelled",
] as const;
export type TaskfoldCardPhase = (typeof TASKFOLD_CARD_PHASES)[number];

type PhaseCard = Pick<TaskfoldCard, "status" | "metadata"> & Partial<Pick<TaskfoldCard, "delivery">>;

function isPendingDeliveryReview(card: PhaseCard): boolean {
  return card.delivery?.implementationState === "code_complete";
}

/** 这张卡当前所处的阶段。`now` 只影响"定时还没到"的判断。 */
export function cardPhase(
  card: PhaseCard,
  registry: TaskfoldStatusRegistry = UNCONFIGURED_STATUS_REGISTRY,
  now: number = Date.now(),
): TaskfoldCardPhase {
  const status = card.status;
  if (registry.isCompleted(status)) return "done";
  if (registry.isCancelled(status)) return "cancelled";
  if (status === "blocked" || card.metadata?.blocked) return "blocked";
  if (status === "scheduled") return "scheduled";
  if (status === "ready") return "ready";
  if (status === "review" || (registry.isStarted(status) && isPendingDeliveryReview(card))) {
    return "review";
  }
  if (registry.isStarted(status)) {
    return "running";
  }
  const scheduledAt = card.metadata?.automation?.scheduledAt;
  if (scheduledAt && scheduledAt > now) return "scheduled";
  if (card.metadata?.dispatchReady) return "ready";
  if (registry.get(status)?.role === "intake" || resolveCanonicalTaskfoldStatus(status) === "needs-triage") {
    return "triage";
  }
  return "todo";
}

/** 按标准状态、历史别名、退役内部状态或推导阶段（`review`）过滤卡片。 */
export function matchesTaskfoldStatusFilter(
  card: PhaseCard,
  filter: string,
  registry: TaskfoldStatusRegistry = UNCONFIGURED_STATUS_REGISTRY,
  now: number = Date.now(),
): boolean {
  const cleaned = filter.trim();
  if (!cleaned) {
    return true;
  }
  if (cleaned.toLowerCase() === "review") {
    return cardPhase(card, registry, now) === "review";
  }
  if (isRetiredTaskfoldStatusId(cleaned) && !registry.has(cleaned)) {
    return cardPhase(card, registry, now) === cleaned;
  }
  const canonical = resolveCanonicalTaskfoldStatus(cleaned);
  return (
    card.status === cleaned ||
    (canonical !== undefined && resolveCanonicalTaskfoldStatus(card.status) === canonical)
  );
}

/** 生成进入待核验（`review`）阶段的交付补丁：已有 `passed` 校验结果保留，否则置为 `human_required`。 */
export function pendingReviewDeliveryPatch(
  existing: TaskfoldDelivery | undefined,
  now: number = Date.now(),
): TaskfoldDelivery {
  return {
    ...existing,
    implementationState: "code_complete",
    verificationState: existing?.verificationState === "passed" ? "passed" : "human_required",
    updatedAt: now,
  };
}

/** 已结束：完成或取消。 */
export function isTerminalCard(card: PhaseCard, registry: TaskfoldStatusRegistry): boolean {
  return registry.isTerminal(card.status);
}

/** 未开始类别（含退役的 scheduled / ready）。 */
export function isUnstartedCard(card: PhaseCard, registry: TaskfoldStatusRegistry): boolean {
  return registry.isUnstarted(card.status);
}

export function isBlockedCard(card: PhaseCard): boolean {
  return card.status === "blocked" || Boolean(card.metadata?.blocked);
}

/** 带派发标记（或旧的 `ready` 状态）。 */
export function isDispatchReadyCard(card: PhaseCard): boolean {
  return card.status === "ready" || card.metadata?.dispatchReady === true;
}

/** 依赖链路里能被自动推进的卡：未开始、没被阻塞。 */
export function isDependencyPromotableCard(card: PhaseCard, registry: TaskfoldStatusRegistry): boolean {
  return registry.isUnstarted(card.status) && !isBlockedCard(card);
}

/** 认领后可以自动进入进行中的阶段（未开始且非 triage/scheduled）。 */
export function isStartablePhase(phase: TaskfoldCardPhase): boolean {
  return phase === "todo" || phase === "ready";
}

/** "进行中"落点：唯一进行的标准态 `claimed`。 */
export function activeStatusOf(registry: TaskfoldStatusRegistry): TaskfoldStatus | undefined {
  return registry.firstOf("started");
}

export type TaskfoldPhaseFlags = {
  /** 键存在即覆盖：`undefined` 表示清除。 */
  blocked: TaskfoldBlockedState | undefined;
  dispatchReady: true | undefined;
};

export type TaskfoldPhasePatch = {
  status: TaskfoldStatus;
  /** 展开进 `metadata` 补丁里，例如 `metadata: { ...latest.metadata, ...patch.flags }`。 */
  flags: TaskfoldPhaseFlags;
};

/**
 * 把一个目标阶段翻译成要写进卡片的 `status` 与标记。
 * `review` 阶段同样落在 `claimed` 上，由 `delivery.implementationState === "code_complete"` 表达待核验语义。
 */
export function phasePatch(
  card: PhaseCard,
  phase: TaskfoldCardPhase,
  registry: TaskfoldStatusRegistry = UNCONFIGURED_STATUS_REGISTRY,
  options: { reason?: string; now?: number } = {},
): TaskfoldPhasePatch {
  const now = options.now ?? Date.now();
  const canonical = resolveCanonicalTaskfoldStatus(card.status);
  const keepUnstarted = (): TaskfoldStatus =>
    canonical && registry.has(canonical) && registry.isUnstarted(canonical)
      ? canonical
      : registry.defaultStatus;
  const need = (status: TaskfoldStatus | undefined, what: string): TaskfoldStatus => {
    if (status === undefined) {
      throw new Error(`taskfold statuses: missing status for "${what}".`);
    }
    return status;
  };
  const cleared: TaskfoldPhaseFlags = { blocked: undefined, dispatchReady: undefined };
  switch (phase) {
    case "triage":
      return { status: registry.withRole("intake") ?? registry.defaultStatus, flags: cleared };
    case "todo":
    case "scheduled":
      return { status: keepUnstarted(), flags: cleared };
    case "ready":
      return { status: keepUnstarted(), flags: { ...cleared, dispatchReady: true } };
    case "running":
    case "review":
      return { status: need(activeStatusOf(registry), phase), flags: cleared };
    case "blocked": {
      // 阻塞的卡留在对应的标准状态里；旧的内部状态（blocked / ready / scheduled）换成对应真实状态。
      let status: TaskfoldStatus;
      if (!isRetiredTaskfoldStatusId(card.status) && canonical && registry.has(canonical)) {
        status = canonical;
      } else {
        status = registry.isStarted(card.status)
          ? need(activeStatusOf(registry), "running")
          : registry.defaultStatus;
      }
      const reason = options.reason?.trim();
      return {
        status,
        flags: { blocked: { at: now, ...(reason ? { reason } : {}) }, dispatchReady: undefined },
      };
    }
    case "done":
      return { status: need(registry.firstOf("completed"), "done"), flags: cleared };
    case "cancelled":
      return { status: need(registry.firstOf("cancelled"), "cancelled"), flags: cleared };
  }
}
