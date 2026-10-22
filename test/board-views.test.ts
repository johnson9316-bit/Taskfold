// 多命名视图的设置运算（需求/24 §四 P5）：新建 / 改名 / 过滤 / 切换 / 删除 / 清过滤，以及
// 「项目里存的偏好 → 多视图设置」的容错读取。纯函数，全部落在内存里。
import { describe, expect, it } from "vitest";
import type { TaskfoldBoardViewSettings } from "@taskfold/core/contract/index.js";
import {
  clearBoardViewFilter,
  createBoardView,
  patchBoardViewEntry,
  projectBoardViewSettings,
  removeBoardView,
  switchBoardView,
  updateBoardViewEntry,
} from "../packages/ui/src/pages/projects/board-views.ts";

const base: TaskfoldBoardViewSettings = {
  views: [
    { id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" },
    {
      id: "billing",
      name: "Billing",
      filter: { requirementId: "req-1" },
      groupBy: "milestone",
      sortBy: "manual",
      sortDirection: "desc",
      layout: "list",
    },
  ],
  activeViewId: "view-1",
};

describe("createBoardView", () => {
  it("沿用当前视图的分组 / 排序 / 布局，排在末尾并成为当前视图", () => {
    const { settings, view } = createBoardView({ ...base, activeViewId: "billing" }, { name: "  QA  " });
    expect(view).toEqual({
      id: "view-2",
      name: "QA",
      groupBy: "milestone",
      sortBy: "manual",
      sortDirection: "desc",
      layout: "list",
    });
    expect(settings.views).toHaveLength(3);
    expect(settings.activeViewId).toBe("view-2");
    // 原设置对象不被改动。
    expect(base.views).toHaveLength(2);
  });

  it("可以带一个初始的「只看某需求子树」，名字留空就不落 name", () => {
    const { view } = createBoardView(base, { requirementId: "req-9" });
    expect(view).toMatchObject({ id: "view-2", filter: { requirementId: "req-9" } });
    expect(view.name).toBeUndefined();
  });
});

describe("updateBoardViewEntry", () => {
  it("改名 / 改过滤只动目标视图", () => {
    const renamed = updateBoardViewEntry(base, "billing", { name: "账单", requirementId: "req-2" });
    expect(renamed.views[0]).toEqual(base.views[0]);
    expect(renamed.views[1]).toMatchObject({ name: "账单", filter: { requirementId: "req-2" } });
    // 分组 / 排序 / 布局不受影响。
    expect(renamed.views[1]).toMatchObject({ groupBy: "milestone", sortBy: "manual", layout: "list" });
  });

  it("名字与过滤传空 = 取消（键整个删掉，不是留 undefined）", () => {
    const cleared = updateBoardViewEntry(base, "billing", { name: "", requirementId: "" });
    expect(cleared.views[1]).toEqual({
      id: "billing",
      groupBy: "milestone",
      sortBy: "manual",
      sortDirection: "desc",
      layout: "list",
    });
    expect(Object.hasOwn(cleared.views[1]!, "filter")).toBe(false);
    expect(Object.hasOwn(cleared.views[1]!, "name")).toBe(false);
  });

  it("id 不存在时原样返回", () => {
    expect(updateBoardViewEntry(base, "missing", { name: "x" })).toEqual(base);
  });
});

describe("patchBoardViewEntry", () => {
  it("只改分组 / 排序 / 布局，当前视图与名字都不动", () => {
    const patched = patchBoardViewEntry(base, "billing", { sortDirection: "asc", layout: "board" });
    expect(patched.views[1]).toEqual({
      id: "billing",
      name: "Billing",
      filter: { requirementId: "req-1" },
      groupBy: "milestone",
      sortBy: "manual",
      sortDirection: "asc",
      layout: "board",
    });
    expect(patched.activeViewId).toBe("view-1");
  });
});

describe("switchBoardView / removeBoardView / clearBoardViewFilter", () => {
  it("切换只认存在的 id", () => {
    expect(switchBoardView(base, "billing").activeViewId).toBe("billing");
    expect(switchBoardView(base, "missing")).toEqual(base);
  });

  it("删除后不会一个视图都不剩；删掉的正好是当前视图时向前退一个", () => {
    expect(removeBoardView(base, "view-1")).toEqual({ views: [base.views[1]], activeViewId: "billing" });
    expect(removeBoardView({ ...base, activeViewId: "billing" }, "billing")).toEqual({
      views: [base.views[0]],
      activeViewId: "view-1",
    });
    // 只剩一个视图 / id 不存在：返回 undefined，界面据此禁用删除。
    expect(removeBoardView({ views: [base.views[0]], activeViewId: "view-1" }, "view-1")).toBeUndefined();
    expect(removeBoardView(base, "missing")).toBeUndefined();
  });

  it("清过滤只删目标视图的 filter", () => {
    const cleared = clearBoardViewFilter(base, "billing");
    expect(Object.hasOwn(cleared.views[1]!, "filter")).toBe(false);
    expect(cleared.views[1]).toMatchObject({ name: "Billing", groupBy: "milestone" });
    // 本来就没有过滤 / id 不存在：原样。
    expect(clearBoardViewFilter(base, "view-1")).toEqual(base);
  });
});

describe("projectBoardViewSettings", () => {
  it("没存过 / 旧版单份设置 / 坏值都能收成一份可用的多视图设置", () => {
    const board = { id: "alpha", position: 1, createdAt: 1, updatedAt: 1 };
    expect(projectBoardViewSettings(board as never)).toEqual({
      views: [{ id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" }],
      activeViewId: "view-1",
    });
    expect(
      projectBoardViewSettings({ ...board, boardView: { groupBy: "milestone", sortBy: "manual", sortDirection: "desc" } } as never),
    ).toEqual({
      views: [{ id: "view-1", groupBy: "milestone", sortBy: "manual", sortDirection: "desc" }],
      activeViewId: "view-1",
    });
    // 坏值（数组）不炸，退回默认。
    expect(projectBoardViewSettings({ ...board, boardView: [] } as never)).toEqual({
      views: [{ id: "view-1", groupBy: "status", sortBy: "priority", sortDirection: "asc" }],
      activeViewId: "view-1",
    });
  });
});
