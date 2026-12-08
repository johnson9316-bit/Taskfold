import { html, nothing, type TemplateResult } from "lit";
import "../../components/modal-dialog.ts";
import "../../components/markdown-editor.ts";
import "./graph-canvas.ts";
import "./graph-mind-canvas.ts";
import "../../styles/taskfold-project.css";
import { t, type TaskfoldLocale } from "../../i18n/index.ts";
import { styleProperties } from "../../lib/style-properties.ts";
import { renderBoard } from "./board-view.ts";
import { renderDocuments } from "./documents-view.ts";
import { renderGraph } from "./graph-view.ts";
import {
  renderOverview,
  renderProjectSwitcher,
  renderSettings,
  renderTrash,
} from "./overview-view.ts";
import { renderModal } from "./project-modals.ts";
import { boardName } from "./project-view-helpers.ts";
import { renderWorkflow } from "./workflow-view.ts";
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

const PRIMARY_PROJECT_TABS: ReadonlyArray<readonly [TaskfoldProjectUiState["screen"], string]> = [
  ["board", "taskfoldProject.board"],
  ["graph", "taskfoldProject.graph"],
  ["workflow", "taskfoldProject.workflow"],
];

function renderProjectTabs(controller: TaskfoldProjectViewController): TemplateResult {
  const { state } = controller;
  const primaryTabs: Array<readonly [TaskfoldProjectUiState["screen"], string]> = [
    ...PRIMARY_PROJECT_TABS,
    ...(controller.documentsEnabled
      ? ([["documents", "taskfoldProject.documents"]] as const)
      : []),
  ];
  const secondaryTabs: Array<readonly [TaskfoldProjectUiState["screen"], string]> = [
    ["trash", "taskfoldProject.trash"],
    ...(controller.projectManagementEnabled
      ? ([["settings", "taskfoldProject.settings"]] as const)
      : []),
  ];
  const activeSecondary = secondaryTabs.find(([screen]) => screen === state.screen);
  const moreOpen = state.tabsMoreOpen;
  const closeMore = () => {
    if (state.tabsMoreOpen) {
      state.tabsMoreOpen = false;
      controller.requestUpdate();
    }
  };
  return html`
    <nav class="taskfold-project__tabs" aria-label=${t("taskfoldProject.title")}>
      ${primaryTabs.map(
        ([screen, key]) => html`
          <button
            class=${state.screen === screen ? "tf-is-active" : ""}
            type="button"
            aria-current=${state.screen === screen ? "page" : nothing}
            @click=${() => {
              state.tabsMoreOpen = false;
              controller.setScreen(screen);
            }}
          >${t(key)}</button>
        `,
      )}
      <div
        class="taskfold-project__tabs-more ${moreOpen ? "tf-is-open" : ""}"
        @focusout=${(event: FocusEvent) => {
          if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) {
            closeMore();
          }
        }}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === "Escape") {
            closeMore();
          }
        }}
      >
        <button
          class="taskfold-project__tabs-more-trigger ${activeSecondary ? "tf-is-active" : ""}"
          type="button"
          aria-haspopup="menu"
          aria-expanded=${moreOpen ? "true" : "false"}
          @click=${() => {
            state.tabsMoreOpen = !moreOpen;
            state.languageMenuOpen = false;
            state.projectMenuOpen = false;
            controller.requestUpdate();
          }}
        >
          <span>${t("taskfoldProject.more")}</span>
          ${activeSecondary
            ? html`<span class="taskfold-project__tabs-more-current">· ${t(activeSecondary[1])}</span>`
            : nothing}
          <span class="taskfold-project__tabs-more-caret" aria-hidden="true">&#9662;</span>
        </button>
        <div class="taskfold-project__tabs-more-menu" role="menu" ?hidden=${!moreOpen}>
          ${secondaryTabs.map(
            ([screen, key]) => html`
              <button
                class="taskfold-project__tabs-more-item ${state.screen === screen ? "tf-is-active" : ""}"
                type="button"
                role="menuitem"
                aria-current=${state.screen === screen ? "page" : nothing}
                @click=${() => {
                  state.tabsMoreOpen = false;
                  controller.setScreen(screen);
                }}
              >${t(key)}</button>
            `,
          )}
        </div>
      </div>
    </nav>
  `;
}

