// `mattpocock/skills` 可领且未阻塞边界（Frontier）计算与情景技能推荐。
// **必须保持零 Node 内置依赖**：供 `@taskfold/ui` 浏览器 bundle 直接复用。
import { cardPhase } from "./card-phase.js";
import { openQuestions } from "./card-questions.js";
import type {
  TaskfoldCard,
  TaskfoldProjectDocument,
} from "./contract/index.js";
import {
  resolveCanonicalTaskfoldStatus,
  type TaskfoldStatusRegistry,
} from "./status-registry.js";

export type CardFrontierReason =
  | "ready"
  | "archived"
  | "non_unstarted"
  | "needs_info"
  | "ready_for_human"
  | "intake"
  | "claimed"
  | "open_questions"
  | "blocked";

export type CardFrontierStatus = {
  cardId: string;
  eligible: boolean;
  reason: CardFrontierReason;
  blockerRefs: string[];
  unresolvedBlockerRefs: string[];
};

export type ScratchFeatureSkill =
  | "/wayfinder"
  | "/to-spec"
  | "/to-tickets"
  | "/implement-spec";

export type ScratchCardSkill = "/triage" | "/implement" | "/code-review";

export const SCRATCH_FEATURE_MILESTONE_PREFIX = "scratch-feature:";

export function isScratchCard(card: Pick<TaskfoldCard, "scratch">): boolean {
  return card.scratch?.source === "scratch";
}

export function isScratchFeatureMilestoneId(id: string): boolean {
  return id.startsWith(SCRATCH_FEATURE_MILESTONE_PREFIX);
}

export function parseScratchFeatureMilestoneId(id: string): string | undefined {
  return isScratchFeatureMilestoneId(id)
    ? id.slice(SCRATCH_FEATURE_MILESTONE_PREFIX.length) || undefined
    : undefined;
}

export function cardParentLinkIds(card: TaskfoldCard): string[] {
  const ids: string[] = [];
  for (const link of card.metadata?.links ?? []) {
    if (link.type === "parent" && link.targetCardId && !ids.includes(link.targetCardId)) {
      ids.push(link.targetCardId);
    }
  }
  return ids;
}

export function cardBlockedByLinkIds(card: TaskfoldCard): string[] {
  const ids: string[] = [];
  for (const link of card.metadata?.links ?? []) {
    if (link.type === "blocked_by" && link.targetCardId && !ids.includes(link.targetCardId)) {
      ids.push(link.targetCardId);
    }
  }
  return ids;
}

export function hasActiveClaim(card: TaskfoldCard, now: number = Date.now()): boolean {
  const claim = card.metadata?.claim;
  return Boolean(claim && (claim.expiresAt === undefined || claim.expiresAt > now));
}

function blockerLabelFor(target: TaskfoldCard | undefined, fallbackId: string): string {
  if (!target) return fallbackId;
  return target.displayId ?? (target.title || fallbackId.slice(0, 8));
}

/**
 * 判断单张卡片的 Frontier（可立即领单且无阻塞）状态。
 * - `completed`（done）与 `cancelled`（wontfix）均解除 `.scratch/` `blocked_by` 阻塞；
 * - 未解析的 `blockedByRefs` 保守视为未解除阻塞并记录在 `unresolvedBlockerRefs`。
 */
