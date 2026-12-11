import { html, nothing, type TemplateResult } from "lit";
import "../../styles/taskfold-workflow.css";
import { t, tLocale } from "../../i18n/index.ts";
import { copyTextToClipboardDetailed } from "../../lib/clipboard.ts";
import { renderIcon, renderWorkflowRouteIcon } from "../../lib/icons.ts";
import { statusRegistryOf } from "../../lib/statuses.ts";
import {
  createTaskfoldWorkflowPanelUiState,
  type TaskfoldProjectViewController,
  type TaskfoldWorkflowPanelUiState,
} from "./project-view-types.ts";
import {
  SUPPORTING_WORKFLOW_NODE_IDS,
  WORKFLOW_NODES,
  WORKFLOW_ROUTES,
  WORKFLOW_ROUTE_ORDER,
  buildEnvCheckItems,
  computeChecksForNode,
  computeWorkflowBoardPulse,
  computeWorkflowNodeBadges,
  computeWorkflowNodeStates,
  findRouteContainingNode,
  getWorkflowNodeCopy,
  isWorkflowEnvHealthy,
  isWorkflowRouteId,
  pickLocalizedText,
  resolveWorkflowLocale,
  resolveWorkflowNodeId,
  routeContainsNode,
  summarizeEnvCheckItems,
  type WorkflowEnvReport,
  type WorkflowLocale,
  type WorkflowLocalizedAction,
  type WorkflowNodeBadge,
  type WorkflowNodeId,
  type WorkflowNodeState,
  type WorkflowRouteId,
  type WorkflowRouteStage,
} from "./workflow-catalog.ts";

function getPanelState(controller: TaskfoldProjectViewController): TaskfoldWorkflowPanelUiState {
  if (controller.state.workflowPanelUi) {
    return controller.state.workflowPanelUi;
  }
  const fallback = createTaskfoldWorkflowPanelUiState();
  if (Object.isExtensible(controller.state)) {
    controller.state.workflowPanelUi = fallback;
  }
  return fallback;
}

function isEnvSectionExpanded(
  controller: TaskfoldProjectViewController,
  env: WorkflowEnvReport | null | undefined,
): boolean {
  const panelState = getPanelState(controller);
  if (panelState.envExpanded !== undefined) {
    return panelState.envExpanded;
  }
  if (controller.state.workflowEnvError) {
    return true;
  }
  if (!controller.agentBridgeCapabilities || controller.state.project !== null || !env) {
    return false;
  }
  return !isWorkflowEnvHealthy(env);
}

function isSupportingSectionExpanded(controller: TaskfoldProjectViewController): boolean {
  return getPanelState(controller).supportingExpanded ?? false;
}

function setNarrowInspectorOpen(controller: TaskfoldProjectViewController, open: boolean): void {
  getPanelState(controller).narrowInspectorOpen = open;
}

function toggleEnvSection(
  controller: TaskfoldProjectViewController,
  currentExpanded: boolean,
): void {
  getPanelState(controller).envExpanded = !currentExpanded;
  controller.requestUpdate();
}

function toggleSupportingSection(
  controller: TaskfoldProjectViewController,
  currentExpanded: boolean,
): void {
  getPanelState(controller).supportingExpanded = !currentExpanded;
  controller.requestUpdate();
}

function pickRoute(controller: TaskfoldProjectViewController, routeId: WorkflowRouteId): void {
  if (controller.selectWorkflowRoute) {
    controller.selectWorkflowRoute(routeId);
    return;
  }
  controller.state.workflowRoute = routeId;
  controller.state.workflowRouteAutoPicked = true;
  controller.state.workflowSelectedNode = WORKFLOW_ROUTES[routeId].firstNode;
  controller.requestUpdate();
}

function pickNode(controller: TaskfoldProjectViewController, nodeId: WorkflowNodeId): void {
  setNarrowInspectorOpen(controller, true);
  if (controller.selectWorkflowNode) {
    controller.selectWorkflowNode(nodeId);
    controller.requestUpdate();
    return;
  }
  controller.state.workflowSelectedNode = nodeId;
  controller.state.workflowRouteAutoPicked = true;
  controller.requestUpdate();
}

