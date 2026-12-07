import { html, nothing } from "lit";
import type { TaskfoldProjectDocumentType } from "@taskfold/core/contract/index.js";
import { t } from "../../i18n/index.ts";
import { isCompletedCard, statusLabel, statusRegistryOf } from "../../lib/statuses.ts";
import { closeDetailModal, renderCardDetail } from "./card-detail-view.ts";
import {
  DOCUMENT_SECTIONS,
  DOCUMENT_TYPES,
  documentTargetLabel,
  documentTargetPlaceholder,
  documentTypeLabel,
  sectionLabel,
} from "./documents-view.ts";
import {
  boardId,
  boardName,
  boardView,
  readForm,
  readFormElement,
  renderPriorityOptions,
  renderStatusOptions,
  setProjectCreateMode,
  submitAfterPendingUploads,
  visibleRequirementTree,
} from "./project-view-helpers.ts";
import type {
  TaskfoldProjectModal,
  TaskfoldProjectViewController,
} from "./project-view-types.ts";
import { isRequirementCard } from "./requirement-tree.ts";

function renderMoveProjectModal(
  controller: TaskfoldProjectViewController,
  modal: Extract<TaskfoldProjectModal, { kind: "move-project" }>,
) {
  const project = controller.state.project;
  const card = project?.cards.find((candidate) => candidate.id === modal.cardId);
  if (!card) {
    return nothing;
  }
  const otherProjects = controller.state.projects.filter(
    (candidate) => candidate.id !== boardId(card) && !candidate.archivedAt,
  );
  const activeMilestones = modal.targetProject?.milestones.filter(
    (milestone) => milestone.state === "active",
  ) ?? [];
  const canMove = Boolean(modal.boardId && modal.milestoneId && !controller.state.busy);
  return html`
    <form
      class="taskfold-project__modal-panel"
      @submit=${(event: SubmitEvent) => {
        event.preventDefault();
        if (modal.boardId && modal.milestoneId) {
          controller.moveCardProject(card.id, modal.boardId, modal.milestoneId);
        }
      }}
    >
      <header><h2>${t("taskfoldProject.moveToProject")}</h2></header>
      <p class="taskfold-project__move-card-title">${card.title}</p>
      <label>
        ${t("taskfoldProject.moveToProject")}
        <select
          .value=${modal.boardId ?? ""}
          ?disabled=${controller.state.busy}
          @change=${(event: Event) =>
            controller.selectMoveCardProjectTarget(
              card.id,
              (event.currentTarget as HTMLSelectElement).value,
            )}
        >
          <option value="">${t("taskfoldProject.selectTargetProject")}</option>
          ${otherProjects.map(
            (candidate) => html`<option value=${candidate.id}>${boardName(candidate)}</option>`,
          )}
        </select>
      </label>
      <label>
        ${t("taskfoldProject.targetMilestone")}
        <select
          .value=${modal.milestoneId ?? ""}
          ?disabled=${controller.state.busy || !modal.targetProject || activeMilestones.length === 0}
          @change=${(event: Event) =>
            controller.openModal({
              ...modal,
              milestoneId: (event.currentTarget as HTMLSelectElement).value || undefined,
            })}
        >
          <option value="">${t("taskfoldProject.selectTargetMilestone")}</option>
          ${activeMilestones.map(
            (milestone) => html`<option value=${milestone.id}>${milestone.title}</option>`,
          )}
        </select>
      </label>
      ${modal.targetProject && activeMilestones.length === 0
        ? html`<p class="taskfold-project__empty-column">${t("taskfoldProject.noActiveMilestones")}</p>`
        : nothing}
      <footer>
        <button class="tf-btn" type="button" @click=${controller.closeModal}>${t("taskfoldProject.common.cancel")}</button>
        <button class="tf-btn tf-btn--primary" type="submit" ?disabled=${!canMove}>
          ${t("taskfoldProject.moveCard")}
        </button>
      </footer>
    </form>
  `;
}

