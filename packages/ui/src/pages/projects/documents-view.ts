import { html, nothing } from "lit";
import { isTaskfoldDocumentImageRef } from "@taskfold/core/card-image-ref.js";
import type {
  TaskfoldProjectDocument,
  TaskfoldProjectDocumentSection,
  TaskfoldProjectDocumentSource,
  TaskfoldProjectDocumentType,
} from "@taskfold/core/contract/index.js";
import { t } from "../../i18n/index.ts";
import { renderIcon } from "../../lib/icons.ts";
import { hydrateMarkdownImages, renderTaskfoldMarkdown } from "../../lib/markdown.ts";
import {
  renderOrderControls,
  reorderVisibleItemIds,
} from "./project-view-helpers.ts";
import type {
  TaskfoldProjectUiState,
  TaskfoldProjectViewController,
} from "./project-view-types.ts";

export const DOCUMENT_SECTIONS: readonly TaskfoldProjectDocumentSection[] = [
  "project",
  "codebase",
  "environment",
  "knowledge",
];
export const DOCUMENT_TYPES: readonly TaskfoldProjectDocumentType[] = [
  "markdown",
  "json",
  "link",
  "path",
  "secret_ref",
];
const DOCUMENT_SOURCES: readonly TaskfoldProjectDocumentSource[] = ["project", "ai_system"];

export function sectionLabel(section: TaskfoldProjectDocumentSection): string {
  return t(
    `taskfoldProject.section${section[0]?.toUpperCase() ?? ""}${section.slice(1)}`,
  );
}

export function documentTypeLabel(type: TaskfoldProjectDocumentType): string {
  const key =
    type === "secret_ref"
      ? "SecretRef"
      : `${type[0]?.toUpperCase() ?? ""}${type.slice(1)}`;
  return t(`taskfoldProject.type${key}`);
}

export function documentTargetLabel(type: TaskfoldProjectDocumentType): string {
  switch (type) {
    case "path":
      return t("taskfoldProject.documentTarget");
    case "link":
      return t("taskfoldProject.documentTargetLink");
    case "secret_ref":
      return t("taskfoldProject.documentTargetSecretRef");
    case "markdown":
    case "json":
    default:
      return t("taskfoldProject.documentTargetGeneric");
  }
}

export function documentTargetPlaceholder(type: TaskfoldProjectDocumentType): string {
  switch (type) {
    case "path":
      return t("taskfoldProject.documentTargetPlaceholderPath");
    case "link":
      return t("taskfoldProject.documentTargetPlaceholderLink");
    case "secret_ref":
      return t("taskfoldProject.documentTargetPlaceholderSecretRef");
    case "markdown":
    case "json":
    default:
      return t("taskfoldProject.documentTargetPlaceholderOptional");
  }
}

function formatJsonDocumentContent(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return "";
  }
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return raw ?? "";
  }
}

function documentSourceLabel(source: TaskfoldProjectDocumentSource): string {
  return t(`taskfoldProject.source${source === "ai_system" ? "AiSystem" : "Project"}`);
}

function documentPathLabel(
  target: string | undefined,
  workspacePath: string | undefined,
): string | undefined {
  if (!target || !workspacePath) {
    return target;
  }
  const normalizedWorkspace = workspacePath.replace(/[\\/]+$/, "");
  const normalizedTarget = target.replace(/\\/g, "/");
  const normalizedRoot = normalizedWorkspace.replace(/\\/g, "/");
  if (normalizedTarget === normalizedRoot) {
    return ".";
  }
  if (normalizedTarget.startsWith(`${normalizedRoot}/`)) {
    return normalizedTarget.slice(normalizedRoot.length + 1);
  }
  return normalizedTarget.split("/").at(-1) || target;
}

type DocumentIndexGroup = {
  id: string;
  label: string;
  documents: TaskfoldProjectDocument[];
};

function documentIndexGroups(
  documents: TaskfoldProjectDocument[],
): DocumentIndexGroup[] {
  return [
    {
      id: "project",
      label: t("taskfoldProject.groupProject"),
      documents: documents.filter(
        (document) => document.source === "project" && document.section === "project",
      ),
    },
    {
      id: "ai-system",
      label: t("taskfoldProject.groupAiSystem"),
      documents: documents.filter((document) => document.source === "ai_system"),
    },
    {
      id: "codebase",
      label: sectionLabel("codebase"),
      documents: documents.filter(
        (document) => document.source === "project" && document.section === "codebase",
      ),
    },
    {
      id: "environment",
      label: sectionLabel("environment"),
      documents: documents.filter(
        (document) => document.source === "project" && document.section === "environment",
      ),
    },
    {
      id: "knowledge",
      label: sectionLabel("knowledge"),
      documents: documents.filter(
        (document) => document.source === "project" && document.section === "knowledge",
      ),
    },
  ];
}

