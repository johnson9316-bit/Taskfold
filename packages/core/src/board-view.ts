// 看板偏好的形状与规范化（需求/24 §四 P5，多命名视图）。**这个模块必须保持无 Node 依赖**：
// Control UI 的产物是 `platform: "browser"`、零 external 的自包含 bundle，UI 只能 import
// 不碰 fs / 锁 / crypto 的 core 模块（`store-normalizers.ts` 那条链会带进 proper-lockfile，
// 在浏览器里解析不了）。core 内部（`store-normalizers.ts`）也只是转出这里的函数。
import type {
  TaskfoldBoardGroupBy,
  TaskfoldBoardSortBy,
  TaskfoldBoardSortDirection,
  TaskfoldBoardView,
  TaskfoldBoardViewFilter,
  TaskfoldBoardViewLayout,
  TaskfoldBoardViewSettings,
} from "./contract/index.js";
import {
  TASKFOLD_BOARD_GROUP_BY,
  TASKFOLD_BOARD_SORT_BY,
  TASKFOLD_BOARD_SORT_DIRECTIONS,
  TASKFOLD_BOARD_VIEW_LAYOUTS,
} from "./contract/index.js";

/** 默认视图 id；新项目、以及旧数据迁移出来的那一个视图都用它。 */
export const TASKFOLD_DEFAULT_BOARD_VIEW_ID = "view-1";
/** 视图 id 的写法（与 `activeViewId` 校验同一套）。 */
export const TASKFOLD_BOARD_VIEW_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/;
/** 一个项目最多几个命名视图（防偏好数据无限膨胀）。 */
export const MAX_TASKFOLD_BOARD_VIEWS = 20;
const MAX_BOARD_VIEW_NAME = 60;

export function defaultTaskfoldBoardView(): TaskfoldBoardViewSettings {
  return {
    views: [
      {
        id: TASKFOLD_DEFAULT_BOARD_VIEW_ID,
        groupBy: "status",
        sortBy: "priority",
        sortDirection: "asc",
      },
    ],
    activeViewId: TASKFOLD_DEFAULT_BOARD_VIEW_ID,
  };
}

/**
 * 取当前视图。对**未规范化**的旧数据也安全：`views` 不是数组（旧版单份设置）、id 指向一个不存在
 * 的视图时都退回第一个视图，界面因此永远有东西可渲染。写回时由 {@link normalizeBoardView} 迁移。
 */
export function activeTaskfoldBoardView(value: unknown): TaskfoldBoardView {
  const settings = value as Partial<TaskfoldBoardViewSettings> | undefined;
  const views = Array.isArray(settings?.views) ? (settings.views as TaskfoldBoardView[]) : [];
  const usable = views.filter(
    (view) => Boolean(view) && typeof view === "object" && typeof view.id === "string",
  );
  if (usable.length === 0) {
    return defaultTaskfoldBoardView().views[0]!;
  }
  return usable.find((view) => view.id === settings?.activeViewId) ?? usable[0]!;
}

/** 项目里的视图列表（对未规范化的旧数据也安全）。 */
function taskfoldBoardViews(settings: unknown): TaskfoldBoardView[] {
  const views = (settings as Partial<TaskfoldBoardViewSettings> | undefined)?.views;
  return Array.isArray(views) ? (views as TaskfoldBoardView[]) : [];
}

