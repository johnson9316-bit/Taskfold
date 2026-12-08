import { html, nothing } from "lit";
import { ref } from "lit/directives/ref.js";
import "../../styles/taskfold-card-detail.css";
import { activeTaskfoldBoardView } from "@taskfold/core/board-view.js";
import {
  analyzeCardFrontier,
  isScratchCard,
  recommendedScratchSkillForCard,
} from "@taskfold/core/board-frontier.js";
import { cardPhase } from "@taskfold/core/card-phase.js";
import { hasOpenQuestions, openQuestions } from "@taskfold/core/card-questions.js";
import type {
  TaskfoldCard,
  TaskfoldEvent,
  TaskfoldPriority,
  TaskfoldProjectView,
  TaskfoldStatus,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { t } from "../../i18n/index.ts";
import { buildCardTimeline, cardComments } from "../../lib/card-timeline.ts";
import { hydrateMarkdownImages, markdownSummaryText, renderTaskfoldMarkdown } from "../../lib/markdown.ts";
import {
  boardStatusColumns,
  cardMark,
  displayStatusId,
  statusLabel,
  statusRegistryOf,
} from "../../lib/statuses.ts";
import { applyRequirementFocus, labelColorIndex, resolveRequirementFocus } from "./board-view.ts";
import {
  renderAntigravitySessionsSection,
  renderCardLightbox,
  renderDeliverySection,
  renderEvidenceSection,
  renderExecutionSection,
  renderSourceReferenceSection,
} from "./card-detail-sections.ts";
import { renderApproveCompletion, renderQuestionsSection } from "./card-questions-section.ts";
import { deliveryCheckStateForCard, renderDeliveryCheckSection } from "./delivery-check-view.ts";
import { collectCardFlowEdges, type GraphRelation } from "./graph-model.ts";
import {
  MAX_COMMENT_LENGTH,
  boardId,
  boardName,
  boardView,
  formatDetailTime,
  hasActiveCardExecution,
  inspectionForCard,
  isArchivedCard,
  readForm,
  readFormElement,
  renderCardMark,
  renderPriorityOptions,
  renderStatusOptions,
  sortBoardCards,
  submitAfterPendingUploads,
  visibleRequirementTree,
} from "./project-view-helpers.ts";
import type {
  TaskfoldCardDraft,
  TaskfoldProjectUiState,
  TaskfoldProjectViewController,
} from "./project-view-types.ts";
import {
  buildRequirementTreeIndex,
  cardRequirementParentId,
  flattenRequirementRows,
  isRequirementCard,
  requirementProgress,
} from "./requirement-tree.ts";

type DetailMainTab = "overview" | "activity" | "execution";

const DETAIL_TAB_ORDER: readonly DetailMainTab[] = ["overview", "activity", "execution"];

type CardDetailLocalUiState = {
  cardId: string;
  activeTab: DetailMainTab;
  editingTitleCardId: string | null;
  titleDraft: string;
};

const detailUiStateMap = new WeakMap<TaskfoldProjectUiState, CardDetailLocalUiState>();

function pickDetailText(locale: string | undefined, zh: string, en: string): string {
  return locale?.toLowerCase().startsWith("zh") ? zh : en;
}

function readDetailLocalState(state: TaskfoldProjectUiState, cardId: string): CardDetailLocalUiState {
  const existing = detailUiStateMap.get(state);
  if (!existing) {
    const initial: CardDetailLocalUiState = {
      cardId,
      activeTab: "overview",
      editingTitleCardId: null,
      titleDraft: "",
    };
    detailUiStateMap.set(state, initial);
    return initial;
  }
  if (existing.cardId !== cardId) {
    existing.cardId = cardId;
    existing.activeTab = "overview";
    existing.editingTitleCardId = null;
    existing.titleDraft = "";
  }
  return existing;
}

function setDetailMainTab(
  controller: TaskfoldProjectViewController,
  cardId: string,
  tab: DetailMainTab,
) {
  const local = readDetailLocalState(controller.state, cardId);
  if (local.activeTab === tab) {
    return;
  }
  local.activeTab = tab;
  controller.requestUpdate();
}

/** 卡片详情内跳转到另一张卡，默认推入返回栈；上下张步进时传 `pushHistory: false` 避免栈无限堆叠。 */
function openDetailCard(
  controller: TaskfoldProjectViewController,
  cardId: string,
  options: { pushHistory?: boolean } = {},
) {
  const pushHistory = options.pushHistory ?? true;
  if (pushHistory && controller.navigateCardDetail) {
    controller.navigateCardDetail(cardId);
    return;
  }
  if (pushHistory) {
    const currentId =
      controller.state.modal?.kind === "card-detail" ? controller.state.modal.cardId : undefined;
    if (currentId && currentId !== cardId) {
      controller.state.cardDetailHistory = [...controller.state.cardDetailHistory, currentId];
    }
  }
  if (controller.state.cardMenuOpen) {
    controller.state.cardMenuOpen = false;
  }
  controller.openModal({ kind: "card-detail", cardId });
}

function navigateDetailBack(controller: TaskfoldProjectViewController) {
  if (controller.navigateCardDetailBack) {
    controller.navigateCardDetailBack();
    return;
  }
  const history = controller.state.cardDetailHistory;
  if (history.length === 0) {
    return;
  }
  const targetId = history[history.length - 1]!;
  controller.state.cardDetailHistory = history.slice(0, -1);
  controller.openModal({ kind: "card-detail", cardId: targetId });
}

export function closeDetailModal(controller: TaskfoldProjectViewController) {
  detailUiStateMap.delete(controller.state);
  if (controller.requestCloseModal) {
    controller.requestCloseModal();
    return;
  }
  controller.closeModal();
}

/** 计算当前看板/视图顺序下的可见活跃卡片序列，用于详情头部的上一张 / 下一张顺序步进。 */
function orderedDetailCards(controller: TaskfoldProjectViewController): TaskfoldCard[] {
  const { state } = controller;
  const project = state.project;
  if (!project) {
    return [];
  }
  const settings = boardView(project.board);
  const view = activeTaskfoldBoardView(settings);
  const { visible, tree } = visibleRequirementTree(project.cards);
  const sessionFocusId = resolveRequirementFocus(state.focusRequirementId, tree);
  const focusId =
    sessionFocusId ?? resolveRequirementFocus(view.filter?.requirementId ?? null, tree);
  const focused = applyRequirementFocus(visible, tree, focusId);
  const registry = statusRegistryOf(project);
  const allById = new Map(project.cards.map((candidate) => [candidate.id, candidate]));
  const cards = focused.filter((candidate) => {
    if (state.questionFilter && !hasOpenQuestions(candidate)) {
      return false;
    }
    if (state.frontierFilter && !analyzeCardFrontier(candidate, allById, registry).eligible) {
      return false;
    }
    return true;
  });
  if (cards.length === 0) {
    return [];
  }
  const sorted = (items: readonly TaskfoldCard[]) => sortBoardCards(items, view);
  const ordered: TaskfoldCard[] = [];
  const seen = new Set<string>();
  const pushAll = (items: readonly TaskfoldCard[]) => {
    for (const item of items) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        ordered.push(item);
      }
    }
  };

  if ((view.layout ?? "board") === "list") {
    const listTree = buildRequirementTreeIndex(cards);
    const renderedIds = new Set(cards.map((candidate) => candidate.id));
    const roots = cards.filter((candidate) => {
      const parentId = cardRequirementParentId(candidate);
      return !parentId || !renderedIds.has(parentId);
    });
    const rows = flattenRequirementRows({
      index: listTree,
      roots,
      sort: sorted,
      collapsed: state.collapsedCardIds,
    });
    pushAll(rows.map((row) => row.card));
  } else if (view.groupBy === "milestone") {
    const byMilestone = new Map<string | undefined, TaskfoldCard[]>();
    for (const candidate of cards) {
      const bucket = byMilestone.get(candidate.milestoneId) ?? [];
      bucket.push(candidate);
      byMilestone.set(candidate.milestoneId, bucket);
    }
    pushAll(sorted(byMilestone.get(undefined) ?? []));
    for (const milestone of project.milestones) {
      pushAll(sorted(byMilestone.get(milestone.id) ?? []));
    }
  } else if (view.groupBy === "requirement") {
    const renderedIds = new Set(cards.map((candidate) => candidate.id));
    const requirements = cards.filter((candidate) => {
      if (!isRequirementCard(candidate)) {
        return false;
      }
      const parentId = cardRequirementParentId(candidate);
      return !parentId || (tree.cardsById.has(parentId) && !renderedIds.has(parentId));
    });
    const unassigned = cards.filter(
      (candidate) => !isRequirementCard(candidate) && !cardRequirementParentId(candidate),
    );
    pushAll(sorted(unassigned));
    for (const requirement of requirements) {
      pushAll([requirement]);
      const rows = flattenRequirementRows({
        index: tree,
        roots: tree.childrenOf(requirement.id),
        sort: sorted,
        collapsed: state.collapsedCardIds,
      });
      pushAll(rows.map((row) => row.card));
    }
  } else if (view.groupBy === "assignee") {
    const byAgent = new Map<string, TaskfoldCard[]>();
    for (const candidate of cards) {
      const key = candidate.agentId ?? "";
      const bucket = byAgent.get(key) ?? [];
      bucket.push(candidate);
      byAgent.set(key, bucket);
    }
    const agents = [...byAgent.keys()].filter(Boolean).toSorted();
    for (const agentId of ["", ...agents]) {
      pushAll(sorted(byAgent.get(agentId) ?? []));
    }
  } else {
    const byStatus = new Map<TaskfoldStatus, TaskfoldCard[]>();
    for (const candidate of cards) {
      const status = displayStatusId(candidate, registry);
      const bucket = byStatus.get(status) ?? [];
      bucket.push(candidate);
      byStatus.set(status, bucket);
    }
    for (const column of boardStatusColumns(registry, cards)) {
      pushAll(sorted(byStatus.get(column.id) ?? []));
    }
  }

  pushAll(sorted(cards));
  return ordered;
}

