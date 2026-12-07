import { describe, expect, it } from "vitest";
import { buildMindTree, type MindTree } from "../packages/ui/src/pages/projects/graph-mind-tree.ts";
import type { GraphEdge, GraphModel, GraphNode } from "../packages/ui/src/pages/projects/graph-model.ts";
import { layoutFlowGraph, layoutMindTree } from "../packages/ui/src/pages/projects/graph-layout.ts";

function flowNode(id: string, kind: GraphNode["kind"] = "card"): GraphNode {
  return { id, title: `Node ${id}`, kind, cardId: kind === "card" || kind === "requirement" ? id : undefined, childCount: 0 };
}

function flowEdge(source: string, target: string, relation: GraphEdge["relation"] = "blocks"): GraphEdge {
  return { id: `${relation}:${source}:${target}`, source, target, relation };
}

function rectsOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function assertNoOverlaps(positions: ReadonlyMap<string, { x: number; y: number }>, w: number, h: number): void {
  const entries = [...positions.entries()];
  for (let i = 0; i < entries.length; i += 1) {
    const [idA, posA] = entries[i]!;
    expect(Number.isFinite(posA.x), `${idA}.x must be finite`).toBe(true);
    expect(Number.isFinite(posA.y), `${idA}.y must be finite`).toBe(true);
    for (let j = i + 1; j < entries.length; j += 1) {
      const [idB, posB] = entries[j]!;
      expect(
        rectsOverlap({ x: posA.x, y: posA.y, w, h }, { x: posB.x, y: posB.y, w, h }),
        `Nodes ${idA} and ${idB} overlap`,
      ).toBe(false);
    }
  }
}

describe("layoutFlowGraph", () => {
  it("handles empty graph cleanly", () => {
    const res = layoutFlowGraph([], []);
    expect(res.width).toBe(0);
    expect(res.height).toBe(0);
    expect(res.positions.size).toBe(0);
    expect(res.routedEdges).toEqual([]);
  });

  it("places edgeless nodes in a non-overlapping 2-column grid", () => {
    const nodes = ["a", "b", "c", "d", "e"].map((id) => flowNode(id));
    const res = layoutFlowGraph(nodes, [], { nodeWidth: 220, nodeHeight: 58, colCount: 2, nodeGap: 28 });

    expect(res.positions.size).toBe(5);
    expect(res.routedEdges).toEqual([]);
    assertNoOverlaps(res.positions, 220, 58);

    // Row 0 has a and b on same y, Row 1 has c and d below
    expect(res.positions.get("a")!.y).toBe(res.positions.get("b")!.y);
    expect(res.positions.get("a")!.x).toBeLessThan(res.positions.get("b")!.x);
    expect(res.positions.get("c")!.y).toBeGreaterThan(res.positions.get("a")!.y);
    expect(res.positions.get("e")!.y).toBeGreaterThan(res.positions.get("c")!.y);
    expect(res.width).toBeGreaterThanOrEqual(220 * 2 + 28);
    expect(res.height).toBeGreaterThanOrEqual(58 * 3 + 28 * 2);
  });

  it("falls back to 2-column grid when all edges are dangling (missing endpoints)", () => {
    const nodes = ["a", "b", "c"].map((id) => flowNode(id));
    const res = layoutFlowGraph(nodes, [flowEdge("missing1", "missing2", "blocks")], {
      nodeWidth: 220,
      nodeHeight: 58,
      colCount: 2,
      nodeGap: 28,
    });
    expect(res.positions.size).toBe(3);
    expect(res.routedEdges).toEqual([]);
    assertNoOverlaps(res.positions, 220, 58);
    expect(res.positions.get("a")!.y).toBe(res.positions.get("b")!.y);
    expect(res.positions.get("c")!.y).toBeGreaterThan(res.positions.get("a")!.y);
  });

  it("assigns topological ranks so parents sit above children and routes SVG paths", () => {
    const nodes = ["root", "left", "right", "leaf", "orphan"].map((id) => flowNode(id));
    const edges = [
      flowEdge("root", "left", "parent"),
      flowEdge("root", "right", "blocks"),
      flowEdge("left", "leaf", "parent"),
      flowEdge("right", "leaf", "blocks"),
    ];
    const res = layoutFlowGraph(nodes, edges, { nodeWidth: 220, nodeHeight: 58, nodeGap: 34, rankGap: 70 });

    assertNoOverlaps(res.positions, 220, 58);
    expect(res.positions.get("root")!.y).toBeLessThan(res.positions.get("left")!.y);
    expect(res.positions.get("root")!.y).toBeLessThan(res.positions.get("right")!.y);
    expect(res.positions.get("left")!.y).toBeLessThan(res.positions.get("leaf")!.y);
    expect(res.positions.get("right")!.y).toBeLessThan(res.positions.get("leaf")!.y);
    // Disconnected root sits at rank 0
    expect(res.positions.get("orphan")!.y).toBe(res.positions.get("root")!.y);

    expect(res.routedEdges).toHaveLength(4);
    for (const edge of res.routedEdges) {
      expect(edge.path.startsWith("M ")).toBe(true);
      expect(edge.path).not.toContain("NaN");
      expect(edge.path).not.toContain("undefined");
    }
  });

  it("terminates cleanly on cyclic graphs and self-loops with finite non-overlapping coordinates", () => {
    const nodes = ["a", "b", "c", "d"].map((id) => flowNode(id));
    const edges = [
      flowEdge("a", "b", "blocks"),
      flowEdge("b", "c", "blocks"),
      flowEdge("c", "a", "blocks"),
      flowEdge("c", "d", "parent"),
      flowEdge("d", "d", "relates_to"),
    ];
    const res = layoutFlowGraph(nodes, edges, { nodeWidth: 200, nodeHeight: 50, nodeGap: 30, rankGap: 60 });

    expect(res.positions.size).toBe(4);
    assertNoOverlaps(res.positions, 200, 50);
    expect(res.routedEdges).toHaveLength(5);
    expect(res.routedEdges.find((e) => e.source === "c" && e.target === "a")).toBeTruthy();
    expect(res.routedEdges.find((e) => e.source === "d" && e.target === "d")?.path).toMatch(/^M /);
    for (const edge of res.routedEdges) {
      expect(edge.path).not.toContain("NaN");
    }
  });
});

