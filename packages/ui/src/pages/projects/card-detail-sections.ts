import { html, nothing } from "lit";
import { ref } from "lit/directives/ref.js";
import type {
  TaskfoldCard,
  TaskfoldDeliveryImplementationState,
  TaskfoldDeliveryReleaseState,
  TaskfoldDeliveryVerificationState,
} from "@taskfold/core/contract/index.js";
import { t } from "../../i18n/index.ts";
import { renderIcon } from "../../lib/icons.ts";
import {
  executionValue,
  formatSessionTimestamp,
  hasActiveCardExecution,
  inspectionForCard,
  isArchivedCard,
  isSafeHttpUrl,
  readForm,
  renderOrderControls,
  shortConversationId,
  taskfoldNativeChatHref,
} from "./project-view-helpers.ts";
import type { TaskfoldProjectViewController } from "./project-view-types.ts";
import { isRequirementCard } from "./requirement-tree.ts";

const IMPLEMENTATION_STATES: readonly TaskfoldDeliveryImplementationState[] = [
  "not_started",
  "in_progress",
  "code_complete",
  "not_applicable",
  "unknown",
];
const VERIFICATION_STATES: readonly TaskfoldDeliveryVerificationState[] = [
  "not_started",
  "partial",
  "passed",
  "failed",
  "human_required",
  "not_required",
  "unknown",
];
const RELEASE_STATES: readonly TaskfoldDeliveryReleaseState[] = [
  "not_started",
  "pending",
  "released",
  "not_required",
  "unknown",
];

function deliveryStateKey(
  prefix: "implementation" | "verification" | "release",
  state: string,
): string {
  const suffix = state
    .split("_")
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join("");
  return `taskfoldProject.delivery${prefix[0]?.toUpperCase() ?? ""}${prefix.slice(1)}${suffix}`;
}

function renderDeliveryOptions(
  states: readonly string[],
  selected: string | undefined,
  prefix: "implementation" | "verification" | "release",
) {
  return [
    html`<option value="">${t("taskfoldProject.deliveryNotRecorded")}</option>`,
    ...states.map(
      (state) =>
        html`<option value=${state} ?selected=${state === selected}>${t(
          deliveryStateKey(prefix, state),
        )}</option>`,
    ),
  ];
}

function proofStatusLabel(status: string): string {
  switch (status) {
    case "passed":
      return t("taskfoldProject.proofPassed");
    case "failed":
      return t("taskfoldProject.proofFailed");
    case "skipped":
      return t("taskfoldProject.proofSkipped");
    case "unknown":
      return t("taskfoldProject.proofUnknown");
    default:
      return status;
  }
}

export function deliveryStateLabel(
  prefix: "implementation" | "verification" | "release",
  state: string | undefined,
): string {
  return state ? t(deliveryStateKey(prefix, state)) : t("taskfoldProject.deliveryNotRecorded");
}

