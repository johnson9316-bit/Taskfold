import { activeTaskfoldBoardView } from "@taskfold/core/board-view.js";
import {
  analyzeCardFrontier,
  computeTaskfoldFrontier,
  type CardFrontierStatus,
} from "@taskfold/core/board-frontier.js";
import { hasOpenQuestions } from "@taskfold/core/card-questions.js";
import type {
  TaskfoldBoardGroupBy,
  TaskfoldBoardView,
  TaskfoldBoardViewLayout,
  TaskfoldBoardViewSettings,
  TaskfoldCard,
  TaskfoldMilestone,
  TaskfoldPriority,
  TaskfoldProjectView,
  TaskfoldStatus,
  TaskfoldStatusDefinition,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import {
  boardStatusColumns,
  displayStatusId,
  isCompletedCard,
  statusRegistryOf,
} from "../../lib/statuses.ts";
import { projectBoardViewSettings } from "./board-views.ts";
import type { TaskfoldProjectUiState } from "./project-view-types.ts";
import {
  buildRequirementTreeIndex,
  cardRequirementParentId,
  flattenRequirementRows,
  isRequirementCard,
  requirementProgress,
  type TaskfoldRequirementTreeIndex,
  type TaskfoldRequirementTreeRow,
} from "./requirement-tree.ts";

export type BoardProjectionGroupBy = TaskfoldBoardGroupBy | "priority" | "none";

export type BoardProjectionFilters = {
  questionFilter?: boolean;
  frontierFilter?: boolean;
  milestoneId?: string;
  priority?: TaskfoldPriority;
  search?: string;
  /** When `false`, excludes completed (`resolved`) cards. Defaults to `true`. */
  showResolved?: boolean;
};

export type BoardProjectionTreeMeta = {
  depth: number;
  childCount: number;
  collapsed: boolean;
};

export type BoardProjectedGroup = {
  id: string;
  kind: "unassigned" | "milestone" | "requirement" | "assignee" | "status" | "priority" | "all";
  title?: string;
  cards: TaskfoldCard[];
  /** Column count override (requirement columns report full subtree descendant count). */
  count?: number;
  tree?: ReadonlyMap<string, BoardProjectionTreeMeta>;
  milestone?: TaskfoldMilestone;
  requirement?: TaskfoldCard;
  progress?: { done: number; total: number };
  accent?: string;
  statusDefinition?: TaskfoldStatusDefinition;
  agentId?: string;
  priority?: TaskfoldPriority;
  manualOrder?: boolean;
};

export type ProjectBoardInput = BoardProjectionFilters & {
  project: TaskfoldProjectView;
  collapsedCardIds?: ReadonlySet<string>;
  focusRequirementId?: string | null;
  groupByOverride?: BoardProjectionGroupBy;
};

export type BoardProjectionResult = {
  settings: TaskfoldBoardViewSettings;
  view: TaskfoldBoardView;
  layout: TaskfoldBoardViewLayout;
  groupBy: BoardProjectionGroupBy;
  statusRegistry: TaskfoldStatusRegistry;
  visible: readonly TaskfoldCard[];
  tree: TaskfoldRequirementTreeIndex;
  sessionFocusId: string | undefined;
  focusId: string | undefined;
  focused: TaskfoldCard[];
  frontierByCardId: ReadonlyMap<string, CardFrontierStatus>;
  frontierCount: number;
  waitingCount: number;
  cards: TaskfoldCard[];
  groups: BoardProjectedGroup[];
  listRows: TaskfoldRequirementTreeRow[];
  /**
   * Cards ordered identically to the visible board columns/list tree so detail-view
   * prev/next stepping matches visible UI order across every layout and groupBy mode.
   */
  orderedCards: TaskfoldCard[];
};

const PRIORITY_RANK = new Map<TaskfoldPriority, number>([
  ["urgent", 0],
  ["high", 1],
  ["normal", 2],
  ["low", 3],
]);

const PRIORITY_GROUP_ORDER: readonly TaskfoldPriority[] = ["urgent", "high", "normal", "low"];
const EMPTY_COLLAPSED: ReadonlySet<string> = new Set();

export function isArchivedCard(card: TaskfoldCard): boolean {
  return Boolean(card.metadata?.archivedAt);
}

export function sortBoardCards(
  cards: readonly TaskfoldCard[],
  view: Pick<TaskfoldBoardView, "sortBy" | "sortDirection">,
): TaskfoldCard[] {
  const multiplier = view.sortDirection === "asc" ? 1 : -1;
  return [...cards].toSorted((left, right) => {
    if (view.sortBy === "manual") {
      return left.position - right.position || left.createdAt - right.createdAt;
    }
    if (view.sortBy === "priority") {
      return (
        multiplier *
          ((PRIORITY_RANK.get(left.priority) ?? 99) - (PRIORITY_RANK.get(right.priority) ?? 99)) ||
        left.createdAt - right.createdAt
      );
    }
    const leftValue = view.sortBy === "createdAt" ? left.createdAt : left.updatedAt;
    const rightValue = view.sortBy === "createdAt" ? right.createdAt : right.updatedAt;
    return multiplier * (leftValue - rightValue) || left.title.localeCompare(right.title);
  });
}

type CardTreeGuard = {
  card: TaskfoldCard;
  id: string;
  archived: boolean;
  kind: TaskfoldCard["kind"];
  parentId: string | undefined;
  containsCount: number;
};

export type VisibleRequirementTree = {
  visible: readonly TaskfoldCard[];
  tree: TaskfoldRequirementTreeIndex;
};

type CachedVisibleRequirementTree = {
  length: number;
  guards: CardTreeGuard[];
  result: VisibleRequirementTree;
};

const visibleRequirementTreeCache = new WeakMap<
  readonly TaskfoldCard[],
  CachedVisibleRequirementTree
>();

function readCardTreeShape(card: TaskfoldCard): {
  parentId: string | undefined;
  containsCount: number;
} {
  let parentId: string | undefined;
  let containsCount = 0;
  const links = card.metadata?.links;
  if (links) {
    for (const link of links) {
      if (!link.targetCardId) {
        continue;
      }
      if (parentId === undefined && link.type === "contained_by") {
        parentId = link.targetCardId;
      } else if (link.type === "contains") {
        containsCount += 1;
      }
    }
  }
  return { parentId, containsCount };
}

function cardMatchesTreeGuard(card: TaskfoldCard, guard: CardTreeGuard): boolean {
  if (
    guard.card !== card ||
    guard.id !== card.id ||
    guard.archived !== isArchivedCard(card) ||
    guard.kind !== card.kind
  ) {
    return false;
  }
  const { parentId, containsCount } = readCardTreeShape(card);
  return parentId === guard.parentId && containsCount === guard.containsCount;
}

/**
 * Cache non-archived cards and their requirement tree index, invalidating immediately if
 * any card reference, archive flag, kind, or requirement link count changes.
 */
export function visibleRequirementTree(cards: readonly TaskfoldCard[]): VisibleRequirementTree {
  const cached = visibleRequirementTreeCache.get(cards);
  if (cached && cached.length === cards.length) {
    let valid = true;
    for (let i = 0; i < cards.length; i += 1) {
      if (!cardMatchesTreeGuard(cards[i]!, cached.guards[i]!)) {
        valid = false;
        break;
      }
    }
    if (valid) {
      return cached.result;
    }
  }
  const visible: TaskfoldCard[] = [];
  const guards: CardTreeGuard[] = [];
  for (const card of cards) {
    const archived = isArchivedCard(card);
    if (!archived) {
      visible.push(card);
    }
    const { parentId, containsCount } = readCardTreeShape(card);
    guards.push({
      card,
      id: card.id,
      archived,
      kind: card.kind,
      parentId,
      containsCount,
    });
  }
  const result: VisibleRequirementTree = {
    visible,
    tree: buildRequirementTreeIndex(visible),
  };
  visibleRequirementTreeCache.set(cards, {
    length: cards.length,
    guards,
    result,
  });
  return result;
}

/**
 * Resolve an active requirement focus id against the visible tree. Returns `undefined` when
 * the target does not exist, is archived, or is not a requirement card.
 */
export function resolveRequirementFocus(
  focusId: string | null | undefined,
  tree: TaskfoldRequirementTreeIndex,
): string | undefined {
  if (!focusId) {
    return undefined;
  }
  const card = tree.cardsById.get(focusId);
  return card && isRequirementCard(card) ? card.id : undefined;
}

/** Keep only the focused requirement subtree (itself + all descendants), or return all cards. */
export function applyRequirementFocus(
  cards: readonly TaskfoldCard[],
  tree: TaskfoldRequirementTreeIndex,
  focusId: string | undefined,
): TaskfoldCard[] {
  if (!focusId) {
    return [...cards];
  }
  const keep = new Set<string>([focusId, ...tree.descendantsOf(focusId).map((card) => card.id)]);
  return cards.filter((card) => keep.has(card.id));
}

/**
 * Determine whether a requirement card is a top-level column root inside the currently rendered
 * card scope (either no parent, or its parent is active in `tree` but excluded by focus/filter).
 */
export function isRequirementScopeRoot(
  card: TaskfoldCard,
  tree: TaskfoldRequirementTreeIndex,
  renderedIds: ReadonlySet<string>,
): boolean {
  if (!isRequirementCard(card)) {
    return false;
  }
  const parentId = cardRequirementParentId(card);
  return !parentId || (tree.cardsById.has(parentId) && !renderedIds.has(parentId));
}

function matchesSearchQuery(card: TaskfoldCard, needle: string): boolean {
  if (!needle) {
    return true;
  }
  const fields: Array<string | undefined> = [
    card.displayId,
    card.title,
    card.notes,
    card.agentId,
    ...(card.labels ?? []),
  ];
  return fields.some((field) => field?.toLocaleLowerCase().includes(needle));
}

function matchesCardFilters(
  card: TaskfoldCard,
  filters: BoardProjectionFilters,
  frontierByCardId: ReadonlyMap<string, CardFrontierStatus>,
  statusRegistry: TaskfoldStatusRegistry,
  searchNeedle: string,
): boolean {
  if (filters.questionFilter && !hasOpenQuestions(card)) {
    return false;
  }
  if (filters.frontierFilter && !frontierByCardId.get(card.id)?.eligible) {
    return false;
  }
  if (filters.milestoneId) {
    if (filters.milestoneId === "unassigned") {
      if (card.milestoneId) {
        return false;
      }
    } else if (card.milestoneId !== filters.milestoneId) {
      return false;
    }
  }
  if (filters.priority && card.priority !== filters.priority) {
    return false;
  }
  if (filters.showResolved === false && isCompletedCard(card, statusRegistry)) {
    return false;
  }
  if (searchNeedle && !matchesSearchQuery(card, searchNeedle)) {
    return false;
  }
  return true;
}

function buildFilteredTreeIndex(
  cards: readonly TaskfoldCard[],
  fullTree: TaskfoldRequirementTreeIndex,
  renderedIds: ReadonlySet<string>,
): {
  index: TaskfoldRequirementTreeIndex;
  effectiveParentOf: ReadonlyMap<string, string>;
  hasArchivedOrBrokenParent: ReadonlySet<string>;
} {
  const cardsById = new Map(cards.map((card) => [card.id, card] as const));
  const childrenById = new Map<string, TaskfoldCard[]>();
  const effectiveParentOf = new Map<string, string>();
  const hasArchivedOrBrokenParent = new Set<string>();

  for (const card of cards) {
    const rawParentId = cardRequirementParentId(card);
    if (!rawParentId) {
      continue;
    }
    // Preserve 需求/24 §六 R4: if any ancestor is missing/archived or forms a cycle,
    // `fullTree.rootIdOf(card.id)` is undefined.
    if (!fullTree.rootIdOf(card.id)) {
      hasArchivedOrBrokenParent.add(card.id);
      continue;
    }
    const ancestors = fullTree.ancestorsOf(card.id);
    let nearestVisibleParentId: string | undefined;
    for (let i = ancestors.length - 1; i >= 0; i -= 1) {
      const candidateId = ancestors[i]!.id;
      if (renderedIds.has(candidateId)) {
        nearestVisibleParentId = candidateId;
        break;
      }
    }
    if (!nearestVisibleParentId) {
      continue;
    }
    effectiveParentOf.set(card.id, nearestVisibleParentId);
    const siblings = childrenById.get(nearestVisibleParentId) ?? [];
    siblings.push(card);
    childrenById.set(nearestVisibleParentId, siblings);
  }

  const childrenOf = (cardId: string) => childrenById.get(cardId) ?? [];
  const index: TaskfoldRequirementTreeIndex = {
    cardsById,
    childrenOf,
    ancestorsOf: (cardId) => fullTree.ancestorsOf(cardId).filter((a) => renderedIds.has(a.id)),
    rootIdOf: (cardId) => {
      let currentId: string | undefined = cardId;
      const seen = new Set<string>();
      while (currentId) {
        if (seen.has(currentId)) {
          return undefined;
        }
        seen.add(currentId);
        const parentId = effectiveParentOf.get(currentId);
        if (!parentId) {
          return cardsById.has(currentId) ? currentId : undefined;
        }
        currentId = parentId;
      }
      return undefined;
    },
    descendantsOf: (cardId) => {
      const collected: TaskfoldCard[] = [];
      const seen = new Set<string>([cardId]);
      const visit = (id: string) => {
        for (const child of childrenOf(id)) {
          if (seen.has(child.id)) {
            continue;
          }
          seen.add(child.id);
          collected.push(child);
          visit(child.id);
        }
      };
      visit(cardId);
      return collected;
    },
  };

  return { index, effectiveParentOf, hasArchivedOrBrokenParent };
}

function projectListRows(
  cards: readonly TaskfoldCard[],
  sort: (items: readonly TaskfoldCard[]) => TaskfoldCard[],
  collapsedCardIds: ReadonlySet<string>,
): TaskfoldRequirementTreeRow[] {
  const listTree = buildRequirementTreeIndex(cards);
  const renderedIds = new Set(cards.map((card) => card.id));
  // List layout treats cards whose parent is absent/filtered/archived as top-level rows so no card hides.
  const roots = cards.filter((card) => {
    const parentId = cardRequirementParentId(card);
    return !parentId || !renderedIds.has(parentId);
  });
  return flattenRequirementRows({
    index: listTree,
    roots,
    sort,
    collapsed: collapsedCardIds,
  });
}

function buildGroupedColumns(params: {
  project: TaskfoldProjectView;
  groupBy: BoardProjectionGroupBy;
  view: TaskfoldBoardView;
  focused: readonly TaskfoldCard[];
  cards: readonly TaskfoldCard[];
  tree: TaskfoldRequirementTreeIndex;
  statusRegistry: TaskfoldStatusRegistry;
  collapsedCardIds: ReadonlySet<string>;
  sorted: (items: readonly TaskfoldCard[]) => TaskfoldCard[];
}): BoardProjectedGroup[] {
  const {
    project,
    groupBy,
    view,
    focused,
    cards,
    tree,
    statusRegistry,
    collapsedCardIds,
    sorted,
  } = params;

  if (groupBy === "milestone") {
    const byMilestoneAll = new Map<string | undefined, TaskfoldCard[]>();
    for (const card of focused) {
      const current = byMilestoneAll.get(card.milestoneId) ?? [];
      current.push(card);
      byMilestoneAll.set(card.milestoneId, current);
    }
    const byMilestone = new Map<string | undefined, TaskfoldCard[]>();
    for (const card of cards) {
      const current = byMilestone.get(card.milestoneId) ?? [];
      current.push(card);
      byMilestone.set(card.milestoneId, current);
    }
    const manualOrder = view.sortBy === "manual";
    const groups: BoardProjectedGroup[] = [
      {
        id: "unassigned",
        kind: "unassigned",
        cards: sorted(byMilestone.get(undefined) ?? []),
        manualOrder,
      },
    ];
    for (const milestone of project.milestones) {
      const columnCards = sorted(byMilestone.get(milestone.id) ?? []);
      const allMilestoneCards = byMilestoneAll.get(milestone.id) ?? [];
      const progress =
        allMilestoneCards.length > 0
          ? {
              done: allMilestoneCards.filter((card) => isCompletedCard(card, statusRegistry)).length,
              total: allMilestoneCards.length,
            }
          : undefined;
      groups.push({
        id: milestone.id,
        kind: "milestone",
        title: milestone.title,
        cards: columnCards,
        milestone,
        ...(progress ? { progress } : {}),
        manualOrder,
      });
    }
    return groups;
  }

  if (groupBy === "requirement") {
    const renderedIds = new Set(cards.map((card) => card.id));
    const {
      index: filteredTree,
      effectiveParentOf,
      hasArchivedOrBrokenParent,
    } = buildFilteredTreeIndex(cards, tree, renderedIds);

    const requirements = sorted(
      cards.filter(
        (card) =>
          isRequirementCard(card) &&
          !hasArchivedOrBrokenParent.has(card.id) &&
          !effectiveParentOf.has(card.id),
      ),
    );
    const unassigned = sorted(
      cards.filter(
        (card) =>
          !isRequirementCard(card) &&
          !hasArchivedOrBrokenParent.has(card.id) &&
          !effectiveParentOf.has(card.id),
      ),
    );

    const groups: BoardProjectedGroup[] = [
      {
        id: "unassigned",
        kind: "unassigned",
        cards: unassigned,
      },
    ];
    for (const requirement of requirements) {
      const rows = flattenRequirementRows({
        index: filteredTree,
        roots: filteredTree.childrenOf(requirement.id),
        sort: sorted,
        collapsed: collapsedCardIds,
      });
      const progress = requirementProgress(tree, requirement.id, statusRegistry);
      groups.push({
        id: requirement.id,
        kind: "requirement",
        title: requirement.title,
        cards: rows.map((row) => row.card),
        count: progress.total,
        progress,
        requirement,
        tree: new Map(
          rows.map((row) => [
            row.card.id,
            { depth: row.depth, childCount: row.childCount, collapsed: row.collapsed },
          ]),
        ),
      });
    }
    return groups;
  }

  if (groupBy === "assignee") {
    const byAgent = new Map<string, TaskfoldCard[]>();
    for (const card of cards) {
      const key = card.agentId ?? "";
      const current = byAgent.get(key) ?? [];
      current.push(card);
      byAgent.set(key, current);
    }
    const agents = [...byAgent.keys()].filter(Boolean).toSorted();
    return ["", ...agents].map((agentId) => ({
      id: agentId ? `agent:${agentId}` : "unassigned",
      kind: agentId ? ("assignee" as const) : ("unassigned" as const),
      ...(agentId ? { title: agentId, agentId } : {}),
      cards: sorted(byAgent.get(agentId) ?? []),
    }));
  }

  if (groupBy === "priority") {
    const byPriority = new Map<TaskfoldPriority, TaskfoldCard[]>();
    for (const card of cards) {
      const bucket = byPriority.get(card.priority) ?? [];
      bucket.push(card);
      byPriority.set(card.priority, bucket);
    }
    return PRIORITY_GROUP_ORDER.map((priority) => ({
      id: `priority:${priority}`,
      kind: "priority" as const,
      priority,
      cards: sorted(byPriority.get(priority) ?? []),
    }));
  }

  if (groupBy === "none") {
    return [
      {
        id: "all",
        kind: "all",
        cards: sorted(cards),
      },
    ];
  }

  const byStatus = new Map<TaskfoldStatus, TaskfoldCard[]>();
  for (const card of cards) {
    const status = displayStatusId(card, statusRegistry);
    const current = byStatus.get(status) ?? [];
    current.push(card);
    byStatus.set(status, current);
  }
  return boardStatusColumns(statusRegistry, cards).map((column) => ({
    id: column.id,
    kind: "status" as const,
    ...(column.definition ? { statusDefinition: column.definition } : {}),
    ...(column.definition?.color ? { accent: column.definition.color } : {}),
    cards: sorted(byStatus.get(column.id) ?? []),
  }));
}

function collectOrderedCards(
  layout: TaskfoldBoardViewLayout,
  groups: readonly BoardProjectedGroup[],
  listRows: readonly TaskfoldRequirementTreeRow[],
): TaskfoldCard[] {
  const ordered: TaskfoldCard[] = [];
  const seen = new Set<string>();
  const pushCard = (card: TaskfoldCard) => {
    if (!seen.has(card.id)) {
      seen.add(card.id);
      ordered.push(card);
    }
  };

  if (layout === "list") {
    for (const row of listRows) {
      pushCard(row.card);
    }
    return ordered;
  }

  for (const group of groups) {
    if (group.requirement) {
      pushCard(group.requirement);
    }
    for (const card of group.cards) {
      pushCard(card);
    }
  }
  return ordered;
}

/**
 * Project a project's cards into filtered cards, board groups, list rows, and visible
 * card stepping order. Serves both `board-view.ts` and `card-detail-view.ts`.
 */
export function projectBoard(input: ProjectBoardInput): BoardProjectionResult {
  const { project } = input;
  const settings = projectBoardViewSettings(project.board);
  const view = activeTaskfoldBoardView(settings);
  const layout: TaskfoldBoardViewLayout = view.layout ?? "board";
  const groupBy: BoardProjectionGroupBy = input.groupByOverride ?? view.groupBy;
  const collapsedCardIds = input.collapsedCardIds ?? EMPTY_COLLAPSED;

  const { visible, tree } = visibleRequirementTree(project.cards);
  const sessionFocusId = resolveRequirementFocus(input.focusRequirementId ?? null, tree);
  const focusId =
    sessionFocusId ?? resolveRequirementFocus(view.filter?.requirementId ?? null, tree);
  const focused = applyRequirementFocus(visible, tree, focusId);

  const statusRegistry = statusRegistryOf(project);
  const allById = new Map(project.cards.map((card) => [card.id, card]));
  const frontierByCardId = new Map(
    focused.map((card) => [card.id, analyzeCardFrontier(card, allById, statusRegistry)]),
  );
  const frontierCount = computeTaskfoldFrontier(focused, statusRegistry).length;
  const waitingCount = focused.filter(hasOpenQuestions).length;

  const searchNeedle = input.search?.trim().toLocaleLowerCase() ?? "";
  const cards = focused.filter((card) =>
    matchesCardFilters(card, input, frontierByCardId, statusRegistry, searchNeedle),
  );
  const sorted = (items: readonly TaskfoldCard[]) => sortBoardCards(items, view);

  const listRows = projectListRows(cards, sorted, collapsedCardIds);
  const groups = buildGroupedColumns({
    project,
    groupBy,
    view,
    focused,
    cards,
    tree,
    statusRegistry,
    collapsedCardIds,
    sorted,
  });
  const orderedCards = collectOrderedCards(layout, groups, listRows);

  return {
    settings,
    view,
    layout,
    groupBy,
    statusRegistry,
    visible,
    tree,
    sessionFocusId,
    focusId,
    focused,
    frontierByCardId,
    frontierCount,
    waitingCount,
    cards,
    groups,
    listRows,
    orderedCards,
  };
}

export type ProjectBoardUiStateSlice = Pick<
  TaskfoldProjectUiState,
  "collapsedCardIds" | "focusRequirementId" | "questionFilter" | "frontierFilter"
>;

/** Convenience wrapper projecting directly from `TaskfoldProjectUiState` filter fields. */
export function projectBoardFromUiState(
  project: TaskfoldProjectView,
  state: ProjectBoardUiStateSlice,
  options: Omit<
    ProjectBoardInput,
    "project" | "collapsedCardIds" | "focusRequirementId" | "questionFilter" | "frontierFilter"
  > = {},
): BoardProjectionResult {
  return projectBoard({
    ...options,
    project,
    collapsedCardIds: state.collapsedCardIds,
    focusRequirementId: state.focusRequirementId,
    questionFilter: state.questionFilter,
    frontierFilter: state.frontierFilter,
  });
}
