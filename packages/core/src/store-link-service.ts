import { randomUUID } from "node:crypto";
import type { TaskfoldCard, TaskfoldLink, TaskfoldMetadata } from "./contract/index.js";
import {
  cardPhase,
  isBlockedCard,
  isDependencyPromotableCard,
  isDispatchReadyCard,
  phasePatch,
  type TaskfoldCardPhase,
  type TaskfoldPhaseFlags,
} from "./card-phase.js";
import type { TaskfoldStatusRegistry } from "./status-registry.js";
import {
  assertCanMutateClaimedCard,
  cardBoardId,
  cardParentIds,
  cardRequirementId,
  cardRequirementPosition,
  isActiveDependencyTarget,
  isRequirementCard,
} from "./store-card-helpers.js";
import { invertTaskfoldCardMutation } from "./store-compensation.js";
import { MAX_REQUIREMENT_DEPTH } from "./store-constants.js";
import type {
  TaskfoldCardPatch,
  TaskfoldLinkInput,
  TaskfoldListOptions,
  TaskfoldMutationScope,
} from "./store-inputs.js";
import {
  appendLinkPreservingDependencies,
  normalizeBoundedString,
  normalizeLinkType,
} from "./store-normalizers.js";

export type LinkServiceContext = {
  get: (id: string) => Promise<TaskfoldCard | undefined>;
  list: (options?: TaskfoldListOptions) => Promise<TaskfoldCard[]>;
  isProjectArchived: (boardId: string) => Promise<boolean>;
  statusRegistryFor: (boardId?: string) => Promise<TaskfoldStatusRegistry>;
  enqueueMutation: <T>(run: () => Promise<T>) => Promise<T>;
  updateCard: (
    id: string,
    patch: TaskfoldCardPatch,
    options?: {
      allowMetadataDependencyLinks?: boolean;
      enforceStatusHolds?: boolean;
      preserveProofId?: string;
      expectedRevision?: number;
      allowAutomationLaunch?: boolean;
      allowQuestionWrites?: boolean;
      phaseFlags?: TaskfoldPhaseFlags;
    },
  ) => Promise<TaskfoldCard>;
  updateMetadata: (
    id: string,
    mutate: (existing: TaskfoldCard) => TaskfoldMetadata,
    options?: { preserveProofId?: string; allowQuestionWrites?: boolean },
  ) => Promise<TaskfoldCard>;
  compensateCardMutation: (
    id: string,
    before: TaskfoldCard,
    after: TaskfoldCard,
    invert: (before: TaskfoldCard, after: TaskfoldCard, current: TaskfoldCard) => TaskfoldCard,
  ) => Promise<void>;
};

export async function removeReferencesToCard(
  ctx: LinkServiceContext,
  cardId: string,
): Promise<void> {
  for (const card of await ctx.list()) {
    const links = card.metadata?.links;
    if (!links?.some((link) => link.targetCardId === cardId)) {
      continue;
    }
    await ctx.updateCard(card.id, {
      metadata: {
        ...card.metadata,
        links: links.filter((link) => link.targetCardId !== cardId),
      },
    });
  }
}

export async function addLink(
  ctx: LinkServiceContext,
  id: string,
  input: TaskfoldLinkInput,
): Promise<TaskfoldCard> {
  const now = Date.now();
  const targetCardId = normalizeBoundedString(input.targetCardId, undefined, 120, "link target");
  const url = normalizeBoundedString(input.url, undefined, 2000, "link URL");
  const title = normalizeBoundedString(input.title, undefined, 180, "link title");
  if (!targetCardId && !url) {
    throw new Error("link targetCardId or url is required.");
  }
  const type = normalizeLinkType(input.type, "relates_to");
  if (type === "parent" || type === "child") {
    throw new Error("parent and child dependency links must use linkDependency.");
  }
  if (type === "contains" || type === "contained_by") {
    throw new Error("requirement hierarchy links must use setCardRequirement.");
  }
  const link: TaskfoldLink = {
    id: randomUUID(),
    type,
    createdAt: now,
    ...(targetCardId ? { targetCardId } : {}),
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
  };
  return await ctx.updateMetadata(id, (existing) => ({
    ...existing.metadata,
    links: appendLinkPreservingDependencies(existing.metadata?.links ?? [], link),
  }));
}