function renderDocumentIndex(
  controller: TaskfoldProjectViewController,
  documents: TaskfoldProjectDocument[],
) {
  const { state } = controller;
  const workspacePath = state.project?.board.defaultWorkspace?.path;
  return html`
    <nav class="taskfold-project__document-index">
      ${documentIndexGroups(documents).map(
        (group) => html`
          <details class="taskfold-project__document-group" open>
            <summary>
              <span>${group.label}</span>
              <small>${group.documents.length}</small>
            </summary>
            ${group.documents.length
              ? html`
                  <div class="taskfold-project__document-list">
                    ${group.documents.map(
                      (document) => html`
                        <button
                          class="taskfold-project__document-index-item ${document.hiddenAt
                            ? "tf-is-hidden"
                            : ""} ${document.id === state.selectedDocumentId ? "tf-is-selected" : ""}"
                          type="button"
                          aria-current=${document.id === state.selectedDocumentId ? "true" : nothing}
                          title=${(document.type === "path"
                            ? documentPathLabel(document.target, workspacePath)
                            : document.target) ?? documentTypeLabel(document.type)}
                          @click=${() => controller.openDocument(document.id)}
                        >
                          ${document.title}
                        </button>
                      `,
                    )}
                  </div>
                `
              : html`<p class="taskfold-project__empty-column">${t(
                  "taskfoldProject.noDocuments",
                )}</p>`}
          </details>
        `,
      )}
    </nav>
  `;
}

export function renderDocuments(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const project = state.project;
  if (!project) {
    return nothing;
  }
  const query = state.documentQuery.trim().toLocaleLowerCase();
  const visibleDocuments = state.documents.filter((document) => {
    if (!state.showHiddenDocuments && document.hiddenAt) {
      return false;
    }
    if (state.documentSourceFilter !== "all" && document.source !== state.documentSourceFilter) {
      return false;
    }
    return (
      !query ||
      `${document.title} ${document.key} ${document.summary ?? ""} ${document.target ?? ""}`
        .toLocaleLowerCase()
        .includes(query)
    );
  });
  return html`
    <section class="taskfold-project__documents">
      <div class="taskfold-project__documents-controls">
        <div class="taskfold-project__documents-filters">
          <label class="taskfold-project__document-search">
            <span class="taskfold-project__sr-only">${t("taskfoldProject.searchDocuments")}</span>
            <input
              type="search"
              placeholder=${t("taskfoldProject.searchDocuments")}
              .value=${state.documentQuery}
              @input=${(event: InputEvent) => {
                state.documentQuery = (event.currentTarget as HTMLInputElement).value;
                controller.requestUpdate();
              }}
            />
          </label>
          <select
            class="taskfold-project__document-source-filter"
            aria-label=${t("taskfoldProject.documentSource")}
            .value=${state.documentSourceFilter}
            @change=${(event: Event) => {
              state.documentSourceFilter = (event.currentTarget as HTMLSelectElement)
                .value as TaskfoldProjectUiState["documentSourceFilter"];
              controller.requestUpdate();
            }}
          >
            <option value="all">${t("taskfoldProject.allDocumentSources")}</option>
            ${DOCUMENT_SOURCES.map(
              (source) =>
                html`<option value=${source}>${documentSourceLabel(source)}</option>`,
            )}
          </select>
          <label class="taskfold-project__checkbox">
            <input
              type="checkbox"
              .checked=${state.showHiddenDocuments}
              @change=${(event: Event) => {
                state.showHiddenDocuments = (event.currentTarget as HTMLInputElement).checked;
                controller.requestUpdate();
              }}
            />
            ${t("taskfoldProject.showHidden")}
          </label>
        </div>
        <div class="taskfold-project__heading-actions">
          <button
            class="tf-btn tf-btn--primary tf-btn--sm"
            type="button"
            @click=${() => controller.openModal({ kind: "document" })}
          >
            ${t("taskfoldProject.addDocument")}
          </button>
        </div>
      </div>
      <div class="taskfold-project__document-workspace">
        ${renderDocumentIndex(controller, visibleDocuments)}
        ${renderDocumentPreview(controller)}
      </div>
    </section>
  `;
}

