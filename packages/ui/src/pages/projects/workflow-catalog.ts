/**
 * `mattpocock/skills` 情景流程向导目录、纯状态推导与环境自检（文案全部由 i18n `tLocale` 提供）。
 * 保持零 Node 依赖与纯函数设计，供浏览器看板与单测直接复用。
 */
import { tLocale } from "../../i18n/index.ts";

export type WorkflowLocale = "zh-CN" | "en";

export type WorkflowRouteId =
  | "init"
  | "clear_goal"
  | "small_change"
  | "foggy_goal"
  | "triage"
  | "bug_diagnosis"
  | "arch_health"
  | "ask_matt";

export type WorkflowNodeId =
  | "setup"
  | "grill-with-docs"
  | "wayfinder"
  | "diagnosing-bugs"
  | "triage"
  | "prototype"
  | "research"
  | "grilling"
  | "to-spec"
  | "to-tickets"
  | "implement"
  | "implement-spec"
  | "code-review"
  | "pr"
  | "retro"
  | "ask-matt"
  | "domain-modeling"
  | "codebase-design"
  | "improve-arch";

export type WorkflowNodeState = "done" | "active" | "pending";

export type WorkflowSecondaryActionKind = "new_chat" | "run_skill";

export type WorkflowLocalizedText =
  | string
  | {
      readonly "zh-CN": string;
      readonly en: string;
    };

export type WorkflowNodeAction = {
  readonly kind: WorkflowSecondaryActionKind;
  readonly label: WorkflowLocalizedText;
  readonly skill?: string;
};

/** 向导节点定义；`N` 默认为 Matt 向导的节点 id，其它向导（如 pstack）传入自己的 id 联合。 */
export type WorkflowNodeDefinition<N extends string = WorkflowNodeId> = {
  readonly id: N;
  readonly cmd: string;
  readonly skillName: string;
  readonly tagline: WorkflowLocalizedText;
  readonly phase: WorkflowLocalizedText;
  readonly desc: WorkflowLocalizedText;
  readonly when: WorkflowLocalizedText;
  readonly contextAdvice: WorkflowLocalizedText;
  readonly files: WorkflowLocalizedText;
  readonly defaultPrompt: WorkflowLocalizedText;
  readonly primaryLabel: WorkflowLocalizedText;
  readonly secondaryAction: WorkflowNodeAction;
  readonly tertiaryAction?: WorkflowNodeAction;
};

export type WorkflowLocalizedAction = {
  readonly kind: WorkflowSecondaryActionKind;
  readonly label: string;
  readonly skill?: string;
};

export type WorkflowLocalizedNode<N extends string = WorkflowNodeId> = {
  readonly id: N;
  readonly cmd: string;
  readonly skillName: string;
  readonly tagline: string;
  readonly phase: string;
  readonly desc: string;
  readonly when: string;
  readonly contextAdvice: string;
  readonly files: string;
  readonly defaultPrompt: string;
  readonly primaryLabel: string;
  readonly secondaryAction: WorkflowLocalizedAction;
  readonly tertiaryAction?: WorkflowLocalizedAction;
};

export type WorkflowNodeCheck = {
  readonly ok: boolean;
  readonly text: string;
};

export type WorkflowRouteStageBreak<N extends string = WorkflowNodeId> = {
  readonly afterNode: N;
  readonly label: WorkflowLocalizedText;
};

export type WorkflowRouteStage<N extends string = WorkflowNodeId> = {
  readonly group: WorkflowLocalizedText;
  readonly sessionScope: WorkflowLocalizedText;
  readonly items?: readonly N[];
  readonly stack?: readonly N[];
  readonly alt?: N;
  readonly breaks?: readonly WorkflowRouteStageBreak<N>[];
  readonly side?: {
    readonly label: WorkflowLocalizedText;
    readonly node: N;
  };
  readonly milestone?: WorkflowLocalizedText;
  readonly muted?: boolean;
};

export type WorkflowRouteDefinition<
  R extends string = WorkflowRouteId,
  N extends string = WorkflowNodeId,
> = {
  readonly id: R;
  readonly firstNode: N;
  readonly badge: WorkflowLocalizedText;
  readonly title: WorkflowLocalizedText;
  readonly shortDesc: WorkflowLocalizedText;
  readonly flowTitle: WorkflowLocalizedText;
  readonly flowDesc: WorkflowLocalizedText;
  readonly contextRule: WorkflowLocalizedText;
  readonly stages: readonly WorkflowRouteStage<N>[];
};

export type WorkflowGlobalSkillCheck = {
  readonly totalExpected: number;
  readonly installedCount: number;
  readonly installedSkills: readonly string[];
  readonly missingSkills: readonly string[];
  readonly agentsDirPath: string;
};

export type WorkflowScratchFeatureSummary = {
  readonly feature: string;
  readonly hasSpec: boolean;
  readonly hasMap: boolean;
  readonly issueCount: number;
  readonly frontierCount: number;
  readonly blockedCount: number;
  readonly completedCount: number;
};

