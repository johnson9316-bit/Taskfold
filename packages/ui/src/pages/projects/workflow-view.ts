import { html, nothing, type TemplateResult } from "lit";
import "../../styles/taskfold-workflow.css";
import { t, tLocale } from "../../i18n/index.ts";
import { copyTextToClipboardDetailed } from "../../lib/clipboard.ts";
import { renderIcon } from "../../lib/icons.ts";
import {
  createTaskfoldWorkflowPanelUiState,
  type TaskfoldProjectUiState,
  type TaskfoldProjectViewController,
  type TaskfoldWorkflowPanelUiState,
  type TaskfoldWorkflowRouteId,
} from "./project-view-types.ts";
import {
  PSTACK_DEFAULT_ROUTE,
  PSTACK_NODES,
  PSTACK_ROUTES,
  PSTACK_ROUTE_ORDER,
  PSTACK_SUPPORTING_NODE_IDS,
  isPstackNodeId,
  isPstackRouteId,
} from "./pstack-catalog.ts";
import {
  SUPPORTING_WORKFLOW_NODE_IDS,
  WORKFLOW_NODES,
  WORKFLOW_ROUTES,
  WORKFLOW_ROUTE_ORDER,
  buildEnvCheckItems,
  computeChecksForNode,
  computeWorkflowNodeStates,
  findRouteContainingNode,
  getWorkflowNodeCopy,
  isWorkflowEnvHealthy,
  isWorkflowNodeId,
  isWorkflowRouteId,
  localizeWorkflowNode,
  pickLocalizedText,
  resolveWorkflowLocale,
  routeContainsNode,
  summarizeEnvCheckItems,
  type WorkflowEnvReport,
  type WorkflowLocale,
  type WorkflowLocalizedAction,
  type WorkflowNodeDefinition,
  type WorkflowNodeId,
  type WorkflowNodeState,
  type WorkflowRouteDefinition,
  type WorkflowRouteId,
  type WorkflowRouteStage,
} from "./workflow-catalog.ts";

/**
 * 向导描述：把「目录数据 + 选中态读写 + 是否带环境自检」打包，使 Matt 与 pstack 共用同一套渲染。
 * `hasEnv: false` 的教程型向导不渲染环境自检、节点完成状态与仓库检查。
 */
type WizardGuide = {
  readonly id: "matt" | "pstack";
  /** 页面 aria 标签使用的 i18n 键。 */
  readonly labelKey: string;
  readonly hasEnv: boolean;
  readonly routeOrder: readonly string[];
  readonly routes: Readonly<Record<string, WorkflowRouteDefinition<string, string>>>;
  readonly nodes: Readonly<Record<string, WorkflowNodeDefinition<string>>>;
  readonly supportingNodeIds: readonly string[];
  readonly isRouteId: (value: string) => boolean;
  readonly isNodeId: (value: string) => boolean;
  readonly defaultRoute: string;
  readonly skillDescriptionKey: string;
  readonly promptLabelKey: string;
  readonly selectedRoute: (state: TaskfoldProjectUiState) => string;
  readonly selectedNode: (state: TaskfoldProjectUiState) => string;
  readonly panel: (controller: TaskfoldProjectViewController) => TaskfoldWorkflowPanelUiState;
  readonly selectRoute: (controller: TaskfoldProjectViewController, routeId: string) => void;
  readonly selectNode: (controller: TaskfoldProjectViewController, nodeId: string) => void;
};

function getMattPanelState(controller: TaskfoldProjectViewController): TaskfoldWorkflowPanelUiState {
  if (controller.state.workflowPanelUi) {
    return controller.state.workflowPanelUi;
  }
  const fallback = createTaskfoldWorkflowPanelUiState();
  if (Object.isExtensible(controller.state)) {
    controller.state.workflowPanelUi = fallback;
  }
  return fallback;
}

function getPstackPanelState(controller: TaskfoldProjectViewController): TaskfoldWorkflowPanelUiState {
  if (controller.state.pstackPanelUi) {
    return controller.state.pstackPanelUi;
  }
  const fallback = createTaskfoldWorkflowPanelUiState();
  if (Object.isExtensible(controller.state)) {
    controller.state.pstackPanelUi = fallback;
  }
  return fallback;
}

