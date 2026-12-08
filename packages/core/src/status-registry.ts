// Taskfold core：固定使用 mattpocock/skills 7 状态体系，引擎只认类别、role 与卡片标记。
// 纯函数，无 IO。
import {
  TASKFOLD_STATUSES,
  type TaskfoldStatus,
  type TaskfoldStatusCategory,
  type TaskfoldStatusDefinition,
  type TaskfoldStatusRole,
} from "./contract/index.js";

/** 状态 id：小写字母、数字、下划线、连字符，首字符为字母或数字。 */
export const TASKFOLD_STATUS_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export const MATTPOCOCK_STATUS_IDS = TASKFOLD_STATUSES;

export type MattpocockStatusId = (typeof MATTPOCOCK_STATUS_IDS)[number];

/** 唯一固定状态集（看板固定 7 列顺序，对齐 mattpocock/skills 原生语义）。 */
export const MATTPOCOCK_STATUSES: readonly TaskfoldStatusDefinition[] = Object.freeze([
  { id: "needs-triage", category: "unstarted", role: "intake", color: "#6366f1" },
  { id: "needs-info", category: "unstarted", color: "#d97706" },
  { id: "ready-for-agent", category: "unstarted", default: true, color: "#2563eb" },
  { id: "ready-for-human", category: "unstarted", color: "#7c3aed" },
  { id: "claimed", category: "started", color: "#0284c7" },
  { id: "resolved", category: "completed", color: "#16a34a" },
  { id: "wontfix", category: "cancelled", color: "#64748b" },
]);

export const DEFAULT_TASKFOLD_STATUSES: readonly TaskfoldStatusDefinition[] = MATTPOCOCK_STATUSES;
export const UNCONFIGURED_TASKFOLD_STATUSES: readonly TaskfoldStatusDefinition[] = MATTPOCOCK_STATUSES;

/** 已经退役、改成卡片标记的旧内部状态 id。 */
export const RETIRED_TASKFOLD_STATUS_IDS = ["scheduled", "ready", "blocked"] as const;
export type TaskfoldRetiredStatusId = (typeof RETIRED_TASKFOLD_STATUS_IDS)[number];

export function isRetiredTaskfoldStatusId(value: unknown): value is TaskfoldRetiredStatusId {
  return (RETIRED_TASKFOLD_STATUS_IDS as readonly unknown[]).includes(value);
}

/** 旧状态在退役前的类别：旧卡文件里的 `status: ready` 之类仍要能归类。 */
const RETIRED_STATUS_CATEGORY: Readonly<Record<TaskfoldRetiredStatusId, TaskfoldStatusCategory>> = {
  scheduled: "unstarted",
  ready: "unstarted",
  blocked: "started",
};

/** 历史 Taskfold 状态与外部 tracker 同义词到标准 7 态的单向读取别名映射。 */
const LEGACY_STATUS_ALIASES: Readonly<Record<string, MattpocockStatusId>> = {
  triage: "needs-triage",
  backlog: "needs-triage",
  todo: "ready-for-agent",
  running: "claimed",
  "in-progress": "claimed",
  in_progress: "claimed",
  review: "claimed",
  done: "resolved",
  closed: "resolved",
  completed: "resolved",
  cancelled: "wontfix",
  canceled: "wontfix",
};

const CANONICAL_STATUS_SET = new Set<string>(MATTPOCOCK_STATUS_IDS);

/** 将标准状态名或历史别名规整为标准 7 态之一；未知字符串返回 `undefined`。 */
export function resolveCanonicalTaskfoldStatus(value: string): MattpocockStatusId | undefined {
  const cleaned = value.trim().toLowerCase();
  if (!cleaned) {
    return undefined;
  }
  if (CANONICAL_STATUS_SET.has(cleaned)) {
    return cleaned as MattpocockStatusId;
  }
  return LEGACY_STATUS_ALIASES[cleaned];
}