/** 下一个可用的视图 id：`view-1`、`view-2`…（确定性的，方便测试与手改）。 */
export function nextTaskfoldBoardViewId(usedIds: Iterable<string>): string {
  const used = new Set(usedIds);
  for (let index = 1; index <= MAX_TASKFOLD_BOARD_VIEWS * 10; index += 1) {
    const candidate = `view-${index}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  // 视图数量本来就有上限（MAX_TASKFOLD_BOARD_VIEWS），上面必然已经返回。
  return `view-${MAX_TASKFOLD_BOARD_VIEWS * 10 + 1}`;
}

function normalizeBoardViewFilter(value: unknown): TaskfoldBoardViewFilter | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const requirementId = (value as Record<string, unknown>).requirementId;
  if (typeof requirementId !== "string") {
    return undefined;
  }
  const trimmed = requirementId.trim();
  return trimmed ? { requirementId: trimmed.slice(0, 200) } : undefined;
}

/**
 * 规范化一个视图。字段级回退沿用老规矩（非法值回退到 fallback，而不是抛错），只有
 * 「非里程碑分组 + 手动排序」这一对内部矛盾仍视为错误。
 *
 * `keepMissingOptional` 区分两种调用方式：旧形状（单份设置的增量 patch，缺省字段保持原值）用
 * `true`；新形状（调用方提交整份 `views`，每一项都是完整的视图）用 `false`——这样才能把一个视图
 * 的过滤 / 布局真的取消掉，而不是被 fallback 又填回来。
 */
function normalizeTaskfoldBoardViewEntry(
  value: Record<string, unknown>,
  fallback: TaskfoldBoardView,
  options: { keepMissingOptional?: boolean } = {},
): TaskfoldBoardView {
  const keepMissingOptional = options.keepMissingOptional === true;
  const groupBy =
    typeof value.groupBy === "string" &&
    (TASKFOLD_BOARD_GROUP_BY as readonly string[]).includes(value.groupBy)
      ? (value.groupBy as TaskfoldBoardGroupBy)
      : fallback.groupBy;
  const defaultSortBy: TaskfoldBoardSortBy = groupBy === "milestone" ? "manual" : "priority";
  const sortBy =
    typeof value.sortBy === "string" && (TASKFOLD_BOARD_SORT_BY as readonly string[]).includes(value.sortBy)
      ? (value.sortBy as TaskfoldBoardSortBy)
      : fallback.groupBy === groupBy
        ? fallback.sortBy
        : defaultSortBy;
  if (groupBy !== "milestone" && sortBy === "manual") {
    throw new Error("manual sorting is available only when grouping by milestone.");
  }
  const sortDirection =
    typeof value.sortDirection === "string" &&
    (TASKFOLD_BOARD_SORT_DIRECTIONS as readonly string[]).includes(value.sortDirection)
      ? (value.sortDirection as TaskfoldBoardSortDirection)
      : fallback.sortDirection;
  // layout 是后加的可选字段：非法/缺失一律回退（缺省 undefined，语义上就是 "board"）。
  const layout =
    typeof value.layout === "string" &&
    (TASKFOLD_BOARD_VIEW_LAYOUTS as readonly string[]).includes(value.layout)
      ? (value.layout as TaskfoldBoardViewLayout)
      : keepMissingOptional
        ? fallback.layout
        : undefined;
  const name =
    typeof value.name === "string" && value.name.trim()
      ? value.name.trim().slice(0, MAX_BOARD_VIEW_NAME)
      : keepMissingOptional
        ? fallback.name
        : undefined;
  const filter = Object.hasOwn(value, "filter")
    ? normalizeBoardViewFilter(value.filter)
    : keepMissingOptional
      ? fallback.filter
      : undefined;
  return {
    id: fallback.id,
    ...(name ? { name } : {}),
    ...(filter ? { filter } : {}),
    groupBy,
    sortBy,
    sortDirection,
    ...(layout ? { layout } : {}),
  };
}

/**
 * 看板偏好的规范化，兼容两种形状（需求/24 §四 P5「读旧写新」）：
 *
 * - **旧形状**（只有一份设置，没有 `views`）：先把它规范化成一个默认视图（`view-1`），再把这几个
 *   字段当作对**当前视图**的增量改动，其它视图原样保留。这样旧版界面/旧版 core 的写入不会丢掉
 *   用户新建的视图。
 * - **新形状**（`{ views, activeViewId }`）：逐视图规范化；`activeViewId` 不合法时取第一个。
 *
 * `boardView` 存在插件级 `projects.json` / VS Code `workspaceState`，不在 `.taskfold/` 里，所以这里
 * 不需要格式版本门控：最坏情况只是偏好退化（丢掉多余的视图），不会碰到卡片数据。
 */
export function normalizeBoardView(
  value: unknown,
  fallback?: TaskfoldBoardViewSettings,
): TaskfoldBoardViewSettings {
  const existing = normalizeBoardViewSettings(fallback ?? defaultTaskfoldBoardView());
  if (value === undefined) {
    return existing;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("board view must be an object.");
  }
  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, "views")) {
    const active = activeTaskfoldBoardView(existing);
    const next = normalizeTaskfoldBoardViewEntry(record, active, { keepMissingOptional: true });
    return {
      views: existing.views.map((view) => (view.id === active.id ? next : view)),
      activeViewId: existing.activeViewId,
    };
  }
  if (!Array.isArray(record.views) || record.views.length === 0) {
    throw new Error("board view must have at least one view.");
  }
  if (record.views.length > MAX_TASKFOLD_BOARD_VIEWS) {
    throw new Error(`board view supports at most ${MAX_TASKFOLD_BOARD_VIEWS} views.`);
  }
  const rawViews = record.views as unknown[];
  const seen = new Set<string>();
  const views = rawViews.map((entry, index) => {
    const fallbackView = existing.views[index] ?? activeTaskfoldBoardView(existing);
    const raw = entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>) : {};
    // id：调用方给的合法且没重复就用它；否则回退到同一位置的旧 id（"修复"而不是"换一个"），
    // 最后才生成一个新 id——保证视图里的 id 一定合法且唯一。
    const requestedId = typeof raw.id === "string" && TASKFOLD_BOARD_VIEW_ID_PATTERN.test(raw.id) ? raw.id : undefined;
    const fallbackId = existing.views[index]?.id;
    const candidateId =
      requestedId && !seen.has(requestedId)
        ? requestedId
        : fallbackId && !seen.has(fallbackId)
          ? fallbackId
          : nextTaskfoldBoardViewId([...seen, ...existing.views.map((view) => view.id)]);
    seen.add(candidateId);
    return normalizeTaskfoldBoardViewEntry(raw, { ...fallbackView, id: candidateId });
  });
  const activeViewId =
    typeof record.activeViewId === "string" && views.some((view) => view.id === record.activeViewId)
      ? record.activeViewId
      : views[0]!.id;
  return { views, activeViewId };
}

/** 规范化的前半段：把任何形状（旧单份设置 / 新多视图 / 垃圾）收成一个合法的多视图设置。 */
function normalizeBoardViewSettings(value: unknown): TaskfoldBoardViewSettings {
  const views = taskfoldBoardViews(value);
  if (views.length === 0) {
    const legacy = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    return {
      views: [
        normalizeTaskfoldBoardViewEntry(legacy, defaultTaskfoldBoardView().views[0]!, {
          keepMissingOptional: true,
        }),
      ],
      activeViewId: TASKFOLD_DEFAULT_BOARD_VIEW_ID,
    };
  }
  const seen = new Set<string>();
  const normalized = views
    .filter((view) => Boolean(view) && typeof view === "object")
    .slice(0, MAX_TASKFOLD_BOARD_VIEWS)
    .map((view) => {
      const candidateId =
        typeof view.id === "string" &&
        TASKFOLD_BOARD_VIEW_ID_PATTERN.test(view.id) &&
        !seen.has(view.id)
          ? view.id
          : nextTaskfoldBoardViewId(seen);
      seen.add(candidateId);
      return normalizeTaskfoldBoardViewEntry(view as unknown as Record<string, unknown>, {
        ...defaultTaskfoldBoardView().views[0]!,
        id: candidateId,
      });
    });
  if (normalized.length === 0) {
    return defaultTaskfoldBoardView();
  }
  const activeViewId =
    typeof (value as Partial<TaskfoldBoardViewSettings>).activeViewId === "string" &&
    normalized.some((view) => view.id === (value as TaskfoldBoardViewSettings).activeViewId)
      ? (value as TaskfoldBoardViewSettings).activeViewId
      : normalized[0]!.id;
  return { views: normalized, activeViewId };
}