function renderDocumentPreviewBody(
  controller: TaskfoldProjectViewController,
  document: TaskfoldProjectDocument,
  content: string,
) {
  if (document.type === "link") {
    const target = document.target?.trim() ?? "";
    const safeHref = /^https?:\/\//i.test(target) ? target : undefined;
    if (!document.summary && !target) {
      return html`<p class="taskfold-project__document-reader-message">${t(
        "taskfoldProject.noDocumentContent",
      )}</p>`;
    }
    return html`
      <div class="taskfold-project__document-meta-preview">
        ${document.summary
          ? html`<p class="taskfold-project__document-summary">${document.summary}</p>`
          : nothing}
        ${safeHref
          ? html`
              <p class="taskfold-project__document-link-row">
                <a
                  class="taskfold-project__document-link"
                  href=${safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                >${safeHref}</a>
              </p>
            `
          : target
            ? html`<p class="taskfold-project__document-link-row"><code>${target}</code></p>`
            : nothing}
      </div>
    `;
  }
  if (document.type === "json") {
    const formatted = formatJsonDocumentContent(document.content);
    if (!document.summary && !formatted) {
      return html`<p class="taskfold-project__document-reader-message">${t(
        "taskfoldProject.noDocumentContent",
      )}</p>`;
    }
    return html`
      <div class="taskfold-project__document-meta-preview">
        ${document.summary
          ? html`<p class="taskfold-project__document-summary">${document.summary}</p>`
          : nothing}
        ${formatted
          ? html`<pre class="taskfold-project__document-code"><code>${formatted}</code></pre>`
          : nothing}
      </div>
    `;
  }
  if (document.type === "secret_ref") {
    const target = document.target?.trim() ?? "";
    if (!document.summary && !target) {
      return html`<p class="taskfold-project__document-reader-message">${t(
        "taskfoldProject.noDocumentContent",
      )}</p>`;
    }
    return html`
      <div class="taskfold-project__document-meta-preview">
        ${document.summary
          ? html`<p class="taskfold-project__document-summary">${document.summary}</p>`
          : nothing}
        ${target
          ? html`
              <div class="taskfold-project__document-secret-ref">
                <span>${t("taskfoldProject.secretRefKey")}</span>
                <code>${target}</code>
              </div>
            `
          : nothing}
      </div>
    `;
  }
  return html`<article
    class="taskfold-markdown"
    ${hydrateMarkdownImages((ref) => controller.documentImages.resolve(document.id, ref))}
  >${renderTaskfoldMarkdown(content, { documentImages: true })}</article>`;
}

function renderDocumentPreview(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const document =
    state.documents.find((candidate) => candidate.id === state.selectedDocumentId) ?? null;
  if (!document) {
    return html`
      <section class="taskfold-project__document-reader tf-is-empty">
        <p>${t("taskfoldProject.selectDocument")}</p>
      </section>
    `;
  }
  const preview = state.documentPreview;
  const editable =
    document.type === "markdown" || (document.type === "path" && preview?.source === "path");
  const draftContent = state.documentDraft;
  const dirty = draftContent !== null && draftContent !== preview?.content;
  const showEditButton = editable && !state.documentEditing;
  const showTextActions = showEditButton || dirty;
  const content = draftContent ?? preview?.content ?? "";
  const sectionDocuments = state.documents.filter(
    (candidate) => candidate.section === document.section,
  );
  const sameSourceDocuments = sectionDocuments.filter(
    (candidate) => candidate.source === document.source,
  );
  const moveUp = reorderVisibleItemIds(sectionDocuments, sameSourceDocuments, document.id, -1);
  const moveDown = reorderVisibleItemIds(sectionDocuments, sameSourceDocuments, document.id, 1);
  const displayPath =
    document.type === "path"
      ? documentPathLabel(
          preview?.path ?? document.target,
          state.project?.board.defaultWorkspace?.path,
        )
      : document.target;
  return html`
    <section class="taskfold-project__document-reader">
      <header>
        <div class="taskfold-project__document-reader-title">
          <div class="taskfold-project__document-reader-heading">
            <h2>${document.title}</h2>
            <span class="taskfold-project__document-source-tag">${documentSourceLabel(
              document.source,
            )}</span>
            ${dirty
              ? html`<span class="taskfold-project__document-unsaved">${t(
                  "taskfoldProject.unsavedDocument",
                )}</span>`
              : nothing}
          </div>
          <small>${displayPath ?? documentTypeLabel(document.type)}</small>
          ${displayPath && preview?.path && displayPath !== preview.path
            ? html`<small class="taskfold-project__document-full-path">${preview.path}</small>`
            : nothing}
        </div>
        <div class="taskfold-project__document-reader-actions">
          ${showTextActions
            ? html`
                <div class="taskfold-project__document-reader-text-actions">
                  ${showEditButton
                    ? html`
                        <button
                          class="tf-btn tf-btn--sm"
                          type="button"
                          ?disabled=${state.documentPreviewLoading || state.busy}
                          @click=${controller.startDocumentEdit}
                        >${t("taskfoldProject.editDocumentContent")}</button>
                      `
                    : nothing}
                  ${dirty
                    ? html`
                        <button
                          class="tf-btn tf-btn--ghost tf-btn--sm"
                          type="button"
                          ?disabled=${state.busy}
                          @click=${controller.cancelDocumentEdit}
                        >${t("taskfoldProject.common.cancel")}</button>
                        <button
                          class="tf-btn tf-btn--primary tf-btn--sm"
                          type="button"
                          ?disabled=${state.busy || !preview}
                          @click=${controller.saveDocumentContent}
                        >${t("taskfoldProject.saveDocument")}</button>
                      `
                    : nothing}
                </div>
              `
            : nothing}
          <div class="taskfold-project__document-reader-icon-actions">
            <button
              class="taskfold-project__icon-button"
              type="button"
              title=${t("taskfoldProject.editDocument")}
              aria-label=${t("taskfoldProject.editDocument")}
              ?disabled=${state.busy}
              @click=${() => controller.openModal({ kind: "document", document })}
            >${renderIcon("edit", { size: 14 })}</button>
            ${renderOrderControls({
              canMoveUp: Boolean(moveUp),
              canMoveDown: Boolean(moveDown),
              onMoveUp: () => moveUp && controller.reorderDocuments(moveUp),
              onMoveDown: () => moveDown && controller.reorderDocuments(moveDown),
            })}
            <button
              class="taskfold-project__icon-button"
              type="button"
              title=${document.hiddenAt ? t("taskfoldProject.restoreDocument") : t("taskfoldProject.hideDocument")}
              aria-label=${document.hiddenAt ? t("taskfoldProject.restoreDocument") : t("taskfoldProject.hideDocument")}
              ?disabled=${state.busy}
              @click=${() => controller.hideDocument(document.id, !document.hiddenAt)}
            >${renderIcon(document.hiddenAt ? "restore" : "eye-off", { size: 14 })}</button>
            ${!document.system
              ? html`
                  <button
                    class="taskfold-project__icon-button taskfold-project__icon-button--danger"
                    type="button"
                    title=${t("taskfoldProject.deleteDocument")}
                    aria-label=${t("taskfoldProject.deleteDocument")}
                    ?disabled=${state.busy}
                    @click=${() => controller.deleteDocument(document.id)}
                  >${renderIcon("trash", { size: 14 })}</button>
                `
              : nothing}
            <button
              class="taskfold-project__icon-button"
              type="button"
              title=${t("taskfoldProject.refreshDocument")}
              aria-label=${t("taskfoldProject.refreshDocument")}
              ?disabled=${state.documentPreviewLoading || state.documentDraft !== null}
              @click=${controller.refreshDocument}
            >${renderIcon("refresh", { size: 14 })}</button>
          </div>
        </div>
      </header>
      ${state.documentPreviewLoading
        ? html`<p class="taskfold-project__document-reader-message">${t(
            "taskfoldProject.readingDocument",
          )}</p>`
        : state.documentEditing
            ? html`
                <div class="taskfold-project__document-editor">
                  ${state.documentPreviewError
                    ? html`<p class="taskfold-project__document-reader-message tf-is-error">${state.documentPreviewError}</p>`
                    : nothing}
                  <taskfold-markdown-editor
                    .value=${content}
                    .uploadImage=${document.type === "path"
                      ? (file: File) => controller.documentImages.upload(document.id, file)
                      : undefined}
                    .resolveImage=${(ref: string) => controller.documentImages.resolve(document.id, ref)}
                    .acceptRef=${isTaskfoldDocumentImageRef}
                    @markdown-change=${(event: CustomEvent<string>) => {
                      state.documentDraft = event.detail;
                    }}
                    @editor-submit=${controller.saveDocumentContent}
                    @keydown=${(event: KeyboardEvent) => {
                      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === "s") {
                        event.preventDefault();
                        controller.saveDocumentContent();
                      }
                    }}
                  ></taskfold-markdown-editor>
                  <div class="taskfold-project__document-editor-actions">
                    <button class="tf-btn tf-btn--ghost tf-btn--sm" type="button" @click=${controller.cancelDocumentEdit}>
                      ${t("taskfoldProject.common.cancel")}
                    </button>
                    <button class="tf-btn tf-btn--sm" type="button" @click=${controller.previewDocumentDraft}>
                      ${t("taskfoldProject.previewDocument")}
                    </button>
                    <button
                      class="tf-btn tf-btn--primary tf-btn--sm"
                      type="button"
                      ?disabled=${state.busy}
                      @click=${controller.saveDocumentContent}
                    >${t("taskfoldProject.saveDocument")}</button>
                  </div>
                </div>
              `
            : state.documentPreviewError
              ? html`<p class="taskfold-project__document-reader-message tf-is-error">${state.documentPreviewError}</p>`
            : preview
              ? renderDocumentPreviewBody(controller, document, content)
              : html`<p class="taskfold-project__document-reader-message">${t(
                  "taskfoldProject.noDocumentContent",
                )}</p>`}
    </section>
  `;
}