function pickEnvNode(controller: TaskfoldProjectViewController, nodeId: WorkflowNodeId): void {
  const currentRouteId: WorkflowRouteId = isWorkflowRouteId(controller.state.workflowRoute)
    ? controller.state.workflowRoute
    : "init";
  if (!routeContainsNode(currentRouteId, nodeId)) {
    const targetRouteId = findRouteContainingNode(nodeId, currentRouteId);
    if (targetRouteId && targetRouteId !== currentRouteId) {
      if (controller.selectWorkflowRoute) {
        controller.selectWorkflowRoute(targetRouteId);
      } else {
        controller.state.workflowRoute = targetRouteId;
        controller.state.workflowRouteAutoPicked = true;
      }
    }
  }
  pickNode(controller, nodeId);
}

async function copyPromptToClipboard(
  controller: TaskfoldProjectViewController,
  prompt: string,
): Promise<void> {
  const result = await copyTextToClipboardDetailed(prompt);
  if (result.copied) {
    controller.state.agentActionFeedback = t("taskfoldProject.agentBridge.promptCopied");
    controller.state.agentActionError = null;
  } else {
    controller.state.agentActionFeedback = null;
    controller.state.agentActionError =
      result.error instanceof Error && result.error.message
        ? result.error.message
        : t("taskfoldProject.workflowView.copyPromptFailed");
  }
  controller.requestUpdate();
}

function findNodePromptBySkill(skill: string, locale: WorkflowLocale): string | undefined {
  const match = Object.values(WORKFLOW_NODES).find((node) => node.skillName === skill);
  return match ? getWorkflowNodeCopy(match.id, locale).defaultPrompt : undefined;
}

function statusBadgeInfo(nodeState: WorkflowNodeState): { className: string; label: string } {
  switch (nodeState) {
    case "done":
      return { className: "tf-is-done", label: t("taskfoldProject.workflowView.statusDone") };
    case "active":
      return { className: "tf-is-active", label: t("taskfoldProject.workflowView.statusActive") };
    default:
      return { className: "", label: t("taskfoldProject.workflowView.statusPending") };
  }
}

type NodePillOptions = {
  mainline?: boolean;
  optional?: boolean;
};

function renderNodePill(
  controller: TaskfoldProjectViewController,
  nodeId: WorkflowNodeId,
  selectedNodeId: WorkflowNodeId,
  nodeStates: Record<WorkflowNodeId, WorkflowNodeState>,
  nodeBadges: Partial<Record<WorkflowNodeId, WorkflowNodeBadge>>,
  muted: boolean,
  options: NodePillOptions = {},
): TemplateResult {
  const node = WORKFLOW_NODES[nodeId];
  const nodeState = nodeStates[nodeId] ?? "pending";
  const badge = nodeBadges[nodeId];
  const stateClass = nodeState === "done" ? "tf-is-done" : nodeState === "active" ? "tf-is-active" : "";
  const isSelected = selectedNodeId === nodeId;
  const isOptional = Boolean(options.optional);
  const isMainline = !isOptional && Boolean(options.mainline ?? !muted);
  const branchClass = isOptional ? "tf-is-optional" : isMainline ? "tf-is-mainline" : "";
  return html`
    <button
      type="button"
      class="taskfold-workflow__pill ${stateClass} ${isSelected ? "tf-is-selected" : ""} ${muted ? "tf-is-muted" : ""} ${branchClass}"
      data-workflow-node=${nodeId}
      aria-pressed=${isSelected ? "true" : "false"}
      @click=${() => pickNode(controller, nodeId)}
    >
      <span class="taskfold-workflow__pill-dot" aria-hidden="true"></span>
      <span class="taskfold-workflow__pill-cmd">${node.cmd}</span>
      ${badge
        ? html`<span class="taskfold-workflow__pill-badge tf-tone-${badge.tone}">${badge.label}</span>`
        : nothing}
    </button>
  `;
}

