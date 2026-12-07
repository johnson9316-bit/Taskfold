import { html, nothing, type TemplateResult } from "lit";
import "../../components/modal-dialog.ts";
import "../../components/markdown-editor.ts";
import "./graph-canvas.ts";
import "./graph-mind-canvas.ts";
import "../../styles/taskfold-project.css";
import { t, type TaskfoldLocale } from "../../i18n/index.ts";
import { renderBoard } from "./board-view.ts";
import { renderDocuments } from "./documents-view.ts";
import { renderGraph } from "./graph-view.ts";
import {
  renderOverview,
  renderProjectSwitcher,
  renderSettings,
  renderStatuses,
  renderTrash,
} from "./overview-view.ts";
import { renderModal } from "./project-modals.ts";
import type {
  TaskfoldProjectUiState,
  TaskfoldProjectViewController,
} from "./project-view-types.ts";

export type {
  TaskfoldCardDraft,
  TaskfoldCardDraftFields,
  TaskfoldCardExecutionInspection,
  TaskfoldCardExecutionPreparation,
  TaskfoldPendingCardFieldPatch,
  TaskfoldProjectModal,
  TaskfoldProjectUiState,
  TaskfoldProjectViewController,
} from "./project-view-types.ts";
export { createTaskfoldProjectUiState } from "./project-view-types.ts";
export {
  reorderVisibleItemIds,
  shortConversationId,
  taskfoldNativeChatHref,
} from "./project-view-helpers.ts";
export { applyRequirementFocus, resolveRequirementFocus } from "./board-view.ts";

function renderProjectTabs(controller: TaskfoldProjectViewController): TemplateResult {
  const { state } = controller;
  const tabs: Array<[TaskfoldProjectUiState["screen"], string]> = [
    ["board", "taskfoldProject.board"],
    ["graph", "taskfoldProject.graph"],
    ["statuses", "taskfoldProject.statuses"],
    ["trash", "taskfoldProject.trash"],
    ...(controller.projectManagementEnabled
      ? ([["settings", "taskfoldProject.settings"]] as Array<[TaskfoldProjectUiState["screen"], string]>)
      : []),
    ...(controller.documentsEnabled
      ? ([["documents", "taskfoldProject.documents"]] as Array<[TaskfoldProjectUiState["screen"], string]>)
      : []),
  ];
  return html`
    <nav class="taskfold-project__tabs" aria-label=${t("taskfoldProject.title")}>
      ${tabs.map(
        ([screen, key]) => html`
          <button
            class=${state.screen === screen ? "tf-is-active" : ""}
            type="button"
            aria-current=${state.screen === screen ? "page" : nothing}
            @click=${() => controller.setScreen(screen)}
          >${t(key)}</button>
        `,
      )}
    </nav>
  `;
}

export function renderTaskfoldProjects(controller: TaskfoldProjectViewController): TemplateResult {
  const { state } = controller;
  const projectView =
    state.screen === "overview"
      ? renderOverview(controller)
      : !state.project
        ? html`<section class="taskfold-project__blank"><p>${t("taskfoldProject.emptyProject")}</p></section>`
        : state.screen === "board"
          ? renderBoard(controller)
          : state.screen === "graph"
            ? renderGraph(controller)
            : state.screen === "settings"
              ? renderSettings(controller)
              : state.screen === "statuses"
                ? renderStatuses(controller)
                : state.screen === "trash"
                  ? renderTrash(controller)
                  : renderDocuments(controller);
  return html`
    <section class="taskfold-project" translate="no" lang=${controller.locale}>
      <div class="taskfold-project__topbar">
        <div class="taskfold-project__brand">
          <strong>taskfold</strong>
          <span>${t("taskfoldProject.title")}</span>
        </div>
        <div class="taskfold-project__topbar-actions">
          ${state.loading ? html`<span class="taskfold-project__refreshing">${t("taskfoldProject.loading")}</span>` : nothing}
          <button class="taskfold-project__refresh" type="button" title=${t("taskfoldProject.refresh")} @click=${controller.refresh}>
            &#8635;
          </button>
          ${renderProjectSwitcher(controller)}
          <label class="taskfold-project__language">
            <span class="taskfold-project__sr-only">${t("taskfoldProject.language")}</span>
            <select
              class="taskfold-project__language-select"
              aria-label=${t("taskfoldProject.language")}
              .value=${controller.locale}
              ?disabled=${state.languageSwitching}
              @change=${(event: Event) =>
                controller.setLocale(
                  (event.currentTarget as HTMLSelectElement).value as TaskfoldLocale,
                )}
            >
              <option value="zh-CN">${t("taskfoldProject.languages.zhCN")}</option>
              <option value="en">${t("taskfoldProject.languages.en")}</option>
            </select>
          </label>
          ${controller.projectManagementEnabled
            ? html`
                <button
                  class="tf-btn tf-btn--primary"
                  type="button"
                  ?disabled=${!controller.connected}
                  @click=${() => controller.openModal({ kind: "project" })}
                >
                  ${t("taskfoldProject.newProject")}
                </button>
              `
            : nothing}
          ${state.languageError
            ? html`<span class="taskfold-project__language-error" role="status">${state.languageError}</span>`
            : nothing}
        </div>
      </div>
      ${!controller.connected
        ? html`<div class="tf-callout">${t("taskfoldProject.connectionRequired")}</div>`
        : nothing}
      ${state.error ? html`<div class="tf-callout tf-danger" role="alert">${state.error}</div>` : nothing}
      <main class="taskfold-project__main">
        ${state.project && state.screen !== "overview" ? renderProjectTabs(controller) : nothing}
        ${projectView}
      </main>
      ${renderModal(controller)}
    </section>
  `;
}