const MATT_GUIDE: WizardGuide = {
  id: "matt",
  labelKey: "taskfoldProject.workflow",
  hasEnv: true,
  routeOrder: WORKFLOW_ROUTE_ORDER,
  routes: WORKFLOW_ROUTES,
  nodes: WORKFLOW_NODES,
  supportingNodeIds: SUPPORTING_WORKFLOW_NODE_IDS,
  isRouteId: isWorkflowRouteId,
  isNodeId: isWorkflowNodeId,
  defaultRoute: "init",
  skillDescriptionKey: "taskfoldProject.workflowView.skillDescription",
  promptLabelKey: "taskfoldProject.workflowView.promptLabel",
  selectedRoute: (state) => state.workflowRoute,
  selectedNode: (state) => state.workflowSelectedNode,
  panel: getMattPanelState,
  selectRoute(controller, routeId) {
    const id = routeId as WorkflowRouteId;
    if (controller.selectWorkflowRoute) {
      controller.selectWorkflowRoute(id as TaskfoldWorkflowRouteId);
      return;
    }
    controller.state.workflowRoute = id as TaskfoldWorkflowRouteId;
    controller.state.workflowRouteAutoPicked = true;
    controller.state.workflowSelectedNode = WORKFLOW_ROUTES[id].firstNode;
    controller.requestUpdate();
  },
  selectNode(controller, nodeId) {
    if (controller.selectWorkflowNode) {
      controller.selectWorkflowNode(nodeId);
      return;
    }
    controller.state.workflowSelectedNode = nodeId;
    controller.state.workflowRouteAutoPicked = true;
  },
};

const PSTACK_GUIDE: WizardGuide = {
  id: "pstack",
  labelKey: "taskfoldProject.pstack",
  hasEnv: false,
  routeOrder: PSTACK_ROUTE_ORDER,
  routes: PSTACK_ROUTES,
  nodes: PSTACK_NODES,
  supportingNodeIds: PSTACK_SUPPORTING_NODE_IDS,
  isRouteId: isPstackRouteId,
  isNodeId: isPstackNodeId,
  defaultRoute: PSTACK_DEFAULT_ROUTE,
  skillDescriptionKey: "taskfoldProject.pstackView.skillDescription",
  promptLabelKey: "taskfoldProject.pstackView.promptLabel",
  selectedRoute: (state) => state.pstackRoute,
  selectedNode: (state) => state.pstackSelectedNode,
  panel: getPstackPanelState,
  selectRoute(controller, routeId) {
    const id = routeId as keyof typeof PSTACK_ROUTES;
    if (controller.selectPstackRoute) {
      controller.selectPstackRoute(id);
      return;
    }
    controller.state.pstackRoute = id;
    controller.state.pstackSelectedNode = PSTACK_ROUTES[id].firstNode;
    controller.requestUpdate();
  },
  selectNode(controller, nodeId) {
    if (controller.selectPstackNode) {
      controller.selectPstackNode(nodeId);
      return;
    }
    controller.state.pstackSelectedNode = nodeId;
  },
};

function resolveGuideNodeId(guide: WizardGuide, value: string, fallback: string): string {
  return guide.isNodeId(value) ? value : fallback;
}

