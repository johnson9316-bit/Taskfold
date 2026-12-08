import { html, nothing } from "lit";
import { ref } from "lit/directives/ref.js";
import { activeTaskfoldBoardView } from "@taskfold/core/board-view.js";
import {
  analyzeCardFrontier,
  computeTaskfoldFrontier,
  isScratchFeatureMilestoneId,
  parseScratchFeatureMilestoneId,
  recommendedScratchSkillForFeature,
  type CardFrontierStatus,
} from "@taskfold/core/board-frontier.js";
import { cardPhase } from "@taskfold/core/card-phase.js";
import { hasOpenQuestions } from "@taskfold/core/card-questions.js";
import type {
  TaskfoldBoardGroupBy,
  TaskfoldBoardSortBy,
  TaskfoldBoardView,
  TaskfoldBoardViewLayout,
  TaskfoldBoardViewSettings,
  TaskfoldCard,
  TaskfoldMilestone,
  TaskfoldStatus,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { t } from "../../i18n/index.ts";
import { fitToViewport } from "../../lib/fit-viewport.ts";
import { markdownSummaryText } from "../../lib/markdown.ts";
import {
  boardStatusColumns,
  cardMark,
  checkedStatusFor,
  displayStatusId,
  isCompletedCard,
  isFinishedCard,
  statusLabel,
  statusRegistryOf,
} from "../../lib/statuses.ts";
import { styleProperties } from "../../lib/style-properties.ts";
import { patchBoardViewEntry, switchBoardView } from "./board-views.ts";
import { deliveryStateLabel } from "./card-detail-sections.ts";
import { renderQuestionBadge, renderQuestionFilter } from "./card-questions-section.ts";
import { renderDeliveryCheckBadge } from "./delivery-check-view.ts";
import {
  boardView,
  isArchivedCard,
  isSafeCssColor,
  milestoneLabel,
  renderCardMark,
  renderOrderControls,
  reorderVisibleItemIds,
  sortBoardCards,
  visibleRequirementTree,
} from "./project-view-helpers.ts";
import type { TaskfoldProjectViewController } from "./project-view-types.ts";
import {
  buildRequirementTreeIndex,
  cardRequirementParentId,
  flattenRequirementRows,
  isRequirementCard,
  requirementProgress,
  type TaskfoldRequirementTreeIndex,
} from "./requirement-tree.ts";

const BOARD_LAYOUTS: readonly TaskfoldBoardViewLayout[] = ["board", "list"];
const BOARD_GROUPS: readonly TaskfoldBoardGroupBy[] = ["status", "milestone", "requirement", "assignee"];
const BOARD_SORTS: readonly TaskfoldBoardSortBy[] = ["manual", "priority", "createdAt", "updatedAt"];

type TaskfoldBoardColumn = {
  id: string;
  title: string;
  subtitle?: string;
  cards: TaskfoldCard[];
  /** 列头徽标的数字；缺省用渲染的行数（需求分组给的是整个子树的大小，不随折叠变化）。 */
  count?: number;
  /**
   * 需求分组下的列内树：卡片 id → 缩进层号 / 子项数 / 是否折叠（需求/24 §四 P2）。
   * 其他分组不传，列内与以前一样平铺。
   */
  tree?: ReadonlyMap<string, { depth: number; childCount: number; collapsed: boolean }>;
  milestone?: TaskfoldMilestone;
  progress?: { done: number; total: number };
  requirement?: TaskfoldCard;
  manualOrder?: { milestoneId?: string; cards: TaskfoldCard[] };
  /** 状态列的强调色（项目自定义状态的 `color`）。 */
  accent?: string;
  onDrop: (cardId: string) => void;
  onCreate: () => void;
  /** 需求列菜单里的「新建子需求」（需求/24 §四 P2）。 */
  onCreateChildRequirement?: () => void;
  /** 需求列菜单里的「聚焦此需求」（需求/24 §四 P4）。 */
  onFocusRequirement?: () => void;
  /** `.scratch/` 虚拟特性列头的文档预览与情景技能快捷动作。 */
  scratchFeatureDoc?: { id: string; label: string };
  scratchFeatureSkill?: string;
  /** 列底就地新建时附带的字段（状态 / 里程碑 / 需求 / 负责人）。 */
  quickCreate: Record<string, string>;
};

const LABEL_COLOR_COUNT = 6;
const MAX_VISIBLE_LABELS = 3;

/** 标签没有颜色存储：用文本哈希得到稳定的色号，同一标签在任何卡片上颜色一致。 */
export function labelColorIndex(label: string): number {
  let hash = 0;
  for (const char of label) {
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  }
  return hash % LABEL_COLOR_COUNT;
}

function renderCardLabels(labels: readonly string[]) {
  if (labels.length === 0) {
    return nothing;
  }
  const hidden = labels.length - MAX_VISIBLE_LABELS;
  return html`
    <span class="taskfold-project__card-labels">
      ${labels.slice(0, MAX_VISIBLE_LABELS).map(
        (label) =>
          html`<span class="taskfold-project__label tf-label-${labelColorIndex(label)}" title=${label}>${label}</span>`,
      )}
      ${hidden > 0
        ? html`<span class="taskfold-project__label tf-label-more" title=${labels.slice(MAX_VISIBLE_LABELS).join(", ")}>+${hidden}</span>`
        : nothing}
    </span>
  `;
}

/**
 * 当前渲染范围里的顶层需求（会变成看板列）：本身没有父需求，或者父需求还在项目里、只是被聚焦
 * 滤出了本次渲染（需求/24 §四 P4：聚焦到子需求时它就是范围里的顶层）。父需求已归档 / 已不在项目
 * 里的情况不算顶层——那属于既有边界（归档需求下子项不可见，需求/24 §六 R4），留给 card-70 决定。
 */
function isRequirementScopeRoot(
  card: TaskfoldCard,
  tree: TaskfoldRequirementTreeIndex,
  renderedIds: ReadonlySet<string>,
): boolean {
  if (!isRequirementCard(card)) {
    return false;
  }
  const parentId = cardRequirementParentId(card);
  return !parentId || (tree.cardsById.has(parentId) && !renderedIds.has(parentId));
}

/** 折叠 / 展开一张需求卡（会话级状态，看板列内树与列表树共用）。 */
function toggleRequirementCollapsed(controller: TaskfoldProjectViewController, cardId: string) {
  const { collapsedCardIds } = controller.state;
  if (collapsedCardIds.has(cardId)) {
    collapsedCardIds.delete(cardId);
  } else {
    collapsedCardIds.add(cardId);
  }
  controller.requestUpdate();
}

/**
 * 会话级聚焦（需求/24 §四 P4）真正生效的目标：目标卡被删 / 归档 / 根本不是需求卡时返回
 * `undefined`，退回不聚焦——宁可按完整板渲染，也不要甩给用户一块空板。
 */
export function resolveRequirementFocus(
  focusId: string | null,
  tree: TaskfoldRequirementTreeIndex,
): string | undefined {
  if (!focusId) {
    return undefined;
  }
  const card = tree.cardsById.get(focusId);
  return card && isRequirementCard(card) ? card.id : undefined;
}

/** 只留下聚焦需求的子树（它自己 + 全部后代）；没聚焦时原样返回。 */
export function applyRequirementFocus(
  cards: readonly TaskfoldCard[],
  tree: TaskfoldRequirementTreeIndex,
  focusId: string | undefined,
): TaskfoldCard[] {
  if (!focusId) {
    return [...cards];
  }
  const keep = new Set<string>([focusId, ...tree.descendantsOf(focusId).map((card) => card.id)]);
  return cards.filter((card) => keep.has(card.id));
}

/**
 * 聚焦条：祖先链（可点着往上退层）+ 当前需求 + x/y + 退出。会话级聚焦（P4）旁边还给一个
 * 「保存为视图」，把它固化成一个命名视图（P5 的过渡）。
 */
function renderRequirementFocusBar(
  controller: TaskfoldProjectViewController,
  tree: TaskfoldRequirementTreeIndex,
  focusId: string,
  source: "session" | "view",
) {
  const project = controller.state.project;
  const focusCard = tree.cardsById.get(focusId);
  if (!project || !focusCard) {
    return nothing;
  }
  const registry = statusRegistryOf(project);
  const progress = requirementProgress(tree, focusId, registry);
  return html`
    <div class="taskfold-project__focus-bar" role="status">
      <span class="taskfold-project__focus-label">${t("taskfoldProject.focusedRequirement")}</span>
      ${tree.ancestorsOf(focusId).map(
        (ancestor) => html`
          <span class="taskfold-project__breadcrumb-entry">
            <button
              type="button"
              title=${ancestor.title}
              @click=${() => controller.focusRequirement(ancestor.id)}
            >${ancestor.title}</button>
            <span class="taskfold-project__breadcrumb-separator" aria-hidden="true">/</span>
          </span>
        `,
      )}
      <strong>${focusCard.title}</strong>
      ${progress.total > 0
        ? html`<small class="taskfold-project__progress">${t("taskfoldProject.requirementProgress", {
            done: String(progress.done),
            total: String(progress.total),
          })}</small>`
        : nothing}
      ${source === "session"
        ? html`
            <button
              class="tf-btn"
              type="button"
              @click=${() =>
                controller.openModal({ kind: "board-view", requirementId: focusId })}
            >${t("taskfoldProject.saveFocusAsView")}</button>
          `
        : nothing}
      <button class="tf-btn" type="button" @click=${() => controller.clearRequirementFocus()}>
        ${t("taskfoldProject.exitFocus")}
      </button>
    </div>
  `;
}

/** 视图切换器（需求/24 §四 P5，TAPD 式多命名视图）：选择、新建、设置（改名 / 过滤 / 删除）。 */
function renderBoardViewSwitcher(
  controller: TaskfoldProjectViewController,
  settings: TaskfoldBoardViewSettings,
  view: TaskfoldBoardView,
) {
  return html`
    <div class="taskfold-project__view-switcher">
      <select
        aria-label=${t("taskfoldProject.view")}
        title=${t("taskfoldProject.view")}
        @change=${(event: Event) =>
          controller.updateBoardView(
            switchBoardView(settings, (event.currentTarget as HTMLSelectElement).value),
          )}
      >
        ${settings.views.map(
          (entry, index) => html`
            <option value=${entry.id} .selected=${entry.id === view.id}>
              ${entry.name?.trim() || t("taskfoldProject.viewDefault", { index: String(index + 1) })}
            </option>
          `,
        )}
      </select>
      <button
        class="tf-btn taskfold-project__view-icon-btn"
        type="button"
        aria-label=${t("taskfoldProject.newView")}
        title=${t("taskfoldProject.newView")}
        @click=${() => controller.openModal({ kind: "board-view" })}
      >
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path d="M8 3v10M3 8h10"></path>
        </svg>
      </button>
      <button
        class="tf-btn taskfold-project__view-icon-btn"
        type="button"
        aria-label=${t("taskfoldProject.viewSettings")}
        title=${t("taskfoldProject.viewSettings")}
        @click=${() => controller.openModal({ kind: "board-view", viewId: view.id })}
      >
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <circle cx="8" cy="8" r="2.2"></circle>
          <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M12.4 3.6l-1.05 1.05M4.65 11.35 3.6 12.4"></path>
        </svg>
      </button>
    </div>
  `;
}

function renderFrontierFilter(controller: TaskfoldProjectViewController, frontierCount: number) {
  const active = controller.state.frontierFilter;
  if (frontierCount === 0 && !active) {
    return nothing;
  }
  return html`
    <button
      class="tf-btn ${active ? "tf-is-active" : ""}"
      type="button"
      data-taskfold-action="toggle-frontier-filter"
      aria-pressed=${active ? "true" : "false"}
      @click=${() => {
        controller.state.frontierFilter = !active;
        controller.requestUpdate();
      }}
    >
      ${t("taskfoldProject.frontierFilter")}${frontierCount > 0 ? ` (${frontierCount})` : ""}
    </button>
  `;
}

function renderCardFrontierBadges(frontierStatus: CardFrontierStatus | undefined) {
  if (!frontierStatus) return nothing;
  if (frontierStatus.eligible) {
    return html`<span class="tf-badge tf-is-frontier-badge">${t("taskfoldProject.frontierBadge")}</span>`;
  }
  if (frontierStatus.reason === "ready_for_human") {
    return html`<span class="tf-badge tf-is-human-badge">${t("taskfoldProject.humanBadge")}</span>`;
  }
  if (frontierStatus.blockerRefs.length > 0) {
    const first = frontierStatus.blockerRefs[0]!;
    const suffix = frontierStatus.blockerRefs.length > 1 ? ` +${frontierStatus.blockerRefs.length - 1}` : "";
    return html`<span class="tf-badge tf-is-blocked-badge" title=${frontierStatus.blockerRefs.join(", ")}>${t("taskfoldProject.blockedByBadge", { target: `${first}${suffix}` })}</span>`;
  }
  return nothing;
}

function assigneeInitial(agentId: string): string {
  const trimmed = agentId.trim();
  const match = /[A-Za-z0-9\p{L}]/u.exec(trimmed);
  return (match?.[0] ?? [...trimmed][0] ?? "?").toLocaleUpperCase();
}

function cardDeliveryTooltip(card: TaskfoldCard): string | undefined {
  if (!card.delivery) {
    return undefined;
  }
  const parts: string[] = [];
  if (card.delivery.implementationState) {
    parts.push(
      `${t("taskfoldProject.deliveryImplementation")}: ${deliveryStateLabel(
        "implementation",
        card.delivery.implementationState,
      )}`,
    );
  }
  if (card.delivery.verificationState) {
    parts.push(
      `${t("taskfoldProject.deliveryVerification")}: ${deliveryStateLabel(
        "verification",
        card.delivery.verificationState,
      )}`,
    );
  }
  if (card.delivery.releaseState) {
    parts.push(
      `${t("taskfoldProject.deliveryRelease")}: ${deliveryStateLabel(
        "release",
        card.delivery.releaseState,
      )}`,
    );
  }
  if (card.delivery.deliverySummary?.trim()) {
    parts.push(card.delivery.deliverySummary.trim());
  }
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function renderCard(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  options: {
    manualOrder?: { milestoneId?: string; cards: TaskfoldCard[] };
    /** 需求分组下的列内树位置（缩进层号、子项数、折叠态）；其他分组不传。 */
    tree?: { depth: number; childCount: number; collapsed: boolean };
    frontierStatus?: CardFrontierStatus;
    showStatus?: boolean;
  } = {},
) {
  const { state } = controller;
  const project = state.project;
  if (!project) {
    return nothing;
  }
  const archived = isArchivedCard(card);
  const isProjectArchived = Boolean(project.board.archivedAt);
  const registry = statusRegistryOf(project);
  const finished = isFinishedCard(card, registry);
  const completed = isCompletedCard(card, registry);
  const requirement = isRequirementCard(card);
  const mark = cardMark(card, registry);
  const orderedCards = options.manualOrder?.cards ?? [];
  const cardIndex = orderedCards.findIndex((candidate) => candidate.id === card.id);
  const previousCard = orderedCards[cardIndex - 1];
  const nextCard = orderedCards[cardIndex + 1];
  const statusId = displayStatusId(card, registry);
  const statusDef = registry.get(statusId);
  const statusText = statusLabel(statusId, registry, t);
  const statusColor =
    statusDef?.color && isSafeCssColor(statusDef.color) ? statusDef.color : undefined;
  const statusCategory = statusDef?.category ?? "unstarted";
  const frontierBadge = renderCardFrontierBadges(options.frontierStatus);
  const questionBadge = renderQuestionBadge(card);
  const deliveryCheckBadge = renderDeliveryCheckBadge(controller, card, cardPhase(card, registry));
  const hasTopRow =
    Boolean(card.displayId) ||
    requirement ||
    Boolean(options.showStatus) ||
    Boolean(mark) ||
    frontierBadge !== nothing ||
    questionBadge !== nothing ||
    deliveryCheckBadge !== nothing ||
    archived;
  const notesSummary = card.notes ? markdownSummaryText(card.notes) : "";
  const notesTooltip =
    notesSummary.length > 160 ? `${notesSummary.slice(0, 159)}…` : notesSummary;
  const deliveryTooltip = cardDeliveryTooltip(card);
  const assignee = card.agentId?.trim();
  const priority = card.priority || "normal";
  return html`
    <article
      class="taskfold-project__card ${archived ? "tf-is-archived" : ""} ${requirement ? "tf-is-requirement" : ""} ${finished ? "tf-is-done" : ""} ${options.tree && options.tree.depth > 0 ? "tf-is-nested" : ""} ${state.draggedCardId === card.id ? "tf-is-dragging" : ""} ${options.manualOrder ? "tf-has-order" : ""} ${!hasTopRow ? "tf-no-top" : ""}"
      ${styleProperties({ "--tf-depth": options.tree ? options.tree.depth : undefined })}
      draggable=${!archived && !isProjectArchived}
      @dragstart=${(event: DragEvent) => {
        state.draggedCardId = card.id;
        event.dataTransfer?.setData("text/plain", card.id);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
        }
        controller.requestUpdate();
      }}
      @dragend=${() => {
        state.draggedCardId = null;
        state.dragOverColumnId = null;
        controller.requestUpdate();
      }}
      @dragover=${(event: DragEvent) => event.preventDefault()}
      @drop=${(event: DragEvent) => {
        // 手动排序（里程碑分组）在卡片上处理落点：落到某张卡前面。
        if (options.manualOrder) {
          event.preventDefault();
          event.stopPropagation();
          state.dragOverColumnId = null;
          const id = event.dataTransfer?.getData("text/plain") || state.draggedCardId;
          if (id && id !== card.id) {
            controller.moveCardMilestone(
              id,
              options.manualOrder.milestoneId,
              Math.max(0, card.position - 1),
            );
          }
          return;
        }
        // 需求分组：落到某张需求卡上 = 挂到它下面（只移这一张，不做整捆拖拽，需求/24 R3）。
        // 落在普通任务卡上不处理，冒泡到列（= 挂到该列顶层需求）。
        if (options.tree && isRequirementCard(card)) {
          event.preventDefault();
          event.stopPropagation();
          state.dragOverColumnId = null;
          const id = event.dataTransfer?.getData("text/plain") || state.draggedCardId;
          if (id && id !== card.id) {
            // 落进折叠起来的卡里会让卡片"消失"：落点先自动展开。
            state.collapsedCardIds.delete(card.id);
            controller.moveCardRequirement(id, card.id);
            controller.requestUpdate();
          }
        }
      }}
    >
      ${options.tree && options.tree.childCount > 0
        ? html`
            <button
              class="taskfold-project__card-collapse"
              type="button"
              aria-expanded=${!options.tree.collapsed}
              aria-label=${t(
                options.tree.collapsed ? "taskfoldProject.expand" : "taskfoldProject.collapse",
              )}
              title=${t(
                options.tree.collapsed ? "taskfoldProject.expand" : "taskfoldProject.collapse",
              )}
              @click=${() => toggleRequirementCollapsed(controller, card.id)}
            >${options.tree.collapsed ? "▸" : "▾"}</button>
          `
        : nothing}
      <button
        class="taskfold-project__card-main"
        type="button"
        title=${deliveryTooltip ?? nothing}
        @click=${() => controller.openModal({ kind: "card-detail", cardId: card.id })}
      >
        ${hasTopRow
          ? html`
              <div class="taskfold-project__card-top">
                ${card.displayId
                  ? html`<span class="taskfold-project__card-id-pill">${card.displayId}</span>`
                  : nothing}
                ${requirement
                  ? html`<span class="taskfold-project__card-kind">${t("taskfoldProject.requirementKind")}</span>`
                  : nothing}
                ${options.showStatus
                  ? html`
                      <span
                        class="taskfold-project__status-pill tf-status-cat-${statusCategory}"
                        ${styleProperties({ "--tf-status-color": statusColor })}
                      >
                        <span class="taskfold-project__status-dot" aria-hidden="true"></span>
                        <span>${statusText}</span>
                      </span>
                    `
                  : nothing}
                ${mark ? renderCardMark(card, mark, controller.locale) : nothing}
                ${frontierBadge}
                ${questionBadge}
                ${deliveryCheckBadge}
                ${archived
                  ? html`<span class="taskfold-project__card-archived">${t("taskfoldProject.archived")}</span>`
                  : nothing}
              </div>
            `
          : nothing}
        <div class="taskfold-project__card-body">
          <span class="taskfold-project__card-title">${card.title}</span>
          ${notesSummary
            ? html`<span class="taskfold-project__card-notes" title=${notesTooltip}>${notesSummary}</span>`
            : nothing}
          ${renderCardLabels(card.labels)}
        </div>
        <div class="taskfold-project__card-footer">
          ${assignee
            ? html`
                <span
                  class="taskfold-project__card-assignee"
                  title=${`${t("taskfoldProject.assignee")}: ${assignee}`}
                >
                  <span class="taskfold-project__assignee-avatar" aria-hidden="true">${assigneeInitial(assignee)}</span>
                  <span class="taskfold-project__assignee-name">${assignee}</span>
                </span>
              `
            : html`<span class="taskfold-project__card-assignee-spacer"></span>`}
          <span class="taskfold-project__priority-pill tf-priority-${priority}">
            <span class="taskfold-project__priority tf-priority-${priority}" aria-hidden="true"></span>
            <span>${t(`taskfoldProject.priorityValue.${priority}`)}</span>
          </span>
        </div>
      </button>
      <div class="taskfold-project__card-actions">
        ${options.manualOrder
          ? html`<div class="taskfold-project__card-order">
              ${renderOrderControls({
                canMoveUp: !archived && !isProjectArchived && Boolean(previousCard),
                canMoveDown: !archived && !isProjectArchived && Boolean(nextCard),
                onMoveUp: () =>
                  previousCard &&
                  controller.moveCardMilestone(
                    card.id,
                    options.manualOrder?.milestoneId,
                    Math.max(0, previousCard.position - 1),
                  ),
                onMoveDown: () =>
                  nextCard &&
                  controller.moveCardMilestone(
                    card.id,
                    options.manualOrder?.milestoneId,
                    nextCard.position + 1,
                  ),
              })}
            </div>`
          : nothing}
        <input
          class="taskfold-project__card-check"
          type="checkbox"
          aria-label=${t("taskfoldProject.markDone")}
          title=${t("taskfoldProject.markDone")}
          .checked=${completed}
          ?disabled=${archived || isProjectArchived || !controller.connected}
          @change=${(event: Event) =>
            controller.updateCardStatus(
              card.id,
              checkedStatusFor(registry, (event.currentTarget as HTMLInputElement).checked),
            )}
        />
      </div>
    </article>
  `;
}

/** 列底的就地新建：按钮点开后是一行输入框，Enter 创建、Esc 取消。 */
const ADD_MILESTONE_COLUMN = "__add-milestone";

/** 里程碑分组末尾的虚线列：点开是行内输入框，回车创建里程碑。 */
function renderAddMilestoneColumn(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const editing = state.quickAddColumnId === ADD_MILESTONE_COLUMN;
  const close = () => {
    state.quickAddColumnId = null;
    controller.requestUpdate();
  };
  return html`
    <section class="taskfold-project__add-column">
      ${editing
        ? html`
            <input
              class="taskfold-project__quick-input"
              type="text"
              placeholder=${t("taskfoldProject.addMilestonePlaceholder")}
              aria-label=${t("taskfoldProject.newMilestone")}
              @keydown=${(event: KeyboardEvent) => {
                if (event.isComposing) {
                  return;
                }
                if (event.key === "Escape") {
                  close();
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  const title = (event.currentTarget as HTMLInputElement).value.trim();
                  if (title) {
                    controller.saveMilestone({ title });
                  }
                  close();
                }
              }}
              @blur=${(event: FocusEvent) => {
                if (!(event.currentTarget as HTMLInputElement).value.trim()) {
                  close();
                }
              }}
            />
          `
        : html`
            <button
              class="taskfold-project__quick-add"
              type="button"
              ?disabled=${!controller.connected}
              @click=${(event: Event) => {
                const section = (event.currentTarget as HTMLElement).closest("section");
                state.quickAddColumnId = ADD_MILESTONE_COLUMN;
                controller.requestUpdate();
                setTimeout(() => section?.querySelector<HTMLInputElement>(".taskfold-project__quick-input")?.focus(), 0);
              }}
            >+ ${t("taskfoldProject.newMilestone")}</button>
          `}
    </section>
  `;
}

function renderQuickAdd(controller: TaskfoldProjectViewController, column: TaskfoldBoardColumn, disabled: boolean) {
  const { state } = controller;
  if (state.quickAddColumnId !== column.id) {
    return html`
      <button
        class="taskfold-project__quick-add"
        type="button"
        ?disabled=${disabled}
        @click=${(event: Event) => {
          const section = (event.currentTarget as HTMLElement).closest("section");
          state.quickAddColumnId = column.id;
          controller.requestUpdate();
          setTimeout(() => section?.querySelector<HTMLInputElement>(".taskfold-project__quick-input")?.focus(), 0);
        }}
      >+ ${t("taskfoldProject.newCard")}</button>
    `;
  }
  const close = () => {
    state.quickAddColumnId = null;
    controller.requestUpdate();
  };
  return html`
    <input
      class="taskfold-project__quick-input"
      type="text"
      placeholder=${t("taskfoldProject.quickAddPlaceholder")}
      aria-label=${t("taskfoldProject.cardTitle")}
      @keydown=${(event: KeyboardEvent) => {
        if (event.isComposing) {
          return;
        }
        if (event.key === "Escape") {
          close();
        } else if (event.key === "Enter") {
          event.preventDefault();
          const title = (event.currentTarget as HTMLInputElement).value.trim();
          if (title) {
            controller.createCard({ title, priority: "normal", ...column.quickCreate });
          }
          close();
        }
      }}
      @blur=${(event: FocusEvent) => {
        if (!(event.currentTarget as HTMLInputElement).value.trim()) {
          close();
        }
      }}
    />
  `;
}

function renderColumn(
  controller: TaskfoldProjectViewController,
  params: TaskfoldBoardColumn,
  frontierByCardId?: ReadonlyMap<string, CardFrontierStatus>,
  showCardStatus = false,
) {
  const { state } = controller;
  const projectArchived = Boolean(state.project?.board.archivedAt);
  const { milestone } = params;
  const milestones = state.project?.milestones ?? [];
  const moveMilestoneUp = milestone
    ? reorderVisibleItemIds(milestones, milestones, milestone.id, -1)
    : undefined;
  const moveMilestoneDown = milestone
    ? reorderVisibleItemIds(milestones, milestones, milestone.id, 1)
    : undefined;
  const menuOpen = state.columnMenuId === params.id;
  const closeMenu = () => {
    if (state.columnMenuId === params.id) {
      state.columnMenuId = null;
      controller.requestUpdate();
    }
  };
  const progressPercent =
    params.progress && params.progress.total > 0
      ? Math.round((params.progress.done / params.progress.total) * 100)
      : 0;
  return html`
    <section
      class="taskfold-project__column ${milestone ? `tf-is-${milestone.state}` : "tf-is-unassigned"} ${state.dragOverColumnId === params.id ? "tf-is-drag-over" : ""} ${params.accent ? "tf-has-accent" : ""}"
      ${styleProperties({
        "--tf-column-accent": params.accent && isSafeCssColor(params.accent) ? params.accent : undefined,
      })}
      @dragover=${(event: DragEvent) => {
        event.preventDefault();
        if (state.draggedCardId && state.dragOverColumnId !== params.id) {
          state.dragOverColumnId = params.id;
          controller.requestUpdate();
        }
      }}
      @dragleave=${(event: DragEvent) => {
        const target = event.relatedTarget as Node | null;
        if (state.dragOverColumnId === params.id && !(target && (event.currentTarget as HTMLElement).contains(target))) {
          state.dragOverColumnId = null;
          controller.requestUpdate();
        }
      }}
      @drop=${(event: DragEvent) => {
        event.preventDefault();
        state.dragOverColumnId = null;
        const id = event.dataTransfer?.getData("text/plain") || state.draggedCardId;
        if (id) {
          params.onDrop(id);
        }
      }}
    >
      <header class="taskfold-project__column-header" title=${params.subtitle ?? ""}>
        ${params.requirement
          ? html`
              <button
                class="taskfold-project__column-title-button"
                type="button"
                @click=${() =>
                  controller.openModal({ kind: "card-detail", cardId: params.requirement!.id })}
              >${params.title}</button>
            `
          : html`<h2>${params.title}</h2>`}
        <span class="taskfold-project__column-count">${params.count ?? params.cards.length}</span>
        ${params.progress && params.progress.total > 0
          ? html`
              <span
                class="taskfold-project__milestone-progress"
                ${styleProperties({ "--tf-progress": `${progressPercent}%` })}
                title=${t("taskfoldProject.milestoneProgress", {
                  done: String(params.progress.done),
                  total: String(params.progress.total),
                })}
              >
                <span class="taskfold-project__milestone-progress-bar" aria-hidden="true">
                  <span class="taskfold-project__milestone-progress-fill"></span>
                </span>
                <span class="taskfold-project__milestone-progress-text">${params.progress.done}/${params.progress.total}</span>
              </span>
            `
          : nothing}
        ${milestone && milestone.state !== "active" && params.subtitle
          ? html`<span class="taskfold-project__column-state">${params.subtitle}</span>`
          : nothing}
        ${params.scratchFeatureDoc
          ? html`
              <button
                class="tf-btn tf-btn--xs"
                type="button"
                data-taskfold-action="open-feature-doc"
                @click=${() => controller.openScratchFeatureDoc?.(params.scratchFeatureDoc!.id)}
              >${params.scratchFeatureDoc.label}</button>
            `
          : nothing}
        ${params.scratchFeatureSkill && milestone && controller.agentBridgeCapabilities
          ? html`
              <button
                class="tf-btn tf-btn--xs"
                type="button"
                data-taskfold-action="run-feature-skill"
                ?disabled=${controller.state.agentActionBusy || !controller.connected}
                @click=${() =>
                  controller.dispatchFeatureToAgent?.(
                    milestone.id,
                    params.scratchFeatureSkill!,
                    "current",
                  )}
              >${params.scratchFeatureSkill}</button>
            `
          : nothing}
        <div
          class="taskfold-project__column-menu ${menuOpen ? "is-open" : ""}"
          @focusout=${(event: FocusEvent) => {
            if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) {
              closeMenu();
            }
          }}
        >
          <button
            class="taskfold-project__icon-button"
            type="button"
            aria-haspopup="menu"
            aria-expanded=${menuOpen}
            aria-label=${t("taskfoldProject.more")}
            title=${t("taskfoldProject.more")}
            @click=${() => {
              state.columnMenuId = menuOpen ? null : params.id;
              controller.requestUpdate();
            }}
          >&#8942;</button>
          ${menuOpen
            ? html`
                <div class="taskfold-project__card-menu-list" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    ?disabled=${!controller.connected || projectArchived || (milestone && milestone.state !== "active")}
                    @click=${() => {
                      closeMenu();
                      params.onCreate();
                    }}
                  >${t("taskfoldProject.newCard")}</button>
                  ${params.onCreateChildRequirement
                    ? html`
                        <button
                          type="button"
                          role="menuitem"
                          ?disabled=${!controller.connected || projectArchived || (milestone && milestone.state !== "active")}
                          @click=${() => {
                            closeMenu();
                            params.onCreateChildRequirement?.();
                          }}
                        >${t("taskfoldProject.newSubRequirement")}</button>
                      `
                    : nothing}
                  ${params.onFocusRequirement
                    ? html`
                        <button
                          type="button"
                          role="menuitem"
                          @click=${() => {
                            closeMenu();
                            params.onFocusRequirement?.();
                          }}
                        >${t("taskfoldProject.focusRequirement")}</button>
                      `
                    : nothing}
                  ${milestone && !isScratchFeatureMilestoneId(milestone.id)
                    ? html`
                        <button
                          type="button"
                          role="menuitem"
                          ?disabled=${projectArchived || !moveMilestoneUp}
                          @click=${() => {
                            closeMenu();
                            if (moveMilestoneUp) {
                              controller.reorderMilestones(moveMilestoneUp);
                            }
                          }}
                        >${t("taskfoldProject.moveUp")}</button>
                        <button
                          type="button"
                          role="menuitem"
                          ?disabled=${projectArchived || !moveMilestoneDown}
                          @click=${() => {
                            closeMenu();
                            if (moveMilestoneDown) {
                              controller.reorderMilestones(moveMilestoneDown);
                            }
                          }}
                        >${t("taskfoldProject.moveDown")}</button>
                        <button
                          type="button"
                          role="menuitem"
                          @click=${() => {
                            closeMenu();
                            controller.openModal({ kind: "milestone", milestone });
                          }}
                        >${t("taskfoldProject.editMilestone")}</button>
                        ${milestone.state === "active"
                          ? html`
                              <button
                                type="button"
                                role="menuitem"
                                @click=${() => {
                                  closeMenu();
                                  controller.completeMilestone(milestone.id);
                                }}
                              >${t("taskfoldProject.completeMilestone")}</button>
                              <button
                                type="button"
                                role="menuitem"
                                @click=${() => {
                                  closeMenu();
                                  controller.archiveMilestone(milestone.id, true);
                                }}
                              >${t("taskfoldProject.archiveMilestone")}</button>
                            `
                          : html`
                              <button
                                type="button"
                                role="menuitem"
                                @click=${() => {
                                  closeMenu();
                                  controller.archiveMilestone(milestone.id, false);
                                }}
                              >${t("taskfoldProject.restoreMilestone")}</button>
                            `}
                      `
                    : nothing}
                </div>
              `
            : nothing}
        </div>
      </header>
      <div class="taskfold-project__card-list">
        ${params.cards.length
          ? params.cards.map((card) =>
              renderCard(controller, card, {
                manualOrder: params.manualOrder,
                tree: params.tree?.get(card.id),
                frontierStatus: frontierByCardId?.get(card.id),
                showStatus: showCardStatus,
              }),
            )
          : html`<p class="taskfold-project__empty-column">${t("taskfoldProject.emptyColumn")}</p>`}
        ${renderQuickAdd(
          controller,
          params,
          !controller.connected || projectArchived || Boolean(milestone && milestone.state !== "active"),
        )}
      </div>
    </section>
  `;
}

/**
 * 列表视图：与看板同一份卡片（同一个 `project.cards`），换成表格渲染；排序与看板控件共用。
 * 行按需求子树缩进嵌套（需求/24 §四 P3），折叠状态与看板列内树共用一份会话级状态。
 */
function renderCardList(
  controller: TaskfoldProjectViewController,
  cards: readonly TaskfoldCard[],
  sort: (cards: readonly TaskfoldCard[]) => TaskfoldCard[],
  frontierByCardId?: ReadonlyMap<string, CardFrontierStatus>,
) {
  const project = controller.state.project;
  if (!project) {
    return nothing;
  }
  const registry = statusRegistryOf(project);
  const milestones = new Map(project.milestones.map((milestone) => [milestone.id, milestone]));
  const tree = buildRequirementTreeIndex(cards);
  const renderedIds = new Set(cards.map((card) => card.id));
  // 顶层行 = 父需求不在本次渲染里的卡（含无父、以及被聚焦滤掉祖先的）；父需求悬空或已归档的
  // 也当顶层，列表视图不藏卡。
  const roots = cards.filter((card) => {
    const parentId = cardRequirementParentId(card);
    return !parentId || !renderedIds.has(parentId);
  });
  const rows = flattenRequirementRows({
    index: tree,
    roots,
    sort,
    collapsed: controller.state.collapsedCardIds,
  });
  return html`
    <section class="taskfold-project__list" aria-label=${t("taskfoldProject.list")}>
      ${rows.length === 0
        ? html`<p class="taskfold-project__empty-column">${t("taskfoldProject.emptyColumn")}</p>`
        : html`
            <table>
              <thead>
                <tr>
                  <th class="taskfold-project__list-check" scope="col">
                    <span class="taskfold-project__sr-only">${t("taskfoldProject.markDone")}</span>
                  </th>
                  <th scope="col">${t("taskfoldProject.cardNumber")}</th>
                  <th scope="col">${t("taskfoldProject.columnTitle")}</th>
                  <th scope="col">${t("taskfoldProject.status")}</th>
                  <th scope="col">${t("taskfoldProject.priority")}</th>
                  <th scope="col">${t("taskfoldProject.milestone")}</th>
                  <th scope="col">${t("taskfoldProject.assignee")}</th>
                  <th scope="col">${t("taskfoldProject.updatedAt")}</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((row) =>
                  renderCardListRow(controller, row.card, registry, milestones, {
                    depth: row.depth,
                    childCount: row.childCount,
                    collapsed: row.collapsed,
                  }, frontierByCardId?.get(row.card.id)),
                )}
              </tbody>
            </table>
          `}
    </section>
  `;
}

function renderCardListRow(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  registry: TaskfoldStatusRegistry,
  milestones: ReadonlyMap<string, TaskfoldMilestone>,
  tree: { depth: number; childCount: number; collapsed: boolean },
  frontierStatus?: CardFrontierStatus,
) {
  const archived = isArchivedCard(card);
  const isProjectArchived = Boolean(controller.state.project?.board.archivedAt);
  const finished = isFinishedCard(card, registry);
  const completed = isCompletedCard(card, registry);
  const mark = cardMark(card, registry);
  const milestone = card.milestoneId ? milestones.get(card.milestoneId) : undefined;
  return html`
    <tr class="taskfold-project__list-row ${finished ? "tf-is-done" : ""}">
      <td class="taskfold-project__list-check">
        <input
          class="taskfold-project__card-check"
          type="checkbox"
          aria-label=${t("taskfoldProject.markDone")}
          title=${t("taskfoldProject.markDone")}
          .checked=${completed}
          ?disabled=${archived || isProjectArchived || !controller.connected}
          @change=${(event: Event) =>
            controller.updateCardStatus(
              card.id,
              checkedStatusFor(registry, (event.currentTarget as HTMLInputElement).checked),
            )}
        />
      </td>
      <td class="taskfold-project__list-number">${card.displayId ?? "—"}</td>
      <td class="taskfold-project__list-title" ${styleProperties({ "--tf-depth": tree.depth })}>
        ${tree.childCount > 0
          ? html`
              <button
                class="taskfold-project__card-collapse"
                type="button"
                aria-expanded=${!tree.collapsed}
                aria-label=${t(tree.collapsed ? "taskfoldProject.expand" : "taskfoldProject.collapse")}
                title=${t(tree.collapsed ? "taskfoldProject.expand" : "taskfoldProject.collapse")}
                @click=${() => toggleRequirementCollapsed(controller, card.id)}
              >${tree.collapsed ? "▸" : "▾"}</button>
            `
          : nothing}
        <button
          type="button"
          @click=${() => controller.openModal({ kind: "card-detail", cardId: card.id })}
        >${card.title}</button>
        ${mark ? renderCardMark(card, mark, controller.locale) : nothing}
        ${renderCardFrontierBadges(frontierStatus)}
        ${renderQuestionBadge(card)}
        ${renderDeliveryCheckBadge(controller, card, cardPhase(card, registry))}
      </td>
      <td>${statusLabel(displayStatusId(card, registry), registry, t)}</td>
      <td class="taskfold-project__list-priority">
        <span class="taskfold-project__priority tf-priority-${card.priority}"></span>
        ${t(`taskfoldProject.priorityValue.${card.priority}`)}
      </td>
      <td>${milestone ? milestone.title : t("taskfoldProject.unassigned")}</td>
      <td>${card.agentId || "—"}</td>
      <td>${new Date(card.updatedAt).toLocaleString(controller.locale)}</td>
    </tr>
  `;
}

export function renderBoard(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const project = state.project;
  if (!project) {
    return nothing;
  }
  const settings = boardView(project.board);
  const view = activeTaskfoldBoardView(settings);
  // 列表视图缺省关：旧数据没有 layout 字段，缺省语义就是 "board"。
  const layout = view.layout ?? "board";
  // 需求树用完整可见集建：聚焦只影响渲染哪些卡，不影响祖先链 / 子项的解析。
  const { visible, tree } = visibleRequirementTree(project.cards);
  // 会话级聚焦（P4）优先于视图过滤（P5）：一个"即用即走"，一个是存下来的视图。
  const sessionFocusId = resolveRequirementFocus(state.focusRequirementId, tree);
  const focusId =
    sessionFocusId ?? resolveRequirementFocus(view.filter?.requirementId ?? null, tree);
  const focused = applyRequirementFocus(visible, tree, focusId);
  const statusRegistry = statusRegistryOf(project);
  const allById = new Map(project.cards.map((card) => [card.id, card]));
  const frontierByCardId = new Map(
    focused.map((card) => [card.id, analyzeCardFrontier(card, allById, statusRegistry)]),
  );
  const frontierCount = computeTaskfoldFrontier(focused, statusRegistry).length;
  const waitingCount = focused.filter(hasOpenQuestions).length;
  const cards = focused.filter((card) => {
    if (state.questionFilter && !hasOpenQuestions(card)) return false;
    if (state.frontierFilter && !frontierByCardId.get(card.id)?.eligible) return false;
    return true;
  });
  const columns: TaskfoldBoardColumn[] = [];
  const sorted = (items: readonly TaskfoldCard[]) => sortBoardCards(items, view);
  if (view.groupBy === "milestone") {
    const byMilestoneAll = new Map<string | undefined, TaskfoldCard[]>();
    for (const card of focused) {
      const current = byMilestoneAll.get(card.milestoneId) ?? [];
      current.push(card);
      byMilestoneAll.set(card.milestoneId, current);
    }
    const byMilestone = new Map<string | undefined, TaskfoldCard[]>();
    for (const card of cards) {
      const current = byMilestone.get(card.milestoneId) ?? [];
      current.push(card);
      byMilestone.set(card.milestoneId, current);
    }
    const manualOrder = view.sortBy === "manual";
    columns.push({
      id: "unassigned",
      title: t("taskfoldProject.unassigned"),
      subtitle: t("taskfoldProject.unassignedHelp"),
      cards: sorted(byMilestone.get(undefined) ?? []),
      ...(manualOrder
        ? { manualOrder: { cards: sorted(byMilestone.get(undefined) ?? []) } }
        : {}),
      onDrop: (id) => controller.moveCardMilestone(id),
      onCreate: () => controller.openModal({ kind: "card" }),
      quickCreate: {},
    });
    for (const milestone of project.milestones) {
      const columnCards = sorted(byMilestone.get(milestone.id) ?? []);
      const allMilestoneCards = byMilestoneAll.get(milestone.id) ?? [];
      const progress =
        allMilestoneCards.length > 0
          ? {
              done: allMilestoneCards.filter((card) => isCompletedCard(card, statusRegistry)).length,
              total: allMilestoneCards.length,
            }
          : undefined;
      const featureSlug = parseScratchFeatureMilestoneId(milestone.id);
      let scratchFeatureDoc: { id: string; label: string } | undefined;
      let scratchFeatureSkill: string | undefined;
      if (featureSlug) {
        const docs = controller.state.documents;
        const suffix = `/${featureSlug.toLowerCase()}`;
        const specDoc = docs.find((d) =>
          (d.target ?? "").replaceAll("\\", "/").toLowerCase().endsWith(`${suffix}/spec.md`),
        );
        const mapDoc = docs.find((d) =>
          (d.target ?? "").replaceAll("\\", "/").toLowerCase().endsWith(`${suffix}/map.md`),
        );
        const primaryDoc = specDoc ?? mapDoc;
        if (primaryDoc) {
          scratchFeatureDoc = {
            id: primaryDoc.id,
            label: specDoc ? t("taskfoldProject.openSpecDoc") : t("taskfoldProject.openMapDoc"),
          };
        }
        scratchFeatureSkill = recommendedScratchSkillForFeature(columnCards, docs, featureSlug);
      }
      columns.push({
        id: milestone.id,
        title: milestone.title,
        subtitle: milestoneLabel(milestone),
        cards: columnCards,
        milestone,
        ...(progress ? { progress } : {}),
        ...(scratchFeatureDoc ? { scratchFeatureDoc } : {}),
        ...(scratchFeatureSkill ? { scratchFeatureSkill } : {}),
        ...(manualOrder ? { manualOrder: { milestoneId: milestone.id, cards: columnCards } } : {}),
        onDrop: (id) => controller.moveCardMilestone(id, milestone.id),
        onCreate: () => controller.openModal({ kind: "card", milestoneId: milestone.id }),
        quickCreate: { milestoneId: milestone.id },
      });
    }
  } else if (view.groupBy === "requirement") {
    // 列 = 顶层需求；列内按子树缩进嵌套渲染（需求/24 §四 P2，R3 树形缩进）。
    const renderedIds = new Set(cards.map((card) => card.id));
    const requirements = cards.filter((card) => isRequirementScopeRoot(card, tree, renderedIds));
    // 未归属 = 没挂父需求的执行卡；挂在归档需求下的子项维持既有行为：不出现（需求/24 §六 R4）。
    const unassigned = cards.filter(
      (card) => !isRequirementCard(card) && !cardRequirementParentId(card),
    );
    columns.push({
      id: "unassigned",
      title: t("taskfoldProject.unassigned"),
      subtitle: t("taskfoldProject.unassignedRequirementHelp"),
      cards: sorted(unassigned),
      onDrop: (id) => controller.moveCardRequirement(id),
      onCreate: () => controller.openModal({ kind: "card" }),
      quickCreate: {},
    });
    for (const requirement of requirements) {
      const rows = flattenRequirementRows({
        index: tree,
        roots: tree.childrenOf(requirement.id),
        sort: sorted,
        collapsed: state.collapsedCardIds,
      });
      const progress = requirementProgress(tree, requirement.id, statusRegistry);
      columns.push({
        id: requirement.id,
        title: requirement.title,
        subtitle:
          progress.total > 0
            ? t("taskfoldProject.requirementProgress", {
                done: String(progress.done),
                total: String(progress.total),
              })
            : undefined,
        cards: rows.map((row) => row.card),
        // 徽标显示整个子树的大小（含折叠起来的），不随折叠变化；进度副标题再给 x/y。
        count: progress.total,
        tree: new Map(
          rows.map((row) => [
            row.card.id,
            { depth: row.depth, childCount: row.childCount, collapsed: row.collapsed },
          ]),
        ),
        requirement,
        onDrop: (id) => controller.moveCardRequirement(id, requirement.id),
        onCreate: () =>
          controller.openModal({
            kind: "card",
            requirementId: requirement.id,
            milestoneId: requirement.milestoneId,
          }),
        onCreateChildRequirement: () =>
          controller.openModal({
            kind: "card",
            cardKind: "requirement",
            requirementId: requirement.id,
            milestoneId: requirement.milestoneId,
          }),
        onFocusRequirement: () => controller.focusRequirement(requirement.id),
        quickCreate: {
          requirementId: requirement.id,
          ...(requirement.milestoneId ? { milestoneId: requirement.milestoneId } : {}),
        },
      });
    }
  } else if (view.groupBy === "assignee") {
    const byAgent = new Map<string, TaskfoldCard[]>();
    for (const card of cards) {
      const key = card.agentId ?? "";
      const current = byAgent.get(key) ?? [];
      current.push(card);
      byAgent.set(key, current);
    }
    const agents = [...byAgent.keys()].filter(Boolean).toSorted();
    for (const agentId of ["", ...agents]) {
      columns.push({
        id: agentId ? `agent:${agentId}` : "unassigned",
        title: agentId || t("taskfoldProject.unassigned"),
        cards: sorted(byAgent.get(agentId) ?? []),
        onDrop: (id) => controller.updateCardAgent(id, agentId),
        onCreate: () => controller.openModal({ kind: "card" }),
        quickCreate: agentId ? { agentId } : {},
      });
    }
  } else {
    const byStatus = new Map<TaskfoldStatus, TaskfoldCard[]>();
    for (const card of cards) {
      const status = displayStatusId(card, statusRegistry);
      const current = byStatus.get(status) ?? [];
      current.push(card);
      byStatus.set(status, current);
    }
    for (const column of boardStatusColumns(statusRegistry, cards)) {
      const status = column.id;
      columns.push({
        id: status,
        title: statusLabel(status, statusRegistry, t),
        subtitle: column.definition ? t(`taskfoldProject.statusCategory.${column.definition.category}`) : undefined,
        accent: column.definition?.color,
        cards: sorted(byStatus.get(status) ?? []),
        onDrop: (id) => controller.updateCardStatus(id, status),
        onCreate: () => controller.openModal({ kind: "card", status }),
        quickCreate: { status },
      });
    }
  }
  const hasActiveFilters =
    frontierCount > 0 || state.frontierFilter || waitingCount > 0 || state.questionFilter;
  const showCardStatus = view.groupBy !== "status";
  const showBoardActions = !project.board.archivedAt || controller.projectManagementEnabled;
  return html`
    <section class="taskfold-project__board">
      <div class="taskfold-project__board-controls">
        ${renderBoardViewSwitcher(controller, settings, view)}
        ${hasActiveFilters
          ? html`
              <div class="taskfold-project__filter-group">
                ${renderFrontierFilter(controller, frontierCount)}
                ${renderQuestionFilter(controller, waitingCount)}
              </div>
            `
          : nothing}
        <div class="taskfold-project__segmented" role="group" aria-label=${t("taskfoldProject.viewMode")}>
          ${BOARD_LAYOUTS.map(
            (mode) => html`
              <button
                type="button"
                class=${mode === layout ? "tf-is-active" : ""}
                aria-pressed=${mode === layout ? "true" : "false"}
                @click=${() =>
                  mode !== layout &&
                  controller.updateBoardView(patchBoardViewEntry(settings, view.id, { layout: mode }))}
              >${t(mode === "board" ? "taskfoldProject.board" : "taskfoldProject.list")}</button>
            `,
          )}
        </div>
        ${layout === "board"
          ? html`
              <div class="taskfold-project__segmented" role="group" aria-label=${t("taskfoldProject.groupBy")}>
                ${BOARD_GROUPS.map(
                  (groupBy) => html`
                    <button
                      type="button"
                      class=${groupBy === view.groupBy ? "tf-is-active" : ""}
                      aria-pressed=${groupBy === view.groupBy ? "true" : "false"}
                      @click=${() =>
                        groupBy !== view.groupBy &&
                        controller.updateBoardView(
                          patchBoardViewEntry(settings, view.id, {
                            groupBy,
                            // 手动排序只在里程碑分组下有意义（core 同样校验）：切走时换成优先级。
                            sortBy:
                              groupBy === "milestone"
                                ? view.sortBy
                                : view.sortBy === "manual"
                                  ? "priority"
                                  : view.sortBy,
                          }),
                        )}
                    >${t(`taskfoldProject.groupBy${groupBy[0].toUpperCase()}${groupBy.slice(1)}`)}</button>
                  `,
                )}
              </div>
            `
          : nothing}
        <div class="taskfold-project__sort-control">
          <select
            aria-label=${t("taskfoldProject.sortBy")}
            title=${t("taskfoldProject.sortBy")}
            @change=${(event: Event) =>
              controller.updateBoardView(
                patchBoardViewEntry(settings, view.id, {
                  sortBy: (event.currentTarget as HTMLSelectElement).value as TaskfoldBoardSortBy,
                }),
              )}
          >
            ${BOARD_SORTS.filter((sortBy) => view.groupBy === "milestone" || sortBy !== "manual").map(
              (sortBy) =>
                html`<option value=${sortBy} .selected=${sortBy === view.sortBy}>${t(`taskfoldProject.sortBy${sortBy[0].toUpperCase()}${sortBy.slice(1)}`)}</option>`,
            )}
          </select>
          <button
            class="tf-btn taskfold-project__sort-dir"
            type="button"
            data-sort-direction=${view.sortDirection}
            aria-label=${`${t("taskfoldProject.sortDirection")}: ${t(view.sortDirection === "asc" ? "taskfoldProject.sortDirectionAsc" : "taskfoldProject.sortDirectionDesc")}`}
            title=${t(view.sortDirection === "asc" ? "taskfoldProject.sortDirectionAsc" : "taskfoldProject.sortDirectionDesc")}
            @click=${() =>
              controller.updateBoardView(
                patchBoardViewEntry(settings, view.id, {
                  sortDirection: view.sortDirection === "asc" ? "desc" : "asc",
                }),
              )}
          >${view.sortDirection === "asc" ? "↑" : "↓"}</button>
        </div>
        ${showBoardActions
          ? html`
              <div class="taskfold-project__heading-actions">
                ${project.board.archivedAt
                  ? html`
                      <button class="tf-btn" type="button" @click=${() => controller.archiveProject(false)}>
                        ${t("taskfoldProject.restoreProject")}
                      </button>
                    `
                  : html`
                      ${controller.agentBridgeCapabilities
                        ? html`
                            <button
                              class="tf-btn"
                              type="button"
                              data-taskfold-action="agent-run-frontier"
                              ?disabled=${state.agentActionBusy || !controller.connected || frontierCount === 0}
                              @click=${() => controller.dispatchFrontierToAgent?.("current")}
                            >
                              ${t("taskfoldProject.agentBridge.runNextFrontier")}
                            </button>
                          `
                        : nothing}
                      ${layout === "board" && view.groupBy === "milestone"
                        ? html`
                            <button
                              class="tf-btn"
                              type="button"
                              ?disabled=${!controller.connected}
                              @click=${() => controller.openModal({ kind: "milestone" })}
                            >
                              ${t("taskfoldProject.newMilestone")}
                            </button>
                          `
                        : nothing}
                      ${view.groupBy === "requirement"
                        ? html`
                            <button
                              class="tf-btn"
                              type="button"
                              ?disabled=${!controller.connected}
                              @click=${() =>
                                controller.openModal({ kind: "card", cardKind: "requirement" })}
                            >
                              ${t("taskfoldProject.newRequirement")}
                            </button>
                          `
                        : nothing}
                      <button
                        class="tf-btn tf-btn--primary"
                        type="button"
                        ?disabled=${!controller.connected}
                        @click=${() => controller.openModal({ kind: "card" })}
                      >
                        ${t("taskfoldProject.newCard")}
                      </button>
                    `}
              </div>
            `
          : nothing}
      </div>
      ${project.board.archivedAt
        ? html`<div class="tf-callout">${t("taskfoldProject.projectArchived")}</div>`
        : nothing}
      ${focusId
        ? renderRequirementFocusBar(controller, tree, focusId, sessionFocusId ? "session" : "view")
        : nothing}
      ${layout === "list"
        ? renderCardList(controller, cards, sorted, frontierByCardId)
        : html`
            <div class="taskfold-project__kanban" aria-label=${t("taskfoldProject.board")} ${ref(fitToViewport)}>
              ${columns.map((column) => renderColumn(controller, column, frontierByCardId, showCardStatus))}
              ${view.groupBy === "milestone" && !project.board.archivedAt
                ? renderAddMilestoneColumn(controller)
                : nothing}
            </div>
          `}
    </section>
  `;
}