function openCardImageLightbox(controller: TaskfoldProjectViewController, event: MouseEvent) {
  const target = event.target as Element | null;
  const img = target?.closest("img");
  if (!img || !(img instanceof HTMLImageElement)) {
    return;
  }
  const src = img.getAttribute("src") ?? "";
  if (!src || img.dataset.state === "error" || img.dataset.state === "blocked") {
    return;
  }
  const scope = img.closest(".taskfold-project__detail-panel") ?? img.closest(".taskfold-markdown") ?? img.parentElement;
  const allImages = scope
    ? [...scope.querySelectorAll<HTMLImageElement>(".taskfold-markdown img[src]")].filter(
        (candidate) => candidate.dataset.state !== "error" && candidate.dataset.state !== "blocked",
      )
    : [img];
  const items = allImages.map((candidate) => ({
    src: candidate.getAttribute("src") ?? "",
    alt: candidate.getAttribute("alt") ?? "",
  }));
  const index = Math.max(0, allImages.indexOf(img));
  controller.state.cardImagePreview = { items, index };
  controller.requestUpdate();
}

/**
 * 详情右栏的卡片标记与流转：阻塞、已派发、定时未到是卡片上的标记，不是状态。有"流转"能力的宿主
 * （OpenClaw）还能在这里标记 / 解除阻塞、把卡加入派发队列。
 */
function renderCardFlow(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const project = controller.state.project;
  if (!project) {
    return nothing;
  }
  const registry = statusRegistryOf(project);
  const phase = cardPhase(card, registry);
  const mark = cardMark(card, registry);
  const flow = controller.cardFlowEnabled;
  if (!mark && !flow) {
    return nothing;
  }
  const locked = isArchivedCard(card) || Boolean(project.board.archivedAt) || !controller.connected || controller.state.busy;
  const finished = registry.isTerminal(card.status);
  const canPromote = controller.executionEnabled && (phase === "todo" || phase === "triage");
  return html`
    <div class="taskfold-project__detail-field taskfold-project__flow">
      ${mark
        ? html`
            <span>${t("taskfoldProject.flow.title")}</span>
            ${renderCardMark(card, mark, controller.locale)}
            ${phase === "blocked" && card.metadata?.blocked?.reason
              ? html`<small>${card.metadata.blocked.reason}</small>`
              : nothing}
          `
        : nothing}
      ${flow && !locked
        ? html`
            <div class="taskfold-project__flow-actions">
              ${phase === "blocked"
                ? html`<button class="tf-btn" type="button" @click=${() => controller.unblockCard(card.id)}>${t("taskfoldProject.flow.unblock")}</button>`
                : nothing}
              ${canPromote
                ? html`<button class="tf-btn" type="button" title=${t("taskfoldProject.flow.promoteHelp")}
                    @click=${() => controller.promoteCard(card.id)}>${t("taskfoldProject.flow.promote")}</button>`
                : nothing}
              ${phase !== "blocked" && !finished && !controller.state.cardBlockFormOpen
                ? html`<button class="tf-btn" type="button" @click=${() => {
                    controller.state.cardBlockFormOpen = true;
                    controller.requestUpdate();
                  }}>${t("taskfoldProject.flow.block")}</button>`
                : nothing}
            </div>
            ${phase !== "blocked" && !finished && controller.state.cardBlockFormOpen
              ? html`
                  <form
                    class="taskfold-project__flow-block-form"
                    @submit=${(event: SubmitEvent) => {
                      event.preventDefault();
                      controller.blockCard(card.id, readForm(event).reason ?? "");
                    }}
                  >
                    <input name="reason" type="text" maxlength="400" placeholder=${t("taskfoldProject.flow.blockReason")}
                      aria-label=${t("taskfoldProject.flow.blockReason")} />
                    <div class="taskfold-project__inline-actions">
                      <button class="tf-btn" type="submit">${t("taskfoldProject.flow.blockConfirm")}</button>
                      <button class="tf-btn" type="button" @click=${() => {
                        controller.state.cardBlockFormOpen = false;
                        controller.requestUpdate();
                      }}>${t("taskfoldProject.common.cancel")}</button>
                    </div>
                  </form>
                `
              : nothing}
          `
        : nothing}
    </div>
  `;
}

function describeCardEvent(event: TaskfoldEvent, registry: TaskfoldStatusRegistry): string {
  if (event.kind === "moved" && event.toStatus) {
    return t("taskfoldProject.eventMoved", {
      from: event.fromStatus ? statusLabel(event.fromStatus, registry, t) : "—",
      to: statusLabel(event.toStatus, registry, t),
    });
  }
  const key = `taskfoldProject.event.${event.kind}`;
  const text = t(key);
  // i18n 找不到 key 时原样返回 key：没有文案的事件类型落到通用「更新」。
  return text === key ? t("taskfoldProject.event.other") : text;
}