export function renderExecutionSection(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  if (!controller.executionEnabled) {
    return nothing;
  }
  const { state } = controller;
  const projectArchived = Boolean(state.project?.board.archivedAt);
  if (isRequirementCard(card)) {
    return html`
      <details class="taskfold-project__detail-section taskfold-project__execution-section">
        <summary>${t("taskfoldProject.execution")}</summary>
        <p class="taskfold-project__detail-empty">${t("taskfoldProject.requirementExecutionDisabled")}</p>
      </details>
    `;
  }
  const inspection = inspectionForCard(state, card.id);
  const active = inspection?.active === true;
  const unresolvedActive = !active && hasActiveCardExecution(card);
  const sessionKey = inspection?.sessionKey ?? card.execution?.sessionKey ?? card.sessionKey;
  const runId = inspection?.runId ?? card.execution?.runId ?? card.runId;
  const workspace = card.metadata?.automation?.workspace;
  const inspectionError =
    state.executionInspectionCardId === card.id ? state.executionInspectionError : null;
  const inspectionLoading =
    state.executionInspectionCardId === card.id && state.executionInspectionLoading;

  const hasExecutionRecord = Boolean(card.execution) || active || unresolvedActive;
  return html`
    <details class="taskfold-project__detail-section taskfold-project__execution-section" ?open=${hasExecutionRecord}>
      <summary>${t("taskfoldProject.execution")}</summary>
      ${active
        ? html`
            <div class="taskfold-project__execution-heading">
              <button
                class="taskfold-project__icon-button"
                type="button"
                title=${t("taskfoldProject.refreshExecution")}
                aria-label=${t("taskfoldProject.refreshExecution")}
                ?disabled=${inspectionLoading}
                @click=${() => controller.refreshCardExecution(card.id)}
              >${renderIcon("refresh", { size: 14 })}</button>
            </div>
          `
        : nothing}
      ${active
        ? html`
            <p class="taskfold-project__execution-state">
              ${t("taskfoldProject.executionRunning")}
            </p>
            <dl class="taskfold-project__execution-facts">
              ${sessionKey
                ? html`<div><dt>${t("taskfoldProject.executionSession")}</dt><dd>${sessionKey}</dd></div>`
                : nothing}
              ${runId
                ? html`<div><dt>${t("taskfoldProject.executionRun")}</dt><dd>${runId}</dd></div>`
                : nothing}
              ${workspace?.kind === "worktree" && workspace.path
                ? html`<div><dt>${t("taskfoldProject.executionWorktreePath")}</dt><dd>${workspace.path}</dd></div>`
                : nothing}
            </dl>
            ${inspectionLoading
              ? html`<p class="taskfold-project__detail-empty">${t(
                  "taskfoldProject.refreshingExecution",
                )}</p>`
              : nothing}
            ${inspectionError
              ? html`<p class="taskfold-project__execution-error">${inspectionError}</p>`
              : nothing}
            ${inspection?.preview
              ? html`
                  <details class="taskfold-project__execution-preview">
                    <summary>${t("taskfoldProject.executionSessionPreview")}</summary>
                    <pre>${executionValue(inspection.preview)}</pre>
                  </details>
                `
              : nothing}
            <div class="taskfold-project__execution-actions">
              ${sessionKey
                ? html`
                    <a class="tf-btn tf-btn--sm" href=${taskfoldNativeChatHref(sessionKey)} target="_top">
                      ${t("taskfoldProject.openNativeChat")}
                    </a>
                  `
                : nothing}
              <button
                class="tf-btn tf-btn--danger tf-btn--sm"
                type="button"
                ?disabled=${state.busy}
                @click=${() => controller.abortCardExecution(card.id)}
              >
                ${t("taskfoldProject.stopExecution")}
              </button>
            </div>
            <form
              class="taskfold-project__execution-steer"
              @submit=${(event: SubmitEvent) => {
                event.preventDefault();
                controller.steerCardExecution(card.id, readForm(event).message ?? "");
              }}
            >
              <label>
                ${t("taskfoldProject.steerInstruction")}
                <textarea
                  name="message"
                  required
                  placeholder=${t("taskfoldProject.steerInstructionPlaceholder")}
                ></textarea>
              </label>
              <button class="tf-btn tf-btn--primary tf-btn--sm" type="submit" ?disabled=${state.busy}>
                ${t("taskfoldProject.steerExecution")}
              </button>
            </form>
          `
        : unresolvedActive
          ? html`
              <p class="taskfold-project__detail-empty">
                ${inspectionLoading
                  ? t("taskfoldProject.refreshingExecution")
                  : t("taskfoldProject.executionCheckRequired")}
              </p>
              ${inspectionError
                ? html`<p class="taskfold-project__execution-error">${inspectionError}</p>`
                : nothing}
              <button
                class="tf-btn tf-btn--sm"
                type="button"
                ?disabled=${inspectionLoading}
                @click=${() => controller.refreshCardExecution(card.id)}
              >
                ${t("taskfoldProject.refreshExecution")}
              </button>
            `
        : html`
            <p class="taskfold-project__detail-empty">
              ${card.execution?.status === "done"
                ? t("taskfoldProject.executionFinished")
                : card.execution?.status === "blocked"
                  ? t("taskfoldProject.executionStopped")
                  : t("taskfoldProject.executionIdle")}
            </p>
            ${runId || (workspace?.kind === "worktree" && workspace.path)
              ? html`
                  <dl class="taskfold-project__execution-facts">
                    ${runId
                      ? html`<div><dt>${t("taskfoldProject.executionRun")}</dt><dd>${runId}</dd></div>`
                      : nothing}
                    ${workspace?.kind === "worktree" && workspace.path
                      ? html`<div><dt>${t("taskfoldProject.executionWorktreePath")}</dt><dd>${workspace.path}</dd></div>`
                      : nothing}
                  </dl>
                `
              : nothing}
            <button
              class="tf-btn tf-btn--primary tf-btn--sm"
              type="button"
              ?disabled=${state.busy || !controller.connected || isArchivedCard(card) || projectArchived}
              @click=${() => controller.prepareCardExecution(card.id)}
            >
              ${t("taskfoldProject.startExecution")}
            </button>
          `}
    </details>
  `;
}

