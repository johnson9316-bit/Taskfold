import fs from "node:fs";
import path from "node:path";
import {
  analyzeCardFrontier,
  isScratchCard,
  recommendedScratchSkillForCard,
} from "@taskfold/core/board-frontier.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { buildWorkerContext } from "@taskfold/core/worker-prompt.js";
import type { AntigravityProject } from "./project_registry.js";
import type { AntigravityDispatchPrepareResult } from "./types.js";

function toPosixRelative(root: string | undefined, target: string): string {
  if (!root) return target.replaceAll("\\", "/");
  return path.relative(root, target).replaceAll("\\", "/");
}

function collectScratchContextFiles(
  workspacePath: string | undefined,
  feature: string,
  issueFilePath?: string,
): string[] {
  const paths: string[] = [];
  if (issueFilePath) {
    paths.push(issueFilePath);
  }
  if (workspacePath) {
    const featureDir = path.join(workspacePath, ".scratch", feature);
    for (const name of ["spec.md", "map.md"]) {
      const full = path.join(featureDir, name);
      if (fs.existsSync(full)) {
        paths.push(`.scratch/${feature}/${name}`);
      }
    }
    if (fs.existsSync(path.join(workspacePath, "GLOSSARY.md"))) {
      paths.push("GLOSSARY.md");
    }
  }
  return paths;
}

/**
 * 组装 Antigravity 派发 Prompt 与模型上下文摘要：
 * - 对 `.scratch/` 卡片使用精简指针式 Prompt（相对路径 + `mattpocock/skills` 斜杠指令 + 一句话目标）；
 * - 对 `.taskfold/cards/` 原生卡片沿用既有 `buildWorkerContext()` 完整工作流 Prompt；
 * - 绝不在 prepare 阶段提前调用 `claim()` 锁卡或向磁盘写入 `.taskfold/`。
 */
