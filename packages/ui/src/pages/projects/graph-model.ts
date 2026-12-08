import type {
  TaskfoldCard,
  TaskfoldLinkType,
  TaskfoldProjectView,
  TaskfoldStatus,
} from "@taskfold/core/contract/index.js";
import { computeTaskfoldFrontier } from "@taskfold/core/board-frontier.js";
import { activeTaskfoldBoardView } from "@taskfold/core/board-view.js";
import { displayStatusId, statusRegistryOf } from "../../lib/statuses.ts";

export type GraphMode = "mindmap" | "flow";
export type GraphRelation = "contains" | "parent" | "blocks" | "relates_to";
export type GraphNode = {
  id: string;
  title: string;
  kind: "project" | "group" | "requirement" | "card";
  cardId?: string;
  /** 展示编号（card-42），只读派生字段，导图节点上显示。 */
  displayId?: string;
  status?: TaskfoldStatus;
  statusLabel?: string;
  priority?: string;
  isFrontier?: boolean;
  childCount: number;
};
export type GraphEdge = {
  id: string;
  source: string;
  target: string;
  relation: GraphRelation;
};
export type GraphModel = { nodes: GraphNode[]; edges: GraphEdge[]; totalCards: number; truncated: boolean };
export type GraphFilter = {
  query: string;
  milestoneId: string;
  status: string;
  tag: string;
  relation: "all" | GraphRelation;
  focusCardId: string;
};

const MAX_CARDS = 200;

function requirementId(card: TaskfoldCard): string | undefined {
  return card.metadata?.links?.find((link) => link.type === "contained_by")?.targetCardId;
}

function relationFor(type: TaskfoldLinkType): GraphRelation | null {
  if (type === "parent" || type === "child") return "parent";
  if (type === "blocks" || type === "blocked_by") return "blocks";
  if (type === "relates_to") return "relates_to";
  return null;
}