export async function createGraphRelation(
  ctx: LinkServiceContext,
  sourceId: string,
  targetId: string,
  type: "parent" | "blocks" | "relates_to",
  scope?: TaskfoldMutationScope,
): Promise<TaskfoldCard> {
  if (sourceId === targetId) throw new Error("a card cannot link to itself.");
  const source = await ctx.get(sourceId);
  const target = await ctx.get(targetId);
  if (!source || !target) throw new Error("relation card not found.");
  if (cardBoardId(source) !== cardBoardId(target)) {
    throw new Error("relation cards must belong to the same project.");
  }
  if (
    source.metadata?.archivedAt ||
    target.metadata?.archivedAt ||
    (await ctx.isProjectArchived(cardBoardId(source)))
  ) {
    throw new Error("archived cards or projects cannot be linked.");
  }
  assertCanMutateClaimedCard(source, scope);
  assertCanMutateClaimedCard(target, scope);
  if (type === "parent") {
    return await ctx.enqueueMutation(
      async () => await linkCardsDirect(ctx, source.id, target.id, Date.now(), { scope }),
    );
  }
  if (type !== "blocks" && type !== "relates_to") throw new Error("unsupported graph relation type.");
  if (source.metadata?.links?.some((link) => link.type === type && link.targetCardId === target.id)) {
    return source;
  }
  return await addLink(ctx, source.id, { type, targetCardId: target.id });
}

export async function deleteGraphRelation(
  ctx: LinkServiceContext,
  sourceId: string,
  targetId: string,
  type: "parent" | "blocks" | "relates_to",
  scope?: TaskfoldMutationScope,
): Promise<TaskfoldCard> {
  return await ctx.enqueueMutation(async () => {
    const source = await ctx.get(sourceId);
    const target = await ctx.get(targetId);
    if (!source || !target) throw new Error("relation card not found.");
    if (cardBoardId(source) !== cardBoardId(target)) {
      throw new Error("relation cards must belong to the same project.");
    }
    if (await ctx.isProjectArchived(cardBoardId(source))) throw new Error("project is archived.");
    assertCanMutateClaimedCard(source, scope);
    assertCanMutateClaimedCard(target, scope);
    const sourceType = type === "parent" ? "child" : type;
    const sourceLinks = source.metadata?.links ?? [];
    if (!sourceLinks.some((link) => link.type === sourceType && link.targetCardId === target.id)) {
      throw new Error("graph relation not found.");
    }
    const updatedSource = await ctx.updateCard(
      source.id,
      {
        metadata: {
          ...source.metadata,
          links: sourceLinks.filter((link) => !(link.type === sourceType && link.targetCardId === target.id)),
        },
      },
      { expectedRevision: source.revision },
    );
    if (type !== "parent") return updatedSource;
    try {
      await ctx.updateCard(
        target.id,
        {
          metadata: {
            ...target.metadata,
            links: (target.metadata?.links ?? []).filter(
              (link) => !(link.type === "parent" && link.targetCardId === source.id),
            ),
          },
        },
        { expectedRevision: target.revision },
      );
    } catch (error) {
      await ctx
        .compensateCardMutation(source.id, source, updatedSource, invertTaskfoldCardMutation)
        .catch(() => undefined);
      throw error;
    }
    return await promoteDependencyReady(ctx, target.id);
  });
}

/**
 * 需求挂载的层级校验（需求/24 §三 R2，放在 detach 之前做，校验失败不改动任何卡）：
 *
 * - **防环**：沿 `contained_by` 链从目标需求上行，链中不得出现被挂卡（写法参照
 *   {@link linkCardsDirect} 的 "dependency link would create a cycle."）。上行时按
 *   已访问集合截断——旧数据可能带着别处写入的环，这里只保证自己不死循环。
 * - **深度**：最顶层需求到被挂子树的最深后代不得超过 {@link MAX_REQUIREMENT_DEPTH} 层，
 *   所以被挂的整棵子树一起算（把一棵深树挂到深处同样超限，而不是只算这一张卡）。
 */