/** 生效的状态注册表及其查询。 */
export type TaskfoldStatusRegistry = {
  /** 按看板列顺序排列的状态。 */
  readonly list: readonly TaskfoldStatusDefinition[];
  readonly ids: readonly TaskfoldStatus[];
  has(id: string): boolean;
  get(id: string): TaskfoldStatusDefinition | undefined;
  category(id: string): TaskfoldStatusCategory | undefined;
  /** 该类别在列表里的第一个状态。 */
  firstOf(category: TaskfoldStatusCategory): TaskfoldStatus | undefined;
  /** 带某个 role 的状态。 */
  withRole(role: TaskfoldStatusRole): TaskfoldStatus | undefined;
  isUnstarted(id: string): boolean;
  isStarted(id: string): boolean;
  isCompleted(id: string): boolean;
  isCancelled(id: string): boolean;
  /** 已结束：completed 或 cancelled。 */
  isTerminal(id: string): boolean;
  /** 在列表里的下标，未知 id 排在最后；用于按看板列顺序给卡排序。 */
  rank(id: string): number;
  /** 新建卡片的默认状态（总是一个 unstarted 状态）。 */
  readonly defaultStatus: TaskfoldStatus;
};

export function createStatusRegistry(definitions: readonly TaskfoldStatusDefinition[]): TaskfoldStatusRegistry {
  const list = Object.freeze([...definitions]);
  const byId = new Map(list.map((definition) => [definition.id, definition]));
  const category = (id: string): TaskfoldStatusCategory | undefined => {
    const direct = byId.get(id)?.category;
    if (direct) return direct;
    const canonical = resolveCanonicalTaskfoldStatus(id);
    if (canonical) {
      const aliased = byId.get(canonical)?.category;
      if (aliased) return aliased;
    }
    return isRetiredTaskfoldStatusId(id) ? RETIRED_STATUS_CATEGORY[id] : undefined;
  };
  const unstarted = list.filter((definition) => definition.category === "unstarted");
  const defaultStatus = (
    unstarted.find((definition) => definition.default) ??
    unstarted.find((definition) => definition.role !== "intake") ??
    unstarted[0]
  )?.id;
  if (defaultStatus === undefined) {
    throw new Error('taskfold statuses: at least one "unstarted" status is required.');
  }
  return {
    defaultStatus,
    list,
    ids: Object.freeze(list.map((definition) => definition.id)),
    has: (id) => byId.has(id),
    get: (id) => byId.get(id),
    category,
    firstOf: (wanted) => list.find((definition) => definition.category === wanted)?.id,
    withRole: (role) => list.find((definition) => definition.role === role)?.id,
    isUnstarted: (id) => category(id) === "unstarted",
    isStarted: (id) => category(id) === "started",
    isCompleted: (id) => category(id) === "completed",
    isCancelled: (id) => category(id) === "cancelled",
    isTerminal: (id) => {
      const value = category(id);
      return value === "completed" || value === "cancelled";
    },
    rank: (id) => {
      const directIndex = list.findIndex((definition) => definition.id === id);
      if (directIndex !== -1) {
        return directIndex;
      }
      const canonical = resolveCanonicalTaskfoldStatus(id);
      if (canonical) {
        const aliasIndex = list.findIndex((definition) => definition.id === canonical);
        if (aliasIndex !== -1) {
          return aliasIndex;
        }
      }
      return list.length;
    },
  };
}

/**
 * 状态输入是否可接受：标准 7 态、历史别名（done / todo / running 等），或已退役的 ready / scheduled / blocked。
 */
export function acceptsStatusInput(registry: TaskfoldStatusRegistry, value: string): boolean {
  return (
    registry.has(value) ||
    resolveCanonicalTaskfoldStatus(value) !== undefined ||
    isRetiredTaskfoldStatusId(value)
  );
}

/** 返回唯一固定的 Taskfold 状态注册表。 */
export function resolveStatusRegistry(
  _configured?: readonly TaskfoldStatusDefinition[] | undefined,
): TaskfoldStatusRegistry {
  return UNCONFIGURED_STATUS_REGISTRY;
}

/** 固定使用的 mattpocock 状态注册表单例。 */
export const UNCONFIGURED_STATUS_REGISTRY: TaskfoldStatusRegistry = createStatusRegistry(
  MATTPOCOCK_STATUSES,
);

export const TASKFOLD_STATUS_REGISTRY: TaskfoldStatusRegistry = UNCONFIGURED_STATUS_REGISTRY;
