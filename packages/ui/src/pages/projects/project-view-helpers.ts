import { html } from "lit";
import type {
  TaskfoldBoardMetadata,
  TaskfoldBoardSummary,
  TaskfoldBoardView,
  TaskfoldBoardViewSettings,
  TaskfoldCard,
  TaskfoldMilestone,
  TaskfoldPriority,
  TaskfoldStatus,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { t, type TaskfoldLocale } from "../../i18n/index.ts";
import { statusLabel, type TaskfoldCardMark } from "../../lib/statuses.ts";
import { projectBoardViewSettings } from "./board-views.ts";
import type {
  TaskfoldCardExecutionInspection,
  TaskfoldProjectUiState,
} from "./project-view-types.ts";
import {
  buildRequirementTreeIndex,
  type TaskfoldRequirementTreeIndex,
} from "./requirement-tree.ts";

export const PRIORITIES: readonly TaskfoldPriority[] = ["low", "normal", "high", "urgent"];
export const MAX_COMMENT_LENGTH = 2000;

export function boardName(
  board: Pick<TaskfoldBoardSummary | TaskfoldBoardMetadata, "id" | "name">,
): string {
  return board.name || board.id;
}

export function boardView(board: TaskfoldBoardMetadata): TaskfoldBoardViewSettings {
  return projectBoardViewSettings(board);
}

export function sortBoardCards(
  cards: readonly TaskfoldCard[],
  view: TaskfoldBoardView,
): TaskfoldCard[] {
  const multiplier = view.sortDirection === "asc" ? 1 : -1;
  const priorityRank = new Map<TaskfoldPriority, number>([
    ["urgent", 0],
    ["high", 1],
    ["normal", 2],
    ["low", 3],
  ]);
  return [...cards].toSorted((left, right) => {
    if (view.sortBy === "manual") {
      return left.position - right.position || left.createdAt - right.createdAt;
    }
    if (view.sortBy === "priority") {
      return (
        multiplier * ((priorityRank.get(left.priority) ?? 99) - (priorityRank.get(right.priority) ?? 99)) ||
        left.createdAt - right.createdAt
      );
    }
    const leftValue = view.sortBy === "createdAt" ? left.createdAt : left.updatedAt;
    const rightValue = view.sortBy === "createdAt" ? right.createdAt : right.updatedAt;
    return multiplier * (leftValue - rightValue) || left.title.localeCompare(right.title);
  });
}

export function boardId(card: TaskfoldCard): string {
  return card.metadata?.automation?.boardId ?? "default";
}

export function isArchivedCard(card: TaskfoldCard): boolean {
  return Boolean(card.metadata?.archivedAt);
}

type CardTreeGuard = {
  card: TaskfoldCard;
  id: string;
  archived: boolean;
  kind: TaskfoldCard["kind"];
  parentId: string | undefined;
  containsCount: number;
};

export type VisibleRequirementTree = {
  visible: readonly TaskfoldCard[];
  tree: TaskfoldRequirementTreeIndex;
};

type CachedVisibleRequirementTree = {
  length: number;
  guards: CardTreeGuard[];
  result: VisibleRequirementTree;
};

const visibleRequirementTreeCache = new WeakMap<
  readonly TaskfoldCard[],
  CachedVisibleRequirementTree
>();

function readCardTreeShape(card: TaskfoldCard): {
  parentId: string | undefined;
  containsCount: number;
} {
  let parentId: string | undefined;
  let containsCount = 0;
  const links = card.metadata?.links;
  if (links) {
    for (const link of links) {
      if (!link.targetCardId) {
        continue;
      }
      if (parentId === undefined && link.type === "contained_by") {
        parentId = link.targetCardId;
      } else if (link.type === "contains") {
        containsCount += 1;
      }
    }
  }
  return { parentId, containsCount };
}

function cardMatchesTreeGuard(card: TaskfoldCard, guard: CardTreeGuard): boolean {
  if (
    guard.card !== card ||
    guard.id !== card.id ||
    guard.archived !== isArchivedCard(card) ||
    guard.kind !== card.kind
  ) {
    return false;
  }
  const { parentId, containsCount } = readCardTreeShape(card);
  return parentId === guard.parentId && containsCount === guard.containsCount;
}

/**
 * 缓存未归档卡片集合及需求树索引：按 `cards` 引用 + 结构守卫（长度、每卡引用/id/归档态/kind/父链接与 contains 计数）
 * 校验，无结构变化时跳过过滤与重建索引，单测原地修改也能立即失效重建。
 */
export function visibleRequirementTree(cards: readonly TaskfoldCard[]): VisibleRequirementTree {
  const cached = visibleRequirementTreeCache.get(cards);
  if (cached && cached.length === cards.length) {
    let valid = true;
    for (let i = 0; i < cards.length; i += 1) {
      if (!cardMatchesTreeGuard(cards[i]!, cached.guards[i]!)) {
        valid = false;
        break;
      }
    }
    if (valid) {
      return cached.result;
    }
  }
  const visible: TaskfoldCard[] = [];
  const guards: CardTreeGuard[] = [];
  for (const card of cards) {
    const archived = isArchivedCard(card);
    if (!archived) {
      visible.push(card);
    }
    const { parentId, containsCount } = readCardTreeShape(card);
    guards.push({
      card,
      id: card.id,
      archived,
      kind: card.kind,
      parentId,
      containsCount,
    });
  }
  const result: VisibleRequirementTree = {
    visible,
    tree: buildRequirementTreeIndex(visible),
  };
  visibleRequirementTreeCache.set(cards, {
    length: cards.length,
    guards,
    result,
  });
  return result;
}

/** 状态的 `color` 会写进内联样式：只收 #hex 与 CSS 命名色（与后端校验一致）。 */
export function isSafeCssColor(value: string): boolean {
  return /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20})$/.test(value);
}

