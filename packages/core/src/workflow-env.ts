// Taskfold core：`mattpocock/skills` 工作流环境与 `.scratch/` 只读探测。
// 严格只读：绝不创建或改写 `.taskfold/` 与 `.scratch/` 目录或文件。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  analyzeCardFrontier,
  computeTaskfoldFrontier,
  isScratchCard,
} from "./board-frontier.js";
import type {
  TaskfoldCard,
  TaskfoldClaim,
  TaskfoldLink,
  TaskfoldPriority,
  TaskfoldStatus,
} from "./contract/index.js";
import { listFileNamesSafe, readFileIfExists } from "./file-store-atomic.js";
import { resolveTaskfoldMainCheckoutPath } from "./file-store-path-resolver.js";
import { resolveTaskfoldFileStoreLayout } from "./file-store-paths.js";
import { parseTaskfoldStatusesConfig } from "./file-store-statuses.js";
import {
  parseScratchFeatureOverview,
  parseScratchIssueMarkdown,
  parseTriageLabelsConfig,
  type ParsedScratchIssue,
} from "./scratch-format.js";
import {
  listScratchFeatures,
  listScratchIssueFiles,
  resolveTaskfoldScratchRoot,
  scratchEntityKey,
  scratchMilestoneId,
} from "./scratch-paths.js";
import {
  createStatusRegistry,
  UNCONFIGURED_STATUS_REGISTRY,
  type TaskfoldStatusRegistry,
} from "./status-registry.js";

/** `mattpocock/skills` plugin.json v1.3.2 规范的 27 个全局技能目录名。 */
export const CANONICAL_MATTPOCOCK_SKILLS = [
  "ask-matt",
  "code-review",
  "codebase-design",
  "diagnosing-bugs",
  "domain-modeling",
  "grill-me",
  "grill-with-docs",
  "grilling",
  "handoff",
  "implement",
  "implement-spec",
  "improve-codebase-architecture",
  "pr",
  "prototype",
  "research",
  "retro",
  "setup-matt-pocock-skills",
  "tdd",
  "teach",
  "to-questionnaire",
  "to-spec",
  "to-tickets",
  "triage",
  "wait-what",
  "wayfinder",
  "wizard",
  "writing-for-agents",
] as const;

export type TaskfoldWorkflowGlobalSkillCheck = {
  readonly totalExpected: number;
  readonly installedCount: number;
  readonly installedSkills: string[];
  readonly missingSkills: string[];
  readonly agentsDirPath: string;
};

export type TaskfoldWorkflowScratchFeatureSummary = {
  readonly feature: string;
  readonly hasSpec: boolean;
  readonly hasMap: boolean;
  readonly issueCount: number;
  readonly frontierCount: number;
  readonly blockedCount: number;
  readonly completedCount: number;
};

export type TaskfoldWorkflowTrackerKind = "local" | "github" | "gitlab" | "custom";

export type TaskfoldWorkflowEnvReport = {
  readonly checkedAt: number;
  readonly workspacePath?: string;
  readonly projectKey?: string;
  readonly globalSkills: TaskfoldWorkflowGlobalSkillCheck;
  readonly repo: {
    readonly hasDocsAgentsTracker: boolean;
    readonly hasDocsAgentsTriageLabels: boolean;
    readonly hasDocsAgentsDomain: boolean;
    readonly trackerKind?: TaskfoldWorkflowTrackerKind;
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
    readonly features: TaskfoldWorkflowScratchFeatureSummary[];
  };
  readonly mcpConnected: boolean;
};

export type InspectTaskfoldWorkflowEnvOptions = {
  workspacePath?: string;
  projectKey?: string;
  homeDir?: string;
  globalSkillsDir?: string;
  mcpConnected?: boolean;
  now?: number;
  cards?: readonly TaskfoldCard[];
  statusRegistry?: TaskfoldStatusRegistry;
};

function isExistingFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExistingDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function inspectSkillsDirectory(agentsDirPath: string): TaskfoldWorkflowGlobalSkillCheck {
  const installedSkills: string[] = [];
  const missingSkills: string[] = [];

  for (const skill of CANONICAL_MATTPOCOCK_SKILLS) {
    const skillFile = path.join(agentsDirPath, skill, "SKILL.md");
    if (isExistingFile(skillFile)) {
      installedSkills.push(skill);
    } else {
      missingSkills.push(skill);
    }
  }

  return {
    totalExpected: CANONICAL_MATTPOCOCK_SKILLS.length,
    installedCount: installedSkills.length,
    installedSkills,
    missingSkills,
    agentsDirPath,
  };
}

/** 扫描 `<home>/.agents/skills/<name>/SKILL.md`，统计 27 个规范技能的全局安装情况。 */
export function inspectGlobalMattpocockSkills(homeDir?: string): TaskfoldWorkflowGlobalSkillCheck {
  const resolvedHome = homeDir?.trim() ? path.resolve(homeDir.trim()) : os.homedir();
  const agentsDirPath = path.join(resolvedHome, ".agents", "skills");
  return inspectSkillsDirectory(agentsDirPath);
}

function inferTrackerKind(content: string): TaskfoldWorkflowTrackerKind {
  const lower = content.toLowerCase();
  if (lower.includes(".scratch/") || lower.includes("local markdown")) {
    return "local";
  }
  if (lower.includes("github") || /\bgh\b/.test(lower)) {
    return "github";
  }
  if (lower.includes("gitlab") || /\bglab\b/.test(lower)) {
    return "gitlab";
  }
  return "custom";
}

function readStatusRegistryReadOnly(configPath: string): TaskfoldStatusRegistry {
  const raw = readFileIfExists(configPath);
  if (raw === undefined) {
    return UNCONFIGURED_STATUS_REGISTRY;
  }
  try {
    const defs = parseTaskfoldStatusesConfig(raw);
    return defs && defs.length > 0 ? createStatusRegistry(defs) : UNCONFIGURED_STATUS_REGISTRY;
  } catch {
    return UNCONFIGURED_STATUS_REGISTRY;
  }
}

type ScratchSidecarMetaSnapshot = {
  uuid?: string;
  statusOverride?: TaskfoldStatus;
  priority?: TaskfoldPriority;
  position?: number;
  archivedAt?: number;
};

type ScratchSidecarRuntimeSnapshot = {
  claim?: TaskfoldClaim;
};

function readScratchMetaSnapshots(dir: string): Map<string, ScratchSidecarMetaSnapshot> {
  const result = new Map<string, ScratchSidecarMetaSnapshot>();
  if (!isExistingDirectory(dir)) {
    return result;
  }
  for (const name of listFileNamesSafe(dir)) {
    if (!name.endsWith(".json")) continue;
    const raw = readFileIfExists(path.join(dir, name));
    if (raw === undefined) continue;
    try {
      const parsed = JSON.parse(raw) as Partial<ScratchSidecarMetaSnapshot> & { version?: unknown };
      if (parsed?.version !== 1) continue;
      result.set(name.slice(0, -".json".length), parsed);
    } catch {
      // 忽略损坏的旁路文件，保持只读容错
    }
  }
  return result;
}

function readScratchRuntimeSnapshots(dir: string): Map<string, ScratchSidecarRuntimeSnapshot> {
  const result = new Map<string, ScratchSidecarRuntimeSnapshot>();
  if (!isExistingDirectory(dir)) {
    return result;
  }
  for (const name of listFileNamesSafe(dir)) {
    if (!name.endsWith(".json")) continue;
    const raw = readFileIfExists(path.join(dir, name));
    if (raw === undefined) continue;
    try {
      const parsed = JSON.parse(raw) as Partial<ScratchSidecarRuntimeSnapshot> & { version?: unknown };
      if (parsed?.version !== 1) continue;
      result.set(name.slice(0, -".json".length), parsed);
    } catch {
      // ignore
    }
  }
  return result;
}

