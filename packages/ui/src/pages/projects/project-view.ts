import { html, nothing, type TemplateResult } from "lit";
import "../../components/modal-dialog.ts";
import "../../components/markdown-editor.ts";
import "./graph-canvas.ts";
import "./graph-mind-canvas.ts";
import "../../styles/taskfold-project.css";
import { t, type TaskfoldLocale } from "../../i18n/index.ts";
import { renderIcon } from "../../lib/icons.ts";
import { popoverDismiss } from "../../lib/popover.ts";
import { styleProperties } from "../../lib/style-properties.ts";
import { renderBoard } from "./board-view.ts";
import { renderDocuments } from "./documents-view.ts";
import { renderGraph } from "./graph-view.ts";
import {
  renderOverview,
  renderProjectSwitcher,
} from "./overview-view.ts";
import {
  renderSettings,
  renderTrash,
} from "./settings-view.ts";
import { renderModal } from "./project-modals.ts";
import { boardName } from "./project-view-helpers.ts";
import { isTaskfoldGuideScreen } from "../../host.ts";
import { renderPstack, renderWorkflow } from "./workflow-view.ts";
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
  ["pstack", "taskfoldProject.pstack"],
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
        ${popoverDismiss(moreOpen, closeMore)}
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
          <span class="taskfold-project__tabs-more-caret" aria-hidden="true">
            ${renderIcon("chevron-down", { size: 12 })}
          </span>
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
      ${popoverDismiss(open, close)}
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
        ${renderIcon("globe", {
          size: 14,
          strokeWidth: 1.4,
          className: "taskfold-project__language-icon",
        })}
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
        : state.screen === "pstack"
        ? renderPstack(controller)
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
            : !state.project && isTaskfoldGuideScreen(state.screen)
              ? html`
                  <nav class="taskfold-project__tabs" aria-label=${t("taskfoldProject.title")}>
                    <button
                      type="button"
                      data-workflow-action="back-overview"
                      @click=${() => controller.setScreen("overview")}
                    >&larr; ${t("taskfoldProject.common.back")} · ${t("taskfoldProject.overview")}</button>
                    ${(["workflow", "pstack"] as const).map(
                      (screen) => html`
                        <button
                          class=${state.screen === screen ? "tf-is-active" : ""}
                          type="button"
                          aria-current=${state.screen === screen ? "page" : nothing}
                          @click=${() => controller.setScreen(screen)}
                        >${t(`taskfoldProject.${screen}`)}</button>
                      `,
                    )}
                  </nav>
                `
              : nothing}
        </div>
        <div class="taskfold-project__topbar-actions">
          ${state.loading ? html`<span class="taskfold-project__refreshing">${t("taskfoldProject.loading")}</span>` : nothing}
          <button
            class="taskfold-project__refresh"
            type="button"
            title=${t("taskfoldProject.refresh")}
            aria-label=${t("taskfoldProject.refresh")}
            @click=${controller.refresh}
          >${renderIcon("refresh", { size: 15 })}</button>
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