function isEnvSectionExpanded(
  controller: TaskfoldProjectViewController,
  env: WorkflowEnvReport | null | undefined,
): boolean {
  const panelState = MATT_GUIDE.panel(controller);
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

function isSupportingSectionExpanded(
  controller: TaskfoldProjectViewController,
  guide: WizardGuide,
): boolean {
  return guide.panel(controller).supportingExpanded ?? false;
}

function setNarrowInspectorOpen(
  controller: TaskfoldProjectViewController,
  guide: WizardGuide,
  open: boolean,
): void {
  guide.panel(controller).narrowInspectorOpen = open;
}

function toggleEnvSection(
  controller: TaskfoldProjectViewController,
  currentExpanded: boolean,
): void {
  MATT_GUIDE.panel(controller).envExpanded = !currentExpanded;
  controller.requestUpdate();
}

function toggleSupportingSection(
  controller: TaskfoldProjectViewController,
  guide: WizardGuide,
  currentExpanded: boolean,
): void {
  guide.panel(controller).supportingExpanded = !currentExpanded;
  controller.requestUpdate();
}

function pickNode(
  controller: TaskfoldProjectViewController,
  guide: WizardGuide,
  nodeId: string,
): void {
  setNarrowInspectorOpen(controller, guide, true);
  guide.selectNode(controller, nodeId);
  controller.requestUpdate();
}

function pickEnvNode(controller: TaskfoldProjectViewController, nodeId: WorkflowNodeId): void {
  const currentRouteId: WorkflowRouteId = isWorkflowRouteId(controller.state.workflowRoute)
    ? controller.state.workflowRoute
    : "init";
  if (!routeContainsNode(currentRouteId, nodeId)) {
    const targetRouteId = findRouteContainingNode(nodeId, currentRouteId);
    if (targetRouteId && targetRouteId !== currentRouteId) {
      MATT_GUIDE.selectRoute(controller, targetRouteId);
    }
  }
  pickNode(controller, MATT_GUIDE, nodeId);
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
  guide: WizardGuide,
  nodeId: string,
  selectedNodeId: string,
  nodeStates: Partial<Record<string, WorkflowNodeState>>,
  muted: boolean,
  options: NodePillOptions = {},
): TemplateResult {
  const node = guide.nodes[nodeId]!;
  const nodeState = nodeStates[nodeId] ?? "pending";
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
      @click=${() => pickNode(controller, guide, nodeId)}
    >
      <span class="taskfold-workflow__pill-dot" aria-hidden="true"></span>
      <span class="taskfold-workflow__pill-cmd">${node.cmd}</span>
    </button>
  `;
}

function renderFlowStage(
  controller: TaskfoldProjectViewController,
  guide: WizardGuide,
  stage: WorkflowRouteStage<string>,
  selectedNodeId: string,
  nodeStates: Partial<Record<string, WorkflowNodeState>>,
  locale: WorkflowLocale,
): TemplateResult {
  const muted = Boolean(stage.muted);
  const stageClass = `taskfold-workflow__stage ${muted ? "tf-is-muted" : ""}`;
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
                renderNodePill(controller, guide, nodeId, selectedNodeId, nodeStates, muted, {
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
                  ${renderNodePill(controller, guide, nodeId, selectedNodeId, nodeStates, muted, {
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
              ${renderNodePill(controller, guide, stage.alt, selectedNodeId, nodeStates, muted, {
                optional: true,
              })}
            </div>
          `
        : nothing}
      ${stage.side
        ? html`
            <div class="taskfold-workflow__stage-sub">
              <span>${pickLocalizedText(stage.side.label, locale)}</span>
              ${renderNodePill(controller, guide, stage.side.node, selectedNodeId, nodeStates, muted, {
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
  const hasBridge = Boolean(controller.agentBridgeCapabilities);
  switch (action.kind) {
    case "new_chat":
    case "run_skill":
      return !hasBridge || !controller.connected || state.agentActionBusy;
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
      controller.dispatchSkillToAgent?.(skillName, defaultPrompt, "new");
      return;
    case "run_skill": {
      const targetSkill = action.skill ?? skillName;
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
                  MATT_GUIDE.selectRoute(controller, "init");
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

/** 渲染 Matt 情景流程向导主视图（左列情景/流程图与折叠自检，右列/窄屏抽屉节点检查器）。 */
export function renderWorkflow(controller: TaskfoldProjectViewController): TemplateResult {
  return renderWizard(controller, MATT_GUIDE);
}

/** 渲染 pstack 教程向导：与 Matt 向导同一套界面，但不做环境自检，示例提示词始终可复制。 */
export function renderPstack(controller: TaskfoldProjectViewController): TemplateResult {
  return renderWizard(controller, PSTACK_GUIDE);
}

function renderWizard(controller: TaskfoldProjectViewController, guide: WizardGuide): TemplateResult {
  const { state } = controller;
  const locale = resolveWorkflowLocale(controller.locale);
  const hasEnv = guide.hasEnv;
  const env = hasEnv ? state.workflowEnv : null;
  const requestedRoute = guide.selectedRoute(state);
  const routeId = guide.isRouteId(requestedRoute) ? requestedRoute : guide.defaultRoute;
  const route = guide.routes[routeId]!;
  const selectedNodeId = resolveGuideNodeId(guide, guide.selectedNode(state), route.firstNode);
  const nodeStates: Partial<Record<string, WorkflowNodeState>> = hasEnv
    ? computeWorkflowNodeStates(env)
    : {};
  const envItems = hasEnv ? buildEnvCheckItems(env, locale) : [];
  const envSummary = summarizeEnvCheckItems(envItems, env, locale);
  const envExpanded = hasEnv && isEnvSectionExpanded(controller, env);
  const supportingExpanded = isSupportingSectionExpanded(controller, guide);
  const narrowInspectorOpen = guide.panel(controller).narrowInspectorOpen;
  const selectedCopy = localizeWorkflowNode(guide.nodes[selectedNodeId]!, locale);
  const selectedState = nodeStates[selectedNodeId] ?? "pending";
  const selectedBadge = statusBadgeInfo(selectedState);
  const selectedChecks = hasEnv ? computeChecksForNode(selectedNodeId, env, locale) : [];
  const workspaceLabel =
    (hasEnv ? env?.workspacePath : undefined) || state.project?.board.defaultWorkspace?.path;
  const hasBridge = Boolean(controller.agentBridgeCapabilities);

  return html`
    <section
      class="taskfold-workflow ${narrowInspectorOpen ? "tf-is-inspector-open" : ""}"
      data-guide=${guide.id}
      aria-label=${t(guide.labelKey)}
    >
      <div class="taskfold-workflow__main">
        ${!hasEnv
          ? html`
              <div class="tf-callout" data-workflow-intro>
                <p>${t("taskfoldProject.pstackView.intro")}</p>
                <p>${t("taskfoldProject.pstackView.prefixNote")}</p>
              </div>
            `
          : nothing}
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
            </div>
          </div>
          <div class="taskfold-workflow__routes">
            ${guide.routeOrder.map((id) => {
              const item = guide.routes[id]!;
              const active = id === routeId;
              return html`
                <button
                  type="button"
                  class="taskfold-workflow__route-card ${active ? "tf-is-active" : ""}"
                  data-workflow-route=${id}
                  aria-pressed=${active ? "true" : "false"}
                  @click=${() => guide.selectRoute(controller, id)}
                >
                  <span class="taskfold-workflow__route-badge">${pickLocalizedText(item.badge, locale)}</span>
                  <div class="taskfold-workflow__route-copy">
                    <span class="taskfold-workflow__route-title">${pickLocalizedText(item.title, locale)}</span>
                    <span class="taskfold-workflow__route-desc">${pickLocalizedText(item.shortDesc, locale)}</span>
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
                  ${renderFlowStage(controller, guide, stage, selectedNodeId, nodeStates, locale)}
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
                  setNarrowInspectorOpen(controller, guide, true);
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

        ${hasEnv
          ? html`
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
            `
          : nothing}

        <!-- 4. 底层支撑 & 常用辅助技能（可折叠） -->
        <section class="taskfold-workflow__supporting-card-wrap">
          <h3 class="taskfold-workflow__collapsible-heading">
            <button
              type="button"
              class="taskfold-workflow__collapse-toggle"
              data-workflow-toggle="supporting"
              aria-expanded=${supportingExpanded ? "true" : "false"}
              aria-controls="taskfold-workflow-supporting-body"
              @click=${() => toggleSupportingSection(controller, guide, supportingExpanded)}
            >
              <span class="taskfold-workflow__section-subtitle">
                ${t("taskfoldProject.workflowView.supportingTitle")}
              </span>
              <span class="taskfold-workflow__count-chip">(${guide.supportingNodeIds.length})</span>
              ${renderIcon("chevron-down", { size: 12, className: "taskfold-workflow__chevron" })}
            </button>
          </h3>

          <div
            id="taskfold-workflow-supporting-body"
            class="taskfold-workflow__collapsible-body"
            ?hidden=${!supportingExpanded}
          >
            <div class="taskfold-workflow__supporting-grid">
              ${guide.supportingNodeIds.map((id) => {
                const copy = localizeWorkflowNode(guide.nodes[id]!, locale);
                const isSelected = selectedNodeId === id;
                return html`
                  <button
                    type="button"
                    class="taskfold-workflow__supporting-card ${isSelected ? "tf-is-selected" : ""}"
                    data-workflow-node=${id}
                    aria-pressed=${isSelected ? "true" : "false"}
                    @click=${() => pickNode(controller, guide, id)}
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
          setNarrowInspectorOpen(controller, guide, false);
          controller.requestUpdate();
        }}
      ></div>

      <!-- 右侧固定节点详情 / 自检 / 派发检查器（窄屏下为底部抽屉） -->
      <aside
        class="taskfold-workflow__inspector"
        aria-label=${selectedCopy.cmd}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === "Escape") {
            setNarrowInspectorOpen(controller, guide, false);
            controller.requestUpdate();
          }
        }}
      >
        <div class="taskfold-workflow__inspector-body">
          <div class="taskfold-workflow__inspector-head">
            <div class="taskfold-workflow__inspector-top">
              <span class="taskfold-workflow__inspector-phase">${selectedCopy.phase}</span>
              <div class="taskfold-workflow__inspector-top-right">
                ${hasEnv
                  ? html`
                      <span class="taskfold-workflow__status-badge ${selectedBadge.className}">
                        ${selectedBadge.label}
                      </span>
                    `
                  : nothing}
                <button
                  type="button"
                  class="taskfold-workflow__inspector-close"
                  data-workflow-action="close-inspector"
                  aria-label=${tLocale(locale, "taskfoldProject.workflowView.closeInspector")}
                  @click=${() => {
                    setNarrowInspectorOpen(controller, guide, false);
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
              ${t(guide.skillDescriptionKey)}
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

          ${hasEnv
            ? html`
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
              `
            : nothing}

          <div class="taskfold-workflow__inspector-section">
            <div class="taskfold-workflow__inspector-label-row">
              <h3 class="taskfold-workflow__inspector-label">
                ${t(guide.promptLabelKey)}
              </h3>
              ${hasEnv
                ? html`
                    <span class="taskfold-workflow__inspector-caption">
                      ${t("taskfoldProject.workflowView.targetCurrentHint")}
                    </span>
                  `
                : nothing}
            </div>
            <pre class="taskfold-workflow__inspector-prompt">${selectedCopy.defaultPrompt}</pre>
          </div>
        </div>

        <div class="taskfold-workflow__inspector-actions">
          ${hasEnv
            ? html`
          <button
            type="button"
            class="tf-btn tf-btn--primary"
            data-workflow-action="dispatch-primary"
            ?disabled=${!controller.agentBridgeCapabilities || !controller.connected || state.agentActionBusy}
            @click=${() => {
              controller.dispatchSkillToAgent?.(
                selectedCopy.skillName,
                selectedCopy.defaultPrompt,
                "current",
              );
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
              `
            : html`
                <button
                  type="button"
                  class="tf-btn tf-btn--primary"
                  data-workflow-action="copy-prompt"
                  @click=${() => void copyPromptToClipboard(controller, selectedCopy.defaultPrompt)}
                >${t("taskfoldProject.workflowView.copyPrompt")}</button>
                ${hasBridge
                  ? html`
                      <div class="taskfold-workflow__inspector-subactions">
                        <button
                          type="button"
                          class="tf-btn tf-btn--sm"
                          data-workflow-action="dispatch-primary"
                          ?disabled=${!controller.connected || state.agentActionBusy}
                          @click=${() => {
                            controller.dispatchSkillToAgent?.(
                              selectedCopy.skillName,
                              selectedCopy.defaultPrompt,
                              "current",
                            );
                          }}
                        >${selectedCopy.primaryLabel}</button>
                        ${renderSecondaryActionButton(
                          controller,
                          selectedCopy.skillName,
                          selectedCopy.defaultPrompt,
                          selectedCopy.secondaryAction,
                          locale,
                          "secondary",
                        )}
                      </div>
                    `
                  : nothing}
              `}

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
