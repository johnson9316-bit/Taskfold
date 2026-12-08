import { html, nothing } from "lit";
import { t } from "../../i18n/index.ts";
import {
  displayStatusId,
  statusLabel,
  statusRegistryOf,
} from "../../lib/statuses.ts";
import {
  isArchivedCard,
  readForm,
} from "./project-view-helpers.ts";
import type { TaskfoldProjectViewController } from "./project-view-types.ts";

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
              <button class="tf-btn tf-btn--sm" type="button" @click=${() => controller.archiveProject(false)}>
                ${t("taskfoldProject.restoreProject")}
              </button>
            `
          : html`
              <button class="tf-btn tf-btn--danger tf-btn--sm" type="button" @click=${() => controller.archiveProject(true)}>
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
                    <th scope="col" class="taskfold-project__trash-number">${t("taskfoldProject.cardNumber")}</th>
                    <th scope="col">${t("taskfoldProject.columnTitle")}</th>
                    <th scope="col" class="taskfold-project__trash-status">${t("taskfoldProject.status")}</th>
                    <th scope="col" class="taskfold-project__trash-time">${t("taskfoldProject.trashedAt")}</th>
                    <th scope="col" class="taskfold-project__trash-actions-col"><span class="taskfold-project__sr-only">${t("taskfoldProject.trashActions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  ${trashed.map((card) => html`
                    <tr class="taskfold-project__list-row">
                      <td class="taskfold-project__list-number taskfold-project__trash-number">${card.displayId ?? "—"}</td>
                      <td class="taskfold-project__list-title">
                        <button type="button" @click=${() => controller.openModal({ kind: "card-detail", cardId: card.id })}>${card.title}</button>
                      </td>
                      <td class="taskfold-project__trash-status">${statusLabel(displayStatusId(card, registry), registry, t)}</td>
                      <td class="taskfold-project__trash-time">${card.metadata?.archivedAt ? new Date(card.metadata.archivedAt).toLocaleString(controller.locale || undefined, { dateStyle: "short", timeStyle: "short" }) : "—"}</td>
                      <td class="taskfold-project__trash-actions">
                        <div class="taskfold-project__trash-actions-group">
                          <button class="tf-btn tf-btn--sm" type="button" ?disabled=${disabled} @click=${() => controller.archiveCard(card.id, false)}>${t("taskfoldProject.restoreCard")}</button>
                          <button class="tf-btn tf-btn--ghost tf-btn--sm taskfold-project__trash-delete" type="button" ?disabled=${disabled} @click=${() => controller.deleteCard(card.id)}>${t("taskfoldProject.deleteForever")}</button>
                        </div>
                      </td>
                    </tr>`)}
                </tbody>
              </table>
            `}
      </div>
    </section>
  `;
}