export type WorkflowEnvReport = {
  readonly checkedAt: number;
  readonly workspacePath?: string;
  readonly projectKey?: string;
  readonly globalSkills: WorkflowGlobalSkillCheck;
  readonly repo: {
    readonly hasDocsAgentsTracker: boolean;
    readonly hasDocsAgentsTriageLabels: boolean;
    readonly hasDocsAgentsDomain: boolean;
    readonly trackerKind?: "local" | "github" | "gitlab" | "custom";
    readonly hasGlossary: boolean;
    readonly hasAdrDir: boolean;
    readonly hasTaskfoldDir: boolean;
    readonly hasScratchDir: boolean;
  };
  readonly scratch: {
    readonly featureCount: number;
    readonly totalIssues: number;
    readonly frontierCount: number;
    readonly blockedCount: number;
    readonly completedCount: number;
    readonly features: readonly WorkflowScratchFeatureSummary[];
  };
  readonly mcpConnected: boolean;
};

export type WorkflowEnvCheckItem = {
  readonly id: string;
  readonly ok: boolean;
  readonly title: string;
  readonly detail: string;
  readonly node: WorkflowNodeId;
};

export type WorkflowEnvSummary = {
  readonly readyCount: number;
  readonly totalCount: number;
  readonly tone: "success" | "info" | "warn";
  readonly text: string;
};

export const WORKFLOW_NODE_ORDER: readonly WorkflowNodeId[] = [
  "setup",
  "grill-with-docs",
  "wayfinder",
  "diagnosing-bugs",
  "triage",
  "prototype",
  "research",
  "grilling",
  "to-spec",
  "to-tickets",
  "implement",
  "implement-spec",
  "code-review",
  "pr",
  "retro",
  "ask-matt",
  "domain-modeling",
  "codebase-design",
  "improve-arch",
];

export const WORKFLOW_ROUTE_ORDER: readonly WorkflowRouteId[] = [
  "init",
  "clear_goal",
  "small_change",
  "foggy_goal",
  "triage",
  "bug_diagnosis",
  "arch_health",
  "ask_matt",
];

export const SUPPORTING_WORKFLOW_NODE_IDS: readonly WorkflowNodeId[] = [
  "ask-matt",
  "domain-modeling",
  "codebase-design",
  "improve-arch",
];

const CATALOG_PREFIX = "taskfoldProject.workflowCatalog";

function catalogText(
  locale: WorkflowLocale,
  subkey: string,
  params?: Record<string, string | number>,
): string {
  return tLocale(locale, `${CATALOG_PREFIX}.${subkey}`, params);
}

type WorkflowNodeSpec = {
  readonly cmd?: string;
  readonly skillName?: string;
  readonly secondaryAction: {
    readonly kind: WorkflowSecondaryActionKind;
    readonly skill?: string;
  };
  readonly tertiaryAction?: {
    readonly kind: WorkflowSecondaryActionKind;
    readonly skill?: string;
  };
};

function defineWorkflowNode(
  id: WorkflowNodeId,
  spec: WorkflowNodeSpec,
): WorkflowNodeDefinition {
  const cmd = spec.cmd ?? `/${id}`;
  const prefix = `${CATALOG_PREFIX}.nodes.${id}`;
  return {
    id,
    cmd,
    skillName: spec.skillName ?? cmd,
    tagline: `${prefix}.tagline`,
    phase: `${prefix}.phase`,
    desc: `${prefix}.desc`,
    when: `${prefix}.when`,
    contextAdvice: `${prefix}.contextAdvice`,
    files: `${prefix}.files`,
    defaultPrompt: `${prefix}.defaultPrompt`,
    primaryLabel: `${prefix}.primaryLabel`,
    secondaryAction: {
      kind: spec.secondaryAction.kind,
      label: `${prefix}.secondaryActionLabel`,
      ...(spec.secondaryAction.skill ? { skill: spec.secondaryAction.skill } : {}),
    },
    ...(spec.tertiaryAction
      ? {
          tertiaryAction: {
            kind: spec.tertiaryAction.kind,
            label: `${prefix}.tertiaryActionLabel`,
            ...(spec.tertiaryAction.skill ? { skill: spec.tertiaryAction.skill } : {}),
          },
        }
      : {}),
  };
}

