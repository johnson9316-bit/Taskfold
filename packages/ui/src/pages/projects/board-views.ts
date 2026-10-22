// 多命名视图的设置运算（需求/24 §四 P5）：纯函数，输入当前设置、输出下一份设置交给
// `controller.updateBoardView`。界面只负责收集名字 / 过滤目标，规则都在这里，便于单测。
//
// 视图 id 由 core 的 `nextTaskfoldBoardViewId` 生成（`view-1`、`view-2`…，确定性、方便手改），
// `activeViewId` 始终指向真实存在的视图。
import type {
  TaskfoldBoardMetadata,
  TaskfoldBoardView,
  TaskfoldBoardViewSettings,
} from "@taskfold/core/contract/index.js";
import {
  activeTaskfoldBoardView,
  defaultTaskfoldBoardView,
  nextTaskfoldBoardViewId,
  normalizeBoardView,
} from "@taskfold/core/board-view.js";

/**
 * 项目当前的看板偏好。宿主里存的可能是旧版单份设置（VS Code 的 `workspaceState`、插件级
 * `projects.json` 里的旧值），也可能根本没有：统一容错成多视图设置，界面永远拿得到一份可用的。
 */
export function projectBoardViewSettings(board: TaskfoldBoardMetadata): TaskfoldBoardViewSettings {
  try {
    return normalizeBoardView(board.boardView);
  } catch {
    return defaultTaskfoldBoardView();
  }
}

/** 新建视图：分组 / 排序 / 布局沿用当前视图，名字与「只看某需求子树」来自表单；新视图成为当前视图。 */
export function createBoardView(
  settings: TaskfoldBoardViewSettings,
  input: { name?: string; requirementId?: string } = {},
): { settings: TaskfoldBoardViewSettings; view: TaskfoldBoardView } {
  const active = activeTaskfoldBoardView(settings);
  const name = input.name?.trim();
  const view: TaskfoldBoardView = {
    id: nextTaskfoldBoardViewId(settings.views.map((entry) => entry.id)),
    ...(name ? { name } : {}),
    ...(input.requirementId ? { filter: { requirementId: input.requirementId } } : {}),
    groupBy: active.groupBy,
    sortBy: active.sortBy,
    sortDirection: active.sortDirection,
    ...(active.layout ? { layout: active.layout } : {}),
  };
  return {
    settings: { views: [...settings.views, view], activeViewId: view.id },
    view,
  };
}

/**
 * 改当前视图的名字 / 过滤。名字传空串 = 去掉自定义名；`requirementId` 传空 = 取消过滤。
 * 两者都是整体覆盖（不是增量），因为保存时提交的是整份视图列表。
 */
export function updateBoardViewEntry(
  settings: TaskfoldBoardViewSettings,
  viewId: string,
  patch: { name?: string; requirementId?: string },
): TaskfoldBoardViewSettings {
  const name = patch.name?.trim();
  const requirementId = patch.requirementId?.trim();
  return {
    ...settings,
    views: settings.views.map((view) => {
      if (view.id !== viewId) {
        return view;
      }
      const next: TaskfoldBoardView = { ...view };
      if (name) {
        next.name = name;
      } else {
        delete next.name;
      }
      if (requirementId) {
        next.filter = { requirementId };
      } else {
        delete next.filter;
      }
      return next;
    }),
  };
}

/** 只改一个视图的分组 / 排序 / 布局字段（看板控件用），当前视图 id 不变。 */
export function patchBoardViewEntry(
  settings: TaskfoldBoardViewSettings,
  viewId: string,
  patch: Partial<Pick<TaskfoldBoardView, "groupBy" | "sortBy" | "sortDirection" | "layout">>,
): TaskfoldBoardViewSettings {
  return {
    ...settings,
    views: settings.views.map((view) => (view.id === viewId ? { ...view, ...patch } : view)),
  };
}

/** 切换当前视图；id 不存在时原样返回。 */
export function switchBoardView(
  settings: TaskfoldBoardViewSettings,
  viewId: string,
): TaskfoldBoardViewSettings {
  return settings.views.some((view) => view.id === viewId)
    ? { ...settings, activeViewId: viewId }
    : settings;
}

/** 删掉一个视图；只剩一个视图时返回 `undefined`（界面据此禁用删除）。 */
export function removeBoardView(
  settings: TaskfoldBoardViewSettings,
  viewId: string,
): TaskfoldBoardViewSettings | undefined {
  if (settings.views.length <= 1) {
    return undefined;
  }
  const views = settings.views.filter((view) => view.id !== viewId);
  if (views.length === settings.views.length) {
    return undefined;
  }
  const activeViewId =
    settings.activeViewId === viewId
      ? views[Math.max(0, settings.views.findIndex((view) => view.id === viewId) - 1)]!.id
      : settings.activeViewId;
  return { views, activeViewId };
}

/** 取消某个视图的过滤（「显示全部」按钮用；视图本身与分组排序不动）。 */
export function clearBoardViewFilter(
  settings: TaskfoldBoardViewSettings,
  viewId: string,
): TaskfoldBoardViewSettings {
  return {
    ...settings,
    views: settings.views.map((view) => {
      if (view.id !== viewId || !view.filter) {
        return view;
      }
      const next = { ...view };
      delete next.filter;
      return next;
    }),
  };
}