function renderLanguageSwitcher(controller: TaskfoldProjectViewController): TemplateResult {
  const { state } = controller;
  const open = state.languageMenuOpen;
  const close = () => {
    if (state.languageMenuOpen) {
      state.languageMenuOpen = false;
      controller.requestUpdate();
    }
  };
  const options: ReadonlyArray<readonly [TaskfoldLocale, string]> = [
    ["zh-CN", "taskfoldProject.languages.zhCN"],
    ["en", "taskfoldProject.languages.en"],
  ];
  return html`
    <div
      class="taskfold-project__language ${open ? "tf-is-open" : ""}"
      @focusout=${(event: FocusEvent) => {
        if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) {
          close();
        }
      }}
      @keydown=${(event: KeyboardEvent) => {
        if (event.key === "Escape") {
          close();
        }
      }}
    >
      <button
        class="taskfold-project__language-trigger"
        type="button"
        aria-haspopup="menu"
        aria-expanded=${open ? "true" : "false"}
        aria-label=${t("taskfoldProject.language")}
        title=${t("taskfoldProject.language")}
        ?disabled=${state.languageSwitching}
        @click=${() => {
          state.languageMenuOpen = !open;
          state.tabsMoreOpen = false;
          state.projectMenuOpen = false;
          controller.requestUpdate();
        }}
      >
        <svg
          class="taskfold-project__language-icon"
          viewBox="0 0 16 16"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          aria-hidden="true"
        >
          <circle cx="8" cy="8" r="6.25"></circle>
          <path d="M1.8 8h12.4M8 1.75c1.9 1.7 2.9 3.9 2.9 6.25s-1 4.55-2.9 6.25M8 1.75C6.1 3.45 5.1 5.65 5.1 8s1 4.55 2.9 6.25"></path>
        </svg>
        <span class="taskfold-project__language-code">${t("taskfoldProject.languageShort")}</span>
      </button>
      <div class="taskfold-project__language-menu" role="menu" ?hidden=${!open}>
        ${options.map(
          ([locale, key]) => html`
            <button
              class="taskfold-project__language-item ${controller.locale === locale ? "tf-is-active" : ""}"
              type="button"
              role="menuitemradio"
              aria-checked=${controller.locale === locale ? "true" : "false"}
              ?disabled=${state.languageSwitching}
              @click=${() => {
                state.languageMenuOpen = false;
                if (controller.locale !== locale) {
                  controller.setLocale(locale);
                } else {
                  controller.requestUpdate();
                }
              }}
            >${t(key)}</button>
          `,
        )}
      </div>
    </div>
  `;
}

export function renderTaskfoldProjects(controller: TaskfoldProjectViewController): TemplateResult {
  const { state } = controller;
  const activeProject = state.screen !== "overview" ? state.project : null;
  const projectView =
    state.screen === "overview"
      ? renderOverview(controller)
      : state.screen === "workflow"
        ? renderWorkflow(controller)
        : !state.project
          ? html`<section class="taskfold-project__blank"><p>${t("taskfoldProject.emptyProject")}</p></section>`
          : state.screen === "board"
            ? renderBoard(controller)
            : state.screen === "graph"
              ? renderGraph(controller)
              : state.screen === "settings"
                ? renderSettings(controller)
                : state.screen === "trash"
                  ? renderTrash(controller)
                  : renderDocuments(controller);
  return html`
    <section class="taskfold-project" translate="no" lang=${controller.locale}>
      <header class="taskfold-project__topbar">
        <div class="taskfold-project__topbar-left">
          ${activeProject
            ? controller.projectManagementEnabled
              ? renderProjectSwitcher(controller)
              : html`
                  <div
                    class="taskfold-project__brand taskfold-project__brand--project"
                    title=${activeProject.board.currentObjective || boardName(activeProject.board)}
                  >
                    <span
                      class="taskfold-project__project-color"
                      ${styleProperties({ "--project-color": activeProject.board.color })}
                    ></span>
                    <strong class="taskfold-project__switcher-name">${boardName(activeProject.board)}</strong>
                  </div>
                `
            : html`
                <div class="taskfold-project__brand">
                  <strong>taskfold</strong>
                  ${!controller.projectManagementEnabled
                    ? html`<span>${t("taskfoldProject.title")}</span>`
                    : nothing}
                </div>
                ${controller.projectManagementEnabled ? renderProjectSwitcher(controller) : nothing}
              `}
          ${activeProject
            ? renderProjectTabs(controller)
            : !state.project && state.screen === "workflow"
              ? html`
                  <nav class="taskfold-project__tabs" aria-label=${t("taskfoldProject.title")}>
                    <button
                      type="button"
                      data-workflow-action="back-overview"
                      @click=${() => controller.setScreen("overview")}
                    >&larr; ${t("taskfoldProject.common.back")} · ${t("taskfoldProject.overview")}</button>
                    <button
                      class="tf-is-active"
                      type="button"
                      aria-current="page"
                      @click=${() => controller.setScreen("workflow")}
                    >${t("taskfoldProject.workflow")}</button>
                  </nav>
                `
              : nothing}
        </div>
        <div class="taskfold-project__topbar-actions">
          ${state.loading ? html`<span class="taskfold-project__refreshing">${t("taskfoldProject.loading")}</span>` : nothing}
          <button class="taskfold-project__refresh" type="button" title=${t("taskfoldProject.refresh")} @click=${controller.refresh}>
            &#8635;
          </button>
          ${renderLanguageSwitcher(controller)}
          ${state.languageError
            ? html`<span class="taskfold-project__language-error" role="status">${state.languageError}</span>`
            : nothing}
        </div>
      </header>
      ${!controller.connected
        ? html`<div class="tf-callout">${t("taskfoldProject.connectionRequired")}</div>`
        : nothing}
      ${state.error ? html`<div class="tf-callout tf-danger" role="alert">${state.error}</div>` : nothing}
      <main class="taskfold-project__main">
        ${projectView}
      </main>
      ${renderModal(controller)}
    </section>
  `;
}
