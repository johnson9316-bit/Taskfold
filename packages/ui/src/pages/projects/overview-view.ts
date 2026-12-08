import { html, nothing } from "lit";
import { t } from "../../i18n/index.ts";
import { renderIcon } from "../../lib/icons.ts";
import { popoverDismiss } from "../../lib/popover.ts";
import {
  displayStatusId,
  statusLabel,
  statusRegistryOf,
} from "../../lib/statuses.ts";
import { styleProperties } from "../../lib/style-properties.ts";
import {
  boardName,
  isArchivedCard,
  projectCardCount,
  readForm,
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
                class="tf-btn tf-btn--sm"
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
          class="tf-btn tf-btn--primary tf-btn--sm"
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

export function renderSettings(controller: TaskfoldProjectViewController) {
  const project = controller.state.project;
  if (!project) {
    return nothing;
  }
  const workspacePath = project.board.defaultWorkspace?.path ?? "";
  return html`
    <section class="taskfold-project__settings">
      <div class="taskfold-project__section-heading">
        <div>
          <h1>${t("taskfoldProject.projectSettings")}</h1>
          <p>${t("taskfoldProject.projectId")}: <code>${project.board.id}</code></p>
        </div>
        ${project.board.archivedAt
          ? html`
              <button class="tf-btn" type="button" @click=${() => controller.archiveProject(false)}>
                ${t("taskfoldProject.restoreProject")}
              </button>
            `
          : html`
              <button class="tf-btn tf-btn--danger" type="button" @click=${() => controller.archiveProject(true)}>
                ${t("taskfoldProject.archiveProject")}
              </button>
            `}
      </div>
      <form
        class="taskfold-project__settings-form"
        @submit=${(event: SubmitEvent) => {
          event.preventDefault();
          controller.updateProject(readForm(event));
        }}
      >
        <label>
          ${t("taskfoldProject.projectName")}
          <input name="name" required .value=${project.board.name ?? ""} />
        </label>
        <label>
          ${t("taskfoldProject.version")}
          <input name="version" .value=${project.board.version ?? ""} />
        </label>
        <label class="taskfold-project__wide-field">
          ${t("taskfoldProject.currentObjective")}
          <textarea name="currentObjective" .value=${project.board.currentObjective ?? ""}></textarea>
        </label>
        <label class="taskfold-project__wide-field">
          ${t("taskfoldProject.coreValue")}
          <textarea name="coreValue" .value=${project.board.coreValue ?? ""}></textarea>
        </label>
        <label>
          ${t("taskfoldProject.sourceOfTruth")}
          <input name="sourceOfTruth" type="url" .value=${project.board.sourceOfTruth ?? ""} />
        </label>
        <label>
          ${t("taskfoldProject.repositoryUrl")}
          <input name="repositoryUrl" type="url" .value=${project.board.repositoryUrl ?? ""} />
        </label>
        <label>
          ${t("taskfoldProject.planningPath")}
          <input name="planningPath" .value=${project.board.planningPath ?? ""} />
        </label>
        <label>
          ${t("taskfoldProject.homepageUrl")}
          <input name="homepageUrl" type="url" .value=${project.board.homepageUrl ?? ""} />
        </label>
        <label class="taskfold-project__wide-field">
          ${t("taskfoldProject.defaultWorkspace")}
          <input name="workspacePath" .value=${workspacePath} />
          <small>${t("taskfoldProject.defaultWorkspaceHelp")}</small>
        </label>
        <div class="taskfold-project__form-actions">
          <button class="tf-btn tf-btn--primary" type="submit" ?disabled=${controller.state.busy}>
            ${t("taskfoldProject.updateProject")}
          </button>
        </div>
      </form>
    </section>
  `;
}

/**
 * 回收站：卡片的「归档」就是移入回收站（`metadata.archivedAt`），看板 / 列表 / 图谱都不显示它。
 * 这里列出全部已移入的卡，可以恢复，或彻底删除（走既有的 `deleteCard`，带确认框）。
 */
export function renderTrash(controller: TaskfoldProjectViewController) {
  const project = controller.state.project;
  if (!project) {
    return nothing;
  }
  const registry = statusRegistryOf(project);
  const trashed = project.cards
    .filter(isArchivedCard)
    .toSorted((left, right) => (right.metadata?.archivedAt ?? 0) - (left.metadata?.archivedAt ?? 0));
  const disabled = Boolean(project.board.archivedAt) || !controller.connected || controller.state.busy;
  return html`
    <section class="taskfold-project__trash">
      <div class="taskfold-project__section-heading">
        <div>
          <h1>${t("taskfoldProject.trash")}</h1>
          <p>${t("taskfoldProject.trashHint")}</p>
        </div>
      </div>
      <div class="taskfold-project__list" aria-label=${t("taskfoldProject.trash")}>
        ${trashed.length === 0
          ? html`<p class="taskfold-project__empty-column">${t("taskfoldProject.trashEmpty")}</p>`
          : html`
              <table>
                <thead>
                  <tr>
                    <th scope="col">${t("taskfoldProject.cardNumber")}</th>
                    <th scope="col">${t("taskfoldProject.columnTitle")}</th>
                    <th scope="col">${t("taskfoldProject.status")}</th>
                    <th scope="col">${t("taskfoldProject.trashedAt")}</th>
                    <th scope="col"><span class="taskfold-project__sr-only">${t("taskfoldProject.trashActions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  ${trashed.map((card) => html`
                    <tr class="taskfold-project__list-row">
                      <td class="taskfold-project__list-number">${card.displayId ?? "—"}</td>
                      <td class="taskfold-project__list-title">
                        <button type="button" @click=${() => controller.openModal({ kind: "card-detail", cardId: card.id })}>${card.title}</button>
                      </td>
                      <td>${statusLabel(displayStatusId(card, registry), registry, t)}</td>
                      <td>${card.metadata?.archivedAt ? new Date(card.metadata.archivedAt).toLocaleString(controller.locale) : "—"}</td>
                      <td class="taskfold-project__trash-actions">
                        <button class="tf-btn" type="button" ?disabled=${disabled} @click=${() => controller.archiveCard(card.id, false)}>${t("taskfoldProject.restoreCard")}</button>
                        <button class="tf-btn tf-btn--danger" type="button" ?disabled=${disabled} @click=${() => controller.deleteCard(card.id)}>${t("taskfoldProject.deleteForever")}</button>
                      </td>
                    </tr>`)}
                </tbody>
              </table>
            `}
      </div>
    </section>
  `;
}
