// 会话开头的看板摘要（card-87）：agent 开局不必读全部卡，只看「等回答 / 进行中 / 被阻塞 /
// 轮到我的 / 下一张可开工」。纯函数，不读盘；CLI 的 `taskfold brief` 与 SessionStart hook 共用。
// 判断一律走阶段（cardPhase）与状态类别，不比较状态名（需求/22）。
import { cardPhase, type TaskfoldCardPhase } from "./card-phase.js";
import { openQuestions } from "./card-questions.js";
import type { TaskfoldCard, TaskfoldPriority } from "./contract/index.js";
import {
  resolveCanonicalTaskfoldStatus,
  type TaskfoldStatusRegistry,
} from "./status-registry.js";
import { cardBlockedByLinkIds, hasActiveClaim } from "./board-frontier.js";
import { cardBoardId, cardParentIds, isRequirementCard } from "./store-card-helpers.js";

/** 段的输出顺序；归段的优先级见 {@link buildTaskfoldBrief}。 */
export const TASKFOLD_BRIEF_SECTIONS = ["waiting", "inProgress", "blocked", "mine", "next"] as const;
export type TaskfoldBriefSectionId = (typeof TASKFOLD_BRIEF_SECTIONS)[number];

export type TaskfoldBriefItem = {
  card: TaskfoldCard;
  phase: TaskfoldCardPhase;
  /** 一行补充：等待中的问题、阻塞原因、进行中卡片最近一条笔记的首行。 */
  detail?: string;
};

export type TaskfoldBriefSection = { total: number; items: TaskfoldBriefItem[] };

export type TaskfoldBrief = {
  agentId?: string;
  /** 参与摘要的卡（未归档）。 */
  total: number;
  sections: Record<TaskfoldBriefSectionId, TaskfoldBriefSection>;
};

const DEFAULT_LIMITS: Record<TaskfoldBriefSectionId, number> = {
  waiting: 4,
  inProgress: 6,
  blocked: 4,
  mine: 4,
  next: 5,
};

const PRIORITY_RANK: Record<TaskfoldPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/**
 * 现在能开工吗：未开始（todo / ready 阶段，不含 triage 与定时未到）、没被阻塞、没有未答问题、
 * 父卡都存在且已完成（与 store 的依赖判断一致：`byId` 要含归档与其他看板的卡）、不是需求卡（需求卡
 * 聚合工作，从叶子任务开工）、没有有效的 claim。
 */
export function isCardStartableNow(
  card: TaskfoldCard,
  byId: ReadonlyMap<string, TaskfoldCard>,
  registry: TaskfoldStatusRegistry,
  now: number = Date.now(),
): boolean {
  const phase = cardPhase(card, registry, now);
  if (phase !== "todo" && phase !== "ready") {
    return false;
  }
  if (card.metadata?.archivedAt || isRequirementCard(card) || hasActiveClaim(card, now)) {
    return false;
  }
  if (openQuestions(card).length > 0) {
    return false;
  }
  const labels = card.labels ?? [];
  const canonical = resolveCanonicalTaskfoldStatus(card.status);
  if (
    canonical === "needs-info" ||
    canonical === "ready-for-human" ||
    labels.includes("needs-info") ||
    labels.includes("ready-for-human")
  ) {
    return false;
  }
  const blockedLinks = cardBlockedByLinkIds(card);
  if ((card.scratch?.blockedByRefs?.length ?? 0) > blockedLinks.length) {
    return false;
  }
  if (
    blockedLinks.some((blockerId) => {
      const blocker = byId.get(blockerId);
      return blocker === undefined || !registry.isTerminal(blocker.status);
    })
  ) {
    return false;
  }
  return cardParentIds(card).every((parentId) => {
    const parent = byId.get(parentId);
    return parent !== undefined && registry.isCompleted(parent.status);
  });
}

/** 笔记最后一段的首行，去掉 Markdown 前缀，截到 `maxLength`。没有笔记为 `undefined`。 */
export function latestNoteLine(card: Pick<TaskfoldCard, "notes">, maxLength = 100): string | undefined {
  const paragraphs = (card.notes ?? "")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const line = paragraphs.at(-1)
    ?.split("\n")
    .map((entry) => entry.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|>\s*|\d+[.)]\s+)/, "").trim())
    .find(Boolean);
  if (!line) {
    return undefined;
  }
  return line.length > maxLength ? `${line.slice(0, maxLength - 1)}…` : line;
}