function renderFlowStage(
  controller: TaskfoldProjectViewController,
  stage: WorkflowRouteStage,
  selectedNodeId: WorkflowNodeId,
  nodeStates: Record<WorkflowNodeId, WorkflowNodeState>,
  nodeBadges: Partial<Record<WorkflowNodeId, WorkflowNodeBadge>>,
  locale: WorkflowLocale,
): TemplateResult {
  const muted = Boolean(stage.muted);
  const stageClass = `taskfold-workflow__stage ${stage.highlightBox ? "tf-is-highlighted" : ""} ${muted ? "tf-is-muted" : ""}`;
  return html`
    <div class=${stageClass}>
      <div class="taskfold-workflow__stage-title-row">
        <div class="taskfold-workflow__stage-title">${pickLocalizedText(stage.group, locale)}</div>
        <span class="taskfold-workflow__session-scope">
          ${pickLocalizedText(stage.sessionScope, locale)}
        </span>
      </div>
      ${stage.stack
        ? html`
            <div class="taskfold-workflow__stage-stack">
              ${stage.stack.map((nodeId) =>
                renderNodePill(controller, nodeId, selectedNodeId, nodeStates, nodeBadges, muted, {
                  mainline: !muted,
                }),
              )}
            </div>
          `
        : html`
            <div class="taskfold-workflow__stage-row">
              ${stage.milestone
                ? html`
                    <span class="taskfold-workflow__milestone-chip">${pickLocalizedText(stage.milestone, locale)}</span>
                    <span class="taskfold-workflow__pill-arrow" aria-hidden="true">&rarr;</span>
                  `
                : nothing}
              ${(stage.items ?? []).map(
                (nodeId, index) => html`
                  ${index > 0 ? html`<span class="taskfold-workflow__pill-arrow" aria-hidden="true">&rarr;</span>` : nothing}
                  ${renderNodePill(controller, nodeId, selectedNodeId, nodeStates, nodeBadges, muted, {
                    mainline: !muted,
                  })}
                  ${(stage.breaks ?? [])
                    .filter((itemBreak) => itemBreak.afterNode === nodeId)
                    .map(
                      (itemBreak) => html`
                        <span class="taskfold-workflow__pill-arrow" aria-hidden="true">&rarr;</span>
                        <span class="taskfold-workflow__milestone-chip">${pickLocalizedText(itemBreak.label, locale)}</span>
                      `,
                    )}
                `,
              )}
            </div>
          `}
      ${stage.alt
        ? html`
            <div class="taskfold-workflow__stage-sub">
              <span>${t("taskfoldProject.workflowView.or")}</span>
              ${renderNodePill(controller, stage.alt, selectedNodeId, nodeStates, nodeBadges, muted, {
                optional: true,
              })}
            </div>
          `
        : nothing}
      ${stage.side
        ? html`
            <div class="taskfold-workflow__stage-sub">
              <span>${pickLocalizedText(stage.side.label, locale)}</span>
              ${renderNodePill(controller, stage.side.node, selectedNodeId, nodeStates, nodeBadges, muted, {
                optional: true,
              })}
            </div>
          `
        : nothing}
    </div>
  `;
}

function isActionDisabled(
  controller: TaskfoldProjectViewController,
  action: WorkflowLocalizedAction,
): boolean {
  const { state } = controller;
  const hasProject = Boolean(state.project || state.selectedProjectId);
  const hasBridge = Boolean(controller.agentBridgeCapabilities);
  switch (action.kind) {
    case "new_chat":
    case "run_skill":
      return !hasBridge || !controller.connected || state.agentActionBusy;
    case "open_board":
    case "open_graph":
      return !hasProject;
    case "open_documents":
      return !hasProject || !controller.documentsEnabled;
  }
}

