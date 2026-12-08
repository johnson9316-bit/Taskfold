import { html, nothing } from "lit";
import { t } from "../../i18n/index.ts";
import { renderIcon } from "../../lib/icons.ts";
import { popoverDismiss } from "../../lib/popover.ts";
import { styleProperties } from "../../lib/style-properties.ts";
import {
  boardName,
  projectCardCount,
  renderOrderControls,
  reorderVisibleItemIds,
} from "./project-view-helpers.ts";
import type { TaskfoldProjectViewController } from "./project-view-types.ts";
import {
  buildEnvCheckItems,
  resolveWorkflowLocale,
  summarizeEnvCheckItems,
} from "./workflow-catalog.ts";

/** 总览页顶部 36px 紧凑流程向导条：保持单行紧凑高度，直接路由至流程向导标签页。 */
function renderWorkflowOverviewBar(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const locale = resolveWorkflowLocale(controller.locale);
  const env = state.workflowEnv;
  const envSummary = env
    ? summarizeEnvCheckItems(buildEnvCheckItems(env, locale), env, locale)
    : null;
  const visibleProjects = state.projects.filter(
    (project) => state.showArchivedProjects || !project.archivedAt,
  );
  const showQuickSetup = !env?.repo.hasDocsAgentsTracker || visibleProjects.length === 0;
  return html`
    <section
      class="taskfold-overview__workflow-bar"
      aria-label=${t("taskfoldProject.workflowView.overviewTitle")}
      title=${t("taskfoldProject.workflowView.overviewDescription")}
    >
      <div class="taskfold-overview__workflow-bar-copy">
        <span class="taskfold-overview__workflow-bar-title">
          ${t("taskfoldProject.workflowView.overviewTitle")}
        </span>
        ${envSummary
          ? html`
              <span class="taskfold-overview__workflow-bar-meta taskfold-workflow__ratio-badge tf-tone-${envSummary.tone}">
                ${t("taskfoldProject.workflowView.envReadyCount", {
                  ready: String(envSummary.readyCount),
                  total: String(envSummary.totalCount),
                })}
              </span>
            `
          : nothing}
      </div>
      <div class="taskfold-overview__workflow-bar-actions">
        ${showQuickSetup
          ? html`
              <button
                type="button"
                class="tf-btn tf-btn--ghost tf-btn--sm"
                data-workflow-action="quick-setup"
                @click=${() => {
                  if (controller.selectWorkflowRoute) {
                    controller.selectWorkflowRoute("init");
                  } else {
                    state.workflowRoute = "init";
                    state.workflowRouteAutoPicked = true;
                    state.workflowSelectedNode = "setup";
                  }
                  controller.setScreen("workflow");
                }}
              >${t("taskfoldProject.workflowView.setupShortcut")}</button>
            `
          : nothing}
        <button
          type="button"
          class="tf-btn tf-btn--sm"
          data-workflow-action="open-workflow"
          @click=${() => controller.setScreen("workflow")}
        >
          <span>${t("taskfoldProject.workflowView.openGuide")}</span>
          ${renderIcon("arrow-right", { size: 12 })}
        </button>
      </div>
    </section>
  `;
}