export async function assertRequirementMountAllowed(
  ctx: LinkServiceContext,
  child: TaskfoldCard,
  requirement: TaskfoldCard,
  cardsById?: Map<string, TaskfoldCard>,
): Promise<void> {
  const resolvedCardsById =
    cardsById ?? new Map((await ctx.list()).map((card) => [card.id, card]));
  const seen = new Set<string>([requirement.id]);
  let ancestorId = cardRequirementId(requirement);
  while (ancestorId && !seen.has(ancestorId)) {
    if (ancestorId === child.id) {
      throw new Error("requirement link would create a cycle.");
    }
    seen.add(ancestorId);
    const ancestor = resolvedCardsById.get(ancestorId);
    ancestorId = ancestor ? cardRequirementId(ancestor) : undefined;
  }
  const target = cardRequirementPosition(requirement.id, resolvedCardsById);
  const mounted = cardRequirementPosition(child.id, resolvedCardsById);
  if (target.level + mounted.height > MAX_REQUIREMENT_DEPTH) {
    throw new Error(
      `requirement nesting cannot exceed ${MAX_REQUIREMENT_DEPTH} levels from the top requirement.`,
    );
  }
}

export async function setCardRequirementDirect(
  ctx: LinkServiceContext,
  childId: string,
  requirementId: string | undefined,
  now = Date.now(),
  scope?: TaskfoldMutationScope,
  options: { cardsById?: Map<string, TaskfoldCard> } = {},
): Promise<TaskfoldCard> {
  const child = await ctx.get(childId);
  if (!child) {
    throw new Error(`card not found: ${childId}`);
  }
  const boardId = cardBoardId(child);
  if (await ctx.isProjectArchived(boardId)) {
    throw new Error("project is archived.");
  }
  assertCanMutateClaimedCard(child, scope);
  const currentRequirementId = cardRequirementId(child);
  const detach = async (parentId: string) => {
    const parent = await ctx.get(parentId);
    if (!parent) {
      return;
    }
    assertCanMutateClaimedCard(parent, scope);
    const updatedParent = await ctx.updateCard(parent.id, {
      metadata: {
        ...parent.metadata,
        links: (parent.metadata?.links ?? []).filter(
          (link) => !(link.type === "contains" && link.targetCardId === child.id),
        ),
      },
    });
    options.cardsById?.set(updatedParent.id, updatedParent);
  };

  if (!requirementId) {
    if (!currentRequirementId) {
      return child;
    }
    await detach(currentRequirementId);
    const updatedChild = await ctx.updateCard(child.id, {
      metadata: {
        ...child.metadata,
        links: (child.metadata?.links ?? []).filter((link) => link.type !== "contained_by"),
      },
    });
    options.cardsById?.set(updatedChild.id, updatedChild);
    return updatedChild;
  }

  const normalizedRequirementId = requirementId.trim();
  if (!normalizedRequirementId) {
    return await setCardRequirementDirect(ctx, child.id, undefined, now, scope, options);
  }
  if (normalizedRequirementId === child.id) {
    throw new Error("a card cannot be its own requirement.");
  }
  const requirement = await ctx.get(normalizedRequirementId);
  if (!requirement) {
    throw new Error(`card not found: ${normalizedRequirementId}`);
  }
  if (!isRequirementCard(requirement)) {
    throw new Error("target card is not a requirement.");
  }
  if (cardBoardId(requirement) !== boardId) {
    throw new Error("requirement must belong to the same project.");
  }
  await assertRequirementMountAllowed(ctx, child, requirement, options.cardsById);
  assertCanMutateClaimedCard(requirement, scope);

  if (currentRequirementId && currentRequirementId !== requirement.id) {
    await detach(currentRequirementId);
  }
  const requirementLinks = requirement.metadata?.links ?? [];
  const childLinks = child.metadata?.links ?? [];
  const nextRequirementLinks = requirementLinks.some(
    (link) => link.type === "contains" && link.targetCardId === child.id,
  )
    ? requirementLinks
    : appendLinkPreservingDependencies(requirementLinks, {
        id: randomUUID(),
        type: "contains",
        targetCardId: child.id,
        createdAt: now,
      });
  const nextChildLinks = [
    ...childLinks.filter((link) => link.type !== "contained_by"),
    {
      id: randomUUID(),
      type: "contained_by" as const,
      targetCardId: requirement.id,
      createdAt: now,
    },
  ];
  const updatedRequirement = await ctx.updateCard(requirement.id, {
    metadata: { ...requirement.metadata, links: nextRequirementLinks },
  });
  options.cardsById?.set(updatedRequirement.id, updatedRequirement);
  const updatedChild = await ctx.updateCard(child.id, {
    metadata: { ...child.metadata, links: nextChildLinks },
  });
  options.cardsById?.set(updatedChild.id, updatedChild);
  return updatedChild;
}