function triggerNodeAction(
  controller: TaskfoldProjectViewController,
  skillName: string,
  defaultPrompt: string,
  action: WorkflowLocalizedAction,
  locale: WorkflowLocale,
): void {
  switch (action.kind) {
    case "new_chat":
      if (skillName === "__frontier__") {
        controller.dispatchFrontierToAgent?.("new");
      } else {
        controller.dispatchSkillToAgent?.(skillName, defaultPrompt, "new");
      }
      return;
    case "open_board":
      setNarrowInspectorOpen(controller, false);
      controller.setScreen("board");
      return;
    case "open_graph":
      setNarrowInspectorOpen(controller, false);
      controller.setScreen("graph");
      return;
    case "open_documents":
      setNarrowInspectorOpen(controller, false);
      controller.setScreen("documents");
      return;
    case "run_skill": {
      const targetSkill = action.skill ?? skillName;
      if (targetSkill === "__frontier__") {
        controller.dispatchFrontierToAgent?.("current");
        return;
      }
      const targetPrompt = findNodePromptBySkill(targetSkill, locale) ?? defaultPrompt;
      controller.dispatchSkillToAgent?.(targetSkill, targetPrompt, "current");
      return;
    }
  }
}

function renderSecondaryActionButton(
  controller: TaskfoldProjectViewController,
  skillName: string,
  defaultPrompt: string,
  action: WorkflowLocalizedAction,
  locale: WorkflowLocale,
  roleTag: "secondary" | "tertiary",
): TemplateResult {
  return html`
    <button
      type="button"
      class="tf-btn tf-btn--sm"
      data-workflow-action=${roleTag}
      data-workflow-action-kind=${action.kind}
      ?disabled=${isActionDisabled(controller, action)}
      @click=${() => triggerNodeAction(controller, skillName, defaultPrompt, action, locale)}
    >${action.label}</button>
  `;
}

