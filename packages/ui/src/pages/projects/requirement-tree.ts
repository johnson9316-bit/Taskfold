// 需求子树的纯逻辑（需求/24 §四 P2/P3）：看板列内树、列表树、详情面包屑与进度汇总都从
// `contains` / `contained_by` 链接现算，不新增存储字段。这里只放与渲染无关的算法，UI 侧
// （`project-view.ts`）负责把它们喂给模板；DOM 单测按仓库约定留给浏览器实机验证。
//
// 链接方向：子卡写 `contained_by` → 父需求，父需求写 `contains` → 子卡（成对维护，见
// `store-core.ts` 的 `setCardRequirementDirect`）。渲染以子卡侧为准（`contained_by`），
// 这样即使父卡缺失也只是少渲染、不会把子卡挂到错的位置。
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";

/** 卡片上的需求父链接（`contained_by`）。与 core 的 `cardRequirementId` 同一语义。 */
export function cardRequirementParentId(card: TaskfoldCard): string | undefined {
  return card.metadata?.links?.find(
    (link) => link.type === "contained_by" && link.targetCardId,
  )?.targetCardId;
}

/** 卡片上的需求子链接（`contains`）。与 core 的 `cardRequirementChildIds` 同一语义。 */
export function cardRequirementChildIds(card: TaskfoldCard): string[] {
  return (card.metadata?.links ?? [])
    .filter((link) => link.type === "contains" && link.targetCardId)
    .map((link) => link.targetCardId!)
    .filter((id, index, ids) => ids.indexOf(id) === index);
}

/** 需求卡：显式 kind，或者已经挂了子卡（两种口径与 core 的 `isRequirementCard` 一致）。 */
export function isRequirementCard(card: TaskfoldCard): boolean {
  return card.kind === "requirement" || cardRequirementChildIds(card).length > 0;
}

export type TaskfoldRequirementTreeIndex = {
  cardsById: ReadonlyMap<string, TaskfoldCard>;
  /** 直接子项（按传进来的卡片顺序）。 */
  childrenOf: (cardId: string) => TaskfoldCard[];
  /** 祖先链：从最外层需求到直接父需求，不含自己。 */
  ancestorsOf: (cardId: string) => TaskfoldCard[];
  /**
   * 顶层需求 id：沿 `contained_by` 上行到没有父的那一张。自己就是顶层时返回自己的 id。
   * 链上有环、或某一级父卡不在索引里（悬空链接）时返回 `undefined`——调用方按「未归属」
   * 处理，宁可按扁平展示也不要把卡藏起来。
   */
  rootIdOf: (cardId: string) => string | undefined;
  /** 子树里的全部后代（不含自己），深度优先、按卡片顺序。 */
  descendantsOf: (cardId: string) => TaskfoldCard[];
};

export function buildRequirementTreeIndex(cards: readonly TaskfoldCard[]): TaskfoldRequirementTreeIndex {
  const cardsById = new Map(cards.map((card) => [card.id, card] as const));
  const childrenById = new Map<string, TaskfoldCard[]>();
  for (const card of cards) {
    const parentId = cardRequirementParentId(card);
    if (!parentId) {
      continue;
    }
    const siblings = childrenById.get(parentId) ?? [];
    siblings.push(card);
    childrenById.set(parentId, siblings);
  }
  const childrenOf = (cardId: string) => childrenById.get(cardId) ?? [];
  const ancestorsOf = (cardId: string): TaskfoldCard[] => {
    const chain: TaskfoldCard[] = [];
    const seen = new Set<string>([cardId]);
    let current = cardsById.get(cardId);
    while (current) {
      const parentId = cardRequirementParentId(current);
      if (!parentId || seen.has(parentId)) {
        break;
      }
      const parent = cardsById.get(parentId);
      if (!parent) {
        break;
      }
      seen.add(parentId);
      chain.unshift(parent);
      current = parent;
    }
    return chain;
  };
  const rootIdOf = (cardId: string): string | undefined => {
    let current = cardsById.get(cardId);
    if (!current) {
      return undefined;
    }
    let rootId = cardId;
    const seen = new Set<string>([cardId]);
    for (;;) {
      const parentId = cardRequirementParentId(current);
      if (!parentId) {
        return rootId;
      }
      if (seen.has(parentId)) {
        return undefined;
      }
      const parent = cardsById.get(parentId);
      if (!parent) {
        return undefined;
      }
      seen.add(parentId);
      rootId = parent.id;
      current = parent;
    }
  };
  const descendantsOf = (cardId: string): TaskfoldCard[] => {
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
  };
  return { cardsById, childrenOf, ancestorsOf, rootIdOf, descendantsOf };
}

export type TaskfoldRequirementTreeRow = {
  card: TaskfoldCard;
  /** 列内缩进层号：列里最外层是 0。 */
  depth: number;
  /** 直接子项数量（0 = 叶子，不渲染折叠按钮）。 */
  childCount: number;
  collapsed: boolean;
};

/**
 * 把一棵子树摊平成列内要渲染的行：深度优先，折叠起来的节点不展开它的子项。`sort` 是看板
 * 当前的排序函数，逐层应用（每一层的兄弟按同一规则排）。数据里已经有环时按已渲染集合截断。
 */
export function flattenRequirementRows(params: {
  index: TaskfoldRequirementTreeIndex;
  roots: readonly TaskfoldCard[];
  sort: (cards: readonly TaskfoldCard[]) => TaskfoldCard[];
  collapsed: ReadonlySet<string>;
}): TaskfoldRequirementTreeRow[] {
  const { index, sort, collapsed } = params;
  const rows: TaskfoldRequirementTreeRow[] = [];
  const rendered = new Set<string>();
  const visit = (cards: readonly TaskfoldCard[], depth: number) => {
    for (const card of sort(cards)) {
      if (rendered.has(card.id)) {
        continue;
      }
      rendered.add(card.id);
      const children = index.childrenOf(card.id);
      const isCollapsed = children.length > 0 && collapsed.has(card.id);
      rows.push({ card, depth, childCount: children.length, collapsed: isCollapsed });
      if (!isCollapsed) {
        visit(children, depth + 1);
      }
    }
  };
  visit(params.roots, 0);
  return rows;
}

/**
 * 进度汇总：这张需求下面的工作有多少项完成（`x/y`，含全部后代，不含需求卡自己）。完成与否
 * 走项目的状态注册表（类别 `completed`），引擎不比较状态名（需求/22）。
 */
export function requirementProgress(
  index: TaskfoldRequirementTreeIndex,
  cardId: string,
  registry: TaskfoldStatusRegistry,
): { done: number; total: number } {
  const descendants = index.descendantsOf(cardId);
  return {
    done: descendants.filter((card) => registry.isCompleted(card.status)).length,
    total: descendants.length,
  };
}
