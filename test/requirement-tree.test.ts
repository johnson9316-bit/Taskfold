// 需求子树算法（需求/24 §四 P2/P3）：看板列内树、列表树、详情面包屑与进度都靠这几个纯函数。
// 与 `store-core.ts` 的 `cardRequirementPosition` 是两套（那边只做挂载校验、算层号与子树高度），
// 这里服务渲染（摊平、缩进、折叠、进度），故意不共享代码：一个在 core（不依赖 UI），
// 一个在 UI（不认识 core 的存储细节）。
import { describe, expect, it } from "vitest";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { UNCONFIGURED_STATUS_REGISTRY } from "@taskfold/core/status-registry.js";
import {
  buildRequirementTreeIndex,
  cardRequirementChildIds,
  cardRequirementParentId,
  flattenRequirementRows,
  isRequirementCard,
  requirementProgress,
} from "../packages/ui/src/pages/projects/requirement-tree.ts";

function card(
  id: string,
  options: { kind?: "task" | "requirement"; under?: string; status?: string; contains?: string[] } = {},
): TaskfoldCard {
  const links = [
    ...(options.under ? [{ id: `l-up-${id}`, type: "contained_by", targetCardId: options.under, createdAt: 1 }] : []),
    ...(options.contains ?? []).map((target, index) => ({
      id: `l-down-${id}-${index}`,
      type: "contains",
      targetCardId: target,
      createdAt: 1,
    })),
  ];
  return {
    id,
    title: id,
    status: options.status ?? "todo",
    priority: "normal",
    labels: [],
    position: 1000,
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    ...(options.kind ? { kind: options.kind } : {}),
    ...(links.length ? { metadata: { links } } : {}),
  } as TaskfoldCard;
}

const byTitle = (a: TaskfoldCard, b: TaskfoldCard) => a.title.localeCompare(b.title);

describe("需求树的链接读取与判定", () => {
  it("父子链接、需求卡判定与 core 同口径", () => {
    const parent = card("R", { kind: "requirement", contains: ["C"] });
    const child = card("C", { under: "R" });
    expect(cardRequirementParentId(child)).toBe("R");
    expect(cardRequirementChildIds(parent)).toEqual(["C"]);
    expect(isRequirementCard(parent)).toBe(true);
    expect(isRequirementCard(child)).toBe(false);
    // 没写 kind 但挂了子卡：同样算需求卡（与 core 一致）。
    expect(isRequirementCard(card("implicit", { contains: ["x"] }))).toBe(true);
    // 重复的 contains 链接只算一次。
    expect(cardRequirementChildIds(card("dup", { contains: ["x", "x"] }))).toEqual(["x"]);
  });
});

describe("buildRequirementTreeIndex", () => {
  const cards = [
    card("R1", { kind: "requirement", contains: ["S1", "T1"] }),
    card("R2", { kind: "requirement", contains: ["T2"] }),
    card("S1", { kind: "requirement", under: "R1", contains: ["T3"] }),
    card("T1", { under: "R1" }),
    card("T2", { under: "R2" }),
    card("T3", { under: "S1", status: "done" }),
    card("Loose"),
  ];
  const index = buildRequirementTreeIndex(cards);

  it("按父需求索引直接子项，顺序跟输入一致", () => {
    expect(index.childrenOf("R1").map((entry) => entry.id)).toEqual(["S1", "T1"]);
    expect(index.childrenOf("S1").map((entry) => entry.id)).toEqual(["T3"]);
    expect(index.childrenOf("Loose")).toEqual([]);
  });

  it("祖先链从最外层到直接父，顶层为空", () => {
    expect(index.ancestorsOf("T3").map((entry) => entry.id)).toEqual(["R1", "S1"]);
    expect(index.ancestorsOf("S1").map((entry) => entry.id)).toEqual(["R1"]);
    expect(index.ancestorsOf("R1")).toEqual([]);
  });

  it("顶层需求解析：自己有父时回溯，链断了或成环则视为未归属", () => {
    expect(index.rootIdOf("T3")).toBe("R1");
    expect(index.rootIdOf("R2")).toBe("R2");
    expect(index.rootIdOf("Loose")).toBe("Loose");
    // 父卡不在索引里（悬空链接 / 归档掉的中间层）：不猜，按未归属处理。
    const dangling = buildRequirementTreeIndex([card("orphan", { under: "missing" })]);
    expect(dangling.rootIdOf("orphan")).toBeUndefined();
    // 环：旧数据可能带着，不能死循环。
    const cyclic = buildRequirementTreeIndex([
      card("A", { kind: "requirement", under: "B", contains: ["B"] }),
      card("B", { kind: "requirement", under: "A", contains: ["A"] }),
    ]);
    expect(cyclic.rootIdOf("A")).toBeUndefined();
    expect(cyclic.ancestorsOf("A").map((entry) => entry.id)).toEqual(["B"]);
  });

  it("后代按深度优先展开，环不会重复", () => {
    expect(index.descendantsOf("R1").map((entry) => entry.id)).toEqual(["S1", "T3", "T1"]);
    expect(index.descendantsOf("T1")).toEqual([]);
    const cyclic = buildRequirementTreeIndex([
      card("A", { kind: "requirement", contains: ["B"] }),
      card("B", { kind: "requirement", under: "A", contains: ["A"] }),
    ]);
    expect(cyclic.descendantsOf("A").map((entry) => entry.id)).toEqual(["B"]);
  });
});