function renderExecutionStartModal(
  controller: TaskfoldProjectViewController,
  modal: Extract<TaskfoldProjectModal, { kind: "execution-start" }>,
) {
  if (!controller.executionEnabled) {
    return nothing;
  }
  const card = controller.state.project?.cards.find((candidate) => candidate.id === modal.cardId);
  if (!card) {
    return nothing;
  }
  const preparation =
    controller.state.executionPreparationCardId === card.id
      ? controller.state.executionPreparation
      : null;
  const loading =
    controller.state.executionPreparationCardId === card.id &&
    controller.state.executionPreparationLoading;
  const error =
    controller.state.executionPreparationCardId === card.id
      ? controller.state.executionPreparationError
      : null;
  const model =
    preparation?.defaultProvider && preparation.defaultModel
      ? `${preparation.defaultProvider}/${preparation.defaultModel}`
      : preparation?.defaultModel ?? preparation?.defaultProvider;
  return html`
    <section class="taskfold-project__modal-panel taskfold-project__execution-confirmation">
      <header><h2>${t("taskfoldProject.startExecution")}</h2></header>
      <p class="taskfold-project__move-card-title">${card.title}</p>
      ${loading
        ? html`<p class="taskfold-project__detail-empty">${t(
            "taskfoldProject.preparingExecution",
          )}</p>`
        : error
          ? html`<p class="taskfold-project__execution-error">${error}</p>`
          : preparation
            ? html`
                ${isCompletedCard(card, statusRegistryOf(controller.state.project))
                  ? html`<p class="tf-callout">${t("taskfoldProject.executionDoneNotice")}</p>`
                  : nothing}
                <p class="tf-callout">${t("taskfoldProject.executionWorktreeNotice")}</p>
                <dl class="taskfold-project__execution-facts">
                  <div><dt>${t("taskfoldProject.executionAgent")}</dt><dd>${preparation.agentId}</dd></div>
                  ${model
                    ? html`<div><dt>${t("taskfoldProject.executionModel")}</dt><dd>${model}</dd></div>`
                    : nothing}
                  <div><dt>${t("taskfoldProject.executionSource")}</dt><dd>${preparation.sourceCheckout}</dd></div>
                  ${preparation.baseBranch
                    ? html`<div><dt>${t("taskfoldProject.executionBaseBranch")}</dt><dd>${preparation.baseBranch}</dd></div>`
                    : nothing}
                  <div><dt>${t("taskfoldProject.executionWorktree")}</dt><dd>${preparation.worktreeName}</dd></div>
                </dl>
                <details class="taskfold-project__execution-preview" open>
                  <summary>${t("taskfoldProject.executionPromptPreview")}</summary>
                  <pre>${preparation.promptPreview}</pre>
                </details>
              `
            : nothing}
      <footer>
        <button class="tf-btn" type="button" @click=${controller.closeModal}>
          ${t("taskfoldProject.common.cancel")}
        </button>
        <button
          class="tf-btn tf-btn--primary"
          type="button"
          ?disabled=${!preparation || loading || controller.state.busy}
          @click=${() => controller.startCardExecution(card.id)}
        >
          ${t("taskfoldProject.confirmStartExecution")}
        </button>
      </footer>
    </section>
  `;
}

/**
 * 视图表单（需求/24 §四 P5）：新建或改当前视图——名字 + 「只看某需求子树」。
 * 分组 / 排序 / 布局不在表单里：它们在看板控件上改，直接落在当前视图。
 */
function renderBoardViewModal(
  controller: TaskfoldProjectViewController,
  modal: Extract<TaskfoldProjectModal, { kind: "board-view" }>,
) {
  const project = controller.state.project;
  if (!project) {
    return nothing;
  }
  const settings = boardView(project.board);
  const view = modal.viewId ? settings.views.find((entry) => entry.id === modal.viewId) : undefined;
  const { visible, tree } = visibleRequirementTree(project.cards);
  const requirements = visible
    .filter(isRequirementCard)
    .map((card) => ({
      id: card.id,
      label: [...tree.ancestorsOf(card.id).map((ancestor) => ancestor.title), card.title].join(" / "),
    }))
    .toSorted((left, right) => left.label.localeCompare(right.label));
  const selectedRequirementId =
    modal.requirementId ?? view?.filter?.requirementId ?? "";
  return html`
    <form
      class="taskfold-project__modal-panel"
      @submit=${(event: SubmitEvent) => {
        event.preventDefault();
        controller.saveBoardView(readForm(event));
      }}
    >
      <header>
        <h2>${view ? t("taskfoldProject.viewSettings") : t("taskfoldProject.newView")}</h2>
      </header>
      <input type="hidden" name="viewId" value=${view?.id ?? ""} />
      <label>
        ${t("taskfoldProject.viewName")}
        <input name="name" maxlength="60" .value=${view?.name ?? ""} />
      </label>
      <label>
        ${t("taskfoldProject.viewFilter")}
        <select name="requirementId">
          <option value="" ?selected=${!selectedRequirementId}>
            ${t("taskfoldProject.viewFilterAll")}
          </option>
          ${requirements.map(
            (requirement) => html`
              <option value=${requirement.id} ?selected=${requirement.id === selectedRequirementId}>
                ${requirement.label}
              </option>
            `,
          )}
        </select>
      </label>
      <footer>
        ${view && settings.views.length > 1
          ? html`
              <button
                class="tf-btn"
                type="button"
                @click=${() => controller.deleteBoardView(view.id)}
              >${t("taskfoldProject.deleteView")}</button>
            `
          : nothing}
        <button class="tf-btn" type="button" @click=${controller.closeModal}>
          ${t("taskfoldProject.common.cancel")}
        </button>
        <button class="tf-btn tf-btn--primary" type="submit" ?disabled=${controller.state.busy}>
          ${t("taskfoldProject.saveView")}
        </button>
      </footer>
    </form>
  `;
}

