import type { MindNode, MindTree } from "./graph-mind-tree.ts";
import type { GraphEdge, GraphNode } from "./graph-model.ts";

export type Point = { x: number; y: number };

export type LayoutEdgeRoute = {
  id: string;
  source: string;
  target: string;
  relation: GraphEdge["relation"];
  path: string;
};

export type FlowLayoutOptions = {
  nodeWidth?: number;
  nodeHeight?: number;
  colCount?: number;
  nodeGap?: number;
  rankGap?: number;
};

export type FlowLayoutResult = {
  width: number;
  height: number;
  positions: Map<string, Point>;
  routedEdges: LayoutEdgeRoute[];
};

export type MindLayoutEdge = {
  id: string;
  source: string;
  target: string;
  branch: number;
  path: string;
};

export type MindLayoutResult = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  positions: Map<string, Point>;
  edges: MindLayoutEdge[];
};

const DEFAULT_NODE_WIDTH = 220;
const DEFAULT_NODE_HEIGHT = 58;
const DEFAULT_COL_COUNT = 2;
const DEFAULT_NODE_GAP = 34;
const DEFAULT_RANK_GAP = 70;

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function routeFlowEdge(
  edge: GraphEdge,
  sPos: Point,
  tPos: Point,
  nodeWidth: number,
  nodeHeight: number,
  nodeGap: number,
  rankGap: number,
  totalWidth: number,
): string {
  if (edge.source === edge.target) {
    const sx = roundCoord(sPos.x + nodeWidth);
    const sy = roundCoord(sPos.y + nodeHeight * 0.35);
    const tx = sx;
    const ty = roundCoord(sPos.y + nodeHeight * 0.7);
    return `M ${sx} ${sy} C ${roundCoord(sx + 40)} ${roundCoord(sy - 20)}, ${roundCoord(tx + 40)} ${roundCoord(ty + 20)}, ${tx} ${ty}`;
  }

  if (sPos.y < tPos.y) {
    const sx = roundCoord(sPos.x + nodeWidth / 2);
    const sy = roundCoord(sPos.y + nodeHeight);
    const tx = roundCoord(tPos.x + nodeWidth / 2);
    const ty = roundCoord(tPos.y);
    if (Math.abs(sx - tx) < 0.5) {
      return `M ${sx} ${sy} L ${tx} ${ty}`;
    }
    const midY = roundCoord(sy + Math.min(rankGap / 2, (ty - sy) / 2));
    const r = roundCoord(
      Math.min(8, Math.abs(tx - sx) / 2, Math.max(0, midY - sy), Math.max(0, ty - midY)),
    );
    if (r < 0.5) {
      return `M ${sx} ${sy} L ${sx} ${midY} L ${tx} ${midY} L ${tx} ${ty}`;
    }
    const dx = tx > sx ? r : -r;
    return [
      `M ${sx} ${sy}`,
      `L ${sx} ${roundCoord(midY - r)}`,
      `Q ${sx} ${midY} ${roundCoord(sx + dx)} ${midY}`,
      `L ${roundCoord(tx - dx)} ${midY}`,
      `Q ${tx} ${midY} ${tx} ${roundCoord(midY + r)}`,
      `L ${tx} ${ty}`,
    ].join(" ");
  }

  if (Math.abs(sPos.y - tPos.y) < 1) {
    const cy = roundCoord(sPos.y + nodeHeight / 2);
    if (Math.abs(tPos.x - (sPos.x + nodeWidth + nodeGap)) < 1) {
      return `M ${roundCoord(sPos.x + nodeWidth)} ${cy} L ${roundCoord(tPos.x)} ${cy}`;
    }
    if (Math.abs(sPos.x - (tPos.x + nodeWidth + nodeGap)) < 1) {
      return `M ${roundCoord(sPos.x)} ${cy} L ${roundCoord(tPos.x + nodeWidth)} ${cy}`;
    }
    const sCx = roundCoord(sPos.x + nodeWidth / 2);
    const tCx = roundCoord(tPos.x + nodeWidth / 2);
    const lift = roundCoord(Math.min(56, 22 + Math.abs(tCx - sCx) * 0.12));
    return `M ${sCx} ${roundCoord(sPos.y)} C ${sCx} ${roundCoord(sPos.y - lift)}, ${tCx} ${roundCoord(tPos.y - lift)}, ${tCx} ${roundCoord(tPos.y)}`;
  }

  const sCx = sPos.x + nodeWidth / 2;
  const useRight = sCx >= totalWidth / 2;
  const sx = roundCoord(useRight ? sPos.x + nodeWidth : sPos.x);
  const sy = roundCoord(sPos.y + nodeHeight / 2);
  const tx = roundCoord(useRight ? tPos.x + nodeWidth : tPos.x);
  const ty = roundCoord(tPos.y + nodeHeight / 2);
  const offset = 44 + Math.min(40, (sy - ty) * 0.12);
  const ctrlX = roundCoord(useRight ? Math.max(sx, tx) + offset : Math.min(sx, tx) - offset);
  return `M ${sx} ${sy} C ${ctrlX} ${sy}, ${ctrlX} ${ty}, ${tx} ${ty}`;
}