/** 从卡片集合里收集并去重流程图 / 详情用的业务关系边（`source` 即链接的写入方）。 */
export function collectCardFlowEdges(
  cards: readonly TaskfoldCard[],
  options: { allowedIds?: { has(id: string): boolean }; relationFilter?: "all" | GraphRelation } = {},
): GraphEdge[] {
  const { allowedIds, relationFilter = "all" } = options;
  const seen = new Set<string>();
  const edges: GraphEdge[] = [];
  for (const card of cards) {
    for (const link of card.metadata?.links ?? []) {
      const relation = relationFor(link.type);
      if (
        !relation ||
        (relationFilter !== "all" && relationFilter !== relation) ||
        !link.targetCardId ||
        (allowedIds && !allowedIds.has(link.targetCardId))
      ) {
        continue;
      }
      const source = link.type === "parent" || link.type === "blocked_by" ? link.targetCardId : card.id;
      const target = source === card.id ? link.targetCardId : card.id;
      const key =
        relation === "relates_to"
          ? `${relation}:${[source, target].sort().join(":")}`
          : `${relation}:${source}:${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ id: key, source, target, relation });
    }
  }
  return edges;
}

export function buildGraphModel(
  project: TaskfoldProjectView,
  mode: GraphMode,
  filter: GraphFilter,
  labels: { requirements: string; noMilestone: string; status: (value: string) => string },
): GraphModel {
  const registry = statusRegistryOf(project);
  const visible = project.cards.filter((card) =>
    !card.metadata?.archivedAt &&
    (!filter.query || card.title.toLocaleLowerCase().includes(filter.query.toLocaleLowerCase())) &&
    (!filter.milestoneId || card.milestoneId === filter.milestoneId) &&
    (!filter.status || displayStatusId(card, registry) === filter.status) &&
    (!filter.tag || card.labels?.includes(filter.tag)),
  );
  const cards = visible.slice(0, MAX_CARDS);
  const byId = new Map(cards.map((card) => [card.id, card]));
  const frontierIds = new Set(
    computeTaskfoldFrontier(project.cards, registry).map((entry) => entry.card.id),
  );
  const parentByChild = new Map(cards.map((card) => [card.id, requirementId(card)]));
  const related = new Set<string>();
  if (filter.focusCardId && byId.has(filter.focusCardId)) {
    related.add(filter.focusCardId);
    for (const card of cards) {
      if (card.id === filter.focusCardId || parentByChild.get(card.id) === filter.focusCardId ||
        parentByChild.get(filter.focusCardId) === card.id ||
        card.metadata?.links?.some((link) => link.targetCardId === filter.focusCardId) ||
        byId.get(filter.focusCardId)?.metadata?.links?.some((link) => link.targetCardId === card.id)) {
        related.add(card.id);
      }
    }
  }
  const focused = related.size ? cards.filter((card) => related.has(card.id)) : cards;
  const selected = new Map(focused.map((card) => [card.id, card]));
  const nodes: GraphNode[] = mode === "mindmap"
    ? [{ id: "project", title: project.board.name || project.board.id, kind: "project", childCount: focused.length }]
    : [];
  const edges: GraphEdge[] = [];
  const groups = new Map<string, string>();
  const groupBy = activeTaskfoldBoardView(project.board.boardView).groupBy;
  const groupFor = (card: TaskfoldCard): { id: string; title: string } => {
    if (groupBy === "status") {
      const status = displayStatusId(card, registry);
      return { id: `status:${status}`, title: labels.status(status) };
    }
    if (groupBy === "requirement") return { id: "group:requirements", title: labels.requirements };
    const milestone = project.milestones.find((entry) => entry.id === card.milestoneId);
    return milestone
      ? { id: `milestone:${milestone.id}`, title: milestone.title }
      : { id: "milestone:none", title: labels.noMilestone };
  };
  for (const card of focused) {
    if (mode === "mindmap") {
      const group = groupFor(card);
      if (!groups.has(group.id)) {
        groups.set(group.id, group.title);
        nodes.push({ id: group.id, title: group.title, kind: "group", childCount: 0 });
        edges.push({ id: `project:${group.id}`, source: "project", target: group.id, relation: "contains" });
      }
      const groupNode = nodes.find((node) => node.id === group.id);
      if (groupNode) groupNode.childCount += 1;
      const parent = parentByChild.get(card.id);
      const source = parent && selected.has(parent) ? parent : group.id;
      edges.push({ id: `hierarchy:${card.id}`, source, target: card.id, relation: "contains" });
    }
    const status = displayStatusId(card, registry);
    nodes.push({
      id: card.id,
      cardId: card.id,
      displayId: card.displayId,
      title: card.title,
      kind: card.kind === "requirement" ? "requirement" : "card",
      status,
      statusLabel: labels.status(status),
      priority: card.priority,
      ...(frontierIds.has(card.id) ? { isFrontier: true } : {}),
      childCount: focused.filter((child) => parentByChild.get(child.id) === card.id).length,
    });
  }
  if (mode === "flow") {
    edges.push(
      ...collectCardFlowEdges(cards, { allowedIds: selected, relationFilter: filter.relation }),
    );
  }
  return { nodes, edges, totalCards: visible.length, truncated: visible.length > MAX_CARDS };
}

export type GraphDropAction =
  | { kind: "requirement"; requirementId?: string }
  | { kind: "milestone"; milestoneId?: string }
  | { kind: "status"; status: TaskfoldStatus };

function isRequirement(card: TaskfoldCard): boolean {
  return card.kind === "requirement" ||
    Boolean(card.metadata?.links?.some((link) => link.type === "contains" && link.targetCardId));
}

/** 按当前分列规则，把「拖 source 到 target」翻译成唯一一种业务字段修改；无需修改时返回 null。 */
export function resolveGraphDrop(
  project: TaskfoldProjectView,
  sourceId: string,
  targetId: string,
): GraphDropAction | null {
  const source = project.cards.find((card) => card.id === sourceId);
  if (!source || isRequirement(source)) return null;
  const groupBy = activeTaskfoldBoardView(project.board.boardView).groupBy;
  const target = project.cards.find((card) => card.id === targetId);
  let action: GraphDropAction | null = null;
  if (target) {
    if (!isRequirement(target)) return null;
    // 图上画的是归属边：拖到需求节点 = 挂到这个需求下，与当前按什么分组无关（里程碑、状态保持不动）。
    action = { kind: "requirement", requirementId: target.id };
  } else if (targetId.startsWith("milestone:")) {
    action = {
      kind: "milestone",
      milestoneId: targetId === "milestone:none" ? undefined : targetId.slice("milestone:".length),
    };
  } else if (targetId.startsWith("status:")) {
    action = { kind: "status", status: targetId.slice("status:".length) as TaskfoldStatus };
  } else if ((targetId === "project" || targetId === "group:requirements") && groupBy === "requirement") {
    action = { kind: "requirement" };
  }
  if (!action) return null;
  if (action.kind === "requirement" && requirementId(source) === action.requirementId) return null;
  if (action.kind === "milestone" && source.milestoneId === action.milestoneId) return null;
  if (action.kind === "status" && displayStatusId(source, statusRegistryOf(project)) === action.status) return null;
  return action;
}