export const WORKFLOW_NODES: Readonly<Record<WorkflowNodeId, WorkflowNodeDefinition>> = {
  setup: defineWorkflowNode("setup", {
    cmd: "/setup-matt-pocock-skills",
    secondaryAction: { kind: "new_chat" },
  }),
  "grill-with-docs": defineWorkflowNode("grill-with-docs", {
    secondaryAction: { kind: "new_chat" },
  }),
  wayfinder: defineWorkflowNode("wayfinder", {
    secondaryAction: { kind: "new_chat" },
  }),
  "diagnosing-bugs": defineWorkflowNode("diagnosing-bugs", {
    secondaryAction: { kind: "new_chat" },
  }),
  triage: defineWorkflowNode("triage", {
    secondaryAction: { kind: "new_chat" },
  }),
  prototype: defineWorkflowNode("prototype", {
    secondaryAction: { kind: "new_chat" },
    tertiaryAction: { kind: "run_skill", skill: "/grill-with-docs" },
  }),
  research: defineWorkflowNode("research", {
    secondaryAction: { kind: "new_chat" },
  }),
  grilling: defineWorkflowNode("grilling", {
    secondaryAction: { kind: "run_skill", skill: "/grill-with-docs" },
    tertiaryAction: { kind: "new_chat" },
  }),
  "to-spec": defineWorkflowNode("to-spec", {
    secondaryAction: { kind: "run_skill", skill: "/to-tickets" },
  }),
  "to-tickets": defineWorkflowNode("to-tickets", {
    secondaryAction: { kind: "run_skill", skill: "/implement" },
    tertiaryAction: { kind: "run_skill", skill: "/implement-spec" },
  }),
  implement: defineWorkflowNode("implement", {
    secondaryAction: { kind: "new_chat" },
  }),
  "implement-spec": defineWorkflowNode("implement-spec", {
    secondaryAction: { kind: "new_chat" },
  }),
  "code-review": defineWorkflowNode("code-review", {
    secondaryAction: { kind: "run_skill", skill: "/pr" },
  }),
  pr: defineWorkflowNode("pr", {
    secondaryAction: { kind: "run_skill", skill: "/code-review" },
  }),
  retro: defineWorkflowNode("retro", {
    secondaryAction: { kind: "run_skill", skill: "/grill-with-docs" },
  }),
  "ask-matt": defineWorkflowNode("ask-matt", {
    secondaryAction: { kind: "new_chat" },
    tertiaryAction: { kind: "run_skill", skill: "/setup-matt-pocock-skills" },
  }),
  "domain-modeling": defineWorkflowNode("domain-modeling", {
    secondaryAction: { kind: "run_skill", skill: "/grill-with-docs" },
  }),
  "codebase-design": defineWorkflowNode("codebase-design", {
    secondaryAction: { kind: "run_skill", skill: "/improve-codebase-architecture" },
  }),
  "improve-arch": defineWorkflowNode("improve-arch", {
    cmd: "/improve-codebase-architecture",
    secondaryAction: { kind: "run_skill", skill: "/codebase-design" },
    tertiaryAction: { kind: "run_skill", skill: "/grill-with-docs" },
  }),
};

export type WorkflowRouteStageSpec<N extends string = WorkflowNodeId> = {
  readonly items?: readonly N[];
  readonly stack?: readonly N[];
  readonly alt?: N;
  readonly breaks?: readonly N[];
  readonly sideNode?: N;
  readonly hasMilestone?: boolean;
  readonly muted?: boolean;
};

/**
 * 按 `<catalogPrefix>.routes.<id>.*` 约定把阶段规格展开为带 i18n 键的路由定义；
 * Matt 与 pstack 等向导共用，键结构保持一致。
 */
export function buildWorkflowRoute<R extends string, N extends string>(
  catalogPrefix: string,
  id: R,
  firstNode: N,
  stages: readonly WorkflowRouteStageSpec<N>[],
): WorkflowRouteDefinition<R, N> {
  const prefix = `${catalogPrefix}.routes.${id}`;
  return {
    id,
    firstNode,
    badge: `${prefix}.badge`,
    title: `${prefix}.title`,
    shortDesc: `${prefix}.shortDesc`,
    flowTitle: `${prefix}.flowTitle`,
    flowDesc: `${prefix}.flowDesc`,
    contextRule: `${prefix}.contextRule`,
    stages: stages.map((stage, index) => {
      const stagePrefix = `${prefix}.stages.stage${index}`;
      return {
        group: `${stagePrefix}.group`,
        sessionScope: `${stagePrefix}.sessionScope`,
        ...(stage.items ? { items: stage.items } : {}),
        ...(stage.stack ? { stack: stage.stack } : {}),
        ...(stage.alt ? { alt: stage.alt } : {}),
        ...(stage.breaks
          ? {
              breaks: stage.breaks.map((afterNode, breakIndex) => ({
                afterNode,
                label: `${stagePrefix}.breaks.break${breakIndex}`,
              })),
            }
          : {}),
        ...(stage.sideNode
          ? { side: { label: `${stagePrefix}.sideLabel`, node: stage.sideNode } }
          : {}),
        ...(stage.hasMilestone ? { milestone: `${stagePrefix}.milestone` } : {}),
        ...(stage.muted ? { muted: true } : {}),
      };
    }),
  };
}

function defineWorkflowRoute(
  id: WorkflowRouteId,
  firstNode: WorkflowNodeId,
  stages: readonly WorkflowRouteStageSpec[],
): WorkflowRouteDefinition {
  return buildWorkflowRoute(CATALOG_PREFIX, id, firstNode, stages);
}

