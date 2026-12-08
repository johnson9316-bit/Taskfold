import { html, nothing } from "lit";
import type { TaskfoldStatus } from "@taskfold/core/contract/index.js";
import { t } from "../../i18n/index.ts";
import { renderIcon } from "../../lib/icons.ts";
import { displayStatusId, statusLabel, statusRegistryOf } from "../../lib/statuses.ts";
import type { TaskfoldGraphCanvas } from "./graph-canvas.ts";
import { resolveMindCreate } from "./graph-mind-tree.ts";
import { buildGraphModel, resolveGraphDrop, type GraphFilter, type GraphRelation } from "./graph-model.ts";
import { isArchivedCard } from "./project-view-helpers.ts";
import type { TaskfoldProjectViewController } from "./project-view-types.ts";
import { cardRequirementParentId } from "./requirement-tree.ts";

export function renderGraph(controller: TaskfoldProjectViewController) {
  const { state } = controller;
  const project = state.project;
  if (!project) return nothing;
  const filter = state.graphFilter;
  const model = buildGraphModel(project, state.graphMode, filter, {
    requirements: t("taskfoldProject.graphRequirements"),
    noMilestone: t("taskfoldProject.unassigned"),
    status: (value) => statusLabel(value, statusRegistryOf(project), t),
  });
  const selected = model.nodes.find((node) => node.id === state.graphSelectedId);
  const selectedCard = selected?.cardId
    ? project.cards.find((card) => card.id === selected.cardId)
    : undefined;
  const tags = [...new Set(project.cards.flatMap((card) => card.labels))].toSorted();
  const relationTypes = ["parent", "blocks", "relates_to"] as const;
  const currentEdges = model.edges.filter((edge) => edge.relation !== "contains");
  const canvas = (event: Event) =>
    (event.currentTarget as HTMLElement).closest(".taskfold-project__graph")
      ?.querySelector<TaskfoldGraphCanvas>("taskfold-graph-mind-canvas, taskfold-graph-canvas");
  const createAtSelection = () => {
    if (selected?.kind === "requirement") {
      controller.openModal({ kind: "card", requirementId: selected.id, milestoneId: selectedCard?.milestoneId });
    } else if (selectedCard) {
      controller.openModal({
        kind: "card",
        milestoneId: selectedCard.milestoneId,
        requirementId: cardRequirementParentId(selectedCard),
        relatedCardId: selectedCard.id,
      });
    } else if (selected?.id.startsWith("milestone:") && selected.id !== "milestone:none") {
      controller.openModal({ kind: "card", milestoneId: selected.id.slice("milestone:".length) });
    } else if (selected?.id.startsWith("status:")) {
      controller.openModal({ kind: "card", status: selected.id.slice("status:".length) as TaskfoldStatus });
    } else {
      controller.openModal({ kind: "card" });
    }
  };
  const editable = state.graphMode === "mindmap" && !project.board.archivedAt && controller.connected;
  const onSelect = (event: CustomEvent<{ id: string }>) => { state.graphSelectedId = event.detail.id; controller.requestUpdate(); };
  const onError = (event: CustomEvent<{ error: unknown }>) => { state.error = String(event.detail.error); controller.requestUpdate(); };
  const onOpen = (event: CustomEvent<{ id: string }>) => {
    if (project.cards.some((card) => card.id === event.detail.id)) controller.openModal({ kind: "card-detail", cardId: event.detail.id });
  };
  const onDrop = (event: CustomEvent<{ source: string; target: string }>) => {
    const action = resolveGraphDrop(project, event.detail.source, event.detail.target);
    if (!action) return;
    if (action.kind === "requirement") controller.moveCardRequirement(event.detail.source, action.requirementId);
    else if (action.kind === "milestone") controller.moveCardMilestone(event.detail.source, action.milestoneId);
    else controller.updateCardStatus(event.detail.source, action.status);
  };
  return html`
    <section class="taskfold-project__graph" aria-label=${t("taskfoldProject.graphCanvasLabel")}>
      <div class="taskfold-project__graph-controls">
        <div class="taskfold-project__graph-filters">
          <input type="search" aria-label=${t("taskfoldProject.graphSearch")} placeholder=${t("taskfoldProject.graphSearch")}
            .value=${filter.query} @input=${(event: Event) => { filter.query = (event.currentTarget as HTMLInputElement).value; controller.requestUpdate(); }} />
          <select aria-label=${t("taskfoldProject.graphMilestone")}
            @change=${(event: Event) => { filter.milestoneId = (event.currentTarget as HTMLSelectElement).value; controller.requestUpdate(); }}>
            <option value="" ?selected=${!filter.milestoneId}>${t("taskfoldProject.graphAllMilestones")}</option>
            ${project.milestones.map((milestone) => html`<option value=${milestone.id} ?selected=${filter.milestoneId === milestone.id}>${milestone.title}</option>`)}
          </select>
          <select aria-label=${t("taskfoldProject.graphStatus")}
            @change=${(event: Event) => { filter.status = (event.currentTarget as HTMLSelectElement).value; controller.requestUpdate(); }}>
            <option value="" ?selected=${!filter.status}>${t("taskfoldProject.graphAllStatuses")}</option>
            ${statusRegistryOf(project).ids.map((status) => html`<option value=${status} ?selected=${filter.status === status}>${statusLabel(status, statusRegistryOf(project), t)}</option>`)}
          </select>
          <select aria-label=${t("taskfoldProject.graphTag")}
            @change=${(event: Event) => { filter.tag = (event.currentTarget as HTMLSelectElement).value; controller.requestUpdate(); }}>
            <option value="" ?selected=${!filter.tag}>${t("taskfoldProject.graphAllTags")}</option>
            ${tags.map((tag) => html`<option value=${tag} ?selected=${filter.tag === tag}>${tag}</option>`)}
          </select>
          ${state.graphMode === "flow" ? html`
            <select aria-label=${t("taskfoldProject.graphRelation")}
              @change=${(event: Event) => { filter.relation = (event.currentTarget as HTMLSelectElement).value as GraphFilter["relation"]; controller.requestUpdate(); }}>
              <option value="all" ?selected=${filter.relation === "all"}>${t("taskfoldProject.graphAllRelations")}</option>
              ${(["contains", ...relationTypes] as GraphRelation[]).map((relation) => html`
                <option value=${relation} ?selected=${filter.relation === relation}>${t(`taskfoldProject.graphRelation_${relation}`)}</option>`)}
            </select>` : nothing}
          <select aria-label=${t("taskfoldProject.graphFocus")}
            @change=${(event: Event) => { filter.focusCardId = (event.currentTarget as HTMLSelectElement).value; controller.requestUpdate(); }}>
            <option value="" ?selected=${!filter.focusCardId}>${t("taskfoldProject.graphAllCards")}</option>
            ${project.cards.filter((card) => !isArchivedCard(card)).map((card) => html`
              <option value=${card.id} ?selected=${filter.focusCardId === card.id}>${card.title}</option>`)}
          </select>
        </div>
        <div class="taskfold-project__heading-actions">
          <div class="taskfold-project__graph-mode" role="group" aria-label=${t("taskfoldProject.graphMode")}>
            <button class=${state.graphMode === "mindmap" ? "tf-is-active" : ""} type="button"
              @click=${() => controller.setGraphMode("mindmap")}>${t("taskfoldProject.mindMap")}</button>
            <button class=${state.graphMode === "flow" ? "tf-is-active" : ""} type="button"
              @click=${() => controller.setGraphMode("flow")}>${t("taskfoldProject.flowChart")}</button>
          </div>
          ${state.graphMode === "mindmap" ? html`
            <div class="taskfold-project__graph-mode" role="group" aria-label=${t("taskfoldProject.graphLevel")}>
              ${[[0, t("taskfoldProject.graphLevelDefault")], [1, t("taskfoldProject.graphLevelN", { n: "1" })], [2, t("taskfoldProject.graphLevelN", { n: "2" })], [3, t("taskfoldProject.graphLevelN", { n: "3" })], [Infinity, t("taskfoldProject.graphLevelAll")]].map(([level, label]) => html`
                <button class=${state.graphLevel === level ? "tf-is-active" : ""} type="button" aria-pressed=${state.graphLevel === level ? "true" : "false"} title=${t("taskfoldProject.graphLevel")}
                  @click=${() => { state.graphLevel = level as number; controller.requestUpdate(); }}>${label}</button>`)}
            </div>` : nothing}
          <button class="taskfold-project__icon-button" type="button" title=${t("taskfoldProject.zoomOut")} aria-label=${t("taskfoldProject.zoomOut")}
            @click=${(event: Event) => canvas(event)?.zoomBy(0.8)}>${renderIcon("minus", { size: 14 })}</button>
          <button class="taskfold-project__icon-button" type="button" title=${t("taskfoldProject.fitGraph")} aria-label=${t("taskfoldProject.fitGraph")}
            @click=${(event: Event) => canvas(event)?.fit()}>${renderIcon("fit", { size: 14 })}</button>
          <button class="taskfold-project__icon-button" type="button" title=${t("taskfoldProject.zoomIn")} aria-label=${t("taskfoldProject.zoomIn")}
            @click=${(event: Event) => canvas(event)?.zoomBy(1.25)}>${renderIcon("plus", { size: 14 })}</button>
        </div>
      </div>
      ${model.truncated ? html`<div class="tf-callout">${t("taskfoldProject.graphLimitReached")}</div>` : nothing}
      ${state.graphMode === "flow" && model.nodes.length > 0 && currentEdges.length === 0
        ? html`<div class="tf-callout">${t("taskfoldProject.graphNoRelations")}</div>` : nothing}
      <div class="taskfold-project__graph-workspace ${state.graphMode === "mindmap" ? "tf-mind-mode" : ""}">
        <div class="taskfold-project__graph-viewport">
          ${state.graphMode === "mindmap" ? html`
            <taskfold-graph-mind-canvas
              .model=${model} .editable=${editable} .level=${state.graphLevel} .categoryOf=${(status: string) => statusRegistryOf(project).category(status) ?? ""}
              @graph-rename=${(event: CustomEvent<{ id: string; title: string }>) => controller.updateCardTitle(event.detail.id, event.detail.title)}
              @graph-level=${(event: CustomEvent<{ level: number }>) => { state.graphLevel = event.detail.level; controller.requestUpdate(); }}
              @graph-select=${onSelect} @graph-error=${onError} @graph-open=${onOpen} @graph-drop=${onDrop}
              @graph-create=${(event: CustomEvent<{ parentId: string; title: string }>) => {
                const owner = resolveMindCreate(project, event.detail.parentId);
                if (owner) controller.createCard({ title: event.detail.title, priority: "normal", ...owner });
              }}
              @graph-delete=${(event: CustomEvent<{ ids: string[] }>) => {
                for (const id of event.detail.ids) controller.archiveCard(id, true);
              }}
            ></taskfold-graph-mind-canvas>` : html`
            <taskfold-graph-canvas
              .model=${model} .editable=${false} .selectedId=${state.graphSelectedId ?? ""}
              @graph-select=${onSelect} @graph-error=${onError} @graph-open=${onOpen} @graph-drop=${onDrop}
            ></taskfold-graph-canvas>`}
        </div>
        ${state.graphMode === "mindmap" ? nothing : html`
        <aside class="taskfold-project__graph-inspector">
          <strong>${selected?.title ?? t("taskfoldProject.graphSelectNode")}</strong>
          ${selectedCard ? html`<small>${statusLabel(displayStatusId(selectedCard, statusRegistryOf(project)), statusRegistryOf(project), t)} · ${t(`taskfoldProject.priorityValue.${selectedCard.priority}`)} · ${selected?.childCount ?? 0}</small>` : nothing}
          <div class="taskfold-project__graph-inspector-actions">
            ${selectedCard
              ? html`
                  <button type="button" class="tf-btn tf-btn--primary tf-btn--sm" @click=${() => controller.openModal({ kind: "card-detail", cardId: selectedCard.id })}>${t("taskfoldProject.graphOpenCard")}</button>
                  <button type="button" class="tf-btn tf-btn--sm" ?disabled=${!controller.connected || Boolean(project.board.archivedAt)} @click=${createAtSelection}>${t("taskfoldProject.newCard")}</button>
                `
              : html`
                  <button type="button" class="tf-btn tf-btn--primary tf-btn--sm" ?disabled=${!controller.connected || Boolean(project.board.archivedAt)} @click=${createAtSelection}>${t("taskfoldProject.newCard")}</button>
                `}
            ${selected?.id.startsWith("milestone:") && selected.id !== "milestone:none" ? html`
              <button type="button" class="tf-btn tf-btn--sm" ?disabled=${!controller.connected || Boolean(project.board.archivedAt)}
                @click=${() => controller.openModal({ kind: "milestone" })}>${t("taskfoldProject.newMilestone")}</button>` : nothing}
            <button type="button" class="tf-btn tf-btn--sm" ?disabled=${!controller.connected || Boolean(project.board.archivedAt)}
              @click=${() => controller.openModal({ kind: "card", cardKind: "requirement" })}>${t("taskfoldProject.newRequirement")}</button>
            ${selected ? html`<button type="button" class="tf-btn tf-btn--sm" @click=${(event: Event) => canvas(event)?.focusNode(selected.id)}>${t("taskfoldProject.graphFocusNode")}</button>` : nothing}
          </div>
          ${state.graphMode === "flow" && selectedCard ? html`
            <div class="taskfold-project__graph-relation-editor">
              <h2>${t("taskfoldProject.graphEditRelations")}</h2>
              <select aria-label=${t("taskfoldProject.graphRelationTarget")}
                @change=${(event: Event) => { state.graphLinkTargetId = (event.currentTarget as HTMLSelectElement).value; controller.requestUpdate(); }}>
                <option value="" ?selected=${!state.graphLinkTargetId}>${t("taskfoldProject.graphRelationTarget")}</option>
                ${project.cards.filter((card) => !isArchivedCard(card) && card.id !== selectedCard.id).map((card) => html`
                  <option value=${card.id} ?selected=${state.graphLinkTargetId === card.id}>${card.title}</option>`)}
              </select>
              <select aria-label=${t("taskfoldProject.graphRelation")}
                @change=${(event: Event) => { state.graphLinkType = (event.currentTarget as HTMLSelectElement).value as typeof state.graphLinkType; controller.requestUpdate(); }}>
                ${relationTypes.map((relation) => html`<option value=${relation} ?selected=${state.graphLinkType === relation}>${t(`taskfoldProject.graphRelation_${relation}`)}</option>`)}
              </select>
              <button type="button" class="tf-btn tf-btn--sm" ?disabled=${!state.graphLinkTargetId || !controller.connected || Boolean(project.board.archivedAt)}
                @click=${() => controller.createGraphRelation(selectedCard.id, state.graphLinkTargetId, state.graphLinkType)}>${t("taskfoldProject.graphAddRelation")}</button>
              <div class="taskfold-project__graph-relation-list">
                ${currentEdges.filter((edge) => edge.source === selectedCard.id || edge.target === selectedCard.id).map((edge) => html`
                  <div class="taskfold-project__graph-relation-item">
                    <span>${t(`taskfoldProject.graphRelation_${edge.relation}`)}: ${model.nodes.find((node) => node.id === edge.source)?.title} → ${model.nodes.find((node) => node.id === edge.target)?.title}</span>
                    <button type="button" class="tf-btn tf-btn--xs tf-btn--ghost taskfold-project__graph-relation-remove" ?disabled=${!controller.connected || Boolean(project.board.archivedAt)}
                      @click=${() => controller.deleteGraphRelation(edge.source, edge.target, edge.relation as Exclude<GraphRelation, "contains">)}>${t("taskfoldProject.graphRemoveRelation")}</button>
                  </div>`)}
              </div>
            </div>` : nothing}
        </aside>
        `}
      </div>
      <p class="taskfold-project__graph-legend">${t("taskfoldProject.graphLegend")}</p>
    </section>
  `;
}