/** 删除状态：还有卡在用就要先选一个去处，卡移过去之后才删。 */
function renderStatusDeleteModal(controller: TaskfoldProjectViewController, statusId: string) {
  const project = controller.state.project;
  const registry = statusRegistryOf(project);
  const count = project?.cards.filter((card) => card.status === statusId).length ?? 0;
  const targets = registry.ids.filter((id) => id !== statusId);
  const label = statusLabel(statusId, registry, t);
  return html`
    <form
      class="taskfold-project__modal-panel"
      @submit=${(event: SubmitEvent) => {
        event.preventDefault();
        controller.deleteStatus(statusId, count > 0 ? (readForm(event).target ?? targets[0]) : undefined);
      }}
    >
      <header><h2>${t("taskfoldProject.statusSettings.deleteTitle", { name: label })}</h2></header>
      <p>${count > 0
        ? t("taskfoldProject.statusSettings.deleteBodyUsed", { count: String(count), name: label })
        : t("taskfoldProject.statusSettings.deleteBodyUnused", { name: label })}</p>
      ${count > 0
        ? html`<label>${t("taskfoldProject.statusSettings.moveTo")}
            <select name="target">
              ${targets.map((id) => html`<option value=${id} ?selected=${id === registry.defaultStatus}>${statusLabel(id, registry, t)}</option>`)}
            </select>
          </label>`
        : nothing}
      <div class="taskfold-project__form-actions">
        <button class="tf-btn" type="button" @click=${controller.closeModal}>${t("taskfoldProject.common.cancel")}</button>
        <button class="tf-btn tf-btn--danger" type="submit" ?disabled=${controller.state.busy}>${t("taskfoldProject.statusSettings.delete")}</button>
      </div>
    </form>
  `;
}