describe("layoutMindTree", () => {
  function complexModel(): GraphModel {
    const nodes: GraphNode[] = [
      { id: "project", title: "Project", kind: "project", childCount: 4 },
      { id: "milestone:m1", title: "M1", kind: "group", childCount: 4 },
      { id: "milestone:m2", title: "M2", kind: "group", childCount: 3 },
      { id: "milestone:m3", title: "M3", kind: "group", childCount: 2 },
      { id: "milestone:m4", title: "M4", kind: "group", childCount: 2 },
      { id: "r1", title: "Req 1", kind: "requirement", cardId: "r1", childCount: 3 },
      { id: "c1", title: "Card 1", kind: "card", cardId: "c1", status: "todo", childCount: 0 },
      { id: "c2", title: "Card 2", kind: "card", cardId: "c2", status: "done", childCount: 0 },
      { id: "c3", title: "Card 3", kind: "card", cardId: "c3", status: "todo", childCount: 0 },
      { id: "c4", title: "Card 4", kind: "card", cardId: "c4", status: "todo", childCount: 0 },
      { id: "c5", title: "Card 5", kind: "card", cardId: "c5", status: "done", childCount: 0 },
      { id: "c6", title: "Card 6", kind: "card", cardId: "c6", status: "todo", childCount: 0 },
      { id: "c7", title: "Card 7", kind: "card", cardId: "c7", status: "todo", childCount: 0 },
      { id: "c8", title: "Card 8", kind: "card", cardId: "c8", status: "todo", childCount: 0 },
      { id: "c9", title: "Card 9", kind: "card", cardId: "c9", status: "todo", childCount: 0 },
      { id: "c10", title: "Card 10", kind: "card", cardId: "c10", status: "todo", childCount: 0 },
    ];
    const edges: GraphEdge[] = [
      { id: "e1", source: "project", target: "milestone:m1", relation: "contains" },
      { id: "e2", source: "project", target: "milestone:m2", relation: "contains" },
      { id: "e3", source: "project", target: "milestone:m3", relation: "contains" },
      { id: "e4", source: "project", target: "milestone:m4", relation: "contains" },
      { id: "e5", source: "milestone:m1", target: "r1", relation: "contains" },
      { id: "e6", source: "r1", target: "c1", relation: "contains" },
      { id: "e7", source: "r1", target: "c2", relation: "contains" },
      { id: "e8", source: "r1", target: "c3", relation: "contains" },
      { id: "e9", source: "milestone:m1", target: "c4", relation: "contains" },
      { id: "e10", source: "milestone:m2", target: "c5", relation: "contains" },
      { id: "e11", source: "milestone:m2", target: "c6", relation: "contains" },
      { id: "e12", source: "milestone:m2", target: "c7", relation: "contains" },
      { id: "e13", source: "milestone:m3", target: "c8", relation: "contains" },
      { id: "e14", source: "milestone:m3", target: "c9", relation: "contains" },
      { id: "e15", source: "milestone:m4", target: "c10", relation: "contains" },
    ];
    return { nodes, edges, totalCards: 11, truncated: false };
  }

  it("handles empty tree gracefully", () => {
    const empty: MindTree = { nodes: [], edges: [] };
    const res = layoutMindTree(empty, new Map(), [240, 84], { hGap: 50, vGap: 10 });
    expect(res.positions.size).toBe(0);
    expect(res.edges).toEqual([]);
  });

  it("places left and right branches symmetrically with zero overlapping boxes and smooth Bezier paths", () => {
    const tree = buildMindTree(complexModel(), {
      expandedMore: new Set(["milestone:m1"]),
      toggled: new Set(),
      levelLimit: Infinity,
      isDone: (s) => s === "done",
      moreLabel: (n) => `${n} more`,
    });
    const sideOf = new Map<string, "left" | "right">([
      ["milestone:m1", "right"],
      ["milestone:m2", "left"],
      ["milestone:m3", "right"],
      ["milestone:m4", "left"],
    ]);

    for (const [w, h, vGap] of [
      [240, 84, 10],
      [210, 26, 4],
    ] as const) {
      const res = layoutMindTree(tree, sideOf, [w, h], { hGap: 50, vGap });

      expect(res.positions.size).toBe(tree.nodes.length);
      assertNoOverlaps(res.positions, w, h);

      const rootPos = res.positions.get("project")!;
      // Right branches go right, left branches go left
      expect(res.positions.get("milestone:m1")!.x).toBe(rootPos.x + w + 50);
      expect(res.positions.get("milestone:m3")!.x).toBe(rootPos.x + w + 50);
      expect(res.positions.get("milestone:m2")!.x).toBe(rootPos.x - w - 50);
      expect(res.positions.get("milestone:m4")!.x).toBe(rootPos.x - w - 50);

      // Deeper descendants continue in branch direction
      expect(res.positions.get("r1")!.x).toBe(res.positions.get("milestone:m1")!.x + w + 50);
      expect(res.positions.get("c1")!.x).toBe(res.positions.get("r1")!.x + w + 50);
      expect(res.positions.get("c5")!.x).toBe(res.positions.get("milestone:m2")!.x - w - 50);

      // Bounds enclose all boxes with non-zero span
      expect(res.maxX - res.minX).toBeGreaterThan(w);
      expect(res.maxY - res.minY).toBeGreaterThan(h);
      for (const pos of res.positions.values()) {
        expect(pos.x).toBeGreaterThanOrEqual(res.minX);
        expect(pos.y).toBeGreaterThanOrEqual(res.minY);
        expect(pos.x + w).toBeLessThanOrEqual(res.maxX);
        expect(pos.y + h).toBeLessThanOrEqual(res.maxY);
      }

      // Smooth cubic Bezier edges from parent outer side midpoint to child inner side midpoint
      expect(res.edges).toHaveLength(tree.edges.length);
      for (const edge of res.edges) {
        expect(edge.path).toMatch(/^M -?\d+(\.\d+)? -?\d+(\.\d+)? C /);
        expect(edge.path).not.toContain("NaN");
        const sPos = res.positions.get(edge.source)!;
        const tPos = res.positions.get(edge.target)!;
        const right = tPos.x >= sPos.x;
        const expectedSx = right ? sPos.x + w : sPos.x;
        const expectedSy = sPos.y + h / 2;
        const expectedTx = right ? tPos.x : tPos.x + w;
        const expectedTy = tPos.y + h / 2;
        expect(edge.path.startsWith(`M ${expectedSx} ${expectedSy} C `)).toBe(true);
        expect(edge.path.endsWith(` ${expectedTx} ${expectedTy}`)).toBe(true);
      }
    }
  });

  it("handles cyclic or shared child references during subtree measurement without failing", () => {
    const tree: MindTree = {
      nodes: [
        { id: "project", kind: "project", title: "P", depth: 0, branch: -1, childIds: ["g1"], childCount: 1, collapsed: false },
        { id: "g1", kind: "group", title: "G1", parentId: "project", depth: 1, branch: 0, childIds: ["a", "b"], childCount: 2, collapsed: false },
        { id: "a", kind: "requirement", title: "A", parentId: "g1", depth: 2, branch: 0, childIds: ["shared"], childCount: 1, collapsed: false },
        { id: "b", kind: "requirement", title: "B", parentId: "g1", depth: 2, branch: 0, childIds: ["shared"], childCount: 1, collapsed: false },
        { id: "shared", kind: "card", title: "Shared", parentId: "a", depth: 3, branch: 0, childIds: ["g1"], childCount: 0, collapsed: false },
      ],
      edges: [
        { id: "p>g1", source: "project", target: "g1" },
        { id: "g1>a", source: "g1", target: "a" },
        { id: "g1>b", source: "g1", target: "b" },
        { id: "a>s", source: "a", target: "shared" },
      ],
    };
    const res = layoutMindTree(tree, new Map([["g1", "right"]]), [240, 84], { hGap: 50, vGap: 10 });
    expect(res.positions.size).toBe(5);
    for (const pos of res.positions.values()) {
      expect(Number.isFinite(pos.x)).toBe(true);
      expect(Number.isFinite(pos.y)).toBe(true);
    }
  });
});