/** 卡片上的标记：阻塞、已派发、定时未到、待评审。它们不是状态，所以不会出现在列标题里，只能在卡上看到。 */
export function renderCardMark(card: TaskfoldCard, mark: TaskfoldCardMark, locale?: string) {
  if (mark === "blocked") {
    const reason = card.metadata?.blocked?.reason;
    return html`<span class="taskfold-project__mark tf-mark-blocked" title=${reason ?? t("taskfoldProject.mark.blocked")}>${t("taskfoldProject.mark.blocked")}</span>`;
  }
  if (mark === "scheduled") {
    const at = card.metadata?.automation?.scheduledAt;
    const time = at ? new Date(at).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }) : "";
    return html`<span class="taskfold-project__mark tf-mark-scheduled" title=${time}>${t("taskfoldProject.mark.scheduled", { time })}</span>`;
  }
  if (mark === "review") {
    return html`<span class="taskfold-project__mark tf-mark-review" title=${t("taskfoldProject.mark.reviewHelp")}>${t("taskfoldProject.mark.review")}</span>`;
  }
  return html`<span class="taskfold-project__mark tf-mark-ready" title=${t("taskfoldProject.mark.readyHelp")}>${t("taskfoldProject.mark.ready")}</span>`;
}

export function hasActiveCardExecution(card: TaskfoldCard): boolean {
  return (
    card.execution?.status === "running" ||
    Boolean(card.metadata?.attempts?.some((attempt) => attempt.status === "running"))
  );
}

export function inspectionForCard(
  state: TaskfoldProjectUiState,
  cardId: string,
): TaskfoldCardExecutionInspection | null {
  return state.executionInspectionCardId === cardId ? state.executionInspection : null;
}