/** 顶栏左侧「项目」下拉：展示当前项目或全部项目总数，支持搜索、切换项目、返回总览、新建项目与排序。 */
export function renderProjectSwitcher(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const open = state.projectMenuOpen;
  const activeProject = state.screen !== "overview" ? state.project : null;
  const query = state.query.trim().toLocaleLowerCase();
  const projects = state.projects.filter((project) => {
    if (!state.showArchivedProjects && project.archivedAt) {
      return false;
    }
    return !query || `${project.name ?? ""} ${project.id}`.toLocaleLowerCase().includes(query);
  });
  const close = () => {
    if (state.projectMenuOpen) {
      state.projectMenuOpen = false;
      controller.requestUpdate();
    }
  };
  return html`
    <div
      class="taskfold-project__switcher"
      ${popoverDismiss(open, close)}
    >
      <button
        class="taskfold-project__switcher-trigger ${activeProject ? "tf-is-project" : ""} ${state.screen === "overview" ? "tf-is-active" : ""}"
        type="button"
        aria-haspopup="listbox"
        aria-expanded=${open}
        title=${activeProject?.board.currentObjective || activeProject?.board.name || t("taskfoldProject.allProjects")}
        @click=${(event: Event) => {
          state.projectMenuOpen = !open;
          state.tabsMoreOpen = false;
          state.languageMenuOpen = false;
          controller.requestUpdate();
          if (!open) {
            const root = (event.currentTarget as HTMLElement).parentElement;
            setTimeout(() => root?.querySelector<HTMLInputElement>("input[type=search]")?.focus(), 0);
          }
        }}
      >
        ${activeProject
          ? html`
              <span
                class="taskfold-project__project-color"
                ${styleProperties({ "--project-color": activeProject.board.color })}
              ></span>
              <span class="taskfold-project__switcher-name">${boardName(activeProject.board)}</span>
            `
          : html`
              <span>${t("taskfoldProject.allProjects")}</span>
              <strong>${state.projects.length}</strong>
            `}
        <span class="taskfold-project__switcher-caret" aria-hidden="true">
          ${renderIcon("chevron-down", { size: 12 })}
        </span>
      </button>
      ${open
        ? html`
            <div class="taskfold-project__switcher-menu" role="listbox">
              <button
                class="taskfold-project__nav-item ${state.screen === "overview" ? "tf-is-active" : ""}"
                type="button"
                @click=${() => {
                  close();
                  controller.setScreen("overview");
                }}
              >
                <span>${t("taskfoldProject.allProjects")}</span>
                <strong>${state.projects.length}</strong>
              </button>
              <label class="taskfold-project__search">
                <span class="taskfold-project__sr-only">${t("taskfoldProject.searchProjects")}</span>
                <input
                  type="search"
                  placeholder=${t("taskfoldProject.searchProjects")}
                  .value=${state.query}
                  @input=${(event: InputEvent) => {
                    state.query = (event.currentTarget as HTMLInputElement).value;
                    controller.requestUpdate();
                  }}
                />
              </label>
              <div class="taskfold-project__project-list" role="list">
                ${projects.length
                  ? projects.map((project) => {
                      const moveUp = reorderVisibleItemIds(state.projects, projects, project.id, -1);
                      const moveDown = reorderVisibleItemIds(state.projects, projects, project.id, 1);
                      return html`
                        <div class="taskfold-project__project-row" role="listitem">
                          <button
                            class="taskfold-project__nav-project ${state.selectedProjectId === project.id
                              ? "tf-is-selected"
                              : ""}"
                            type="button"
                            @click=${() => {
                              close();
                              controller.selectProject(project.id);
                            }}
                          >
                            <span class="taskfold-project__project-color" ${styleProperties({ "--project-color": project.color })}></span>
                            <span class="taskfold-project__nav-project-name">${boardName(project)}</span>
                            ${project.archivedAt
                              ? html`<small>${t("taskfoldProject.archived")}</small>`
                              : html`<small>${projectCardCount(project)}</small>`}
                          </button>
                          ${controller.projectManagementEnabled
                            ? renderOrderControls({
                                canMoveUp: Boolean(moveUp),
                                canMoveDown: Boolean(moveDown),
                                onMoveUp: () => moveUp && controller.reorderProjects(moveUp),
                                onMoveDown: () => moveDown && controller.reorderProjects(moveDown),
                              })
                            : nothing}
                        </div>
                      `;
                    })
                  : html`<p class="taskfold-project__empty-side">${t("taskfoldProject.emptyProject")}</p>`}
              </div>
              ${controller.projectManagementEnabled
                ? html`
                    <div class="taskfold-project__switcher-footer">
                      <label class="taskfold-project__checkbox">
                        <input
                          type="checkbox"
                          .checked=${state.showArchivedProjects}
                          @change=${(event: Event) => {
                            state.showArchivedProjects = (event.currentTarget as HTMLInputElement).checked;
                            controller.requestUpdate();
                          }}
                        />
                        ${t("taskfoldProject.includeArchived")}
                      </label>
                      <button
                        class="tf-btn taskfold-project__switcher-create"
                        type="button"
                        ?disabled=${!controller.connected}
                        @click=${() => {
                          close();
                          controller.openModal({ kind: "project" });
                        }}
                      >${renderIcon("plus", { size: 12 })}<span>${t("taskfoldProject.newProject")}</span></button>
                    </div>
                  `
                : nothing}
            </div>
          `
        : nothing}
    </div>
  `;
}

export function renderOverview(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const projects = state.projects.filter(
    (project) => state.showArchivedProjects || !project.archivedAt,
  );
  return html`
    <section class="taskfold-project__overview" aria-label=${t("taskfoldProject.overview")}>
      <div class="taskfold-project__section-heading">
        <div>
          <h1>${t("taskfoldProject.allProjects")}</h1>
        </div>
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
      </div>
      ${renderWorkflowOverviewBar(controller)}
      ${projects.length
        ? html`
            <div class="taskfold-project__overview-grid">
              ${projects.map(
                (project) => html`
                  <article
                    class="taskfold-project__overview-item ${project.archivedAt ? "tf-is-archived" : ""}"
                    role="button"
                    tabindex="0"
                    aria-label=${boardName(project)}
                    @click=${() => controller.selectProject(project.id)}
                    @keydown=${(event: KeyboardEvent) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        controller.selectProject(project.id);
                      }
                    }}
                  >
                    <div class="taskfold-project__overview-item-top">
                      <span class="taskfold-project__project-color" ${styleProperties({ "--project-color": project.color })}></span>
                      <span class="taskfold-project__overview-item-id">${project.id}</span>
                      ${project.archivedAt
                        ? html`<span class="taskfold-project__badge">${t("taskfoldProject.archived")}</span>`
                        : nothing}
                    </div>
                    <h2>${boardName(project)}</h2>
                    <p>${project.currentObjective || project.description || "\u00a0"}</p>
                    <footer>
                      <span>${t("taskfoldProject.cards", { count: String(project.active) })}</span>
                      <span>${project.version || ""}</span>
                    </footer>
                  </article>
                `,
              )}
            </div>
          `
        : html`
            <div class="taskfold-project__blank">
              ${controller.projectManagementEnabled
                ? html`
                    <p>${t("taskfoldProject.emptyOverview")}</p>
                    <button
                      class="tf-btn tf-btn--primary"
                      type="button"
                      ?disabled=${!controller.connected}
                      @click=${() => controller.openModal({ kind: "project" })}
                    >
                      ${t("taskfoldProject.newProject")}
                    </button>
                  `
                : html`<p>${t("taskfoldProject.emptyWorkspace")}</p>`}
            </div>
          `}
    </section>
  `;
}