function refKeysForParsed(parsed: ParsedScratchIssue): string[] {
  const keys: string[] = [parsed.displayId.toLowerCase()];
  if (parsed.issueNumber !== undefined) {
    keys.push(`${parsed.feature}#${parsed.issueNumber}`.toLowerCase());
    keys.push(`${parsed.feature}/${parsed.issueNumber}`.toLowerCase());
    const padded = parsed.issueNumber < 10 ? `0${parsed.issueNumber}` : String(parsed.issueNumber);
    keys.push(`${parsed.feature}/${padded}`.toLowerCase());
    keys.push(`${parsed.feature}#${padded}`.toLowerCase());
  }
  return keys;
}

function scanScratchCardsReadOnly(
  scratchRoot: string,
  featureNames: readonly string[],
  statusRegistry: TaskfoldStatusRegistry,
  layout: ReturnType<typeof resolveTaskfoldFileStoreLayout> | undefined,
): TaskfoldCard[] {
  const repoRoot = path.dirname(scratchRoot);
  const triageMapping = parseTriageLabelsConfig(repoRoot);
  const metas = layout ? readScratchMetaSnapshots(layout.scratchMetaDir) : new Map<string, ScratchSidecarMetaSnapshot>();
  const runtimes = layout
    ? readScratchRuntimeSnapshots(layout.runtimeScratchDir)
    : new Map<string, ScratchSidecarRuntimeSnapshot>();

  const scanned: Array<{
    key: string;
    parsed: ParsedScratchIssue;
    meta?: ScratchSidecarMetaSnapshot;
    runtime?: ScratchSidecarRuntimeSnapshot;
    mtimeMs: number;
  }> = [];

  for (const feature of featureNames) {
    for (const fileName of listScratchIssueFiles(scratchRoot, feature)) {
      const relativePath = `${feature}/issues/${fileName}`;
      const filePath = path.join(scratchRoot, feature, "issues", fileName);
      const rawContent = readFileIfExists(filePath);
      if (rawContent === undefined) continue;
      let mtimeMs = 0;
      try {
        mtimeMs = Math.trunc(fs.statSync(filePath).mtimeMs);
      } catch {
        mtimeMs = 0;
      }
      const key = scratchEntityKey(scratchRoot, relativePath);
      const meta = metas.get(key);
      const runtime = runtimes.get(key);
      const parsed = parseScratchIssueMarkdown(rawContent, {
        scratchRoot,
        feature,
        fileName,
        relativePath,
        triageMapping,
        registry: statusRegistry,
      });
      if (meta?.uuid) {
        parsed.id = meta.uuid;
      }
      scanned.push({ key, parsed, ...(meta ? { meta } : {}), ...(runtime ? { runtime } : {}), mtimeMs });
    }
  }

  const refLookup = new Map<string, string>();
  for (const item of scanned) {
    for (const alias of refKeysForParsed(item.parsed)) {
      refLookup.set(alias, item.parsed.id);
    }
  }

  return scanned.map(({ parsed, meta, runtime, mtimeMs }) => {
    const derivedBlockedLinks: TaskfoldLink[] = [];
    for (const ref of parsed.blockedBy) {
      const targetId = refLookup.get(ref.key.toLowerCase());
      if (targetId && targetId !== parsed.id) {
        derivedBlockedLinks.push({
          id: `scratch-blocked:${parsed.id}:${targetId}`,
          type: "blocked_by",
          targetCardId: targetId,
          createdAt: mtimeMs,
        });
      }
    }

    return {
      id: parsed.id,
      displayId: parsed.displayId,
      title: parsed.title,
      notes: parsed.notes,
      status: meta?.statusOverride ?? parsed.status,
      priority: meta?.priority ?? "normal",
      labels: parsed.labels,
      milestoneId: scratchMilestoneId(parsed.feature),
      position: meta?.position ?? (parsed.issueNumber ?? 1) * 1000,
      createdAt: mtimeMs,
      updatedAt: mtimeMs,
      revision: 1,
      scratch: {
        source: "scratch",
        feature: parsed.feature,
        ...(parsed.issueNumber !== undefined ? { issueNumber: parsed.issueNumber } : {}),
        relativePath: parsed.relativePath,
        scratchRoot,
        ...(parsed.blockedBy.length > 0
          ? { blockedByRefs: parsed.blockedBy.map((b) => b.raw) }
          : {}),
        ...(parsed.typeTag ? { typeTag: parsed.typeTag } : {}),
      },
      metadata: {
        ...(derivedBlockedLinks.length > 0 ? { links: derivedBlockedLinks } : {}),
        ...(meta?.archivedAt !== undefined ? { archivedAt: meta.archivedAt } : {}),
        ...(runtime?.claim ? { claim: runtime.claim } : {}),
      },
    };
  });
}