export function buildAntigravityDispatchPayload(params: {
  project: Pick<AntigravityProject, "key" | "boardId" | "workspacePath" | "standalone">;
  card: TaskfoldCard;
  cards: readonly TaskfoldCard[];
  statusRegistry: TaskfoldStatusRegistry;
  skill?: string;
  mode?: "card" | "frontier";
  now?: number;
}): AntigravityDispatchPrepareResult {
  const { project, card, cards, statusRegistry } = params;
  const now = params.now ?? Date.now();
  const workspacePath = !project.standalone ? project.workspacePath : undefined;

  if (isScratchCard(card) && card.scratch) {
    const cardsById = new Map(cards.map((candidate) => [candidate.id, candidate]));
    const frontierStatus = analyzeCardFrontier(card, cardsById, statusRegistry, now);
    const skill =
      params.skill?.trim() ||
      recommendedScratchSkillForCard(card, frontierStatus, statusRegistry);
    const scratchRelFromRoot = `.scratch/${card.scratch.relativePath}`;
    const workspaceRootForIssue = workspacePath ?? path.dirname(card.scratch.scratchRoot);
    const issueRel = toPosixRelative(
      workspaceRootForIssue,
      path.join(card.scratch.scratchRoot, ...card.scratch.relativePath.split("/")),
    );
    const refs = collectScratchContextFiles(
      workspaceRootForIssue,
      card.scratch.feature,
      issueRel.startsWith("..") ? scratchRelFromRoot : issueRel,
    );
    const cardRef = card.displayId ?? card.id;
    const summaryLine = `${skill} ${cardRef} — ${card.title}`;
    const prompt = [
      summaryLine,
      "",
      `请使用 ${skill} 推进「${card.title}」（${cardRef}）。`,
      "",
      "参考文件：",
      ...refs.map((file) => `- \`${file}\``),
    ].join("\n");

    const contextSummary = [
      `# ${cardRef}: ${card.title}`,
      ...(workspacePath ? [`Workspace: ${workspacePath}`] : []),
      ...refs.map((file) => `- ${file}`),
    ].join("\n");

    return {
      mode: params.mode ?? "card",
      cardId: card.id,
      ...(card.displayId ? { displayId: card.displayId } : {}),
      featureSlug: card.scratch.feature,
      skill,
      projectKey: project.key,
      title: card.title,
      prompt,
      contextSummary,
      ...(workspacePath ? { workspacePath } : {}),
    };
  }

  const cardRef = card.displayId ?? card.id;
  const workerContext = buildWorkerContext(card, cards, now, statusRegistry);

  const locationLines = [
    `Project key: ${project.key}`,
    `Board id: ${project.boardId}`,
    `Card id: ${card.id}`,
    ...(card.displayId ? [`Display id: ${card.displayId}`] : []),
    ...(workspacePath ? [`Workspace path: ${workspacePath}`] : []),
  ];

  const prompt = [
    `Work on Taskfold card ${card.displayId ? `${card.displayId} ` : ""}(${card.id}): ${card.title}`,
    "",
    "## Taskfold Target",
    ...locationLines,
    "",
    "## Antigravity Workflow",
    ...(workspacePath
      ? [`- Work in repository directory: \`${workspacePath}\`.`]
      : ["- This is a standalone Taskfold project (no bound local repository)."]),
    `- Claim the card before starting work if appropriate: \`taskfold_claim({ cardId: "${cardRef}", projectKey: "${project.key}" })\` (keep the returned \`token\` for completion).`,
    `- Record notes, assignee, or delivery facts with \`taskfold_update({ cardId: "${cardRef}", projectKey: "${project.key}", ... })\`.`,
    `- Transition status with \`taskfold_move({ cardId: "${cardRef}", projectKey: "${project.key}", status: "<status>" })\`.`,
    `- If blocked (including retry-budget exhaustion), call \`taskfold_move({ cardId: "${cardRef}", projectKey: "${project.key}", action: "block", blockReason: "<diagnosis>" })\` — or use the \`taskfold\` CLI (\`taskfold block\`) — rather than stopping silently.`,
    `- When finished, call \`taskfold_complete({ cardId: "${cardRef}", projectKey: "${project.key}", token: "<claim-token>", summary: "<summary>", proof: { status: "passed", command: "...", note: "..." } })\` (or the \`taskfold\` CLI).`,
    "",
    "## Naming",
    "When proposing project or milestone names, describe concrete goals or deliverables; avoid numbered prefixes such as M1, M2, or Phase 1 unless explicitly requested.",
    "",
    workerContext,
  ].join("\n");

  const contextSummary = [
    "# Taskfold Card Context",
    ...locationLines,
    "",
    workerContext,
  ].join("\n");

  return {
    mode: params.mode ?? "card",
    cardId: card.id,
    ...(card.displayId ? { displayId: card.displayId } : {}),
    projectKey: project.key,
    title: card.title,
    prompt,
    contextSummary,
    ...(workspacePath ? { workspacePath } : {}),
  };
}

/** 为 `.scratch/<feature>/` 分组生成情景化的 `mattpocock/skills` 指引 Prompt。 */
export function buildAntigravityFeatureDispatchPayload(params: {
  project: Pick<AntigravityProject, "key" | "workspacePath" | "standalone">;
  featureSlug: string;
  skill: string;
}): AntigravityDispatchPrepareResult {
  const { project, featureSlug, skill } = params;
  const workspacePath = !project.standalone ? project.workspacePath : undefined;
  const refs = collectScratchContextFiles(workspacePath, featureSlug);
  const issuesDir = path.join(workspacePath ?? "", ".scratch", featureSlug, "issues");
  if (workspacePath && fs.existsSync(issuesDir)) {
    refs.push(`.scratch/${featureSlug}/issues/`);
  }

  const normalizedSkill = skill.trim() || "/wayfinder";
  const prompt = [
    `${normalizedSkill} .scratch/${featureSlug}`,
    "",
    `请使用 ${normalizedSkill} 处理特性「${featureSlug}」。`,
    ...(refs.length > 0 ? ["", "相关路径：", ...refs.map((file) => `- \`${file}\``)] : []),
  ].join("\n");

  return {
    mode: "feature",
    featureSlug,
    skill: normalizedSkill,
    projectKey: project.key,
    title: `${featureSlug} (${normalizedSkill})`,
    prompt,
    contextSummary: `# Feature ${featureSlug}\nSkill: ${normalizedSkill}\n${refs.map((r) => `- ${r}`).join("\n")}`,
    ...(workspacePath ? { workspacePath } : {}),
  };
}