export async function linkCardsDirect(
  ctx: LinkServiceContext,
  parentId: string,
  childId: string,
  now = Date.now(),
  options: {
    allowStatusOnlyActiveChild?: boolean;
    scope?: TaskfoldMutationScope;
    cardsById?: Map<string, TaskfoldCard>;
  } = {},
): Promise<TaskfoldCard> {
  if (parentId.trim() === childId.trim()) {
    throw new Error("parent and child cards must differ.");
  }
  const parent = await ctx.get(parentId);
  const child = await ctx.get(childId);
  if (!parent) {
    throw new Error(`card not found: ${parentId}`);
  }
  if (!child) {
    throw new Error(`card not found: ${childId}`);
  }
  if (isRequirementCard(parent) || child.kind === "requirement") {
    throw new Error("requirement cards cannot be execution dependencies.");
  }
  assertCanMutateClaimedCard(parent, options.scope);
  assertCanMutateClaimedCard(child, options.scope);
  const statusRegistry = await ctx.statusRegistryFor(cardBoardId(child));
  let cardsById = options.cardsById;
  const getCardsById = async (): Promise<Map<string, TaskfoldCard>> =>
    cardsById ?? (cardsById = new Map((await ctx.list()).map((card) => [card.id, card])));
  if (statusRegistry.isCompleted(child.status) || isBlockedCard(child)) {
    const resolvedCardsById = await getCardsById();
    const parentIds = [...cardParentIds(child), parent.id].filter(
      (id, index, ids) => ids.indexOf(id) === index,
    );
    if (
      parentIds.some((id) => {
        const entry = resolvedCardsById.get(id);
        return entry === undefined || !statusRegistry.isCompleted(entry.status);
      })
    ) {
      throw new Error("terminal child cards cannot gain incomplete parent dependencies.");
    }
  }
  if (
    isActiveDependencyTarget(child, statusRegistry, {
      allowStatusOnly: options.allowStatusOnlyActiveChild,
    })
  ) {
    throw new Error("active child cards cannot gain parent dependencies.");
  }
  if (await dependsOn(ctx, parent.id, child.id, await getCardsById())) {
    throw new Error("dependency link would create a cycle.");
  }
  const parentLinks = parent.metadata?.links ?? [];
  const childLinks = child.metadata?.links ?? [];
  const nextParentLinks = parentLinks.some(
    (link) => link.type === "child" && link.targetCardId === child.id,
  )
    ? parentLinks
    : appendLinkPreservingDependencies(parentLinks, {
        id: randomUUID(),
        type: "child" as const,
        targetCardId: child.id,
        createdAt: now,
      });
  const nextChildLinks = childLinks.some(
    (link) => link.type === "parent" && link.targetCardId === parent.id,
  )
    ? childLinks
    : appendLinkPreservingDependencies(childLinks, {
        id: randomUUID(),
        type: "parent" as const,
        targetCardId: parent.id,
        createdAt: now,
      });
  const updatedParent = await ctx.updateCard(parent.id, {
    metadata: { ...parent.metadata, links: nextParentLinks },
  });
  let nextChild: TaskfoldCard;
  try {
    nextChild = await ctx.updateCard(child.id, {
      metadata: { ...child.metadata, links: nextChildLinks },
    });
  } catch (error) {
    // The parent's half of the link already committed; undo it rather than
    // leave a one-sided link with no reciprocal on the child (需求
    // /15.8-并发与补偿设计.md §2.3/§4.4, 选做). No enqueueMutation here:
    // linkCardsDirect always runs from inside a caller's own enqueueMutation
    // call (create, decompose, or the public linkCards()).
    await ctx
      .compensateCardMutation(parent.id, parent, updatedParent, invertTaskfoldCardMutation)
      .catch(() => undefined);
    if (cardsById) {
      const compensated = await ctx.get(parent.id).catch(() => undefined);
      cardsById.set(parent.id, compensated ?? parent);
    }
    throw error;
  }
  const promoted = await promoteDependencyReady(ctx, nextChild.id);
  if (cardsById) {
    cardsById.set(updatedParent.id, updatedParent);
    cardsById.set(promoted.id, promoted);
  }
  return promoted;
}