/**
 * 流程图轻量分层布局：
 * - 无边时按 `colCount` 排成非重叠网格；
 * - 有边时先用迭代式三色 DFS 破环，再做最长路拓扑分层、重心法减少交叉并水平居中。
 */
export function layoutFlowGraph(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  options: FlowLayoutOptions = {},
): FlowLayoutResult {
  if (nodes.length === 0) {
    return { width: 0, height: 0, positions: new Map(), routedEdges: [] };
  }

  const nodeWidth = options.nodeWidth ?? DEFAULT_NODE_WIDTH;
  const nodeHeight = options.nodeHeight ?? DEFAULT_NODE_HEIGHT;
  const colCount = Math.max(1, options.colCount ?? DEFAULT_COL_COUNT);
  const nodeGap = options.nodeGap ?? DEFAULT_NODE_GAP;
  const rankGap = options.rankGap ?? DEFAULT_RANK_GAP;

  const uniqueNodes: GraphNode[] = [];
  const nodeIndex = new Map<string, number>();
  for (const node of nodes) {
    if (nodeIndex.has(node.id)) continue;
    nodeIndex.set(node.id, uniqueNodes.length);
    uniqueNodes.push(node);
  }

  const positions = new Map<string, Point>();
  const validEdges = edges.filter(
    (edge) => nodeIndex.has(edge.source) && nodeIndex.has(edge.target),
  );

  if (validEdges.length === 0) {
    const usedCols = Math.min(colCount, uniqueNodes.length);
    const numRows = Math.ceil(uniqueNodes.length / colCount);
    for (let i = 0; i < uniqueNodes.length; i += 1) {
      const col = i % colCount;
      const row = Math.floor(i / colCount);
      positions.set(uniqueNodes[i]!.id, {
        x: roundCoord(col * (nodeWidth + nodeGap)),
        y: roundCoord(row * (nodeHeight + nodeGap)),
      });
    }
    return {
      width: roundCoord(usedCols * nodeWidth + Math.max(0, usedCols - 1) * nodeGap),
      height: roundCoord(numRows * nodeHeight + Math.max(0, numRows - 1) * nodeGap),
      positions,
      routedEdges: [],
    };
  }

  // 迭代式 DFS 破环：只把回边在分层阶段临时反向，确保后续拓扑一定无环，同时保留原始连线方向。
  const outEdges = new Map<string, GraphEdge[]>();
  for (const edge of validEdges) {
    if (edge.source === edge.target) continue;
    const list = outEdges.get(edge.source);
    if (list) list.push(edge);
    else outEdges.set(edge.source, [edge]);
  }

  const dfsState = new Map<string, 0 | 1 | 2>();
  const reversedEdgeIndices = new Set<number>();
  const edgeOrderIndex = new Map<GraphEdge, number>();
  validEdges.forEach((edge, idx) => edgeOrderIndex.set(edge, idx));

  for (const node of uniqueNodes) {
    if ((dfsState.get(node.id) ?? 0) !== 0) continue;
    const stack: Array<{ id: string; nextIdx: number }> = [{ id: node.id, nextIdx: 0 }];
    dfsState.set(node.id, 1);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      const adj = outEdges.get(frame.id) ?? [];
      if (frame.nextIdx < adj.length) {
        const edge = adj[frame.nextIdx]!;
        frame.nextIdx += 1;
        const targetState = dfsState.get(edge.target) ?? 0;
        if (targetState === 1) {
          reversedEdgeIndices.add(edgeOrderIndex.get(edge)!);
        } else if (targetState === 0) {
          dfsState.set(edge.target, 1);
          stack.push({ id: edge.target, nextIdx: 0 });
        }
      } else {
        dfsState.set(frame.id, 2);
        stack.pop();
      }
    }
  }

  const dagSucc = new Map<string, string[]>();
  const dagPred = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const node of uniqueNodes) {
    dagSucc.set(node.id, []);
    dagPred.set(node.id, []);
    inDegree.set(node.id, 0);
  }
  validEdges.forEach((edge, idx) => {
    if (edge.source === edge.target) return;
    const reversed = reversedEdgeIndices.has(idx);
    const u = reversed ? edge.target : edge.source;
    const v = reversed ? edge.source : edge.target;
    dagSucc.get(u)!.push(v);
    dagPred.get(v)!.push(u);
    inDegree.set(v, (inDegree.get(v) ?? 0) + 1);
  });

  const rank = new Map<string, number>();
  const queue: string[] = [];
  for (const node of uniqueNodes) {
    rank.set(node.id, 0);
    if ((inDegree.get(node.id) ?? 0) === 0) queue.push(node.id);
  }
  for (let head = 0; head < queue.length; head += 1) {
    const u = queue[head]!;
    const nextRank = (rank.get(u) ?? 0) + 1;
    for (const v of dagSucc.get(u) ?? []) {
      if ((rank.get(v) ?? 0) < nextRank) rank.set(v, nextRank);
      const rem = (inDegree.get(v) ?? 1) - 1;
      inDegree.set(v, rem);
      if (rem === 0) queue.push(v);
    }
  }

  let maxRank = 0;
  for (const r of rank.values()) {
    if (r > maxRank) maxRank = r;
  }
  const layers: string[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const node of uniqueNodes) {
    layers[rank.get(node.id) ?? 0]!.push(node.id);
  }

  // 层内重排：上下多轮重心法（Barycenter）降低边交叉。
  const normalizedPos = (layer: readonly string[]): Map<string, number> => {
    const map = new Map<string, number>();
    const len = layer.length;
    for (let i = 0; i < len; i += 1) {
      map.set(layer[i]!, (i + 0.5) / len);
    }
    return map;
  };
  const reorderLayer = (layerIdx: number, neighborsOf: (id: string) => readonly string[], refRankFilter: (r: number) => boolean) => {
    const layer = layers[layerIdx]!;
    if (layer.length <= 1) return;
    const refPos = new Map<string, number>();
    for (let r = 0; r <= maxRank; r += 1) {
      if (!refRankFilter(r)) continue;
      for (const [id, pos] of normalizedPos(layers[r]!)) {
        refPos.set(id, pos);
      }
    }
    const currentPos = normalizedPos(layer);
    const weight = new Map<string, number>();
    for (const id of layer) {
      let sum = 0;
      let count = 0;
      for (const nb of neighborsOf(id)) {
        const pos = refPos.get(nb);
        if (pos !== undefined) {
          sum += pos;
          count += 1;
        }
      }
      weight.set(id, count > 0 ? sum / count : (currentPos.get(id) ?? 0));
    }
    layer.sort((a, b) => {
      const diff = (weight.get(a) ?? 0) - (weight.get(b) ?? 0);
      if (Math.abs(diff) > 1e-9) return diff;
      return (nodeIndex.get(a) ?? 0) - (nodeIndex.get(b) ?? 0);
    });
  };

  for (let pass = 0; pass < 4; pass += 1) {
    for (let r = 1; r <= maxRank; r += 1) {
      reorderLayer(r, (id) => dagPred.get(id) ?? [], (other) => other < r);
    }
    for (let r = maxRank - 1; r >= 0; r -= 1) {
      reorderLayer(r, (id) => dagSucc.get(id) ?? [], (other) => other > r);
    }
  }

  let maxLayerCount = 1;
  for (const layer of layers) {
    if (layer.length > maxLayerCount) maxLayerCount = layer.length;
  }
  const totalWidth = roundCoord(maxLayerCount * nodeWidth + Math.max(0, maxLayerCount - 1) * nodeGap);
  const totalHeight = roundCoord((maxRank + 1) * nodeHeight + maxRank * rankGap);

  for (let r = 0; r <= maxRank; r += 1) {
    const layer = layers[r]!;
    const layerWidth = layer.length * nodeWidth + Math.max(0, layer.length - 1) * nodeGap;
    const startX = (totalWidth - layerWidth) / 2;
    const y = roundCoord(r * (nodeHeight + rankGap));
    for (let i = 0; i < layer.length; i += 1) {
      positions.set(layer[i]!, {
        x: roundCoord(startX + i * (nodeWidth + nodeGap)),
        y,
      });
    }
  }

  const routedEdges: LayoutEdgeRoute[] = validEdges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    relation: edge.relation,
    path: routeFlowEdge(
      edge,
      positions.get(edge.source)!,
      positions.get(edge.target)!,
      nodeWidth,
      nodeHeight,
      nodeGap,
      rankGap,
      totalWidth,
    ),
  }));

  return { width: totalWidth, height: totalHeight, positions, routedEdges };
}