export const WORKFLOW_ROUTES: Readonly<Record<WorkflowRouteId, WorkflowRouteDefinition>> = {
  init: defineWorkflowRoute("init", "setup", [
    { items: ["setup"] },
    {
      stack: ["grill-with-docs", "wayfinder", "triage", "diagnosing-bugs", "improve-arch"],
      muted: true,
    },
    { items: ["to-spec", "to-tickets"], muted: true },
    { items: ["implement", "retro"], muted: true },
  ]),
  clear_goal: defineWorkflowRoute("clear_goal", "grill-with-docs", [
    {
      items: ["grill-with-docs", "to-spec", "to-tickets"],
      breaks: ["grill-with-docs"],
      sideNode: "prototype",
    },
    { items: ["implement"], alt: "implement-spec" },
    { items: ["code-review", "pr", "retro"] },
  ]),
  small_change: defineWorkflowRoute("small_change", "implement", [
    { items: ["implement"] },
    { items: ["code-review", "pr"] },
    { stack: ["grill-with-docs", "to-tickets", "wayfinder"], muted: true },
  ]),
  foggy_goal: defineWorkflowRoute("foggy_goal", "wayfinder", [
    { items: ["wayfinder"] },
    { stack: ["prototype", "research", "grilling", "domain-modeling"] },
    { items: ["to-spec", "to-tickets"], hasMilestone: true },
    { items: ["implement-spec"], alt: "implement" },
    { items: ["code-review", "pr", "retro"] },
  ]),
  triage: defineWorkflowRoute("triage", "triage", [
    { items: ["triage"] },
    { items: ["implement"] },
    { items: ["code-review", "pr", "retro"] },
  ]),
  bug_diagnosis: defineWorkflowRoute("bug_diagnosis", "diagnosing-bugs", [
    { items: ["diagnosing-bugs"] },
    { items: ["retro"], sideNode: "improve-arch" },
    { items: ["code-review", "pr"] },
  ]),
  arch_health: defineWorkflowRoute("arch_health", "improve-arch", [
    { items: ["improve-arch"], sideNode: "codebase-design" },
    { items: ["grill-with-docs", "to-spec", "to-tickets"] },
    { items: ["implement"] },
    { items: ["code-review", "pr", "retro"] },
  ]),
  ask_matt: defineWorkflowRoute("ask_matt", "ask-matt", [
    { items: ["ask-matt"] },
    {
      stack: ["grill-with-docs", "wayfinder", "triage", "diagnosing-bugs", "improve-arch"],
      muted: true,
    },
  ]),
};

export function resolveWorkflowLocale(locale?: string | null): WorkflowLocale {
  return locale === "zh-CN" ? "zh-CN" : "en";
}

export function pickLocalizedText(
  text: WorkflowLocalizedText,
  locale: WorkflowLocale,
): string {
  return typeof text === "string" ? tLocale(locale, text) : text[locale];
}

export function isWorkflowNodeId(value: string): value is WorkflowNodeId {
  return Object.hasOwn(WORKFLOW_NODES, value);
}

export function isWorkflowRouteId(value: string): value is WorkflowRouteId {
  return Object.hasOwn(WORKFLOW_ROUTES, value);
}

export function resolveWorkflowNodeId(
  value: string,
  fallback: WorkflowNodeId = "setup",
): WorkflowNodeId {
  return isWorkflowNodeId(value) ? value : fallback;
}

function stageContainsNode(stage: WorkflowRouteStage, nodeId: WorkflowNodeId): boolean {
  return Boolean(
    stage.items?.includes(nodeId) ||
      stage.stack?.includes(nodeId) ||
      stage.alt === nodeId ||
      stage.side?.node === nodeId,
  );
}

/**
 * 判断指定情景路由的流程图阶段中是否包含目标节点。
 */
export function routeContainsNode(
  routeId: WorkflowRouteId,
  nodeId: WorkflowNodeId,
): boolean {
  return WORKFLOW_ROUTES[routeId].stages.some((stage) => stageContainsNode(stage, nodeId));
}

/**
 * 查找包含目标节点的最佳情景路由：若当前路由已包含则保留当前路由，否则优先匹配非弱化（non-muted）阶段。
 */
export function findRouteContainingNode(
  nodeId: WorkflowNodeId,
  currentRouteId?: WorkflowRouteId,
): WorkflowRouteId | undefined {
  if (currentRouteId && isWorkflowRouteId(currentRouteId) && routeContainsNode(currentRouteId, nodeId)) {
    return currentRouteId;
  }
  for (const routeId of WORKFLOW_ROUTE_ORDER) {
    if (WORKFLOW_ROUTES[routeId].stages.some((stage) => !stage.muted && stageContainsNode(stage, nodeId))) {
      return routeId;
    }
  }
  for (const routeId of WORKFLOW_ROUTE_ORDER) {
    if (routeContainsNode(routeId, nodeId)) {
      return routeId;
    }
  }
  return undefined;
}

/**
 * 将单个流程节点解析为指定语言的展平视图模型，便于面板渲染。
 */
export function getWorkflowNodeCopy(
  nodeId: WorkflowNodeId,
  locale: WorkflowLocale,
): WorkflowLocalizedNode {
  return localizeWorkflowNode(WORKFLOW_NODES[nodeId], locale);
}