/**
 * 纯只读探测当前工作区与全局环境的 `mattpocock/skills` + Taskfold 状态。
 * 绝不创建或修改 `.taskfold/` 与 `.scratch/`。
 */
export function inspectTaskfoldWorkflowEnv(
  options: InspectTaskfoldWorkflowEnvOptions = {},
): TaskfoldWorkflowEnvReport {
  const now = options.now ?? Date.now();
  const globalSkills = options.globalSkillsDir?.trim()
    ? inspectSkillsDirectory(path.resolve(options.globalSkillsDir.trim()))
    : inspectGlobalMattpocockSkills(options.homeDir);

  const rawWorkspace = options.workspacePath?.trim();
  const resolvedWorkspacePath = rawWorkspace ? path.resolve(rawWorkspace) : undefined;
  const projectKey = options.projectKey?.trim() || undefined;
  const workspaceExists = resolvedWorkspacePath ? isExistingDirectory(resolvedWorkspacePath) : false;

  if (!resolvedWorkspacePath || !workspaceExists) {
    return {
      checkedAt: now,
      ...(resolvedWorkspacePath ? { workspacePath: resolvedWorkspacePath } : {}),
      ...(projectKey ? { projectKey } : {}),
      globalSkills,
      repo: {
        hasDocsAgentsTracker: false,
        hasDocsAgentsTriageLabels: false,
        hasDocsAgentsDomain: false,
        hasGlossary: false,
        hasAdrDir: false,
        hasTaskfoldDir: false,
        hasScratchDir: false,
      },
      scratch: {
        featureCount: 0,
        totalIssues: 0,
        frontierCount: 0,
        blockedCount: 0,
        completedCount: 0,
        features: [],
      },
      mcpConnected: options.mcpConnected ?? false,
    };
  }

  const trackerPath = path.join(resolvedWorkspacePath, "docs", "agents", "issue-tracker.md");
  const triageLabelsPath = path.join(resolvedWorkspacePath, "docs", "agents", "triage-labels.md");
  const domainPath = path.join(resolvedWorkspacePath, "docs", "agents", "domain.md");
  const glossaryPath = path.join(resolvedWorkspacePath, "GLOSSARY.md");
  const legacyContextPath = path.join(resolvedWorkspacePath, "CONTEXT.md");
  const adrDirPath = path.join(resolvedWorkspacePath, "docs", "adr");

  const trackerContent = isExistingFile(trackerPath) ? readFileIfExists(trackerPath) : undefined;
  const hasDocsAgentsTracker = trackerContent !== undefined;
  const trackerKind =
    trackerContent !== undefined ? inferTrackerKind(trackerContent) : undefined;
  const hasDocsAgentsTriageLabels = isExistingFile(triageLabelsPath);
  const hasDocsAgentsDomain = isExistingFile(domainPath);
  const hasGlossary = isExistingFile(glossaryPath) || isExistingFile(legacyContextPath);
  const hasAdrDir = isExistingDirectory(adrDirPath);

  const mainTaskfoldDir = resolveTaskfoldMainCheckoutPath(
    path.join(resolvedWorkspacePath, ".taskfold"),
  );
  const hasTaskfoldDir =
    isExistingDirectory(path.join(resolvedWorkspacePath, ".taskfold")) ||
    isExistingDirectory(mainTaskfoldDir);

  const mainRoot = hasTaskfoldDir ? path.dirname(mainTaskfoldDir) : undefined;
  const scratchRootInfo = resolveTaskfoldScratchRoot({
    workspacePath: resolvedWorkspacePath,
    ...(mainRoot ? { mainCheckoutRoot: mainRoot } : {}),
  });
  const hasScratchDir = Boolean(scratchRootInfo);

  const taskfoldLayout = isExistingDirectory(mainTaskfoldDir)
    ? resolveTaskfoldFileStoreLayout({ dataDir: mainTaskfoldDir })
    : undefined;
  const statusRegistry =
    options.statusRegistry ??
    (taskfoldLayout
      ? readStatusRegistryReadOnly(taskfoldLayout.configPath)
      : UNCONFIGURED_STATUS_REGISTRY);

  let features: TaskfoldWorkflowScratchFeatureSummary[] = [];
  if (scratchRootInfo) {
    const featureNames = listScratchFeatures(scratchRootInfo.scratchRoot);
    const allCards = options.cards
      ? [...options.cards]
      : scanScratchCardsReadOnly(
          scratchRootInfo.scratchRoot,
          featureNames,
          statusRegistry,
          taskfoldLayout,
        );
    const scratchCards = allCards.filter((card) => isScratchCard(card) && !card.metadata?.archivedAt);
    const cardsById = new Map(allCards.map((card) => [card.id, card]));
    const frontierIds = new Set(
      computeTaskfoldFrontier(scratchCards, statusRegistry, { now }).map((entry) => entry.card.id),
    );

    features = featureNames.map((feature) => {
      const overview = parseScratchFeatureOverview(
        path.join(scratchRootInfo.scratchRoot, feature),
        feature,
      );
      const featureCards = scratchCards.filter((card) => card.scratch?.feature === feature);
      let frontierCount = 0;
      let blockedCount = 0;
      let completedCount = 0;
      for (const card of featureCards) {
        if (frontierIds.has(card.id)) {
          frontierCount += 1;
        }
        if (analyzeCardFrontier(card, cardsById, statusRegistry, now).reason === "blocked") {
          blockedCount += 1;
        }
        if (statusRegistry.isCompleted(card.status)) {
          completedCount += 1;
        }
      }
      return {
        feature,
        hasSpec: overview.hasSpec,
        hasMap: overview.hasMap,
        issueCount: featureCards.length,
        frontierCount,
        blockedCount,
        completedCount,
      };
    });
  }

  let totalIssues = 0;
  let frontierCount = 0;
  let blockedCount = 0;
  let completedCount = 0;
  for (const item of features) {
    totalIssues += item.issueCount;
    frontierCount += item.frontierCount;
    blockedCount += item.blockedCount;
    completedCount += item.completedCount;
  }

  return {
    checkedAt: now,
    workspacePath: resolvedWorkspacePath,
    ...(projectKey ? { projectKey } : {}),
    globalSkills,
    repo: {
      hasDocsAgentsTracker,
      hasDocsAgentsTriageLabels,
      hasDocsAgentsDomain,
      ...(trackerKind ? { trackerKind } : {}),
      hasGlossary,
      hasAdrDir,
      hasTaskfoldDir,
      hasScratchDir,
    },
    scratch: {
      featureCount: features.length,
      totalIssues,
      frontierCount,
      blockedCount,
      completedCount,
      features,
    },
    mcpConnected: options.mcpConnected ?? false,
  };
}