/**
 * 依赖与定时对一张未开始的卡意味着什么：返回应该切换到的阶段，不需要改动返回 `undefined`。
 * 只有"未开始且没被阻塞"的卡会被自动推进；已经开始 / 结束 / 阻塞的卡不动。
 */
export async function dependencyTargetPhase(
  ctx: LinkServiceContext,
  card: TaskfoldCard,
  now: number,
  registry: TaskfoldStatusRegistry,
): Promise<TaskfoldCardPhase | undefined> {
  if (!isDependencyPromotableCard(card, registry)) {
    return undefined;
  }
  const phase = cardPhase(card, registry, now);
  const scheduledAt = card.metadata?.automation?.scheduledAt;
  const parents = cardParentIds(card);
  let target: TaskfoldCardPhase | undefined;
  if (scheduledAt && scheduledAt > now) {
    target = "scheduled";
  } else if (parents.length > 0) {
    const parentCards = await Promise.all(parents.map((parentId) => ctx.get(parentId)));
    const parentsDone = parentCards.every(
      (parent) => parent !== undefined && registry.isCompleted(parent.status),
    );
    // 父卡没完成时只需要收回派发标记；triage / backlog / todo 本来就是"未开始"，不用动。
    target = parentsDone ? "ready" : isDispatchReadyCard(card) ? "todo" : undefined;
  } else if (phase === "scheduled") {
    // 旧的 `scheduled` 状态（定时早已过期）：放行。
    target = "ready";
  } else if (
    scheduledAt &&
    phase === "todo" &&
    !card.metadata?.automation?.dispatchCount &&
    card.updatedAt <= scheduledAt
  ) {
    // 定时到了：创建（或最后一次改动）发生在定时之前、还没被派发过的卡，放行一次。之后人工把它
    // 退回待办（更新时间晚于定时）就不会被再次放行。
    target = "ready";
  }
  return target === undefined || target === phase ? undefined : target;
}

export async function dependsOn(
  ctx: LinkServiceContext,
  cardId: string,
  targetParentId: string,
  cardsById?: Map<string, TaskfoldCard>,
): Promise<boolean> {
  const cards = cardsById ?? new Map((await ctx.list()).map((entry) => [entry.id, entry]));
  const seen = new Set<string>();
  const visit = (id: string): boolean => {
    if (id === targetParentId) {
      return true;
    }
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    const card = cards.get(id);
    return Boolean(card && cardParentIds(card).some(visit));
  };
  return visit(cardId);
}

export async function promoteDependencyReady(
  ctx: LinkServiceContext,
  id: string,
  now = Date.now(),
): Promise<TaskfoldCard> {
  const card = await ctx.get(id);
  if (!card) {
    throw new Error(`card not found: ${id}`);
  }
  if (card.metadata?.archivedAt) {
    return card;
  }
  const registry = await ctx.statusRegistryFor(cardBoardId(card));
  const target = await dependencyTargetPhase(ctx, card, now, registry);
  if (target === undefined) {
    return card;
  }
  const patch = phasePatch(card, target, registry, { now });
  return await ctx.updateCard(card.id, {
    status: patch.status,
    metadata: { ...card.metadata, ...patch.flags },
  });
}