/** 把任意向导的节点定义解析为指定语言的展平视图模型。 */
export function localizeWorkflowNode<N extends string>(
  node: WorkflowNodeDefinition<N>,
  locale: WorkflowLocale,
): WorkflowLocalizedNode<N> {
  return {
    id: node.id,
    cmd: node.cmd,
    skillName: node.skillName,
    tagline: pickLocalizedText(node.tagline, locale),
    phase: pickLocalizedText(node.phase, locale),
    desc: pickLocalizedText(node.desc, locale),
    when: pickLocalizedText(node.when, locale),
    contextAdvice: pickLocalizedText(node.contextAdvice, locale),
    files: pickLocalizedText(node.files, locale),
    defaultPrompt: pickLocalizedText(node.defaultPrompt, locale),
    primaryLabel: pickLocalizedText(node.primaryLabel, locale),
    secondaryAction: {
      kind: node.secondaryAction.kind,
      label: pickLocalizedText(node.secondaryAction.label, locale),
      ...(node.secondaryAction.skill ? { skill: node.secondaryAction.skill } : {}),
    },
    ...(node.tertiaryAction
      ? {
          tertiaryAction: {
            kind: node.tertiaryAction.kind,
            label: pickLocalizedText(node.tertiaryAction.label, locale),
            ...(node.tertiaryAction.skill ? { skill: node.tertiaryAction.skill } : {}),
          },
        }
      : {}),
  };
}

function isSkillInstalled(env: WorkflowEnvReport, skillFolderName: string): boolean {
  if (env.globalSkills.missingSkills.includes(skillFolderName)) {
    return false;
  }
  if (env.globalSkills.installedSkills.length > 0) {
    return env.globalSkills.installedSkills.includes(skillFolderName);
  }
  return (
    env.globalSkills.installedCount > 0 &&
    env.globalSkills.installedCount >= env.globalSkills.totalExpected
  );
}

function formatTrackerKind(
  trackerKind: WorkflowEnvReport["repo"]["trackerKind"],
  locale: WorkflowLocale,
): string {
  switch (trackerKind) {
    case "local":
    case "github":
    case "gitlab":
    case "custom":
      return catalogText(locale, `trackerKind.${trackerKind}`);
    default:
      return catalogText(locale, "trackerKind.unspecified");
  }
}

function skillFolderForNode(nodeId: WorkflowNodeId): string | undefined {
  const skillName = WORKFLOW_NODES[nodeId].skillName;
  if (!skillName.startsWith("/")) {
    return undefined;
  }
  return skillName.slice(1);
}

function checkSkillPresence(
  nodeId: WorkflowNodeId,
  env: WorkflowEnvReport,
  locale: WorkflowLocale,
): WorkflowNodeCheck | null {
  const folder = skillFolderForNode(nodeId);
  if (!folder) {
    return null;
  }
  const ok = isSkillInstalled(env, folder);
  const cmd = WORKFLOW_NODES[nodeId].cmd;
  return {
    ok,
    text: ok
      ? catalogText(locale, "text.skillReady", { cmd })
      : catalogText(locale, "text.skillMissing", {
          cmd,
          agentsDirPath: env.globalSkills.agentsDirPath,
        }),
  };
}

function formatFeatureList(features: readonly WorkflowScratchFeatureSummary[]): string {
  const names = features.slice(0, 3).map((item) => item.feature);
  return features.length > 3 ? `${names.join(", ")} +${features.length - 3}` : names.join(", ");
}

/**
 * 基于环境探测报告为指定流程节点生成自检项（`ok` + i18n 文案）。
 */