function oneLine(text: string, maxLength = 100): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxLength ? `${flat.slice(0, maxLength - 1)}…` : flat;
}

/**
 * 每张卡只进一段，优先级：等待回答 > 被阻塞 > 进行中（running / review）> 轮到我的（给了 `agentId`
 * 且负责人是它的未开始卡）> 下一张可开工。已结束（完成 / 取消）与归档的卡不进任何段。
 * 「下一张可开工」见 {@link isCardStartableNow}；给了 `agentId` 时排除分给别人的卡。排序：派发标记、
 * 默认状态（通常是 todo）、优先级、position。
 */
export function buildTaskfoldBrief(
  cards: readonly TaskfoldCard[],
  registry: TaskfoldStatusRegistry,
  options: {
    agentId?: string;
    /** 只摘要这个看板的卡；依赖仍按全部卡判断（父卡可以在别的看板上）。 */
    boardId?: string;
    now?: number;
    limits?: Partial<Record<TaskfoldBriefSectionId, number>>;
  } = {},
): TaskfoldBrief {
  const now = options.now ?? Date.now();
  const agentId = options.agentId?.trim() || undefined;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const active = cards.filter(
    (card) => !card.metadata?.archivedAt && (!options.boardId || cardBoardId(card) === options.boardId),
  );
  const byId = new Map(cards.map((card) => [card.id, card]));
  const buckets: Record<TaskfoldBriefSectionId, TaskfoldBriefItem[]> = {
    waiting: [],
    inProgress: [],
    blocked: [],
    mine: [],
    next: [],
  };
  for (const card of active) {
    const phase = cardPhase(card, registry, now);
    if (phase === "done" || phase === "cancelled") {
      continue;
    }
    const open = openQuestions(card);
    if (open.length > 0) {
      buckets.waiting.push({ card, phase, detail: oneLine(open[0]!.text) });
    } else if (phase === "blocked") {
      const reason = card.metadata?.blocked?.reason;
      buckets.blocked.push({ card, phase, ...(reason ? { detail: oneLine(reason) } : {}) });
    } else if (phase === "running" || phase === "review") {
      const note = latestNoteLine(card);
      buckets.inProgress.push({ card, phase, ...(note ? { detail: note } : {}) });
    } else if (agentId && card.agentId === agentId) {
      buckets.mine.push({ card, phase });
    } else if (
      isCardStartableNow(card, byId, registry, now) &&
      (!agentId || !card.agentId || card.agentId === agentId)
    ) {
      buckets.next.push({ card, phase });
    }
  }
  const isDefaultStatus = (status: string) =>
    status === registry.defaultStatus || resolveCanonicalTaskfoldStatus(status) === registry.defaultStatus;
  const queueOrder = (left: TaskfoldBriefItem, right: TaskfoldBriefItem) =>
    Number(right.phase === "ready") - Number(left.phase === "ready") ||
    Number(isDefaultStatus(right.card.status)) - Number(isDefaultStatus(left.card.status)) ||
    PRIORITY_RANK[left.card.priority] - PRIORITY_RANK[right.card.priority] ||
    left.card.position - right.card.position ||
    left.card.createdAt - right.card.createdAt;
  const recentFirst = (left: TaskfoldBriefItem, right: TaskfoldBriefItem) => right.card.updatedAt - left.card.updatedAt;
  buckets.next.sort(queueOrder);
  buckets.mine.sort(queueOrder);
  buckets.inProgress.sort(recentFirst);
  buckets.blocked.sort(recentFirst);
  buckets.waiting.sort(recentFirst);
  const sections = Object.fromEntries(
    TASKFOLD_BRIEF_SECTIONS.map((id) => [id, { total: buckets[id].length, items: buckets[id].slice(0, limits[id]) }]),
  ) as Record<TaskfoldBriefSectionId, TaskfoldBriefSection>;
  return { ...(agentId ? { agentId } : {}), total: active.length, sections };
}