export function analyzeCardFrontier(
  card: TaskfoldCard,
  cardsById: ReadonlyMap<string, TaskfoldCard>,
  registry: TaskfoldStatusRegistry,
  now: number = Date.now(),
): CardFrontierStatus {
  const blockerRefs: string[] = [];
  const unresolvedBlockerRefs: string[] = [];

  for (const parentId of cardParentLinkIds(card)) {
    const parent = cardsById.get(parentId);
    if (!parent) {
      unresolvedBlockerRefs.push(parentId);
      blockerRefs.push(parentId);
    } else if (!registry.isCompleted(parent.status)) {
      blockerRefs.push(blockerLabelFor(parent, parentId));
    }
  }

  for (const blockerId of cardBlockedByLinkIds(card)) {
    const blocker = cardsById.get(blockerId);
    if (!blocker) {
      unresolvedBlockerRefs.push(blockerId);
      blockerRefs.push(blockerId);
    } else if (!registry.isTerminal(blocker.status)) {
      blockerRefs.push(blockerLabelFor(blocker, blockerId));
    }
  }

  const resolvedTargetRefs = new Set<string>();
  for (const blockerId of cardBlockedByLinkIds(card)) {
    const blocker = cardsById.get(blockerId);
    if (blocker?.displayId) {
      resolvedTargetRefs.add(blocker.displayId.toLowerCase());
      const parts = blocker.displayId.split("#");
      if (parts[1]) {
        resolvedTargetRefs.add(`#${parts[1]}`.toLowerCase());
        resolvedTargetRefs.add(`${parts[0]}/${parts[1]}`.toLowerCase());
        resolvedTargetRefs.add(String(Number.parseInt(parts[1], 10)));
      }
    }
  }
  for (const rawRef of card.scratch?.blockedByRefs ?? []) {
    const normalized = rawRef.trim().toLowerCase();
    const numericMatch = /^(?:#)?(\d+)$/.exec(normalized);
    const matchesResolved =
      resolvedTargetRefs.has(normalized) ||
      (numericMatch !== null &&
        resolvedTargetRefs.has(String(Number.parseInt(numericMatch[1]!, 10))));
    if (!matchesResolved) {
      unresolvedBlockerRefs.push(rawRef);
      blockerRefs.push(rawRef);
    }
  }

  if (card.metadata?.archivedAt) {
    return { cardId: card.id, eligible: false, reason: "archived", blockerRefs, unresolvedBlockerRefs };
  }

  const labels = card.labels ?? [];
  const canonical = resolveCanonicalTaskfoldStatus(card.status) ?? card.status;
  const phase = cardPhase(card, registry, now);
  if (!registry.isUnstarted(card.status) || phase === "scheduled") {
    return { cardId: card.id, eligible: false, reason: "non_unstarted", blockerRefs, unresolvedBlockerRefs };
  }
  if (canonical === "needs-info" || labels.includes("needs-info")) {
    return { cardId: card.id, eligible: false, reason: "needs_info", blockerRefs, unresolvedBlockerRefs };
  }
  if (canonical === "ready-for-human" || labels.includes("ready-for-human")) {
    return { cardId: card.id, eligible: false, reason: "ready_for_human", blockerRefs, unresolvedBlockerRefs };
  }

  const def = registry.get(card.status);
  if (
    (canonical === "needs-triage" || def?.role === "intake") &&
    !labels.some((label) => label === "ready-for-agent" || label.startsWith("wayfinder:"))
  ) {
    return { cardId: card.id, eligible: false, reason: "intake", blockerRefs, unresolvedBlockerRefs };
  }

  if (card.metadata?.blocked || blockerRefs.length > 0 || unresolvedBlockerRefs.length > 0) {
    return { cardId: card.id, eligible: false, reason: "blocked", blockerRefs, unresolvedBlockerRefs };
  }

  if (hasActiveClaim(card, now)) {
    return { cardId: card.id, eligible: false, reason: "claimed", blockerRefs, unresolvedBlockerRefs };
  }

  if (openQuestions(card).length > 0) {
    return { cardId: card.id, eligible: false, reason: "open_questions", blockerRefs, unresolvedBlockerRefs };
  }

  return { cardId: card.id, eligible: true, reason: "ready", blockerRefs: [], unresolvedBlockerRefs: [] };
}

function compareFrontierCards(left: TaskfoldCard, right: TaskfoldCard): number {
  const leftScratch = left.scratch?.source === "scratch";
  const rightScratch = right.scratch?.source === "scratch";
  if (leftScratch !== rightScratch) {
    return leftScratch ? -1 : 1;
  }
  if (leftScratch && rightScratch) {
    const numA = left.scratch?.issueNumber ?? Number.MAX_SAFE_INTEGER;
    const numB = right.scratch?.issueNumber ?? Number.MAX_SAFE_INTEGER;
    if (numA !== numB) return numA - numB;
    const featCmp = (left.scratch?.feature ?? "").localeCompare(right.scratch?.feature ?? "");
    if (featCmp !== 0) return featCmp;
  }
  if (left.position !== right.position) {
    return left.position - right.position;
  }
  return left.createdAt - right.createdAt || left.id.localeCompare(right.id);
}

/** 计算当前项目中所有可立即领单且未阻塞的 Frontier 队列（按序号 / 列内顺序排序）。 */
export function computeTaskfoldFrontier(
  cards: readonly TaskfoldCard[],
  registry: TaskfoldStatusRegistry,
  options: { feature?: string; now?: number } = {},
): Array<{ card: TaskfoldCard; status: CardFrontierStatus }> {
  const now = options.now ?? Date.now();
  const byId = new Map(cards.map((card) => [card.id, card]));
  const normalizedFeature = options.feature?.trim();

  return cards
    .filter(
      (card) =>
        !normalizedFeature ||
        card.scratch?.feature === normalizedFeature ||
        card.milestoneId === `scratch-feature:${normalizedFeature}`,
    )
    .map((card) => ({ card, status: analyzeCardFrontier(card, byId, registry, now) }))
    .filter((entry) => entry.status.eligible)
    .toSorted((left, right) => compareFrontierCards(left.card, right.card));
}

export function recommendedScratchSkillForCard(
  card: TaskfoldCard,
  frontierStatus: CardFrontierStatus,
  registry: TaskfoldStatusRegistry,
): ScratchCardSkill {
  const canonical = resolveCanonicalTaskfoldStatus(card.status);
  if (
    frontierStatus.reason === "intake" ||
    frontierStatus.reason === "needs_info" ||
    canonical === "needs-triage" ||
    canonical === "needs-info" ||
    registry.get(card.status)?.role === "intake"
  ) {
    return "/triage";
  }
  const phase = cardPhase(card, registry);
  if (registry.isStarted(card.status) || phase === "review") {
    return "/code-review";
  }
  return "/implement";
}

function normalizedTargetPath(value: string | undefined): string {
  return (value ?? "").replaceAll("\\", "/").toLowerCase();
}

export function recommendedScratchSkillForFeature(
  featureCards: readonly TaskfoldCard[],
  documents: readonly TaskfoldProjectDocument[],
  feature: string,
): ScratchFeatureSkill {
  const activeCards = featureCards.filter((card) => !card.metadata?.archivedAt);
  if (activeCards.length > 0) {
    return "/implement-spec";
  }
  const suffix = `/${feature.toLowerCase()}`;
  const hasSpec = documents.some((doc) => {
    const target = normalizedTargetPath(doc.target);
    return target.endsWith(`${suffix}/spec.md`) || doc.title.toLowerCase() === "spec";
  });
  if (hasSpec) {
    return "/to-tickets";
  }
  const hasMap = documents.some((doc) => {
    const target = normalizedTargetPath(doc.target);
    return target.endsWith(`${suffix}/map.md`) || doc.title.toLowerCase() === "map";
  });
  if (hasMap) {
    return "/to-spec";
  }
  return "/wayfinder";
}