export function computeChecksForNode(
  nodeId: WorkflowNodeId | string,
  env: WorkflowEnvReport | null | undefined,
  locale: WorkflowLocale,
): WorkflowNodeCheck[] {
  if (!isWorkflowNodeId(nodeId)) {
    return [];
  }
  const tr = (subkey: string, params?: Record<string, string | number>) =>
    catalogText(locale, subkey, params);
  if (!env) {
    return [{ ok: false, text: tr("text.noEnv") }];
  }

  const { globalSkills, repo, scratch } = env;
  const specFeatures = scratch.features.filter((feature) => feature.hasSpec);
  const mapFeatures = scratch.features.filter((feature) => feature.hasMap);
  const trackerLabel = formatTrackerKind(repo.trackerKind, locale);
  const trackerCheck = (): WorkflowNodeCheck => ({
    ok: repo.hasDocsAgentsTracker,
    text: repo.hasDocsAgentsTracker
      ? tr("text.trackerReady", { kind: trackerLabel })
      : tr("text.trackerMissing"),
  });

  switch (nodeId) {
    case "setup": {
      const allGlobalOk =
        globalSkills.totalExpected > 0 &&
        globalSkills.installedCount >= globalSkills.totalExpected &&
        globalSkills.missingSkills.length === 0;
      const missingCount = Math.max(
        globalSkills.missingSkills.length,
        globalSkills.totalExpected - globalSkills.installedCount,
      );
      const checks: WorkflowNodeCheck[] = [
        {
          ok: allGlobalOk,
          text: allGlobalOk
            ? tr("checks.setupGlobalOk", {
                agentsDirPath: globalSkills.agentsDirPath,
                installedCount: globalSkills.installedCount,
                totalExpected: globalSkills.totalExpected,
              })
            : tr("checks.setupGlobalMissing", {
                missingCount,
                installedCount: globalSkills.installedCount,
                totalExpected: globalSkills.totalExpected,
              }),
        },
        {
          ok: repo.hasDocsAgentsTracker,
          text: repo.hasDocsAgentsTracker
            ? tr("text.trackerReady", { kind: trackerLabel })
            : tr("checks.setupTrackerMissing"),
        },
        {
          ok: repo.hasDocsAgentsDomain && repo.hasGlossary,
          text:
            repo.hasDocsAgentsDomain && repo.hasGlossary
              ? tr("checks.setupDomainOk")
              : tr("checks.setupDomainIncomplete", {
                  domainStatus: tr(repo.hasDocsAgentsDomain ? "checks.statusOk" : "checks.statusMissing"),
                  glossaryStatus: tr(repo.hasGlossary ? "checks.statusOk" : "checks.statusMissing"),
                }),
        },
      ];
      if (repo.hasDocsAgentsTriageLabels) {
        checks.push({ ok: true, text: tr("checks.setupTriageLabelsOk") });
      }
      return checks;
    }

    case "grill-with-docs": {
      const checks: WorkflowNodeCheck[] = [
        {
          ok: repo.hasDocsAgentsTracker,
          text: repo.hasDocsAgentsTracker
            ? tr("checks.grillTrackerReady", { tracker: trackerLabel })
            : tr("text.trackerMissing"),
        },
        {
          ok: repo.hasGlossary,
          text: repo.hasGlossary ? tr("checks.glossaryPresent") : tr("checks.glossaryMissing"),
        },
      ];
      if (scratch.featureCount > 0) {
        checks.push({
          ok: true,
          text: tr("checks.scratchFeaturesActive", { count: scratch.featureCount }),
        });
      }
      return checks;
    }

    case "wayfinder":
      return [
        trackerCheck(),
        {
          ok: true,
          text:
            mapFeatures.length > 0
              ? tr("checks.wayfinderMapsPresent", { list: formatFeatureList(mapFeatures) })
              : tr("checks.wayfinderNoMaps"),
        },
      ];

    case "diagnosing-bugs": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: Boolean(env.workspacePath),
        text: env.workspacePath
          ? tr("checks.diagnoseWorkspaceReady", { workspacePath: env.workspacePath })
          : tr("checks.diagnoseWorkspaceMissing"),
      });
      if (repo.hasGlossary) {
        checks.push({ ok: true, text: tr("checks.diagnoseGlossaryOk") });
      }
      return checks;
    }

    case "triage":
      return [
        {
          ok: repo.hasDocsAgentsTracker && repo.hasDocsAgentsTriageLabels,
          text:
            repo.hasDocsAgentsTracker && repo.hasDocsAgentsTriageLabels
              ? tr("checks.triageConfigReady", { tracker: trackerLabel })
              : tr("checks.triageConfigMissing"),
        },
        {
          ok: true,
          text:
            scratch.totalIssues > 0
              ? tr("checks.triageLocalTickets", {
                  totalIssues: scratch.totalIssues,
                  frontierCount: scratch.frontierCount,
                })
              : tr("checks.triageNoLocalTickets"),
        },
      ];

    case "to-spec":
      return [
        trackerCheck(),
        {
          ok: specFeatures.length > 0 || repo.hasDocsAgentsTracker,
          text:
            specFeatures.length > 0
              ? tr("checks.toSpecExisting", { list: formatFeatureList(specFeatures) })
              : repo.hasDocsAgentsTracker
                ? tr("checks.toSpecReady")
                : tr("checks.toSpecNeedTracker"),
        },
      ];

    case "to-tickets":
      return [
        trackerCheck(),
        {
          ok: specFeatures.length > 0 || scratch.totalIssues > 0,
          text:
            scratch.totalIssues > 0
              ? tr("checks.toTicketsSplit", {
                  totalIssues: scratch.totalIssues,
                  frontierCount: scratch.frontierCount,
                })
              : specFeatures.length > 0
                ? tr("checks.toTicketsSpecDetected", { list: formatFeatureList(specFeatures) })
                : tr("checks.toTicketsMissing"),
        },
      ];

    case "implement": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: scratch.frontierCount > 0 || scratch.totalIssues === 0,
        text:
          scratch.frontierCount > 0
            ? tr("checks.implementReady", { frontierCount: scratch.frontierCount })
            : scratch.totalIssues > 0
              ? tr("checks.implementNoFrontier", {
                  blockedCount: scratch.blockedCount,
                  completedCount: scratch.completedCount,
                  totalIssues: scratch.totalIssues,
                })
              : tr("checks.implementSmallDirect"),
      });
      return checks;
    }

    case "implement-spec": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      const hasReadySpecTickets =
        specFeatures.some((feature) => feature.issueCount > 0) || scratch.totalIssues > 0;
      checks.push({
        ok: hasReadySpecTickets && scratch.frontierCount > 0,
        text:
          scratch.frontierCount > 0
            ? tr("checks.implementSpecReady", { frontierCount: scratch.frontierCount })
            : hasReadySpecTickets
              ? tr("checks.implementSpecNone", { totalIssues: scratch.totalIssues })
              : tr("checks.implementSpecMissing"),
      });
      return checks;
    }

    case "code-review": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: true,
        text:
          scratch.totalIssues > 0
            ? tr("checks.codeReviewWithTickets", {
                completedCount: scratch.completedCount,
                totalIssues: scratch.totalIssues,
              })
            : tr("checks.codeReviewAnytime"),
      });
      return checks;
    }

    case "pr": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: true,
        text: repo.hasGlossary ? tr("checks.prWithGlossary") : tr("checks.prWithoutGlossary"),
      });
      return checks;
    }

    case "retro": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: repo.hasDocsAgentsTracker,
        text: repo.hasDocsAgentsTracker
          ? tr("checks.retroInitialized")
          : tr("checks.retroUninitialized"),
      });
      return checks;
    }

    case "domain-modeling":
      return [
        {
          ok: repo.hasGlossary,
          text: repo.hasGlossary
            ? tr("checks.domainGlossaryFound")
            : tr("checks.domainGlossaryMissing"),
        },
        {
          ok: repo.hasAdrDir,
          text: repo.hasAdrDir ? tr("checks.domainAdrFound") : tr("checks.domainAdrMissing"),
        },
      ];

    case "codebase-design":
    case "improve-arch": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      const checks: WorkflowNodeCheck[] = skillCheck ? [skillCheck] : [];
      checks.push({
        ok: repo.hasGlossary || Boolean(env.workspacePath),
        text: repo.hasGlossary ? tr("checks.archWithGlossary") : tr("checks.archDefault"),
      });
      return checks;
    }

    case "prototype":
    case "research":
    case "grilling":
    case "ask-matt": {
      const skillCheck = checkSkillPresence(nodeId, env, locale);
      return skillCheck ? [skillCheck] : [{ ok: true, text: tr("checks.readyAnytime") }];
    }
  }
}