describe("flattenRequirementRows", () => {
  const cards = [
    card("R", { kind: "requirement", contains: ["S", "T"] }),
    card("S", { kind: "requirement", under: "R", contains: ["T2", "T3"] }),
    card("T", { under: "R" }),
    card("T2", { under: "S" }),
    card("T3", { under: "S" }),
  ];
  const index = buildRequirementTreeIndex(cards);

  it("深度优先摊平，层号从 0 起，每层按传入的排序排", () => {
    const rows = flattenRequirementRows({
      index,
      roots: index.childrenOf("R"),
      sort: (items) => [...items].sort(byTitle),
      collapsed: new Set(),
    });
    expect(rows.map((row) => [row.card.id, row.depth, row.childCount, row.collapsed])).toEqual([
      ["S", 0, 2, false],
      ["T2", 1, 0, false],
      ["T3", 1, 0, false],
      ["T", 0, 0, false],
    ]);
  });

  it("折叠的节点保留自己、不展开子项", () => {
    const rows = flattenRequirementRows({
      index,
      roots: index.childrenOf("R"),
      sort: (items) => [...items].sort(byTitle),
      collapsed: new Set(["S"]),
    });
    expect(rows.map((row) => [row.card.id, row.collapsed])).toEqual([
      ["S", true],
      ["T", false],
    ]);
  });

  it("折叠标记只对真有子项的卡生效，环数据不会重复渲染", () => {
    const rows = flattenRequirementRows({
      index,
      roots: index.childrenOf("R"),
      sort: (items) => [...items].sort(byTitle),
      collapsed: new Set(["T", "T2"]),
    });
    expect(rows.find((row) => row.card.id === "T")?.collapsed).toBe(false);
    const cyclic = buildRequirementTreeIndex([
      card("A", { kind: "requirement", contains: ["B"] }),
      card("B", { kind: "requirement", under: "A", contains: ["A"] }),
    ]);
    const cyclicRows = flattenRequirementRows({
      index: cyclic,
      roots: cyclic.childrenOf("A"),
      sort: (items) => [...items].sort(byTitle),
      collapsed: new Set(),
    });
    expect(cyclicRows.map((row) => row.card.id)).toEqual(["B"]);
  });
});

describe("requirementProgress", () => {
  it("统计全部后代（不含需求卡自己），完成与否按状态类别", () => {
    const index = buildRequirementTreeIndex([
      card("R", { kind: "requirement", contains: ["S", "T"], status: "done" }),
      card("S", { kind: "requirement", under: "R", contains: ["T2"] }),
      card("T", { under: "R", status: "done" }),
      card("T2", { under: "S", status: "cancelled" }),
    ]);
    // R 自己是 done 也不算进去：进度说的是"它下面的工作"。
    expect(requirementProgress(index, "R", UNCONFIGURED_STATUS_REGISTRY)).toEqual({ done: 1, total: 3 });
    expect(requirementProgress(index, "S", UNCONFIGURED_STATUS_REGISTRY)).toEqual({ done: 0, total: 1 });
    expect(requirementProgress(index, "T", UNCONFIGURED_STATUS_REGISTRY)).toEqual({ done: 0, total: 0 });
  });
});