export function renderModal(controller: TaskfoldProjectViewController) {
  const { modal, project } = controller.state;
  if (!modal) {
    return nothing;
  }
  const closeOnBackdrop = (event: MouseEvent) => {
    if (event.target === event.currentTarget) {
      controller.closeModal();
    }
  };
  if (modal.kind === "card-detail") {
    const card = project?.cards.find((candidate) => candidate.id === modal.cardId);
    const closeCardBackdrop = (event: MouseEvent) => {
      if (event.target === event.currentTarget) {
        closeDetailModal(controller);
      }
    };
    const cancelCardDetail = (event: Event) => {
      if (controller.state.cardImagePreview) {
        event.stopPropagation();
        controller.state.cardImagePreview = null;
        controller.requestUpdate();
        return;
      }
      if (controller.state.cardMenuOpen) {
        event.stopPropagation();
        controller.state.cardMenuOpen = false;
        controller.requestUpdate();
        return;
      }
      closeDetailModal(controller);
    };
    return card
      ? html`<openclaw-modal-dialog @click=${closeCardBackdrop} @modal-cancel=${cancelCardDetail}>
          ${renderCardDetail(controller, card)}
        </openclaw-modal-dialog>`
      : nothing;
  }
  if (modal.kind === "board-view") {
    return html`
      <openclaw-modal-dialog @click=${closeOnBackdrop} @modal-cancel=${controller.closeModal}>
        ${renderBoardViewModal(controller, modal)}
      </openclaw-modal-dialog>
    `;
  }
  if (modal.kind === "status-delete") {
    return html`
      <openclaw-modal-dialog @click=${closeOnBackdrop} @modal-cancel=${controller.closeModal}>
        ${renderStatusDeleteModal(controller, modal.statusId)}
      </openclaw-modal-dialog>
    `;
  }
  if (modal.kind === "execution-start") {
    return html`
      <openclaw-modal-dialog @click=${closeOnBackdrop} @modal-cancel=${controller.closeModal}>
        ${renderExecutionStartModal(controller, modal)}
      </openclaw-modal-dialog>
    `;
  }
  if (modal.kind === "move-project") {
    return html`
      <openclaw-modal-dialog @click=${closeOnBackdrop} @modal-cancel=${controller.closeModal}>
        ${renderMoveProjectModal(controller, modal)}
      </openclaw-modal-dialog>
    `;
  }
  if (modal.kind === "project") {
    return html`
      <openclaw-modal-dialog @click=${closeOnBackdrop} @modal-cancel=${controller.closeModal}>
        <form
          class="taskfold-project__modal-panel"
          @submit=${(event: SubmitEvent) => {
            event.preventDefault();
            controller.createProject(readForm(event));
          }}
        >
          <header><h2>${t("taskfoldProject.newProject")}</h2></header>
          <fieldset class="taskfold-project__project-mode">
            <legend>${t("taskfoldProject.projectMode")}</legend>
            <label>
              <input
                type="radio"
                name="projectMode"
                value="new"
                checked
                @change=${setProjectCreateMode}
              />
              <span>${t("taskfoldProject.newBlankProject")}</span>
            </label>
            <label>
              <input
                type="radio"
                name="projectMode"
                value="existing"
                @change=${setProjectCreateMode}
              />
              <span>${t("taskfoldProject.initializeExistingProject")}</span>
            </label>
          </fieldset>
          <label>${t("taskfoldProject.projectId")}<input name="id" required pattern="[a-z0-9][a-z0-9._\\-]{0,79}" /></label>
          <label>${t("taskfoldProject.projectName")}<input name="name" required /></label>
          <label data-project-workspace hidden>
            ${t("taskfoldProject.existingWorkspace")}
            <input name="workspacePath" />
          </label>
          <footer>
            <button class="tf-btn" type="button" @click=${controller.closeModal}>${t("taskfoldProject.common.cancel")}</button>
            <button
              class="tf-btn tf-btn--primary"
              type="submit"
              ?disabled=${controller.state.busy || !controller.connected}
            >${t("taskfoldProject.createProject")}</button>
          </footer>
        </form>
      </openclaw-modal-dialog>
    `;
  }
  if (modal.kind === "card") {
    if (!project) {
      return nothing;
    }
    const cardKind = modal.cardKind ?? "task";
    return html`
      <openclaw-modal-dialog @click=${closeOnBackdrop} @modal-cancel=${controller.closeModal}>
        <form
          class="taskfold-project__modal-panel"
          @submit=${(event: SubmitEvent) => {
            submitAfterPendingUploads(event, (form) => {
              controller.createCard(readFormElement(form));
            });
          }}
        >
          <header><h2>${cardKind === "requirement" ? t("taskfoldProject.newRequirement") : t("taskfoldProject.newCard")}</h2></header>
          <input type="hidden" name="milestoneId" value=${modal.milestoneId ?? ""} />
          <input type="hidden" name="requirementId" value=${modal.requirementId ?? ""} />
          <input type="hidden" name="cardKind" value=${cardKind} />
          <input type="hidden" name="relatedCardId" value=${modal.relatedCardId ?? ""} />
          <label>${t("taskfoldProject.cardTitle")}<input name="title" required /></label>
          <div class="taskfold-project__detail-field">
            <span>${t("taskfoldProject.cardNotes")}</span>
            <taskfold-markdown-editor
              name="notes"
              .uploadImage=${async (file: File) => controller.cardImages.stage(file)}
              .resolveImage=${controller.cardImages.resolve}
              .acceptRef=${(ref: string) => controller.cardImages.isPending(ref) || ref.startsWith("../attachments/")}
            ></taskfold-markdown-editor>
          </div>
          ${modal.relatedCardId ? html`
            <label>${t("taskfoldProject.newCardRelation", { title: project.cards.find((card) => card.id === modal.relatedCardId)?.title ?? modal.relatedCardId })}
              <select name="relation">
                <option value="">${t("taskfoldProject.newCardRelation_none")}</option>
                <option value="follows" selected>${t("taskfoldProject.newCardRelation_follows")}</option>
                <option value="precedes">${t("taskfoldProject.newCardRelation_precedes")}</option>
                <option value="blocks">${t("taskfoldProject.newCardRelation_blocks")}</option>
                <option value="relates_to">${t("taskfoldProject.newCardRelation_relates_to")}</option>
              </select>
            </label>` : nothing}
          <div class="taskfold-project__modal-grid">
            <label>${t("taskfoldProject.status")}<select name="status">${renderStatusOptions(modal.status ?? statusRegistryOf(project).defaultStatus, statusRegistryOf(project))}</select></label>
            <label>${t("taskfoldProject.priority")}<select name="priority">${renderPriorityOptions("normal")}</select></label>
            <label>${t("taskfoldProject.assignee")}<input name="agentId" /></label>
          </div>
          <footer>
            <button class="tf-btn" type="button" @click=${controller.closeModal}>${t("taskfoldProject.common.cancel")}</button>
            <button
              class="tf-btn tf-btn--primary"
              type="submit"
              ?disabled=${controller.state.busy || !controller.connected}
            >${t("taskfoldProject.createCard")}</button>
          </footer>
        </form>
      </openclaw-modal-dialog>
    `;
  }
  if (modal.kind === "milestone") {
    const milestone = modal.milestone;
    return html`
      <openclaw-modal-dialog @click=${closeOnBackdrop} @modal-cancel=${controller.closeModal}>
        <form
          class="taskfold-project__modal-panel"
          @submit=${(event: SubmitEvent) => {
            event.preventDefault();
            controller.saveMilestone(readForm(event));
          }}
        >
          <header><h2>${milestone ? t("taskfoldProject.editMilestone") : t("taskfoldProject.newMilestone")}</h2></header>
          <input type="hidden" name="id" value=${milestone?.id ?? ""} />
          <label>${t("taskfoldProject.milestoneName")}<input name="title" required .value=${milestone?.title ?? ""} /></label>
          <label>${t("taskfoldProject.milestoneDescription")}<textarea name="description" .value=${milestone?.description ?? ""}></textarea></label>
          <label>Color<input name="color" .value=${milestone?.color ?? ""} /></label>
          <footer>
            <button class="tf-btn" type="button" @click=${controller.closeModal}>${t("taskfoldProject.common.cancel")}</button>
            <button
              class="tf-btn tf-btn--primary"
              type="submit"
              ?disabled=${controller.state.busy || !controller.connected}
            >
              ${milestone ? t("taskfoldProject.common.save") : t("taskfoldProject.createMilestone")}
            </button>
          </footer>
        </form>
      </openclaw-modal-dialog>
    `;
  }
  const document = modal.document;
  const selectedType: TaskfoldProjectDocumentType = modal.documentType ?? document?.type ?? "path";
  return html`
    <openclaw-modal-dialog @click=${closeOnBackdrop} @modal-cancel=${controller.closeModal}>
      <form
        class="taskfold-project__modal-panel taskfold-project__document-form"
        @submit=${(event: SubmitEvent) => {
          event.preventDefault();
          controller.saveDocument(readForm(event));
        }}
      >
        <header><h2>${document ? t("taskfoldProject.editDocument") : t("taskfoldProject.addDocument")}</h2></header>
        <input type="hidden" name="id" value=${document?.id ?? ""} />
        ${document
          ? nothing
          : html`<label>${t("taskfoldProject.documentKey")}<input name="key" required pattern="[a-z0-9][a-z0-9._\\-]{0,79}" /></label>`}
        <label>${t("taskfoldProject.documentTitle")}<input name="title" required .value=${document?.title ?? ""} /></label>
        <div class="taskfold-project__modal-grid">
          <label>
            ${t("taskfoldProject.documentSection")}
            <select name="section" ?disabled=${Boolean(document)}>
              ${DOCUMENT_SECTIONS.map(
                (section) =>
                  html`<option value=${section} ?selected=${section === (document?.section ?? "project")}>${sectionLabel(section)}</option>`,
              )}
            </select>
          </label>
          <label>
            ${t("taskfoldProject.documentType")}
            <select
              name="type"
              .value=${selectedType}
              @change=${(event: Event) => {
                modal.documentType = (event.currentTarget as HTMLSelectElement)
                  .value as TaskfoldProjectDocumentType;
                controller.requestUpdate();
              }}
            >
              ${DOCUMENT_TYPES.map(
                (type) =>
                  html`<option value=${type} ?selected=${type === selectedType}>${documentTypeLabel(type)}</option>`,
              )}
            </select>
          </label>
        </div>
        <label>${t("taskfoldProject.documentSummary")}<input name="summary" .value=${document?.summary ?? ""} /></label>
        <label>${documentTargetLabel(selectedType)}<input name="target" placeholder=${documentTargetPlaceholder(selectedType)} .value=${document?.target ?? ""} /></label>
        <label>${t("taskfoldProject.documentContent")}<textarea name="content" .value=${document?.content ?? ""}></textarea></label>
        <footer>
          <button class="tf-btn" type="button" @click=${controller.closeModal}>${t("taskfoldProject.common.cancel")}</button>
          <button class="tf-btn tf-btn--primary" type="submit" ?disabled=${controller.state.busy}>${t("taskfoldProject.saveDocument")}</button>
        </footer>
      </form>
    </openclaw-modal-dialog>
  `;
}