/**
 * 判断工作区环境检查是否整体健康（用于决定首屏自检区默认折叠状态）。
 */
export function isWorkflowEnvHealthy(env: WorkflowEnvReport | null | undefined): boolean {
  if (!env) {
    return false;
  }
  return env.repo.hasDocsAgentsTracker && env.globalSkills.missingSkills.length === 0;
}

/**
 * 依据环境报告推导 19 个工作流节点的当前状态（`done` / `active` / `pending`）。
 */
export function computeWorkflowNodeStates(
  env: WorkflowEnvReport | null | undefined,
): Record<WorkflowNodeId, WorkflowNodeState> {
  const states: Record<WorkflowNodeId, WorkflowNodeState> = {
    setup: "pending",
    "grill-with-docs": "pending",
    wayfinder: "pending",
    "diagnosing-bugs": "pending",
    triage: "pending",
    prototype: "pending",
    research: "pending",
    grilling: "pending",
    "to-spec": "pending",
    "to-tickets": "pending",
    implement: "pending",
    "implement-spec": "pending",
    "code-review": "pending",
    pr: "pending",
    retro: "pending",
    "ask-matt": "pending",
    "domain-modeling": "pending",
    "codebase-design": "pending",
    "improve-arch": "pending",
  };

  if (!env) {
    states.setup = "active";
    return states;
  }
  if (env.repo.hasDocsAgentsTracker) {
    states.setup = "done";
  } else {
    states.setup = "active";
    return states;
  }

  const hasAnyMap = env.scratch.features.some((feature) => feature.hasMap);
  const hasAnySpec = env.scratch.features.some((feature) => feature.hasSpec);
  const { scratch } = env;

  if (scratch.totalIssues > 0) {
    states["grill-with-docs"] = "done";
    if (hasAnyMap) {
      states.wayfinder = "done";
    }
    states["to-spec"] = "done";
    states["to-tickets"] = "done";

    if (scratch.completedCount >= scratch.totalIssues) {
      states.implement = "done";
      states["implement-spec"] = "done";
      states["code-review"] = "active";
      states.pr = "active";
      states.retro = "active";
    } else {
      states.implement = scratch.frontierCount > 0 ? "active" : "pending";
      if (scratch.frontierCount > 1) {
        states["implement-spec"] = "active";
      }
      if (scratch.completedCount > 0) {
        states["code-review"] = "active";
      }
    }
    return states;
  }

  if (hasAnySpec) {
    states["grill-with-docs"] = "done";
    if (hasAnyMap) {
      states.wayfinder = "done";
    }
    states["to-spec"] = "done";
    states["to-tickets"] = "active";
    return states;
  }

  if (hasAnyMap) {
    states.wayfinder = "active";
    return states;
  }

  states["grill-with-docs"] = "active";
  return states;
}

/**
 * 依据仓库探测结果推荐初始情景路由。
 */
export function recommendedRouteForEnv(
  env: WorkflowEnvReport | null | undefined,
): WorkflowRouteId {
  if (!env || !env.repo.hasDocsAgentsTracker) {
    return "init";
  }
  const { scratch } = env;
  if (scratch.totalIssues === 0 && scratch.features.some((feature) => feature.hasMap && !feature.hasSpec)) {
    return "foggy_goal";
  }
  return "clear_goal";
}

