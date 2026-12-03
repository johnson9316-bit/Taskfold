import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { buildWorkerContext } from "@taskfold/core/worker-prompt.js";
import type { AntigravityProject } from "./project_registry.js";
import type { AntigravityDispatchPrepareResult } from "./types.js";

/**
 * 组装 Antigravity 后台派发 Prompt 与模型上下文摘要。
 * 仅复用 core 的 `buildWorkerContext()`，绝不在 prepare 阶段提前调用 `claim()` 锁卡。
 */
export function buildAntigravityDispatchPayload(params: {
  project: Pick<AntigravityProject, "key" | "boardId" | "workspacePath" | "standalone">;
  card: TaskfoldCard;
  cards: readonly TaskfoldCard[];
  statusRegistry: TaskfoldStatusRegistry;
  now?: number;
}): AntigravityDispatchPrepareResult {
  const { project, card, cards, statusRegistry } = params;
  const now = params.now ?? Date.now();
  const cardRef = card.displayId ?? card.id;
  const workspacePath = !project.standalone ? project.workspacePath : undefined;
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
    cardId: card.id,
    ...(card.displayId ? { displayId: card.displayId } : {}),
    projectKey: project.key,
    title: card.title,
    prompt,
    contextSummary,
    ...(workspacePath ? { workspacePath } : {}),
  };
}