export function executionValue(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function taskfoldNativeChatHref(sessionKey: string, pathname?: string): string {
  let currentPath = "/";
  if (typeof window !== "undefined") {
    currentPath = window.location.pathname;
    try {
      if (window.parent !== window) {
        currentPath = window.parent.location.pathname || currentPath;
      }
    } catch {
      // Cross-origin embeds keep their own route as the safe fallback.
    }
  }
  const path = pathname ?? currentPath;
  const pluginIndex = path.indexOf("/plugin");
  const basePath = pluginIndex >= 0 ? path.slice(0, pluginIndex) : "";
  return `${basePath || ""}/chat?session=${encodeURIComponent(sessionKey)}`;
}

export function milestoneLabel(milestone: TaskfoldMilestone): string {
  const key =
    milestone.state === "active"
      ? "taskfoldProject.active"
      : milestone.state === "completed"
        ? "taskfoldProject.completed"
        : "taskfoldProject.archived";
  return t(key);
}

export function projectCardCount(project: TaskfoldBoardSummary): number {
  return project.active;
}

export function readFormElement(form: HTMLFormElement): Record<string, string> {
  return Object.fromEntries(
    [...new FormData(form).entries()].map(([key, value]) => [key, String(value)]),
  );
}

export function readForm(event: SubmitEvent): Record<string, string> {
  return readFormElement(event.currentTarget as HTMLFormElement);
}

type UploadAwareEditor = HTMLElement & {
  uploading?: boolean;
  waitForUploads?: () => Promise<void>;
};

export function submitAfterPendingUploads(
  event: SubmitEvent,
  onReady: (form: HTMLFormElement) => void,
): void {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  if (form.dataset.tfSubmitting === "true") {
    return;
  }
  const pending = [...form.querySelectorAll<UploadAwareEditor>("taskfold-markdown-editor")].filter(
    (editor) => editor.uploading && typeof editor.waitForUploads === "function",
  );
  if (pending.length === 0) {
    onReady(form);
    return;
  }
  form.dataset.tfSubmitting = "true";
  void Promise.all(pending.map((editor) => editor.waitForUploads!()))
    .finally(() => {
      delete form.dataset.tfSubmitting;
    })
    .then(() => {
      if (form.isConnected) {
        onReady(form);
      }
    });
}

export function setProjectCreateMode(event: Event): void {
  const input = event.currentTarget as HTMLInputElement;
  const form = input.form;
  if (!form) {
    return;
  }
  const existing = input.value === "existing";
  const workspaceField = form.elements.namedItem("workspacePath");
  const workspaceInput =
    workspaceField instanceof HTMLInputElement ? workspaceField : undefined;
  workspaceInput?.toggleAttribute("required", existing);
  form.querySelector<HTMLElement>("[data-project-workspace]")?.toggleAttribute("hidden", !existing);
}

export function reorderVisibleItemIds<T extends { id: string }>(
  allItems: readonly T[],
  visibleItems: readonly T[],
  id: string,
  direction: -1 | 1,
): string[] | undefined {
  const visibleIndex = visibleItems.findIndex((item) => item.id === id);
  const target = visibleItems[visibleIndex + direction];
  if (visibleIndex < 0 || !target) {
    return undefined;
  }
  const ids = allItems.map((item) => item.id);
  const sourceIndex = ids.indexOf(id);
  const targetIndex = ids.indexOf(target.id);
  if (sourceIndex < 0 || targetIndex < 0) {
    return undefined;
  }
  [ids[sourceIndex], ids[targetIndex]] = [ids[targetIndex]!, ids[sourceIndex]!];
  return ids;
}

/** 项目的状态下拉；当前值不在状态集里（数据被手改过）时补一项，免得选择框悄悄换成别的值。 */
export function renderStatusOptions(selected: TaskfoldStatus, registry: TaskfoldStatusRegistry) {
  const options = registry.ids.includes(selected) ? registry.ids : [...registry.ids, selected];
  return options.map(
    (status) =>
      html`<option value=${status} ?selected=${status === selected}>${statusLabel(status, registry, t)}</option>`,
  );
}

export function renderPriorityOptions(selected: TaskfoldPriority) {
  return PRIORITIES.map(
    (priority) =>
      html`<option value=${priority} ?selected=${priority === selected}>${t(`taskfoldProject.priorityValue.${priority}`)}</option>`,
  );
}

export function renderOrderControls(params: {
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  return html`
    <div class="taskfold-project__order-actions">
      <button
        class="taskfold-project__icon-button taskfold-project__order-button"
        type="button"
        title=${t("taskfoldProject.moveUp")}
        aria-label=${t("taskfoldProject.moveUp")}
        ?disabled=${!params.canMoveUp}
        @click=${params.onMoveUp}
      >&#8593;</button>
      <button
        class="taskfold-project__icon-button taskfold-project__order-button"
        type="button"
        title=${t("taskfoldProject.moveDown")}
        aria-label=${t("taskfoldProject.moveDown")}
        ?disabled=${!params.canMoveDown}
        @click=${params.onMoveDown}
      >&#8595;</button>
    </div>
  `;
}

export function isSafeHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function formatDetailTime(at: number | undefined, locale: TaskfoldLocale): string {
  if (!at || !Number.isFinite(at) || at <= 0) {
    return "";
  }
  return new Date(at).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
}

export function shortConversationId(conversationId: string): string {
  return conversationId.length > 12 ? conversationId.slice(0, 8) : conversationId;
}

export function formatSessionTimestamp(createdAt: number, locale: TaskfoldLocale): string {
  if (!Number.isFinite(createdAt) || createdAt <= 0) {
    return "";
  }
  return new Date(createdAt).toLocaleString(locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
}