/**
 * 依据仓库探测结果推荐默认选中的工作流节点。
 */
export function recommendedNodeForEnv(
  env: WorkflowEnvReport | null | undefined,
): WorkflowNodeId {
  if (!env || !env.repo.hasDocsAgentsTracker) {
    return "setup";
  }
  const { scratch } = env;
  if (scratch.totalIssues > 0) {
    return scratch.completedCount >= scratch.totalIssues ? "code-review" : "implement";
  }
  if (scratch.features.some((feature) => feature.hasSpec)) {
    return "to-tickets";
  }
  if (scratch.features.some((feature) => feature.hasMap)) {
    return "wayfinder";
  }
  return "grill-with-docs";
}

/**
 * 构建环境与初始化自检条目的 4 项精简概览（对应原型环境检查卡片）。
 */
export function buildEnvCheckItems(
  env: WorkflowEnvReport | null | undefined,
  locale: WorkflowLocale,
): WorkflowEnvCheckItem[] {
  const tr = (key: string, params?: Record<string, string | number>) =>
    catalogText(locale, `envItems.${key}`, params);

  if (!env) {
    return [
      {
        id: "global-skills",
        ok: false,
        title: tr("pendingGlobalSkillsTitle"),
        detail: "~/.agents/skills/",
        node: "setup",
      },
      {
        id: "repo-tracker",
        ok: false,
        title: tr("pendingRepoTrackerTitle"),
        detail: "docs/agents/issue-tracker.md",
        node: "setup",
      },
      {
        id: "scratch-features",
        ok: false,
        title: tr("pendingScratchFeaturesTitle"),
        detail: ".scratch/*/issues/*.md",
        node: "to-tickets",
      },
      {
        id: "domain-docs",
        ok: false,
        title: tr("pendingDomainDocsTitle"),
        detail: "GLOSSARY.md",
        node: "domain-modeling",
      },
    ];
  }

  const { globalSkills, repo, scratch } = env;
  const globalOk =
    globalSkills.totalExpected > 0 &&
    globalSkills.installedCount >= globalSkills.totalExpected &&
    globalSkills.missingSkills.length === 0;
  const trackerLabel = formatTrackerKind(repo.trackerKind, locale);
  const scratchActive = scratch.featureCount > 0 || repo.hasScratchDir;

  return [
    {
      id: "global-skills",
      ok: globalOk,
      title: globalOk ? tr("globalSkillsOkTitle") : tr("globalSkillsIncompleteTitle"),
      detail: `${globalSkills.agentsDirPath} (${globalSkills.installedCount}/${globalSkills.totalExpected})`,
      node: "setup",
    },
    {
      id: "repo-tracker",
      ok: repo.hasDocsAgentsTracker,
      title: repo.hasDocsAgentsTracker
        ? tr("repoInitializedTitle")
        : tr("repoNotInitializedTitle"),
      detail: repo.hasDocsAgentsTracker
        ? `docs/agents/issue-tracker.md (${trackerLabel})`
        : tr("missingTrackerDetail"),
      node: "setup",
    },
    {
      id: "scratch-features",
      ok: scratchActive,
      title:
        scratch.featureCount > 0
          ? tr("scratchActiveTitle", { count: scratch.featureCount })
          : repo.hasScratchDir
            ? tr("scratchDirPresentTitle")
            : tr("scratchNoneTitle"),
      detail:
        scratch.totalIssues > 0
          ? tr("scratchCountsDetail", {
              totalIssues: scratch.totalIssues,
              frontierCount: scratch.frontierCount,
              completedCount: scratch.completedCount,
            })
          : tr("scratchEmptyDetail"),
      node: scratch.totalIssues > 0 ? "implement" : "to-tickets",
    },
    {
      id: "domain-docs",
      ok: repo.hasGlossary,
      title: repo.hasGlossary ? tr("domainReadyTitle") : tr("domainMissingTitle"),
      detail: repo.hasGlossary
        ? repo.hasAdrDir
          ? "GLOSSARY.md · docs/adr/"
          : "GLOSSARY.md"
        : tr("domainMissingDetail"),
      node: "domain-modeling",
    },
  ];
}

/**
 * 汇总环境自检完成比例与语义色调。
 */
export function summarizeEnvCheckItems(
  items: readonly WorkflowEnvCheckItem[],
  env: WorkflowEnvReport | null | undefined,
  locale: WorkflowLocale,
): WorkflowEnvSummary {
  const readyCount = items.filter((item) => item.ok).length;
  const totalCount = items.length;
  const allReady = totalCount > 0 && readyCount === totalCount;
  const tone: WorkflowEnvSummary["tone"] =
    !env || !env.repo.hasDocsAgentsTracker
      ? "warn"
      : allReady
        ? "success"
        : "info";

  const text = catalogText(
    locale,
    allReady ? "envItems.summaryAllReady" : "envItems.summaryPartial",
    { ready: readyCount, total: totalCount },
  );

  return { readyCount, totalCount, tone, text };
}
