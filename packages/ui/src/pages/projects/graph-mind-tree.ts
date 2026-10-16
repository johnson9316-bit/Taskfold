import type { TaskfoldProjectView } from "@taskfold/core/contract/index.js";
import type { GraphModel, GraphNode } from "./graph-model.ts";

/** 分组下没有需求时最多直接展开几张卡，其余合并成「还有 k 张」（需求/25 Q2 补充规则）。 */
export const MIND_GROUP_CAP = 12;

export type MindNodeKind = GraphNode["kind"] | "more";
export type MindNode = {
  id: string;
  kind: MindNodeKind;
  title: string;
  cardId?: string;
  displayId?: string;
  status?: string;
  statusLabel?: string;
  priority?: string;
  /** 需求 / 分组下的叶子卡完成数与总数；其余节点没有。 */
  progress?: { done: number; total: number };
  /** 「还有 k 张」节点藏起来的张数。 */
  hidden?: number;
  /** 「还有 k 张」节点属于哪个分组，点击后把该分组全部展开。 */
  moreOf?: string;
  parentId?: string;
  /** 当前画出来的直接子节点（折叠时为空）。 */
  childIds: string[];
  /** 实际有多少直接子节点（折叠起来的也算），用来决定要不要画折叠钮。 */
  childCount: number;
  /** 是否折叠（需求下的叶子卡默认折叠，只显示进度）。折叠的节点不输出子孙。 */
  collapsed: boolean;
};
export type MindTree = { nodes: MindNode[]; edges: { id: string; source: string; target: string }[] };
export type MindTreeOptions = {
  /** 已被用户点开「还有 k 张」的分组 id。 */
  expandedMore: ReadonlySet<string>;
  /** 用户翻转过折叠状态的节点 id（相对默认状态取反）。 */
  toggled: ReadonlySet<string>;
  isDone: (status: string) => boolean;
  moreLabel: (count: number) => string;
};

/** 把 `buildGraphModel(…, "mindmap")` 的层级图整理成导图要画的树：默认展开到需求层、封顶、算进度。 */
export function buildMindTree(model: GraphModel, options: MindTreeOptions): MindTree {
  const byId = new Map(model.nodes.map((node) => [node.id, node] as const));
  const children = new Map<string, string[]>();
  for (const edge of model.edges) {
    if (edge.relation !== "contains" || !byId.has(edge.source) || !byId.has(edge.target)) continue;
    children.set(edge.source, [...(children.get(edge.source) ?? []), edge.target]);
  }
  const nodes: MindNode[] = [];
  const edges: MindTree["edges"] = [];

  const leafProgress = (id: string): { done: number; total: number } => {
    let done = 0;
    let total = 0;
    const walk = (current: string) => {
      for (const childId of children.get(current) ?? []) {
        const child = byId.get(childId);
        if (!child) continue;
        if (child.kind === "card") {
          total += 1;
          if (child.status && options.isDone(child.status)) done += 1;
        }
        walk(childId);
      }
    };
    walk(id);
    return { done, total };
  };

  const visit = (id: string, parentId?: string) => {
    const source = byId.get(id);
    if (!source) return;
    const all = children.get(id) ?? [];
    let shown = all;
    let hidden = 0;
    if (source.kind === "group" && !options.expandedMore.has(id)) {
      const hasRequirement = all.some((childId) => byId.get(childId)?.kind === "requirement");
      const requirements = all.filter((childId) => byId.get(childId)?.kind === "requirement");
      const plain = all.filter((childId) => byId.get(childId)?.kind !== "requirement");
      const keep = hasRequirement ? 0 : MIND_GROUP_CAP;
      if (plain.length > keep) {
        hidden = plain.length - keep;
        shown = [...requirements, ...plain.slice(0, keep)];
      }
    }
    const defaultCollapsed = source.kind === "requirement" && all.length > 0;
    const node: MindNode = {
      id,
      kind: source.kind,
      title: source.title,
      cardId: source.cardId,
      displayId: source.displayId,
      status: source.status,
      statusLabel: source.statusLabel,
      priority: source.priority,
      progress: source.kind === "requirement" || source.kind === "group" ? leafProgress(id) : undefined,
      parentId,
      childIds: [],
      childCount: shown.length + (hidden > 0 ? 1 : 0),
      collapsed: options.toggled.has(id) ? !defaultCollapsed : defaultCollapsed,
    };
    nodes.push(node);
    if (parentId) edges.push({ id: `${parentId}>${id}`, source: parentId, target: id });
    if (node.collapsed) return;
    for (const childId of shown) {
      node.childIds.push(childId);
      visit(childId, id);
    }
    if (hidden > 0) {
      const moreId = `${id}:more`;
      node.childIds.push(moreId);
      nodes.push({
        id: moreId, kind: "more", title: options.moreLabel(hidden), hidden, moreOf: id, parentId: id, childIds: [], childCount: 0, collapsed: false,
      });
      edges.push({ id: `${id}>${moreId}`, source: id, target: moreId });
    }
  };
  if (byId.has("project")) visit("project");
  return { nodes, edges };
}

/**
 * 在导图里「在某个节点下新增卡片」时，按落点算出新卡片的归属字段（只要几个关键字段，其余走默认）。
 * 不能挂子项的落点（普通任务卡、不存在的节点）返回 `null`。
 */
export function resolveMindCreate(project: TaskfoldProjectView, parentId: string): Record<string, string> | null {
  if (parentId === "project" || parentId === "milestone:none" || parentId === "group:requirements") return {};
  if (parentId.startsWith("milestone:")) return { milestoneId: parentId.slice("milestone:".length) };
  if (parentId.startsWith("status:")) return { status: parentId.slice("status:".length) };
  const card = project.cards.find((candidate) => candidate.id === parentId);
  if (card?.kind !== "requirement") return null;
  return { requirementId: card.id, ...(card.milestoneId ? { milestoneId: card.milestoneId } : {}) };
}