export function renderAntigravitySessionsSection(controller: TaskfoldProjectViewController, card: TaskfoldCard) {
  const bridge = controller.agentBridgeCapabilities;
  if (!bridge || typeof bridge !== "object") {
    return nothing;
  }
  const { state } = controller;
  const sessions = [...(state.cardSessionsByCardId?.[card.id] ?? [])].toSorted(
    (left, right) => right.createdAt - left.createdAt,
  );
  return html`
    <details
      class="taskfold-project__detail-section taskfold-project__agent-section"
      data-taskfold-section="antigravity"
      ?open=${sessions.length > 0}
    >
      <summary>
        ${t("taskfoldProject.agentBridge.sessionsTitle")}
        ${sessions.length ? html` <small>${sessions.length}</small>` : nothing}
      </summary>
      ${sessions.length
        ? html`
            <ul class="taskfold-project__agent-session-list">
              ${sessions.map((session) => {
                const timeLabel = formatSessionTimestamp(session.createdAt, controller.locale);
                const meta = [timeLabel, session.surface].filter(Boolean).join(" · ");
                return html`
                  <li
                    class="taskfold-project__agent-session-item"
                    data-conversation-id=${session.conversationId}
                  >
                    <div class="taskfold-project__agent-session-info">
                      <code
                        class="taskfold-project__agent-session-id"
                        title=${session.conversationId}
                      >${shortConversationId(session.conversationId)}</code>
                      ${meta
                        ? html`<span class="taskfold-project__agent-session-meta">${meta}</span>`
                        : nothing}
                    </div>
                    <button
                      class="tf-btn tf-btn--sm taskfold-project__agent-copy-link"
                      type="button"
                      data-taskfold-action="copy-conversation-link"
                      data-conversation-id=${session.conversationId}
                      @click=${() => controller.copyConversationLink?.(session.conversationId)}
                    >
                      ${t("taskfoldProject.agentBridge.copyLink")}
                    </button>
                  </li>
                `;
              })}
            </ul>
          `
        : html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.agentBridge.noSessions")}</p>`}
    </details>
  `;
}

export function renderDeliverySection(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  locked: boolean,
) {
  const { state } = controller;
  const delivery = card.delivery;
  const editing = state.editingDelivery || !delivery;
  return html`
    <details class="taskfold-project__detail-section" ?open=${Boolean(delivery) || state.editingDelivery}>
      <summary>${t("taskfoldProject.deliveryFacts")}</summary>
      ${delivery && !editing
        ? html`
            <div class="taskfold-project__delivery-summary">
              <dl>
                ${delivery.objective
                  ? html`<div><dt>${t("taskfoldProject.deliveryObjective")}</dt><dd>${delivery.objective}</dd></div>`
                  : nothing}
                ${delivery.deliverySummary
                  ? html`<div><dt>${t("taskfoldProject.deliverySummary")}</dt><dd>${delivery.deliverySummary}</dd></div>`
                  : nothing}
                ${delivery.openItems
                  ? html`<div><dt>${t("taskfoldProject.deliveryOpenItems")}</dt><dd>${delivery.openItems}</dd></div>`
                  : nothing}
                <div>
                  <dt>${t("taskfoldProject.deliveryImplementation")}</dt>
                  <dd>${deliveryStateLabel("implementation", delivery.implementationState)}</dd>
                </div>
                <div>
                  <dt>${t("taskfoldProject.deliveryVerification")}</dt>
                  <dd>${deliveryStateLabel("verification", delivery.verificationState)}</dd>
                </div>
                <div>
                  <dt>${t("taskfoldProject.deliveryRelease")}</dt>
                  <dd>${deliveryStateLabel("release", delivery.releaseState)}</dd>
                </div>
              </dl>
              ${!locked
                ? html`
                    <div class="taskfold-project__inline-actions">
                      <button
                        class="tf-btn tf-btn--sm"
                        type="button"
                        @click=${() => {
                          state.editingDelivery = true;
                          controller.requestUpdate();
                        }}
                      >${t("taskfoldProject.editDelivery")}</button>
                    </div>
                  `
                : nothing}
            </div>
          `
        : html`
            <form
              class="taskfold-project__delivery-form"
              @input=${() => controller.beginDeliveryEdit(card.id, card.revision)}
              @submit=${(event: SubmitEvent) => {
                event.preventDefault();
                if (locked) {
                  return;
                }
                controller.updateCardDelivery(card.id, readForm(event));
              }}
            >
              <label>
                ${t("taskfoldProject.deliveryObjective")}
                <textarea name="objective" ?disabled=${locked} .value=${delivery?.objective ?? ""}></textarea>
              </label>
              <label>
                ${t("taskfoldProject.deliverySummary")}
                <textarea name="deliverySummary" ?disabled=${locked} .value=${delivery?.deliverySummary ?? ""}></textarea>
              </label>
              <label>
                ${t("taskfoldProject.deliveryOpenItems")}
                <textarea name="openItems" ?disabled=${locked} .value=${delivery?.openItems ?? ""}></textarea>
              </label>
              <div class="taskfold-project__modal-grid">
                <label>
                  ${t("taskfoldProject.deliveryImplementation")}
                  <select name="implementationState" .value=${delivery?.implementationState ?? ""} ?disabled=${locked}>
                    ${renderDeliveryOptions(
                      IMPLEMENTATION_STATES,
                      delivery?.implementationState,
                      "implementation",
                    )}
                  </select>
                </label>
                <label>
                  ${t("taskfoldProject.deliveryVerification")}
                  <select name="verificationState" .value=${delivery?.verificationState ?? ""} ?disabled=${locked}>
                    ${renderDeliveryOptions(
                      VERIFICATION_STATES,
                      delivery?.verificationState,
                      "verification",
                    )}
                  </select>
                </label>
                <label>
                  ${t("taskfoldProject.deliveryRelease")}
                  <select name="releaseState" .value=${delivery?.releaseState ?? ""} ?disabled=${locked}>
                    ${renderDeliveryOptions(RELEASE_STATES, delivery?.releaseState, "release")}
                  </select>
                </label>
              </div>
              <div class="taskfold-project__inline-actions">
                <button class="tf-btn tf-btn--primary tf-btn--sm" type="submit" ?disabled=${locked}>
                  ${t("taskfoldProject.saveDelivery")}
                </button>
                ${delivery
                  ? html`<button class="tf-btn tf-btn--ghost tf-btn--sm" type="button" @click=${() => {
                      state.editingDelivery = false;
                      controller.requestUpdate();
                    }}>${t("taskfoldProject.common.cancel")}</button>`
                  : nothing}
              </div>
            </form>
          `}
    </details>
  `;
}

export function renderSourceReferenceSection(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  locked: boolean,
) {
  const { state } = controller;
  const references = [...(card.sourceReferences ?? [])].toSorted(
    (left, right) => left.position - right.position || left.createdAt - right.createdAt,
  );
  return html`
    <details class="taskfold-project__detail-section" ?open=${references.length > 0 || state.addingSourceReference}>
      <summary>${t("taskfoldProject.sourceReferences")}${references.length ? html` <small>${references.length}</small>` : nothing}</summary>
      <div class="taskfold-project__detail-list">
        ${references.length
          ? references.map((reference, index) => {
              const ids = references.map((item) => item.id);
              const moveUp =
                index > 0
                  ? [
                      ...ids.slice(0, index - 1),
                      reference.id,
                      ids[index - 1]!,
                      ...ids.slice(index + 1),
                    ]
                  : undefined;
              const moveDown =
                index < ids.length - 1
                  ? [
                      ...ids.slice(0, index),
                      ids[index + 1]!,
                      reference.id,
                      ...ids.slice(index + 2),
                    ]
                  : undefined;
              if (state.editingSourceReferenceId === reference.id && !locked) {
                return html`
                  <form
                    class="taskfold-project__source-reference"
                    @submit=${(event: SubmitEvent) => {
                      event.preventDefault();
                      controller.updateSourceReference(card.id, readForm(event));
                    }}
                  >
                    <input type="hidden" name="sourceReferenceId" value=${reference.id} />
                    <input name="label" aria-label=${t("taskfoldProject.sourceReferenceLabel")} .value=${reference.label} required />
                    <input name="target" aria-label=${t("taskfoldProject.sourceReferenceTarget")} .value=${reference.target} required />
                    <input name="note" aria-label=${t("taskfoldProject.sourceReferenceNote")} .value=${reference.note ?? ""} />
                    <div class="taskfold-project__inline-actions">
                      <button class="tf-btn tf-btn--primary tf-btn--sm" type="submit" ?disabled=${locked}>
                        ${t("taskfoldProject.save")}
                      </button>
                      <button class="tf-btn tf-btn--ghost tf-btn--sm" type="button" @click=${() => {
                        state.editingSourceReferenceId = null;
                        controller.requestUpdate();
                      }}>${t("taskfoldProject.common.cancel")}</button>
                    </div>
                  </form>
                `;
              }
              return html`
                <div class="taskfold-project__source-item">
                  <div class="taskfold-project__source-main">
                    <strong>${reference.label}</strong>
                    ${isSafeHttpUrl(reference.target)
                      ? html`<a href=${reference.target} target="_blank" rel="noopener noreferrer">${reference.target}</a>`
                      : html`<code>${reference.target}</code>`}
                    ${reference.note ? html`<small>${reference.note}</small>` : nothing}
                  </div>
                  ${!locked
                    ? html`
                        <div class="taskfold-project__inline-actions">
                          <button
                            class="taskfold-project__text-action"
                            type="button"
                            @click=${() => {
                              state.editingSourceReferenceId = reference.id;
                              controller.requestUpdate();
                            }}
                          >${t("taskfoldProject.edit")}</button>
                          ${renderOrderControls({
                            canMoveUp: Boolean(moveUp),
                            canMoveDown: Boolean(moveDown),
                            onMoveUp: () =>
                              moveUp && controller.reorderSourceReferences(card.id, moveUp),
                            onMoveDown: () =>
                              moveDown && controller.reorderSourceReferences(card.id, moveDown),
                          })}
                          <button
                            class="taskfold-project__icon-button"
                            type="button"
                            title=${t("taskfoldProject.common.delete")}
                            aria-label=${t("taskfoldProject.common.delete")}
                            @click=${() => controller.deleteSourceReference(card.id, reference.id)}
                          >${renderIcon("close", { size: 13 })}</button>
                        </div>
                      `
                    : nothing}
                </div>
              `;
            })
          : html`<p class="taskfold-project__detail-empty">${t(
              "taskfoldProject.noSourceReferences",
            )}</p>`}
      </div>
      ${!locked
        ? state.addingSourceReference
          ? html`
              <form
                class="taskfold-project__source-reference"
                @submit=${(event: SubmitEvent) => {
                  event.preventDefault();
                  const form = event.currentTarget as HTMLFormElement;
                  controller.createSourceReference(card.id, readForm(event), () => form.reset());
                }}
              >
                <input name="label" placeholder=${t("taskfoldProject.sourceReferenceLabel")} required />
                <input name="target" placeholder=${t("taskfoldProject.sourceReferenceTarget")} required />
                <input name="note" placeholder=${t("taskfoldProject.sourceReferenceNote")} />
                <div class="taskfold-project__inline-actions">
                  <button class="tf-btn tf-btn--primary tf-btn--sm" type="submit" ?disabled=${locked}>
                    ${t("taskfoldProject.addSourceReference")}
                  </button>
                  <button class="tf-btn tf-btn--ghost tf-btn--sm" type="button" @click=${() => {
                    state.addingSourceReference = false;
                    controller.requestUpdate();
                  }}>${t("taskfoldProject.common.cancel")}</button>
                </div>
              </form>
            `
          : html`
              <div class="taskfold-project__inline-actions">
                <button
                  class="tf-btn tf-btn--ghost tf-btn--sm"
                  type="button"
                  @click=${() => {
                    state.addingSourceReference = true;
                    controller.requestUpdate();
                  }}
                >+ ${t("taskfoldProject.addSourceReference")}</button>
              </div>
            `
        : nothing}
    </details>
  `;
}

export function renderEvidenceSection(
  controller: TaskfoldProjectViewController,
  card: TaskfoldCard,
  locked: boolean,
) {
  const { state } = controller;
  const proof = card.metadata?.proof ?? [];
  const artifacts = card.metadata?.artifacts ?? [];
  return html`
    <details class="taskfold-project__detail-section" ?open=${proof.length > 0 || state.addingProof}>
      <summary>${t("taskfoldProject.proof")}${proof.length ? html` <small>${proof.length}</small>` : nothing}</summary>
      <div class="taskfold-project__detail-list">
        ${proof.length
          ? proof.map(
              (entry) => html`
                <div class="taskfold-project__evidence-item">
                  <span>${entry.label || entry.command || entry.url || proofStatusLabel(entry.status)}</span>
                  <small>${proofStatusLabel(entry.status)}${entry.note ? ` · ${entry.note}` : ""}</small>
                  ${!locked
                    ? html`
                        <button
                          class="taskfold-project__icon-button"
                          type="button"
                          title=${t("taskfoldProject.common.delete")}
                          aria-label=${t("taskfoldProject.common.delete")}
                          @click=${() => controller.deleteProof(card.id, entry.id)}
                        >${renderIcon("close", { size: 13 })}</button>
                      `
                    : nothing}
                </div>
              `,
            )
          : html`<p class="taskfold-project__detail-empty">${t("taskfoldProject.noProof")}</p>`}
      </div>
      ${!locked
        ? state.addingProof
          ? html`
              <form
                class="taskfold-project__evidence-form"
                @submit=${(event: SubmitEvent) => {
                  event.preventDefault();
                  const form = event.currentTarget as HTMLFormElement;
                  controller.addProof(card.id, readForm(event), () => form.reset());
                }}
              >
                <select name="status">
                  <option value="unknown">${t("taskfoldProject.proofUnknown")}</option>
                  <option value="passed">${t("taskfoldProject.proofPassed")}</option>
                  <option value="failed">${t("taskfoldProject.proofFailed")}</option>
                  <option value="skipped">${t("taskfoldProject.proofSkipped")}</option>
                </select>
                <input name="label" placeholder=${t("taskfoldProject.evidenceLabel")} />
                <input name="command" placeholder=${t("taskfoldProject.proofCommand")} />
                <input name="url" placeholder=${t("taskfoldProject.evidenceUrl")} />
                <input name="note" placeholder=${t("taskfoldProject.evidenceNote")} />
                <div class="taskfold-project__inline-actions">
                  <button class="tf-btn tf-btn--primary tf-btn--sm" type="submit" ?disabled=${locked}>
                    ${t("taskfoldProject.addProof")}
                  </button>
                  <button class="tf-btn tf-btn--ghost tf-btn--sm" type="button" @click=${() => {
                    state.addingProof = false;
                    controller.requestUpdate();
                  }}>${t("taskfoldProject.common.cancel")}</button>
                </div>
              </form>
            `
          : html`
              <div class="taskfold-project__inline-actions">
                <button
                  class="tf-btn tf-btn--ghost tf-btn--sm"
                  type="button"
                  @click=${() => {
                    state.addingProof = true;
                    controller.requestUpdate();
                  }}
                >+ ${t("taskfoldProject.addProof")}</button>
              </div>
            `
        : nothing}
    </details>
    <details class="taskfold-project__detail-section" ?open=${artifacts.length > 0 || state.addingArtifact}>
      <summary>${t("taskfoldProject.artifacts")}${artifacts.length ? html` <small>${artifacts.length}</small>` : nothing}</summary>
      <div class="taskfold-project__detail-list">
        ${artifacts.length
          ? artifacts.map(
              (entry) => html`
                <div class="taskfold-project__evidence-item">
                  <span>${entry.label || entry.path || entry.url || t("taskfoldProject.artifact")}</span>
                  <small>${entry.path || entry.url || ""}</small>
                  ${!locked
                    ? html`
                        <button
                          class="taskfold-project__icon-button"
                          type="button"
                          title=${t("taskfoldProject.common.delete")}
                          aria-label=${t("taskfoldProject.common.delete")}
                          @click=${() => controller.deleteArtifact(card.id, entry.id)}
                        >${renderIcon("close", { size: 13 })}</button>
                      `
                    : nothing}
                </div>
              `,
            )
          : html`<p class="taskfold-project__detail-empty">${t(
              "taskfoldProject.noArtifacts",
            )}</p>`}
      </div>
      ${!locked
        ? state.addingArtifact
          ? html`
              <form
                class="taskfold-project__evidence-form"
                @submit=${(event: SubmitEvent) => {
                  event.preventDefault();
                  const form = event.currentTarget as HTMLFormElement;
                  controller.addArtifact(card.id, readForm(event), () => form.reset());
                }}
              >
                <input name="label" placeholder=${t("taskfoldProject.evidenceLabel")} />
                <input name="path" placeholder=${t("taskfoldProject.artifactPath")} />
                <input name="url" placeholder=${t("taskfoldProject.evidenceUrl")} />
                <input name="mimeType" placeholder=${t("taskfoldProject.artifactMimeType")} />
                <div class="taskfold-project__inline-actions">
                  <button class="tf-btn tf-btn--primary tf-btn--sm" type="submit" ?disabled=${locked}>
                    ${t("taskfoldProject.addArtifact")}
                  </button>
                  <button class="tf-btn tf-btn--ghost tf-btn--sm" type="button" @click=${() => {
                    state.addingArtifact = false;
                    controller.requestUpdate();
                  }}>${t("taskfoldProject.common.cancel")}</button>
                </div>
              </form>
            `
          : html`
              <div class="taskfold-project__inline-actions">
                <button
                  class="tf-btn tf-btn--ghost tf-btn--sm"
                  type="button"
                  @click=${() => {
                    state.addingArtifact = true;
                    controller.requestUpdate();
                  }}
                >+ ${t("taskfoldProject.addArtifact")}</button>
              </div>
            `
        : nothing}
    </details>
  `;
}

export function renderCardLightbox(controller: TaskfoldProjectViewController) {
  const preview = controller.state.cardImagePreview;
  if (!preview || preview.items.length === 0) {
    return nothing;
  }
  const index = Math.min(Math.max(0, preview.index), preview.items.length - 1);
  const current = preview.items[index]!;
  const close = () => {
    controller.state.cardImagePreview = null;
    controller.requestUpdate();
  };
  const step = (delta: number) => {
    const total = preview.items.length;
    preview.index = (index + delta + total) % total;
    controller.requestUpdate();
  };
  return html`
    <div
      class="taskfold-project__lightbox"
      role="dialog"
      aria-modal="true"
      aria-label=${t("taskfoldProject.imagePreviewTitle")}
      tabindex="-1"
      ${ref((element) => {
        if (element instanceof HTMLElement && !element.contains(document.activeElement)) {
          queueMicrotask(() => {
            if (element.isConnected) {
              element.focus();
            }
          });
        }
      })}
      @click=${(event: MouseEvent) => {
        if (event.target === event.currentTarget) {
          close();
        }
      }}
      @keydown=${(event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (event.key === "ArrowLeft" && preview.items.length > 1) {
          event.preventDefault();
          event.stopPropagation();
          step(-1);
        } else if (event.key === "ArrowRight" && preview.items.length > 1) {
          event.preventDefault();
          event.stopPropagation();
          step(1);
        }
      }}
    >
      <div class="taskfold-project__lightbox-bar">
        <span>${current.alt || t("taskfoldProject.imagePreviewTitle")}${preview.items.length > 1 ? ` (${index + 1}/${preview.items.length})` : ""}</span>
        <div class="taskfold-project__inline-actions">
          ${preview.items.length > 1
            ? html`
                <button
                  type="button"
                  class="tf-btn tf-btn--sm"
                  aria-label=${t("taskfoldProject.previousImage")}
                  @click=${() => step(-1)}
                >${renderIcon("arrow-left", { size: 14 })}</button>
                <button
                  type="button"
                  class="tf-btn tf-btn--sm"
                  aria-label=${t("taskfoldProject.nextImage")}
                  @click=${() => step(1)}
                >${renderIcon("arrow-right", { size: 14 })}</button>
              `
            : nothing}
          <button
            type="button"
            class="taskfold-project__icon-button"
            aria-label=${t("taskfoldProject.common.close")}
            @click=${close}
          >${renderIcon("close", { size: 14 })}</button>
        </div>
      </div>
      <img class="taskfold-project__lightbox-image" src=${current.src} alt=${current.alt} />
    </div>
  `;
}