/** 渲染总览页顶部「工程流程向导」CTA 横幅。 */
export function renderWorkflowOverviewBanner(
  controller: TaskfoldProjectViewController,
): TemplateResult {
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
      class="taskfold-workflow__overview-cta"
      aria-label=${t("taskfoldProject.workflowView.overviewTitle")}
    >
      <div class="taskfold-workflow__overview-cta-copy">
        <h2 class="taskfold-workflow__overview-cta-title">
          <span>${t("taskfoldProject.workflowView.overviewTitle")}</span>
          ${envSummary
            ? html`
                <span class="taskfold-workflow__ratio-badge tf-tone-${envSummary.tone}">
                  ${t("taskfoldProject.workflowView.envReadyCount", {
                    ready: String(envSummary.readyCount),
                    total: String(envSummary.totalCount),
                  })}
                </span>
              `
            : nothing}
        </h2>
        <p class="taskfold-workflow__overview-cta-desc">
          ${t("taskfoldProject.workflowView.overviewDescription")}
        </p>
      </div>
      <div class="taskfold-workflow__overview-cta-actions">
        ${showQuickSetup
          ? html`
              <button
                type="button"
                class="tf-btn"
                data-workflow-action="quick-setup"
                @click=${() => {
                  pickRoute(controller, "init");
                  controller.setScreen("workflow");
                }}
              >${t("taskfoldProject.workflowView.setupShortcut")}</button>
            `
          : nothing}
        <button
          type="button"
          class="tf-btn tf-btn--primary"
          data-workflow-action="open-workflow"
          @click=${() => controller.setScreen("workflow")}
        >${t("taskfoldProject.workflowView.overviewCta")}</button>
      </div>
    </section>
  `;
}

/** 渲染 Taskfold 情景流程向导主视图（左列情景/流程图与折叠自检，右列/窄屏抽屉节点检查器）。 */
export function renderWorkflow(controller: TaskfoldProjectViewController): TemplateResult {
  const { state } = controller;
  const locale = resolveWorkflowLocale(controller.locale);
  const env = state.workflowEnv;
  const routeId: WorkflowRouteId = isWorkflowRouteId(state.workflowRoute)
    ? state.workflowRoute
    : "init";
  const route = WORKFLOW_ROUTES[routeId];
  const selectedNodeId = resolveWorkflowNodeId(state.workflowSelectedNode, route.firstNode);
  const pulse = state.project
    ? computeWorkflowBoardPulse(state.project, statusRegistryOf(state.project))
    : null;
  const nodeStates = computeWorkflowNodeStates(env, pulse);
  const nodeBadges = computeWorkflowNodeBadges(pulse, locale);
  const envItems = buildEnvCheckItems(env, locale);
  const envSummary = summarizeEnvCheckItems(envItems, env, locale);
  const envExpanded = isEnvSectionExpanded(controller, env);
  const supportingExpanded = isSupportingSectionExpanded(controller);
  const narrowInspectorOpen = getPanelState(controller).narrowInspectorOpen;
  const selectedCopy = getWorkflowNodeCopy(selectedNodeId, locale);
  const selectedState = nodeStates[selectedNodeId] ?? "pending";
  const selectedBadge = statusBadgeInfo(selectedState);
  const selectedChecks = computeChecksForNode(selectedNodeId, env, locale, pulse);
  const workspaceLabel =
    env?.workspacePath || state.project?.board.defaultWorkspace?.path || state.project?.board.name;

  return html`
    <section
      class="taskfold-workflow ${narrowInspectorOpen ? "tf-is-inspector-open" : ""}"
      aria-label=${t("taskfoldProject.workflow")}
    >
      <div class="taskfold-workflow__main">
        <!-- 1. 情景路由卡片 -->
        <section class="taskfold-workflow__section">
          <div class="taskfold-workflow__section-head">
            <h2 class="taskfold-workflow__section-title">
              ${t("taskfoldProject.workflowView.stagePrompt")}
            </h2>
            <div class="taskfold-workflow__header-meta">
              ${workspaceLabel
                ? html`<span class="taskfold-workflow__workspace-pill" title=${workspaceLabel}>${workspaceLabel}</span>`
                : nothing}
              <button
                type="button"
                class="taskfold-workflow__link-btn"
                data-workflow-node="ask-matt"
                @click=${() => pickNode(controller, "ask-matt")}
              >${t("taskfoldProject.workflowView.askMattShortcut")}</button>
            </div>
          </div>
          <div class="taskfold-workflow__routes">
            ${WORKFLOW_ROUTE_ORDER.map((id) => {
              const item = WORKFLOW_ROUTES[id];
              const active = id === routeId;
              return html`
                <button
                  type="button"
                  class="taskfold-workflow__route-card ${active ? "tf-is-active" : ""}"
                  data-workflow-route=${id}
                  aria-pressed=${active ? "true" : "false"}
                  @click=${() => pickRoute(controller, id)}
                >
                  <span class="taskfold-workflow__route-badge">${pickLocalizedText(item.badge, locale)}</span>
                  <div class="taskfold-workflow__route-body">
                    <div class="taskfold-workflow__route-copy">
                      <span class="taskfold-workflow__route-title">${pickLocalizedText(item.title, locale)}</span>
                      <span class="taskfold-workflow__route-desc">${pickLocalizedText(item.shortDesc, locale)}</span>
                    </div>
                    ${renderWorkflowRouteIcon(id)}
                  </div>
                </button>
              `;
            })}
          </div>
        </section>

        <!-- 2. 从左到右胶囊流水线 -->
        <section class="taskfold-workflow__flow-card">
          <div class="taskfold-workflow__flow-header">
            <div class="taskfold-workflow__flow-title-wrap">
              <div class="taskfold-workflow__flow-title-row">
                <span class="taskfold-workflow__flow-badge">${pickLocalizedText(route.badge, locale)}</span>
                <h3 class="taskfold-workflow__flow-title">${pickLocalizedText(route.flowTitle, locale)}</h3>
              </div>
              <p class="taskfold-workflow__flow-desc">${pickLocalizedText(route.flowDesc, locale)}</p>
            </div>
            <span class="taskfold-workflow__flow-hint">${t("taskfoldProject.workflowView.flowHint")}</span>
          </div>

          <div class="taskfold-workflow__flow-scroll">
            <div class="taskfold-workflow__flow-track">
              ${route.stages.map(
                (stage, index) => html`
                  ${index > 0
                    ? html`<div class="taskfold-workflow__stage-arrow" aria-hidden="true">&rarr;</div>`
                    : nothing}
                  ${renderFlowStage(controller, stage, selectedNodeId, nodeStates, nodeBadges, locale)}
                `,
              )}
            </div>
          </div>

          <div class="taskfold-workflow__context-bar">
            <span>${pickLocalizedText(route.contextRule, locale)}</span>
            <div class="taskfold-workflow__context-actions">
              <span class="taskfold-workflow__context-note">${t("taskfoldProject.workflowView.clickPillHint")}</span>
              <button
                type="button"
                class="tf-btn tf-btn--xs taskfold-workflow__context-inspect-btn"
                data-workflow-action="open-inspector"
                @click=${() => {
                  setNarrowInspectorOpen(controller, true);
                  controller.requestUpdate();
                }}
              >
                ${tLocale(locale, "taskfoldProject.workflowView.inspectNode", {
                  cmd: selectedCopy.cmd,
                })}
              </button>
            </div>
          </div>
        </section>

        <!-- 3. 环境与初始化自检（可折叠） -->
        <section class="taskfold-workflow__env-card">
          <div class="taskfold-workflow__env-header">
            <h3 class="taskfold-workflow__collapsible-heading">
              <button
                type="button"
                class="taskfold-workflow__collapse-toggle"
                data-workflow-toggle="env"
                aria-expanded=${envExpanded ? "true" : "false"}
                aria-controls="taskfold-workflow-env-body"
                @click=${() => toggleEnvSection(controller, envExpanded)}
              >
                <span class="taskfold-workflow__env-title-group">
                  <span class="taskfold-workflow__section-title">
                    ${t("taskfoldProject.workflowView.envCheckTitle")}
                  </span>
                  <span class="taskfold-workflow__ratio-badge tf-tone-${envSummary.tone}">
                    ${envSummary.text}
                  </span>
                </span>
                ${renderIcon("chevron-down", { size: 12, className: "taskfold-workflow__chevron" })}
              </button>
            </h3>
            <div class="taskfold-workflow__env-actions">
              <button
                type="button"
                class="tf-btn tf-btn--xs"
                data-workflow-action="refresh-env"
                ?disabled=${!controller.agentBridgeCapabilities || state.workflowEnvLoading || !controller.connected}
                @click=${() => controller.refreshWorkflowEnv?.()}
              >${t("taskfoldProject.workflowView.refresh")}</button>
              <button
                type="button"
                class="tf-btn tf-btn--xs"
                data-workflow-node="setup"
                @click=${() => pickEnvNode(controller, "setup")}
              >${t("taskfoldProject.workflowView.setupShortcut")}</button>
            </div>
          </div>

          ${state.workflowEnvLoading
            ? html`<div class="taskfold-workflow__loading" role="status">${t("taskfoldProject.workflowView.loading")}</div>`
            : nothing}
          ${state.workflowEnvError
            ? html`<div class="tf-callout tf-danger" role="alert">${t("taskfoldProject.workflowView.loadError", { message: state.workflowEnvError })}</div>`
            : nothing}

          <div
            id="taskfold-workflow-env-body"
            class="taskfold-workflow__collapsible-body"
            ?hidden=${!envExpanded}
          >
            <div class="taskfold-workflow__env-grid">
              ${envItems.map(
                (item) => html`
                  <button
                    type="button"
                    class="taskfold-workflow__env-item"
                    data-workflow-env-id=${item.id}
                    data-workflow-node=${item.node}
                    @click=${() => pickEnvNode(controller, item.node)}
                  >
                    <span class="taskfold-workflow__env-icon ${item.ok ? "tf-is-ok" : "tf-is-warn"}" aria-hidden="true">
                      ${item.ok ? renderIcon("check", { size: 11, strokeWidth: 2 }) : "!"}
                    </span>
                    <span class="taskfold-workflow__env-copy">
                      <span class="taskfold-workflow__env-title">${item.title}</span>
                      <span class="taskfold-workflow__env-detail">${item.detail}</span>
                    </span>
                  </button>
                `,
              )}
            </div>
          </div>
        </section>

        <!-- 4. 底层支撑 & 常用辅助技能（可折叠） -->
        <section class="taskfold-workflow__supporting-card-wrap">
          <h3 class="taskfold-workflow__collapsible-heading">
            <button
              type="button"
              class="taskfold-workflow__collapse-toggle"
              data-workflow-toggle="supporting"
              aria-expanded=${supportingExpanded ? "true" : "false"}
              aria-controls="taskfold-workflow-supporting-body"
              @click=${() => toggleSupportingSection(controller, supportingExpanded)}
            >
              <span class="taskfold-workflow__section-subtitle">
                ${t("taskfoldProject.workflowView.supportingTitle")}
              </span>
              <span class="taskfold-workflow__count-chip">(${SUPPORTING_WORKFLOW_NODE_IDS.length})</span>
              ${renderIcon("chevron-down", { size: 12, className: "taskfold-workflow__chevron" })}
            </button>
          </h3>

          <div
            id="taskfold-workflow-supporting-body"
            class="taskfold-workflow__collapsible-body"
            ?hidden=${!supportingExpanded}
          >
            <div class="taskfold-workflow__supporting-grid">
              ${SUPPORTING_WORKFLOW_NODE_IDS.map((id) => {
                const copy = getWorkflowNodeCopy(id, locale);
                const isSelected = selectedNodeId === id;
                return html`
                  <button
                    type="button"
                    class="taskfold-workflow__supporting-card ${isSelected ? "tf-is-selected" : ""}"
                    data-workflow-node=${id}
                    aria-pressed=${isSelected ? "true" : "false"}
                    @click=${() => pickNode(controller, id)}
                  >
                    <span class="taskfold-workflow__supporting-copy">
                      <span class="taskfold-workflow__supporting-cmd">${copy.cmd}</span>
                      <span class="taskfold-workflow__supporting-tagline">${copy.tagline}</span>
                    </span>
                    <span class="taskfold-workflow__supporting-arrow">
                      ${t("taskfoldProject.workflowView.supportingDetail")}
                    </span>
                  </button>
                `;
              })}
            </div>
          </div>
        </section>
      </div>

      <div
        class="taskfold-workflow__inspector-backdrop"
        aria-hidden="true"
        @click=${() => {
          setNarrowInspectorOpen(controller, false);
          controller.requestUpdate();
        }}
      ></div>

      <!-- 右侧固定节点详情 / 自检 / 派发检查器（窄屏下为底部抽屉） -->
      <aside
        class="taskfold-workflow__inspector"
        aria-label=${selectedCopy.cmd}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === "Escape") {
            setNarrowInspectorOpen(controller, false);
            controller.requestUpdate();
          }
        }}
      >
        <div class="taskfold-workflow__inspector-body">
          <div class="taskfold-workflow__inspector-head">
            <div class="taskfold-workflow__inspector-top">
              <span class="taskfold-workflow__inspector-phase">${selectedCopy.phase}</span>
              <div class="taskfold-workflow__inspector-top-right">
                <span class="taskfold-workflow__status-badge ${selectedBadge.className}">
                  ${selectedBadge.label}
                </span>
                <button
                  type="button"
                  class="taskfold-workflow__inspector-close"
                  data-workflow-action="close-inspector"
                  aria-label=${tLocale(locale, "taskfoldProject.workflowView.closeInspector")}
                  @click=${() => {
                    setNarrowInspectorOpen(controller, false);
                    controller.requestUpdate();
                  }}
                >${renderIcon("close", { size: 14 })}</button>
              </div>
            </div>
            <h2 class="taskfold-workflow__inspector-cmd">${selectedCopy.cmd}</h2>
            <div class="taskfold-workflow__inspector-tagline">${selectedCopy.tagline}</div>
          </div>

          <div class="taskfold-workflow__inspector-section">
            <h3 class="taskfold-workflow__inspector-label">
              ${t("taskfoldProject.workflowView.skillDescription")}
            </h3>
            <p class="taskfold-workflow__inspector-desc">${selectedCopy.desc}</p>
          </div>

          <div class="taskfold-workflow__inspector-meta">
            <div class="taskfold-workflow__inspector-meta-row">
              <span class="taskfold-workflow__inspector-meta-key">
                ${t("taskfoldProject.workflowView.whenToUse")}
              </span>
              <span class="taskfold-workflow__inspector-meta-val">${selectedCopy.when}</span>
            </div>
            <div class="taskfold-workflow__inspector-meta-row">
              <span class="taskfold-workflow__inspector-meta-key">
                ${t("taskfoldProject.workflowView.contextAdvice")}
              </span>
              <span class="taskfold-workflow__inspector-meta-val">${selectedCopy.contextAdvice}</span>
            </div>
            <div class="taskfold-workflow__inspector-meta-row">
              <span class="taskfold-workflow__inspector-meta-key">
                ${t("taskfoldProject.workflowView.filesScope")}
              </span>
              <code class="taskfold-workflow__inspector-meta-code">${selectedCopy.files}</code>
            </div>
          </div>

          <div class="taskfold-workflow__inspector-section">
            <h3 class="taskfold-workflow__inspector-label">
              ${t("taskfoldProject.workflowView.repoChecks")}
            </h3>
            <ul class="taskfold-workflow__inspector-checks">
              ${selectedChecks.map(
                (check) => html`
                  <li class="taskfold-workflow__inspector-check-item">
                    <span
                      class="taskfold-workflow__check-mark ${check.ok ? "tf-is-ok" : "tf-is-warn"}"
                      aria-hidden="true"
                    >${check.ok ? "✓" : "○"}</span>
                    <span>${check.text}</span>
                  </li>
                `,
              )}
            </ul>
          </div>

          <div class="taskfold-workflow__inspector-section">
            <div class="taskfold-workflow__inspector-label-row">
              <h3 class="taskfold-workflow__inspector-label">
                ${t("taskfoldProject.workflowView.promptLabel")}
              </h3>
              <span class="taskfold-workflow__inspector-caption">
                ${t("taskfoldProject.workflowView.targetCurrentHint")}
              </span>
            </div>
            <pre class="taskfold-workflow__inspector-prompt">${selectedCopy.defaultPrompt}</pre>
          </div>
        </div>

        <div class="taskfold-workflow__inspector-actions">
          <button
            type="button"
            class="tf-btn tf-btn--primary"
            data-workflow-action="dispatch-primary"
            ?disabled=${!controller.agentBridgeCapabilities || !controller.connected || state.agentActionBusy}
            @click=${() => {
              if (selectedCopy.skillName === "__frontier__") {
                controller.dispatchFrontierToAgent?.("current");
              } else {
                controller.dispatchSkillToAgent?.(
                  selectedCopy.skillName,
                  selectedCopy.defaultPrompt,
                  "current",
                );
              }
            }}
          >${selectedCopy.primaryLabel}</button>

          <div class="taskfold-workflow__inspector-subactions">
            ${renderSecondaryActionButton(
              controller,
              selectedCopy.skillName,
              selectedCopy.defaultPrompt,
              selectedCopy.secondaryAction,
              locale,
              "secondary",
            )}
            ${selectedCopy.tertiaryAction
              ? renderSecondaryActionButton(
                  controller,
                  selectedCopy.skillName,
                  selectedCopy.defaultPrompt,
                  selectedCopy.tertiaryAction,
                  locale,
                  "tertiary",
                )
              : nothing}
          </div>

          ${!controller.agentBridgeCapabilities
            ? html`
                <p class="taskfold-workflow__bridge-hint">
                  ${t("taskfoldProject.workflowView.hostNoBridgeHint")}
                </p>
                <button
                  type="button"
                  class="tf-btn tf-btn--sm"
                  data-workflow-action="copy-prompt"
                  @click=${() => void copyPromptToClipboard(controller, selectedCopy.defaultPrompt)}
                >${t("taskfoldProject.workflowView.copyPrompt")}</button>
              `
            : nothing}

          ${state.agentActionBusy
            ? html`<div class="taskfold-workflow__loading" role="status">${t("taskfoldProject.agentBridge.working")}</div>`
            : nothing}
          ${state.agentActionFeedback
            ? html`<div class="taskfold-workflow__feedback tf-is-success" role="status">${state.agentActionFeedback}</div>`
            : nothing}
          ${state.agentActionError
            ? html`<div class="taskfold-workflow__feedback tf-is-error" role="alert">${state.agentActionError}</div>`
            : nothing}
        </div>
      </aside>
    </section>
  `;
}
