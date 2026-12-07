import { html, nothing } from "lit";
import {
  TASKFOLD_STATUS_CATEGORIES,
  TASKFOLD_STATUS_ROLES,
  type TaskfoldStatusCategory,
  type TaskfoldStatusDefinition,
  type TaskfoldStatusRole,
} from "@taskfold/core/contract/index.js";
import { TASKFOLD_STATUS_ID_PATTERN } from "@taskfold/core/status-registry.js";
import { t } from "../../i18n/index.ts";
import {
  defaultStatusLabel,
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
import { renderWorkflowOverviewBanner } from "./workflow-view.ts";

const NEW_STATUS_FORM_ID = "taskfold-new-status";

/** 顶栏「全部项目」下拉：搜索、切换项目、调整顺序、显示已归档，替代原来占一整行的项目工具栏。 */
export function renderProjectSwitcher(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const open = state.projectMenuOpen;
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
        class="tf-btn taskfold-project__all-projects ${state.screen === "overview" ? "tf-is-active" : ""}"
        type="button"
        aria-haspopup="listbox"
        aria-expanded=${open}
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
        <span>${t("taskfoldProject.allProjects")}</span>
        <strong>${state.projects.length}</strong>
        <span aria-hidden="true">&#9662;</span>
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
              >${t("taskfoldProject.overview")}</button>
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
          <p>${t("taskfoldProject.title")}</p>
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
      ${renderWorkflowOverviewBanner(controller)}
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
          <p>${project.board.id}</p>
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

/** 状态设置页（需求/22-状态模型）：类别固定，状态名、顺序、颜色、角色由项目自己定。 */
export function renderStatuses(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const project = state.project;
  if (!project) {
    return nothing;
  }
  const registry = statusRegistryOf(project);
  const rows = state.statusDraft ?? registry.list.map((status) => ({ ...status }));
  const dirty = state.statusDraft !== null;
  const archived = Boolean(project.board.archivedAt);
  const disabled = state.busy || !controller.connected || archived;
  const usage = new Map<string, number>();
  for (const card of project.cards) {
    usage.set(card.status, (usage.get(card.status) ?? 0) + 1);
  }
  const change = (index: number, update: (row: TaskfoldStatusDefinition) => void) => {
    const next = rows.map((row) => ({ ...row }));
    update(next[index]!);
    state.statusDraft = next;
    state.statusError = null;
    controller.requestUpdate();
  };
  /** 角色与默认状态在项目里只能各有一个：给这一行设置时从别处摘掉。 */
  const exclusive = (next: TaskfoldStatusDefinition[], row: TaskfoldStatusDefinition) => {
    for (const other of next) {
      if (other.id === row.id) continue;
      if (row.role && other.role === row.role) delete other.role;
      if (row.default && other.default) delete other.default;
    }
  };
  const move = (index: number, delta: number) => {
    const next = rows.map((row) => ({ ...row }));
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    state.statusDraft = next;
    controller.requestUpdate();
  };
  const addStatus = (event: SubmitEvent) => {
    event.preventDefault();
    const form = readForm(event);
    const id = (form.id ?? "").trim();
    if (!TASKFOLD_STATUS_ID_PATTERN.test(id)) {
      state.statusError = t("taskfoldProject.statusSettings.invalidId");
    } else if (rows.some((row) => row.id === id)) {
      state.statusError = t("taskfoldProject.statusSettings.duplicateId", { id });
    } else {
      const category = form.category as TaskfoldStatusCategory;
      const created: TaskfoldStatusDefinition = {
        id,
        category,
        ...(form.name?.trim() ? { name: form.name.trim() } : {}),
      };
      const lastOfCategory = rows.findLastIndex((row) => row.category === category);
      const next = rows.map((row) => ({ ...row }));
      next.splice(lastOfCategory + 1, 0, created);
      state.statusDraft = next;
      state.statusError = null;
      (event.currentTarget as HTMLFormElement).reset();
    }
    controller.requestUpdate();
  };
  const preview = state.statusMigration;
  return html`
    <section class="taskfold-project__statuses">
      <div class="taskfold-project__section-heading">
        <div>
          <h1>${t("taskfoldProject.statusSettings.title")}</h1>
          <p>${t("taskfoldProject.statusSettings.intro")}</p>
        </div>
        <div class="taskfold-project__form-actions">
          ${dirty
            ? html`<button class="tf-btn" type="button" ?disabled=${state.busy}
                @click=${() => { state.statusDraft = null; state.statusError = null; controller.requestUpdate(); }}
              >${t("taskfoldProject.statusSettings.discard")}</button>`
            : nothing}
          <button class="tf-btn tf-btn--primary" type="button" ?disabled=${disabled || !dirty}
            @click=${() => controller.saveStatuses(rows)}
          >${t("taskfoldProject.statusSettings.save")}</button>
        </div>
      </div>
      ${state.statusError ? html`<div class="tf-callout tf-callout--danger" role="alert">${state.statusError}</div>` : nothing}
      ${!project.statusesConfigured
        ? html`
            <div class="tf-callout taskfold-project__status-migrate">
              <strong>${t("taskfoldProject.statusSettings.unconfiguredTitle")}</strong>
              <p>${t("taskfoldProject.statusSettings.unconfiguredBody")}</p>
              ${preview
                ? html`<p class="taskfold-project__status-preview">${preview.rewrites.length === 0
                    ? t("taskfoldProject.statusSettings.previewNone", { total: String(preview.total) })
                    : t("taskfoldProject.statusSettings.previewRewrites", { total: String(preview.total), count: String(preview.rewrites.length) })}</p>
                  <ul>${preview.rewrites.map((rewrite) => html`<li>${project.cards.find((card) => card.id === rewrite.cardId)?.title ?? rewrite.cardId}: ${statusLabel(rewrite.from, registry, t)} → ${statusLabel(rewrite.to, registry, t)}</li>`)}</ul>`
                : nothing}
              <div class="taskfold-project__form-actions">
                <button class="tf-btn" type="button" ?disabled=${disabled}
                  @click=${controller.previewStatusMigration}>${t("taskfoldProject.statusSettings.preview")}</button>
                <button class="tf-btn tf-btn--primary" type="button" ?disabled=${disabled}
                  @click=${controller.migrateStatuses}>${t("taskfoldProject.statusSettings.migrate")}</button>
              </div>
            </div>
          `
        : nothing}
      <ul class="taskfold-project__status-list">
        ${rows.map((row, index) => {
          const count = usage.get(row.id) ?? 0;
          return html`
            <li class="taskfold-project__status-row" data-status-id=${row.id}>
              <input class="taskfold-project__status-color" type="color" aria-label=${t("taskfoldProject.statusSettings.color")}
                .value=${row.color && /^#[0-9a-fA-F]{6}$/.test(row.color) ? row.color : "#8b8f99"}
                ?disabled=${disabled}
                @input=${(event: Event) => change(index, (target) => { target.color = (event.currentTarget as HTMLInputElement).value; })} />
              <input class="taskfold-project__status-name" type="text" maxlength="40"
                aria-label=${t("taskfoldProject.statusSettings.name")}
                placeholder=${defaultStatusLabel(row.id, t)}
                .value=${row.name ?? ""} ?disabled=${disabled}
                @input=${(event: Event) => change(index, (target) => {
                  const value = (event.currentTarget as HTMLInputElement).value.trim();
                  if (value) target.name = value; else delete target.name;
                })} />
              <code class="taskfold-project__status-id" title=${t("taskfoldProject.statusSettings.idHelp")}>${row.id}</code>
              <select aria-label=${t("taskfoldProject.statusSettings.category")} ?disabled=${disabled}
                @change=${(event: Event) => change(index, (target) => {
                  target.category = (event.currentTarget as HTMLSelectElement).value as TaskfoldStatusCategory;
                  if (target.category !== "unstarted") delete target.default;
                })}>
                ${TASKFOLD_STATUS_CATEGORIES.map((category) => html`<option value=${category} ?selected=${row.category === category}>${t(`taskfoldProject.statusCategory.${category}`)}</option>`)}
              </select>
              <select aria-label=${t("taskfoldProject.statusSettings.role")} ?disabled=${disabled}
                @change=${(event: Event) => {
                  const value = (event.currentTarget as HTMLSelectElement).value as TaskfoldStatusRole | "";
                  const next = rows.map((entry) => ({ ...entry }));
                  if (value) next[index]!.role = value; else delete next[index]!.role;
                  exclusive(next, next[index]!);
                  state.statusDraft = next;
                  controller.requestUpdate();
                }}>
                <option value="" ?selected=${!row.role}>${t("taskfoldProject.statusSettings.roleNone")}</option>
                ${TASKFOLD_STATUS_ROLES.map((role) => html`<option value=${role} ?selected=${row.role === role}>${t(`taskfoldProject.statusSettings.role_${role}`)}</option>`)}
              </select>
              ${row.category === "unstarted"
                ? html`<label class="taskfold-project__status-default" title=${t("taskfoldProject.statusSettings.defaultHelp")}>
                    <input type="radio" name="taskfold-status-default" ?checked=${Boolean(row.default)}
                      ?disabled=${disabled}
                      @change=${() => {
                        const next = rows.map((entry) => ({ ...entry }));
                        next[index]!.default = true;
                        exclusive(next, next[index]!);
                        state.statusDraft = next;
                        controller.requestUpdate();
                      }} />
                    ${t("taskfoldProject.statusSettings.default")}
                  </label>`
                : html`<span></span>`}
              <span class="taskfold-project__status-count" title=${t("taskfoldProject.statusSettings.usedBy", { count: String(count) })}>${count}</span>
              ${renderOrderControls({
                canMoveUp: !disabled && index > 0,
                canMoveDown: !disabled && index < rows.length - 1,
                onMoveUp: () => move(index, -1),
                onMoveDown: () => move(index, 1),
              })}
              <button class="taskfold-project__icon-button" type="button" ?disabled=${disabled || dirty}
                title=${dirty ? t("taskfoldProject.statusSettings.saveFirst") : t("taskfoldProject.statusSettings.delete")}
                aria-label=${t("taskfoldProject.statusSettings.delete")}
                @click=${() => controller.openModal({ kind: "status-delete", statusId: row.id })}>&times;</button>
            </li>
          `;
        })}
      </ul>
      <form id=${NEW_STATUS_FORM_ID} class="taskfold-project__status-add" @submit=${addStatus}>
        <input name="id" type="text" required maxlength="40"
          placeholder=${t("taskfoldProject.statusSettings.idPlaceholder")}
          aria-label=${t("taskfoldProject.statusSettings.idPlaceholder")} ?disabled=${disabled} />
        <input name="name" type="text" maxlength="40"
          placeholder=${t("taskfoldProject.statusSettings.namePlaceholder")}
          aria-label=${t("taskfoldProject.statusSettings.name")} ?disabled=${disabled} />
        <select name="category" aria-label=${t("taskfoldProject.statusSettings.category")} ?disabled=${disabled}>
          ${TASKFOLD_STATUS_CATEGORIES.map((category) => html`<option value=${category} ?selected=${category === "started"}>${t(`taskfoldProject.statusCategory.${category}`)}</option>`)}
        </select>
        <button class="tf-btn" type="submit" ?disabled=${disabled}>${t("taskfoldProject.statusSettings.add")}</button>
      </form>
      <p class="taskfold-project__status-note">${t("taskfoldProject.statusSettings.categoryNote")}</p>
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