function renderCardActivity(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  locked: boolean,
) {
  const { state } = controller;
  const tab = state.cardActivityTab;
  const comments = cardComments(card);
  const chronologicalComments = [...comments].reverse();
  const timeline = buildCardTimeline(card);
  const formatTime = (at: number) => new Date(at).toLocaleString(controller.locale);
  const draftLength = state.cardCommentDraft.trim().length;
  const overLimit = draftLength > MAX_COMMENT_LENGTH;
  const setTab = (next: TaskfoldProjectUiState["cardActivityTab"]) => {
    state.cardActivityTab = next;
    controller.requestUpdate();
  };
  return html`
    <section class="taskfold-project__detail-section taskfold-project__activity taskfold-detail-activity">
      <div class="taskfold-project__activity-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected=${tab === "comments"}
          class=${tab === "comments" ? "is-active" : ""}
          @click=${() => setTab("comments")}
        >${t("taskfoldProject.comments")} <small>${comments.length}</small></button>
        <button
          type="button"
          role="tab"
          aria-selected=${tab === "history"}
          class=${tab === "history" ? "is-active" : ""}
          @click=${() => setTab("history")}
        >${t("taskfoldProject.history")} <small>${timeline.length}</small></button>
      </div>
      ${tab === "comments"
        ? html`
            <div class="taskfold-detail-activity-feed">
              ${chronologicalComments.length
                ? html`<ul class="taskfold-project__timeline taskfold-detail-comment-list">
                    ${chronologicalComments.map(
                      (comment) => html`
                        <li>
                          <time>${formatTime(comment.createdAt)}</time>
                          <article
                            class="taskfold-markdown"
                            ${hydrateMarkdownImages(controller.cardImages.resolve)}
                            @click=${(event: MouseEvent) => openCardImageLightbox(controller, event)}
                          >${renderTaskfoldMarkdown(comment.body)}</article>
                        </li>
                      `,
                    )}
                  </ul>`
                : html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.noComments")}</p>`}
            </div>
            <div class="taskfold-detail-composer">
              <form
                class="taskfold-project__comment-form"
                ${ref((el) => {
                  if (el instanceof HTMLFormElement) {
                    if (!el.dataset.tfCardId) {
                      el.dataset.tfCardId = card.id;
                    } else if (el.dataset.tfCardId !== card.id) {
                      el.dataset.tfCardId = card.id;
                      if (!state.cardCommentDraft) {
                        el.reset();
                      }
                    }
                  }
                })}
                @submit=${(event: SubmitEvent) => {
                  submitAfterPendingUploads(event, (form) => {
                    if (locked) {
                      return;
                    }
                    const body = readFormElement(form).body ?? "";
                    const trimmed = body.trim();
                    if (trimmed && trimmed.length <= MAX_COMMENT_LENGTH && !state.busy) {
                      controller.addCardComment(card.id, body, () => {
                        state.cardCommentDraft = "";
                        form.reset();
                      });
                    }
                  });
                }}
              >
                <taskfold-markdown-editor
                  name="body"
                  ?disabled=${locked}
                  placeholder=${t("taskfoldProject.commentPlaceholder")}
                  .uploadImage=${(file: File) => controller.cardImages.upload(card.id, file)}
                  .resolveImage=${controller.cardImages.resolve}
                  @markdown-change=${(event: CustomEvent<string>) => {
                    state.cardCommentDraft = event.detail;
                    controller.requestUpdate();
                  }}
                ></taskfold-markdown-editor>
                <div class="taskfold-project__comment-footer">
                  ${draftLength > 0
                    ? html`<small class=${overLimit ? "tf-is-over-limit" : ""}>
                        ${overLimit
                          ? t("taskfoldProject.commentTooLong", {
                              count: String(draftLength),
                              max: String(MAX_COMMENT_LENGTH),
                            })
                          : t("taskfoldProject.commentLengthLimit", {
                              count: String(draftLength),
                              max: String(MAX_COMMENT_LENGTH),
                            })}
                      </small>`
                    : html`<span></span>`}
                  <button class="tf-btn tf-btn--primary" type="submit" ?disabled=${locked || overLimit}>
                    ${t("taskfoldProject.addComment")}
                  </button>
                </div>
              </form>
            </div>
          `
        : timeline.length
          ? html`<ul class="taskfold-project__timeline">
              ${timeline.map(
                (entry) => html`
                  <li>
                    <time>${formatTime(entry.at)}</time>
                    ${entry.type === "comment"
                      ? html`<span>${t("taskfoldProject.eventComment")}：${markdownSummaryText(entry.body) || t("taskfoldProject.commentImageSummary")}</span>`
                      : html`<span>${describeCardEvent(entry.event, statusRegistryOf(state.project))}</span>`}
                  </li>
                `,
              )}
            </ul>`
          : html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.noHistory")}</p>`}
    </section>
  `;
}

function renderCardLabelEditor(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  disabled: boolean,
  structuralLocked: boolean,
) {
  return html`
    <div class="taskfold-project__label-editor">
      ${card.labels.map(
        (label) => html`
          <span class="taskfold-project__label tf-label-${labelColorIndex(label)}" title=${label}>
            <span class="taskfold-project__label-text">${label}</span>
            <button
              type="button"
              class="taskfold-project__label-remove"
              aria-label=${t("taskfoldProject.common.delete")}
              ?disabled=${disabled}
              @click=${() =>
                controller.updateCardLabels(card.id, card.labels.filter((item) => item !== label))}
            >&times;</button>
          </span>
        `,
      )}
      <input
        placeholder=${t("taskfoldProject.addLabelPlaceholder")}
        aria-label=${t("taskfoldProject.labels")}
        ?disabled=${structuralLocked}
        aria-busy=${controller.state.busy ? "true" : nothing}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key !== "Enter" || event.isComposing) {
            return;
          }
          event.preventDefault();
          if (structuralLocked || controller.state.busy) {
            return;
          }
          const input = event.currentTarget as HTMLInputElement;
          const value = input.value.trim();
          if (value && !card.labels.includes(value)) {
            controller.updateCardLabels(card.id, [...card.labels, value]);
          }
          input.value = "";
        }}
      />
    </div>
  `;
}

function renderCardRelationsSection(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  project: TaskfoldProjectView,
  locked: boolean,
) {
  const { state } = controller;
  const cardsById = new Map(project.cards.map((candidate) => [candidate.id, candidate] as const));
  const edges = collectCardFlowEdges(project.cards).filter(
    (edge) => edge.source === card.id || edge.target === card.id,
  );
  const candidates = project.cards.filter(
    (candidate) => !isArchivedCard(candidate) && candidate.id !== card.id,
  );
  const describeEdge = (edge: (typeof edges)[number]) => {
    if (edge.relation === "parent") {
      return edge.target === card.id
        ? { label: t("taskfoldProject.relationParent"), peerId: edge.source }
        : { label: t("taskfoldProject.relationChild"), peerId: edge.target };
    }
    if (edge.relation === "blocks") {
      return edge.target === card.id
        ? { label: t("taskfoldProject.relationBlockedBy"), peerId: edge.source }
        : { label: t("taskfoldProject.relationBlocks"), peerId: edge.target };
    }
    const peerId = edge.source === card.id ? edge.target : edge.source;
    return { label: t("taskfoldProject.relationRelatesTo"), peerId };
  };
  return html`
    <div class="taskfold-project__detail-field taskfold-project__relations">
      <div class="taskfold-project__relations-header">
        <span>${t("taskfoldProject.cardRelations")}</span>
        ${!locked && candidates.length
          ? html`
              <button
                type="button"
                class="taskfold-project__text-action"
                data-taskfold-action="toggle-add-relation"
                @click=${() => {
                  state.addingCardRelation = !state.addingCardRelation;
                  controller.requestUpdate();
                }}
              >${state.addingCardRelation ? t("taskfoldProject.common.cancel") : `+ ${t("taskfoldProject.graphAddRelation")}`}</button>
            `
          : nothing}
      </div>
      ${edges.length
        ? html`
            <ul class="taskfold-project__relation-list">
              ${edges.map((edge) => {
                const info = describeEdge(edge);
                const peer = cardsById.get(info.peerId);
                const peerLabel = peer
                  ? `${peer.displayId ? `${peer.displayId} ` : ""}${peer.title}`
                  : info.peerId;
                return html`
                  <li class="taskfold-project__relation-item">
                    <small class="taskfold-project__relation-kind">${info.label}</small>
                    ${peer
                      ? html`<button
                          type="button"
                          class="taskfold-project__relation-link"
                          title=${peerLabel}
                          @click=${() => openDetailCard(controller, peer.id)}
                        >${peerLabel}</button>`
                      : html`<span class="taskfold-project__relation-missing">${peerLabel}</span>`}
                    ${!locked
                      ? html`
                          <button
                            type="button"
                            class="taskfold-project__label-remove"
                            aria-label=${t("taskfoldProject.graphRemoveRelation")}
                            title=${t("taskfoldProject.graphRemoveRelation")}
                            @click=${() =>
                              controller.deleteGraphRelation(
                                edge.source,
                                edge.target,
                                edge.relation as Exclude<GraphRelation, "contains">,
                              )}
                          >&times;</button>
                        `
                      : nothing}
                  </li>
                `;
              })}
            </ul>
          `
        : html`<small class="taskfold-project__detail-empty">${t("taskfoldProject.noRelations")}</small>`}
      ${state.addingCardRelation && !locked && candidates.length
        ? html`
            <form
              class="taskfold-project__relation-form"
              @submit=${(event: SubmitEvent) => {
                event.preventDefault();
                const data = readForm(event);
                const targetId = data.targetId;
                const mode = data.mode;
                if (!targetId || !mode) {
                  return;
                }
                if (mode === "depends_on") {
                  controller.createGraphRelation(targetId, card.id, "parent");
                } else if (mode === "blocked_by") {
                  controller.createGraphRelation(targetId, card.id, "blocks");
                } else if (mode === "blocks") {
                  controller.createGraphRelation(card.id, targetId, "blocks");
                } else {
                  controller.createGraphRelation(card.id, targetId, "relates_to");
                }
                state.addingCardRelation = false;
              }}
            >
              <select name="mode" aria-label=${t("taskfoldProject.graphRelation")}>
                <option value="depends_on">${t("taskfoldProject.relationParent")}</option>
                <option value="blocked_by">${t("taskfoldProject.relationBlockedBy")}</option>
                <option value="blocks">${t("taskfoldProject.relationBlocks")}</option>
                <option value="relates_to">${t("taskfoldProject.relationRelatesTo")}</option>
              </select>
              <select name="targetId" aria-label=${t("taskfoldProject.graphRelationTarget")} required>
                <option value="">${t("taskfoldProject.graphRelationTarget")}</option>
                ${candidates.map(
                  (candidate) =>
                    html`<option value=${candidate.id}>${candidate.displayId ? `${candidate.displayId} · ` : ""}${candidate.title}</option>`,
                )}
              </select>
              <button class="tf-btn" type="submit">${t("taskfoldProject.graphAddRelation")}</button>
            </form>
          `
        : nothing}
    </div>
  `;
}

function renderCardMeta(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const claim = card.metadata?.claim;
  const claimActive = Boolean(claim && (!claim.expiresAt || claim.expiresAt > Date.now()));
  const created = formatDetailTime(card.createdAt, controller.locale);
  const updated = formatDetailTime(card.updatedAt, controller.locale);
  return html`
    <div class="taskfold-project__detail-meta">
      <div class="taskfold-project__detail-field taskfold-project__detail-meta-row">
        <span>${t("taskfoldProject.boardId")}</span>
        <strong>${boardId(card)}</strong>
      </div>
      ${claimActive && claim
        ? html`
            <div class="taskfold-project__detail-field taskfold-project__detail-meta-row">
              <span>${t("taskfoldProject.claimedBy")}</span>
              <strong>${claim.ownerId}${claim.expiresAt ? ` (${t("taskfoldProject.claimExpiresAt", { time: formatDetailTime(claim.expiresAt, controller.locale) })})` : ""}</strong>
            </div>
          `
        : nothing}
      ${created
        ? html`
            <div class="taskfold-project__detail-field taskfold-project__detail-meta-row">
              <span>${t("taskfoldProject.createdAt")}</span>
              <strong>${created}</strong>
            </div>
          `
        : nothing}
      ${updated
        ? html`
            <div class="taskfold-project__detail-field taskfold-project__detail-meta-row">
              <span>${t("taskfoldProject.updatedAt")}</span>
              <strong>${updated}</strong>
            </div>
          `
        : nothing}
    </div>
  `;
}

/**
 * 需求面包屑：沿 `contained_by` 链的祖先链（可点击跳到那一张）+ 当前卡。祖先链是前端现算的
 * （需求/24 §四 P3），没有父需求时整块不渲染。
 */
function renderRequirementBreadcrumb(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const project = controller.state.project;
  if (!project) {
    return nothing;
  }
  const ancestors = buildRequirementTreeIndex(project.cards).ancestorsOf(card.id);
  if (ancestors.length === 0) {
    return nothing;
  }
  return html`
    <nav class="taskfold-project__breadcrumb" aria-label=${t("taskfoldProject.parentRequirement")}>
      ${ancestors.map(
        (ancestor) => html`
          <span class="taskfold-project__breadcrumb-entry">
            <button
              type="button"
              title=${ancestor.title}
              @click=${() => openDetailCard(controller, ancestor.id)}
            >${ancestor.displayId ? `${ancestor.displayId} ` : ""}${ancestor.title}</button>
            <span class="taskfold-project__breadcrumb-separator" aria-hidden="true">/</span>
          </span>
        `,
      )}
      <span class="taskfold-project__breadcrumb-current">${card.displayId ?? card.title}</span>
    </nav>
  `;
}

/**
 * 「子需求」区（需求/24 §四 P3）：直接子项列表 + 每项自己的 x/y，点进去看那一张；标题上给这张
 * 卡的总进度（含全部后代，不含自己）。只在需求卡上渲染。
 */
function renderSubRequirements(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  locked: boolean,
) {
  const project = controller.state.project;
  if (!project || !isRequirementCard(card)) {
    return nothing;
  }
  const registry = statusRegistryOf(project);
  const tree = buildRequirementTreeIndex(project.cards);
  const progress = requirementProgress(tree, card.id, registry);
  const children = tree.childrenOf(card.id);
  return html`
    <section class="taskfold-project__detail-section taskfold-project__sub-requirements">
      <div class="taskfold-project__section-title-row">
        <h3>
          ${t("taskfoldProject.subRequirements")}
          ${progress.total > 0
            ? html`<small class="taskfold-project__progress">${t("taskfoldProject.requirementProgress", {
                done: String(progress.done),
                total: String(progress.total),
              })}</small>`
            : nothing}
        </h3>
        ${!locked
          ? html`
              <div class="taskfold-project__inline-actions">
                <button
                  type="button"
                  class="taskfold-project__text-action"
                  data-taskfold-action="new-child-task"
                  @click=${() =>
                    controller.openModal({
                      kind: "card",
                      requirementId: card.id,
                      milestoneId: card.milestoneId,
                    })}
                >+ ${t("taskfoldProject.newSubTask")}</button>
                <button
                  type="button"
                  class="taskfold-project__text-action"
                  data-taskfold-action="new-child-requirement"
                  @click=${() =>
                    controller.openModal({
                      kind: "card",
                      cardKind: "requirement",
                      requirementId: card.id,
                      milestoneId: card.milestoneId,
                    })}
                >+ ${t("taskfoldProject.newSubRequirement")}</button>
              </div>
            `
          : nothing}
      </div>
      ${children.length
        ? html`
            <ul>
              ${children.map((child) => {
                const childProgress = requirementProgress(tree, child.id, registry);
                return html`
                  <li>
                    <button
                      type="button"
                      @click=${() => openDetailCard(controller, child.id)}
                    >${child.displayId ? html`<code>${child.displayId}</code> ` : nothing}${child.title}</button>
                    <small>${statusLabel(displayStatusId(child, registry), registry, t)}</small>
                    ${isRequirementCard(child) && childProgress.total > 0
                      ? html`<small class="taskfold-project__progress">${childProgress.done}/${childProgress.total}</small>`
                      : nothing}
                  </li>
                `;
              })}
            </ul>
          `
        : html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.noSubRequirements")}</p>`}
    </section>
  `;
}

function renderCardEditForm(controller: TaskfoldProjectViewController, draft: TaskfoldCardDraft) {
  const { state } = controller;
  return html`
    <form
      class="taskfold-project__delivery-form taskfold-project__card-edit"
      @keydown=${(event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.isComposing) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const dirty = draft.title !== draft.base.title || draft.notes !== draft.base.notes;
        if (!dirty) {
          controller.cancelCardEdit();
        } else {
          controller.requestCancelCardEdit?.();
        }
      }}
      @submit=${(event: SubmitEvent) => {
        submitAfterPendingUploads(event, () => {
          controller.saveCardEdit();
        });
      }}
    >
      <label>
        ${t("taskfoldProject.cardTitle")}
        <input
          name="title"
          required
          .value=${draft.title}
          @input=${(event: InputEvent) => {
            draft.title = (event.currentTarget as HTMLInputElement).value;
          }}
        />
      </label>
      <label>
        ${t("taskfoldProject.cardNotes")}
        <taskfold-markdown-editor
          name="notes"
          .value=${draft.notes}
          .uploadImage=${(file: File) => controller.cardImages.upload(draft.cardId, file)}
          .resolveImage=${controller.cardImages.resolve}
          @markdown-change=${(event: CustomEvent<string>) => {
            draft.notes = event.detail;
          }}
        ></taskfold-markdown-editor>
      </label>
      ${state.cardDraftError
        ? html`<div class="tf-callout tf-danger" role="alert">${state.cardDraftError}</div>`
        : nothing}
      <div class="taskfold-project__inline-actions">
        <button class="tf-btn" type="button" @click=${controller.cancelCardEdit}>
          ${t("taskfoldProject.common.cancel")}
        </button>
        <button class="tf-btn tf-btn--primary" type="submit" ?disabled=${state.busy}>
          ${t("taskfoldProject.saveCard")}
        </button>
      </div>
    </form>
  `;
}

function beginTitleEdit(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const local = readDetailLocalState(controller.state, card.id);
  local.editingTitleCardId = card.id;
  local.titleDraft = card.title;
  controller.requestUpdate();
}

function cancelTitleEdit(controller: TaskfoldProjectViewController, cardId: string) {
  const local = readDetailLocalState(controller.state, cardId);
  if (local.editingTitleCardId !== cardId) {
    return;
  }
  local.editingTitleCardId = null;
  local.titleDraft = "";
  controller.requestUpdate();
}

function commitTitleEdit(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const local = readDetailLocalState(controller.state, card.id);
  if (local.editingTitleCardId !== card.id) {
    return;
  }
  const nextTitle = local.titleDraft.trim();
  if (!nextTitle) {
    return;
  }
  local.editingTitleCardId = null;
  local.titleDraft = "";
  if (nextTitle !== card.title) {
    controller.updateCardTitle(card.id, nextTitle);
  }
  controller.requestUpdate();
}

function renderDetailTitle(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  canInlineEditTitle: boolean,
) {
  const local = readDetailLocalState(controller.state, card.id);
  if (canInlineEditTitle && local.editingTitleCardId === card.id) {
    return html`
      <form
        class="taskfold-detail-title-form"
        @submit=${(event: SubmitEvent) => {
          event.preventDefault();
          commitTitleEdit(controller, card);
        }}
      >
        <input
          class="taskfold-detail-title-input"
          name="title"
          type="text"
          required
          aria-label=${t("taskfoldProject.cardTitle")}
          .value=${local.titleDraft}
          ${ref((el) => {
            if (el instanceof HTMLInputElement && el.dataset.tfEditingCard !== card.id) {
              el.dataset.tfEditingCard = card.id;
              queueMicrotask(() => {
                if (el.isConnected) {
                  el.focus();
                  el.select();
                }
              });
            }
          })}
          @input=${(event: InputEvent) => {
            local.titleDraft = (event.currentTarget as HTMLInputElement).value;
          }}
          @keydown=${(event: KeyboardEvent) => {
            if (event.isComposing) {
              return;
            }
            if (event.key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
              commitTitleEdit(controller, card);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancelTitleEdit(controller, card.id);
            }
          }}
          @blur=${() => {
            const trimmed = local.titleDraft.trim();
            if (!trimmed || trimmed === card.title) {
              cancelTitleEdit(controller, card.id);
            } else {
              commitTitleEdit(controller, card);
            }
          }}
        />
        <div class="taskfold-detail-title-actions">
          <button
            class="tf-btn tf-btn--xs tf-btn--primary"
            type="submit"
            aria-label=${t("taskfoldProject.save")}
            @mousedown=${(event: MouseEvent) => event.preventDefault()}
          >${t("taskfoldProject.save")}</button>
          <button
            class="tf-btn tf-btn--xs"
            type="button"
            aria-label=${t("taskfoldProject.common.cancel")}
            @mousedown=${(event: MouseEvent) => event.preventDefault()}
            @click=${() => cancelTitleEdit(controller, card.id)}
          >${t("taskfoldProject.common.cancel")}</button>
        </div>
      </form>
    `;
  }
  const editHint = pickDetailText(controller.locale, "点击编辑标题", "Click to edit title");
  return html`
    <div class="taskfold-detail-title-row">
      <h2
        id="taskfold-detail-title"
        class=${canInlineEditTitle ? "taskfold-detail-title--editable" : ""}
        title=${canInlineEditTitle ? editHint : nothing}
        @click=${() => {
          if (canInlineEditTitle) {
            beginTitleEdit(controller, card);
          }
        }}
      >${card.title}</h2>
      ${canInlineEditTitle
        ? html`
            <button
              type="button"
              class="taskfold-detail-title-edit-btn"
              data-taskfold-action="edit-title"
              aria-label=${pickDetailText(controller.locale, "编辑标题", "Edit title")}
              title=${pickDetailText(controller.locale, "编辑标题", "Edit title")}
              @click=${() => beginTitleEdit(controller, card)}
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <path d="M11.5 2.5a1.414 1.414 0 0 1 2 2L5.25 12.75l-3 .75.75-3L11.5 2.5Z" stroke-linejoin="round" />
              </svg>
            </button>
          `
        : nothing}
    </div>
  `;
}

function renderDetailStepper(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const ordered = orderedDetailCards(controller);
  const index = ordered.findIndex((candidate) => candidate.id === card.id);
  if (ordered.length <= 1 || index < 0) {
    return nothing;
  }
  const prev = index > 0 ? ordered[index - 1] : undefined;
  const next = index < ordered.length - 1 ? ordered[index + 1] : undefined;
  const prevLabel = pickDetailText(controller.locale, "上一张", "Prev");
  const nextLabel = pickDetailText(controller.locale, "下一张", "Next");
  return html`
    <div
      class="taskfold-detail-stepper"
      role="group"
      aria-label=${pickDetailText(controller.locale, "顺序切换卡片", "Sequential card navigation")}
    >
      <button
        type="button"
        class="taskfold-detail-stepper__btn"
        data-taskfold-action="prev-card"
        ?disabled=${!prev}
        aria-label=${prev
          ? `${prevLabel}: ${prev.displayId ? `${prev.displayId} ` : ""}${prev.title}`
          : prevLabel}
        title=${prev
          ? `${prevLabel}: ${prev.displayId ? `${prev.displayId} ` : ""}${prev.title}`
          : pickDetailText(controller.locale, "已是第一张", "First card")}
        @click=${() => prev && openDetailCard(controller, prev.id, { pushHistory: false })}
      >
        <span aria-hidden="true">&#8249;</span>
        <span class="taskfold-detail-stepper__label">${prevLabel}</span>
      </button>
      <span class="taskfold-detail-stepper__pos">${index + 1}/${ordered.length}</span>
      <button
        type="button"
        class="taskfold-detail-stepper__btn"
        data-taskfold-action="next-card"
        ?disabled=${!next}
        aria-label=${next
          ? `${nextLabel}: ${next.displayId ? `${next.displayId} ` : ""}${next.title}`
          : nextLabel}
        title=${next
          ? `${nextLabel}: ${next.displayId ? `${next.displayId} ` : ""}${next.title}`
          : pickDetailText(controller.locale, "已是最后一张", "Last card")}
        @click=${() => next && openDetailCard(controller, next.id, { pushHistory: false })}
      >
        <span class="taskfold-detail-stepper__label">${nextLabel}</span>
        <span aria-hidden="true">&#8250;</span>
      </button>
    </div>
  `;
}

function renderDetailTabBar(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  activeTab: DetailMainTab,
) {
  const { state, locale } = controller;
  const project = state.project;
  const openQuestionCount = openQuestions(card).length;
  const subRequirementCount =
    project && isRequirementCard(card)
      ? buildRequirementTreeIndex(project.cards).childrenOf(card.id).length
      : 0;
  const commentsCount = cardComments(card).length;
  const timelineCount = buildCardTimeline(card).length;

  const hasBridge = Boolean(controller.agentBridgeCapabilities && typeof controller.agentBridgeCapabilities === "object");
  const execActive =
    controller.executionEnabled &&
    (inspectionForCard(state, card.id)?.active === true || hasActiveCardExecution(card));
  const execRecord = controller.executionEnabled && Boolean(card.execution);
  const sessionsCount = hasBridge ? (state.cardSessionsByCardId[card.id]?.length ?? 0) : 0;
  const deliveryCheck = deliveryCheckStateForCard(controller, card);
  const hasDeliveryFacts = Boolean(card.delivery);
  const sourceRefsCount = card.sourceReferences?.length ?? 0;
  const proofCount = card.metadata?.proof?.length ?? 0;
  const artifactsCount = card.metadata?.artifacts?.length ?? 0;
  const executionItemCount =
    sessionsCount + sourceRefsCount + proofCount + artifactsCount + (deliveryCheck?.commitCount ?? 0);
  const hasExecutionInfo =
    execActive ||
    execRecord ||
    sessionsCount > 0 ||
    Boolean(deliveryCheck) ||
    hasDeliveryFacts ||
    sourceRefsCount > 0 ||
    proofCount > 0 ||
    artifactsCount > 0;

  let dotClass = "taskfold-detail-tab__dot--accent";
  if (execActive) {
    dotClass = "taskfold-detail-tab__dot--live";
  } else if (deliveryCheck?.state === "missing") {
    dotClass = "taskfold-detail-tab__dot--danger";
  } else if (deliveryCheck?.state === "unmerged" || deliveryCheck?.state === "none") {
    dotClass = "taskfold-detail-tab__dot--warn";
  } else if (deliveryCheck?.state === "merged" || card.execution?.status === "done") {
    dotClass = "taskfold-detail-tab__dot--success";
  }

  const onTabKeydown = (event: KeyboardEvent, current: DetailMainTab) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    const currentIdx = DETAIL_TAB_ORDER.indexOf(current);
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const nextTab = DETAIL_TAB_ORDER[(currentIdx + delta + DETAIL_TAB_ORDER.length) % DETAIL_TAB_ORDER.length]!;
    setDetailMainTab(controller, card.id, nextTab);
    const tablist = (event.currentTarget as HTMLElement).closest('[role="tablist"]');
    queueMicrotask(() => {
      tablist?.querySelector<HTMLButtonElement>(`[data-detail-tab="${nextTab}"]`)?.focus();
    });
  };

  return html`
    <div
      class="taskfold-detail-tabs"
      role="tablist"
      aria-label=${pickDetailText(locale, "卡片详情分区", "Card detail sections")}
    >
      <button
        id="taskfold-detail-tab-overview"
        type="button"
        role="tab"
        data-detail-tab="overview"
        aria-selected=${activeTab === "overview" ? "true" : "false"}
        aria-controls="taskfold-detail-panel-overview"
        class="taskfold-detail-tab ${activeTab === "overview" ? "is-active" : ""}"
        @click=${() => setDetailMainTab(controller, card.id, "overview")}
        @keydown=${(event: KeyboardEvent) => onTabKeydown(event, "overview")}
      >
        <span>${pickDetailText(locale, "概览与子项", "Overview")}</span>
        ${openQuestionCount > 0
          ? html`<span class="taskfold-detail-tab__badge taskfold-detail-tab__badge--warn">? ${openQuestionCount}</span>`
          : subRequirementCount > 0
            ? html`<span class="taskfold-detail-tab__badge">${subRequirementCount}</span>`
            : nothing}
      </button>
      <button
        id="taskfold-detail-tab-activity"
        type="button"
        role="tab"
        data-detail-tab="activity"
        aria-selected=${activeTab === "activity" ? "true" : "false"}
        aria-controls="taskfold-detail-panel-activity"
        class="taskfold-detail-tab ${activeTab === "activity" ? "is-active" : ""}"
        @click=${() => setDetailMainTab(controller, card.id, "activity")}
        @keydown=${(event: KeyboardEvent) => onTabKeydown(event, "activity")}
      >
        <span>${pickDetailText(locale, "讨论与历史", "Activity")}</span>
        ${commentsCount > 0
          ? html`<span class="taskfold-detail-tab__badge taskfold-detail-tab__badge--accent">${commentsCount}</span>`
          : timelineCount > 0
            ? html`<span class="taskfold-detail-tab__badge">${timelineCount}</span>`
            : nothing}
      </button>
      <button
        id="taskfold-detail-tab-execution"
        type="button"
        role="tab"
        data-detail-tab="execution"
        aria-selected=${activeTab === "execution" ? "true" : "false"}
        aria-controls="taskfold-detail-panel-execution"
        class="taskfold-detail-tab ${activeTab === "execution" ? "is-active" : ""}"
        @click=${() => setDetailMainTab(controller, card.id, "execution")}
        @keydown=${(event: KeyboardEvent) => onTabKeydown(event, "execution")}
      >
        <span>${pickDetailText(locale, "执行与交付", "Execution & Delivery")}</span>
        ${hasExecutionInfo
          ? html`
              <span class="taskfold-detail-tab__dot ${dotClass}" aria-hidden="true"></span>
              ${executionItemCount > 0
                ? html`<span class="taskfold-detail-tab__badge">${executionItemCount}</span>`
                : nothing}
            `
          : nothing}
      </button>
    </div>
  `;
}

export function renderCardDetail(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const { state } = controller;
  const project = state.project;
  if (!project) {
    return nothing;
  }
  const local = readDetailLocalState(state, card.id);
  const activeTab = local.activeTab;
  const otherProjects = state.projects.filter(
    (candidate) => candidate.id !== boardId(card) && !candidate.archivedAt,
  );
  const projectArchived = Boolean(project.board.archivedAt);
  const archived = isArchivedCard(card);
  const structuralLocked = projectArchived || archived;
  const locked = state.busy || structuralLocked;
  const canInlineEditTitle =
    controller.cardEditingEnabled &&
    controller.connected &&
    !locked &&
    state.cardDraft?.cardId !== card.id;
  const tree = buildRequirementTreeIndex(project.cards);
  const currentRequirementId = cardRequirementParentId(card) ?? "";
  const excludedIds = new Set<string>([
    card.id,
    ...tree.descendantsOf(card.id).map((descendant) => descendant.id),
  ]);
  const requirementCandidates = project.cards.filter(
    (candidate) => !isArchivedCard(candidate) && !excludedIds.has(candidate.id),
  );
  const assignees = [
    ...new Set(
      project.cards
        .map((candidate) => candidate.agentId?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  ].toSorted((left, right) => left.localeCompare(right));
  const bridge = controller.agentBridgeCapabilities;
  const hasBridge = Boolean(bridge && typeof bridge === "object");
  const canDispatch = Boolean(bridge?.canDispatchSession);
  const canAttach = Boolean(bridge?.canUpdateContext);
  const requirement = isRequirementCard(card);
  const hasOpenQuestion = openQuestions(card).length > 0;
  const showFooter = boardId(card) !== project.board.id || archived;
  const closeMenu = () => {
    if (state.cardMenuOpen) {
      state.cardMenuOpen = false;
      controller.requestUpdate();
    }
  };
  return html`
    <div
      class="taskfold-project__modal-panel taskfold-project__detail-panel"
      data-card-id=${card.id}
      aria-labelledby="taskfold-detail-title"
      @click=${(event: Event) => {
        if (!(event.target as Element).closest("[data-card-menu]")) {
          closeMenu();
        }
      }}
    >
      <header>
        <div class="taskfold-project__detail-header">
          <div class="taskfold-project__detail-topline">
            ${state.cardDetailHistory.length > 0
              ? html`
                  <button
                    type="button"
                    class="taskfold-project__detail-back"
                    title=${t("taskfoldProject.backToPreviousCard")}
                    @click=${() => navigateDetailBack(controller)}
                  >&#8592; ${t("taskfoldProject.common.back")}</button>
                `
              : nothing}
            <small>${boardName(project.board)}</small>
            ${requirement
              ? html`<span class="taskfold-project__kind-badge">${t("taskfoldProject.requirementKind")}</span>`
              : nothing}
            ${archived
              ? html`<span class="taskfold-project__badge">${t("taskfoldProject.archived")}</span>`
              : nothing}
          </div>
          <div class="taskfold-project__detail-heading">
            ${card.displayId
              ? html`<code class="taskfold-project__card-id">${card.displayId}</code>`
              : nothing}
            ${renderDetailTitle(controller, card, canInlineEditTitle)}
          </div>
        </div>
        <div class="taskfold-project__detail-actions">
          ${renderDetailStepper(controller, card)}
          <div class="taskfold-project__card-menu" data-card-menu>
            <button
              class="taskfold-project__icon-button"
              type="button"
              aria-haspopup="menu"
              aria-expanded=${state.cardMenuOpen}
              aria-label=${t("taskfoldProject.more")}
              title=${t("taskfoldProject.more")}
              @click=${() => {
                state.cardMenuOpen = !state.cardMenuOpen;
                controller.requestUpdate();
              }}
            >&#8943;</button>
            ${state.cardMenuOpen
              ? html`
                  <div class="taskfold-project__card-menu-list" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      ?disabled=${locked}
                      @click=${() => {
                        closeMenu();
                        controller.duplicateCard(card.id);
                      }}
                    >${t("taskfoldProject.duplicateCard")}</button>
                    ${controller.projectManagementEnabled && otherProjects.length
                      ? html`
                          <button
                            type="button"
                            role="menuitem"
                            ?disabled=${locked}
                            @click=${() => {
                              closeMenu();
                              controller.openModal({ kind: "move-project", cardId: card.id });
                            }}
                          >${t("taskfoldProject.moveToProject")}</button>
                        `
                      : nothing}
                    <hr class="taskfold-project__menu-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      class="is-danger"
                      ?disabled=${archived ? state.busy || projectArchived : locked}
                      @click=${() => {
                        closeMenu();
                        // 日常删除 = 移入回收站（可恢复）；已在回收站里的卡，这一项才是彻底删除（带确认框）。
                        if (archived) controller.deleteCard(card.id);
                        else controller.archiveCard(card.id, true);
                      }}
                    >${archived ? t("taskfoldProject.deleteForever") : t("taskfoldProject.archiveCard")}</button>
                  </div>
                `
              : nothing}
          </div>
          <button
            class="taskfold-project__icon-button"
            type="button"
            aria-label=${t("taskfoldProject.common.close")}
            title=${t("taskfoldProject.common.close")}
            @click=${() => closeDetailModal(controller)}
          >&times;</button>
        </div>
      </header>
      ${state.error ? html`<div class="tf-callout tf-danger" role="alert">${state.error}</div>` : nothing}
      <div class="taskfold-project__detail-body taskfold-project__detail-layout">
        <div class="taskfold-project__detail-main">
          ${renderDetailTabBar(controller, card, activeTab)}
          <div
            id="taskfold-detail-panel-overview"
            role="tabpanel"
            aria-labelledby="taskfold-detail-tab-overview"
            data-detail-tabpanel="overview"
            class="taskfold-detail-tabpanel taskfold-detail-overview-stack"
            ?hidden=${activeTab !== "overview"}
          >
            ${renderRequirementBreadcrumb(controller, card)}
            ${controller.cardEditingEnabled && state.cardDraft?.cardId === card.id
              ? renderCardEditForm(controller, state.cardDraft)
              : html`
                  ${card.notes
                    ? html`<div class="taskfold-detail-notes-surface">
                        <article
                          class="taskfold-markdown taskfold-project__detail-notes"
                          ${hydrateMarkdownImages(controller.cardImages.resolve)}
                          @click=${(event: MouseEvent) => openCardImageLightbox(controller, event)}
                        >${renderTaskfoldMarkdown(card.notes)}</article>
                      </div>`
                    : html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.noNotes")}</p>`}
                  ${controller.cardEditingEnabled || controller.openCardFileEnabled || requirement || hasBridge
                    ? html`
                        <div class="taskfold-project__inline-actions taskfold-project__detail-toolbar">
                          ${controller.cardEditingEnabled
                            ? html`
                                <button
                                  class="tf-btn"
                                  type="button"
                                  data-taskfold-action="edit-card"
                                  ?disabled=${locked}
                                  @click=${() => controller.startCardEdit(card.id)}
                                >${t("taskfoldProject.editCard")}</button>
                              `
                            : nothing}
                          ${hasBridge && !requirement
                            ? (() => {
                                const cardRegistry = statusRegistryOf(project);
                                const allById = new Map(project.cards.map((c) => [c.id, c]));
                                const scratchSkill = isScratchCard(card)
                                  ? recommendedScratchSkillForCard(
                                      card,
                                      analyzeCardFrontier(card, allById, cardRegistry),
                                      cardRegistry,
                                    )
                                  : undefined;
                                const dispatchOpts = {
                                  target: "current" as const,
                                  ...(scratchSkill ? { skill: scratchSkill } : {}),
                                };
                                const newChatOpts = {
                                  target: "new" as const,
                                  ...(scratchSkill ? { skill: scratchSkill } : {}),
                                };
                                return html`
                                  <button
                                    class="tf-btn ${canDispatch ? "tf-btn--primary" : ""}"
                                    type="button"
                                    data-taskfold-action=${canDispatch ? "agent-dispatch" : "agent-copy-prompt"}
                                    ?disabled=${state.agentActionBusy || !controller.connected || (canDispatch && locked)}
                                    @click=${() => controller.dispatchCardToAgent?.(card.id, dispatchOpts)}
                                  >
                                    ${canDispatch
                                      ? scratchSkill
                                        ? t("taskfoldProject.agentBridge.runWithSkill", { skill: scratchSkill })
                                        : t("taskfoldProject.agentBridge.dispatchToCurrentChat")
                                      : t("taskfoldProject.agentBridge.copyWorkerPrompt")}
                                  </button>
                                  ${canDispatch
                                    ? html`
                                        <button
                                          class="tf-btn"
                                          type="button"
                                          data-taskfold-action="agent-dispatch-new"
                                          ?disabled=${state.agentActionBusy || !controller.connected || locked}
                                          @click=${() => controller.dispatchCardToAgent?.(card.id, newChatOpts)}
                                        >${t("taskfoldProject.agentBridge.dispatchToNewChat")}</button>
                                      `
                                    : nothing}
                                `;
                              })()
                            : nothing}
                          ${hasBridge && canAttach
                            ? html`
                                <button
                                  class="tf-btn"
                                  type="button"
                                  data-taskfold-action="agent-attach-context"
                                  ?disabled=${state.agentActionBusy || !controller.connected}
                                  @click=${() => controller.attachCardContext?.(card.id)}
                                >${t("taskfoldProject.agentBridge.attachToChatContext")}</button>
                              `
                            : nothing}
                          ${controller.openCardFileEnabled
                            ? html`
                                <button
                                  class="tf-btn"
                                  type="button"
                                  data-taskfold-action="open-card-file"
                                  @click=${() => controller.openCardFile(card.id)}
                                >${t("taskfoldProject.openCardFile")}</button>
                              `
                            : nothing}
                          ${requirement
                            ? html`
                                <button
                                  class="tf-btn"
                                  type="button"
                                  data-taskfold-action="focus-requirement"
                                  @click=${() => controller.focusRequirement(card.id)}
                                >${t("taskfoldProject.focusRequirement")}</button>
                              `
                            : nothing}
                        </div>
                      `
                    : nothing}
                  ${hasBridge && requirement && !canAttach
                    ? html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.agentBridge.requirementHint")}</p>`
                    : nothing}
                  ${hasBridge && state.agentActionBusy
                    ? html`<p class="taskfold-project__detail-empty" role="status">${t("taskfoldProject.agentBridge.working")}</p>`
                    : nothing}
                  ${hasBridge && state.agentActionFeedback
                    ? html`<div class="tf-callout taskfold-project__agent-feedback" role="status">${state.agentActionFeedback}</div>`
                    : nothing}
                  ${hasBridge && state.agentActionError
                    ? html`<div class="tf-callout tf-danger" role="alert">${state.agentActionError}</div>`
                    : nothing}
                `}
            ${hasOpenQuestion ? renderQuestionsSection(controller, card) : nothing}
            ${renderSubRequirements(controller, card, locked)}
            ${!hasOpenQuestion ? renderQuestionsSection(controller, card) : nothing}
          </div>
          <div
            id="taskfold-detail-panel-activity"
            role="tabpanel"
            aria-labelledby="taskfold-detail-tab-activity"
            data-detail-tabpanel="activity"
            class="taskfold-detail-tabpanel"
            ?hidden=${activeTab !== "activity"}
          >
            ${renderCardActivity(controller, card, locked)}
          </div>
          <div
            id="taskfold-detail-panel-execution"
            role="tabpanel"
            aria-labelledby="taskfold-detail-tab-execution"
            data-detail-tabpanel="execution"
            class="taskfold-detail-tabpanel taskfold-detail-execution-stack"
            ?hidden=${activeTab !== "execution"}
          >
            ${renderExecutionSection(controller, card)}
            ${renderAntigravitySessionsSection(controller, card)}
            ${renderDeliveryCheckSection(controller, card)}
            ${renderDeliverySection(controller, card, locked)}
            ${renderSourceReferenceSection(controller, card, locked)}
            ${renderEvidenceSection(controller, card, locked)}
          </div>
        </div>
        <aside class="taskfold-project__detail-side">
          ${(() => {
            const cardRegistry = statusRegistryOf(controller.state.project);
            const pending = controller.state.pendingCardFields?.[card.id];
            const displayStatus = pending?.status ?? displayStatusId(card, cardRegistry);
            const displayPriority = pending?.priority ?? card.priority;
            const displayAgent = pending?.agentId !== undefined ? pending.agentId : (card.agentId ?? "");
            const displayMilestoneId = pending?.milestoneId !== undefined ? pending.milestoneId : (card.milestoneId ?? "");
            const displayRequirementId = pending?.requirementId !== undefined ? pending.requirementId : currentRequirementId;
            return html`
          <label>
            ${t("taskfoldProject.status")}
            <select
              .value=${displayStatus}
              ?disabled=${structuralLocked}
              @change=${(event: Event) =>
                controller.updateCardStatus(
                  card.id,
                  (event.currentTarget as HTMLSelectElement).value as TaskfoldStatus,
                )}
            >
              ${renderStatusOptions(displayStatus, statusRegistryOf(controller.state.project))}
            </select>
          </label>
          ${renderApproveCompletion(controller, card, statusRegistryOf(controller.state.project))}
          ${renderCardFlow(controller, card)}
          <label>
            ${t("taskfoldProject.priority")}
            <select
              .value=${displayPriority}
              ?disabled=${structuralLocked}
              @change=${(event: Event) =>
                controller.updateCardPriority(
                  card.id,
                  (event.currentTarget as HTMLSelectElement).value as TaskfoldPriority,
                )}
            >
              ${renderPriorityOptions(displayPriority)}
            </select>
          </label>
          <label>
            ${t("taskfoldProject.assignee")}
            <input
              list="taskfold-assignee-options"
              .value=${displayAgent}
              placeholder=${t("taskfoldProject.unassigned")}
              ?disabled=${structuralLocked}
              @change=${(event: Event) => {
                const value = (event.currentTarget as HTMLInputElement).value.trim();
                if (value !== (card.agentId ?? "")) {
                  controller.updateCardAgent(card.id, value);
                }
              }}
            />
            <datalist id="taskfold-assignee-options">
              ${assignees.map((agent) => html`<option value=${agent}></option>`)}
            </datalist>
          </label>
          <label>
            ${t("taskfoldProject.milestone")}
            <select
              .value=${displayMilestoneId}
              ?disabled=${structuralLocked}
              @change=${(event: Event) =>
                controller.moveCardMilestone(
                  card.id,
                  (event.currentTarget as HTMLSelectElement).value || undefined,
                )}
            >
              <option value="" ?selected=${!displayMilestoneId}>${t("taskfoldProject.unassigned")}</option>
              ${project.milestones
                // 可选的是进行中的里程碑；卡片当前所在的里程碑即使已完成或归档也要列出，否则会误显示成「未归属」。
                .filter((milestone) => milestone.state === "active" || milestone.id === card.milestoneId)
                .map(
                  (milestone) =>
                    html`<option value=${milestone.id} ?selected=${milestone.id === displayMilestoneId}>${milestone.title}</option>`,
                )}
            </select>
          </label>
          <label>
            ${t("taskfoldProject.parentRequirement")}
            <select
              .value=${displayRequirementId}
              ?disabled=${structuralLocked}
              @change=${(event: Event) =>
                controller.moveCardRequirement(
                  card.id,
                  (event.currentTarget as HTMLSelectElement).value || undefined,
                )}
            >
              <option value="" ?selected=${!displayRequirementId}>${t("taskfoldProject.noRequirement")}</option>
              ${requirementCandidates.map(
                (candidate) =>
                  html`<option value=${candidate.id} ?selected=${candidate.id === displayRequirementId}>${candidate.displayId ? `${candidate.displayId} · ` : ""}${candidate.title}</option>`,
              )}
            </select>
          </label>
            `;
          })()}
          <div class="taskfold-project__detail-field">
            <span>${t("taskfoldProject.labels")}</span>
            ${renderCardLabelEditor(controller, card, locked, structuralLocked)}
          </div>
          ${renderCardRelationsSection(controller, card, project, locked)}
          ${renderCardMeta(controller, card)}
        </aside>
      </div>
      ${showFooter
        ? html`
            <footer>
              ${boardId(card) !== project.board.id
                ? html`
                    <button
                      class="tf-btn"
                      type="button"
                      @click=${() => {
                        controller.closeModal();
                        controller.selectProject(boardId(card));
                      }}
                    >
                      ${t("taskfoldProject.viewProject")}
                    </button>
                  `
                : nothing}
              ${archived
                ? html`
                    <button
                      class="tf-btn tf-btn--primary"
                      type="button"
                      ?disabled=${state.busy || projectArchived}
                      @click=${() => controller.archiveCard(card.id, false)}
                    >
                      ${t("taskfoldProject.restoreCard")}
                    </button>
                  `
                : nothing}
            </footer>
          `
        : nothing}
      ${renderCardLightbox(controller)}
    </div>
  `;
}