/**
 * 思维导图双向对称布局：
 * 根置于中心，depth=1 按 `sideOf` 分配到左右两侧，叶子向上汇总子树高度保证任意分支零重叠。
 */
export function layoutMindTree(
  tree: MindTree,
  sideOf: ReadonlyMap<string, "left" | "right">,
  nodeSize: readonly [number, number],
  gaps: { hGap: number; vGap: number },
): MindLayoutResult {
  if (tree.nodes.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, positions: new Map(), edges: [] };
  }

  const [nodeW, nodeH] = nodeSize;
  const { hGap, vGap } = gaps;
  const byId = new Map<string, MindNode>(tree.nodes.map((node) => [node.id, node]));
  const childrenMap = new Map<string, string[]>();

  for (const node of tree.nodes) {
    const list: string[] = [];
    const seen = new Set<string>();
    for (const cid of node.childIds) {
      if (byId.has(cid) && !seen.has(cid)) {
        seen.add(cid);
        list.push(cid);
      }
    }
    childrenMap.set(node.id, list);
  }
  for (const edge of tree.edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    const list = childrenMap.get(edge.source) ?? [];
    if (!list.includes(edge.target)) list.push(edge.target);
    childrenMap.set(edge.source, list);
  }

  const root =
    tree.nodes.find((node) => node.depth === 0) ??
    tree.nodes.find((node) => !node.parentId) ??
    tree.nodes[0]!;

  const subtreeHeight = new Map<string, number>();
  const measure = (id: string, visiting = new Set<string>()): number => {
    const cached = subtreeHeight.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return nodeH;
    visiting.add(id);
    try {
      const children = childrenMap.get(id) ?? [];
      if (children.length === 0) {
        subtreeHeight.set(id, nodeH);
        return nodeH;
      }
      let sum = 0;
      for (const cid of children) {
        sum += measure(cid, visiting);
      }
      const h = Math.max(nodeH, sum + vGap * (children.length - 1));
      subtreeHeight.set(id, h);
      return h;
    } finally {
      visiting.delete(id);
    }
  };
  measure(root.id);

  const positions = new Map<string, Point>();
  const rootX = roundCoord(-nodeW / 2);
  const rootY = roundCoord(-nodeH / 2);
  positions.set(root.id, { x: rootX, y: rootY });

  const placeSubtree = (id: string, x: number, topY: number, dir: 1 | -1, placed = new Set<string>()): void => {
    if (placed.has(id)) return;
    placed.add(id);
    const h = subtreeHeight.get(id) ?? nodeH;
    positions.set(id, {
      x: roundCoord(x),
      y: roundCoord(topY + (h - nodeH) / 2),
    });
    const children = childrenMap.get(id) ?? [];
    if (children.length === 0) return;
    const childX = x + dir * (nodeW + hGap);
    const totalChildrenH =
      children.reduce((acc, cid) => acc + (subtreeHeight.get(cid) ?? nodeH), 0) +
      vGap * (children.length - 1);
    let cursorY = topY + (h - totalChildrenH) / 2;
    for (const cid of children) {
      const ch = subtreeHeight.get(cid) ?? nodeH;
      placeSubtree(cid, childX, cursorY, dir, placed);
      cursorY += ch + vGap;
    }
  };

  const rootChildren = childrenMap.get(root.id) ?? [];
  const leftChildren = rootChildren.filter((cid) => sideOf.get(cid) === "left");
  const rightChildren = rootChildren.filter((cid) => sideOf.get(cid) !== "left");

  const placeSide = (children: readonly string[], dir: 1 | -1): void => {
    if (children.length === 0) return;
    const sideHeight =
      children.reduce((acc, cid) => acc + (subtreeHeight.get(cid) ?? nodeH), 0) +
      vGap * (children.length - 1);
    let cursorY = -sideHeight / 2;
    const branchX = rootX + dir * (nodeW + hGap);
    for (const cid of children) {
      const ch = subtreeHeight.get(cid) ?? nodeH;
      placeSubtree(cid, branchX, cursorY, dir);
      cursorY += ch + vGap;
    }
  };

  placeSide(rightChildren, 1);
  placeSide(leftChildren, -1);

  const edges: MindLayoutEdge[] = [];
  for (const edge of tree.edges) {
    const sPos = positions.get(edge.source);
    const tPos = positions.get(edge.target);
    if (!sPos || !tPos) continue;
    const goingRight = tPos.x >= sPos.x;
    const sx = roundCoord(goingRight ? sPos.x + nodeW : sPos.x);
    const sy = roundCoord(sPos.y + nodeH / 2);
    const tx = roundCoord(goingRight ? tPos.x : tPos.x + nodeW);
    const ty = roundCoord(tPos.y + nodeH / 2);
    const cx = roundCoord((sx + tx) / 2);
    edges.push({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      branch: byId.get(edge.target)?.branch ?? -1,
      path: `M ${sx} ${sy} C ${cx} ${sy}, ${cx} ${ty}, ${tx} ${ty}`,
    });
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pos of positions.values()) {
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.x + nodeW > maxX) maxX = pos.x + nodeW;
    if (pos.y + nodeH > maxY) maxY = pos.y + nodeH;
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, positions, edges };
  }

  return {
    minX: roundCoord(minX),
    minY: roundCoord(minY),
    maxX: roundCoord(maxX),
    maxY: roundCoord(maxY),
    positions,
    edges,
  };
}
