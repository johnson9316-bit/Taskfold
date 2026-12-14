import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import { readCardDisplayIds, resolveCard, SHORT_ID_LENGTH } from "@taskfold/cli/cards.js";
import { TaskfoldCliError } from "@taskfold/cli/errors.js";
import { computeTaskfoldFrontier } from "@taskfold/core/board-frontier.js";
import { cardPhase, matchesTaskfoldStatusFilter } from "@taskfold/core/card-phase.js";
import { redactClaimToken } from "@taskfold/core/card-redaction.js";
import {
  TASKFOLD_CARD_KINDS,
  TASKFOLD_DELIVERY_IMPLEMENTATION_STATES,
  TASKFOLD_DELIVERY_RELEASE_STATES,
  TASKFOLD_DELIVERY_VERIFICATION_STATES,
  TASKFOLD_PRIORITIES,
  TASKFOLD_PROOF_STATUSES,
} from "@taskfold/core/contract/index.js";
import type { TaskfoldStatusRegistry } from "@taskfold/core/status-registry.js";
import { buildWorkerContext } from "@taskfold/core/worker-prompt.js";
import { z } from "zod";
import {
  AntigravityProjectRegistry,
  createAntigravityProjectRegistry,
  presentCard,
  type AntigravityProject,
} from "./project_registry.js";
import { createAntigravityRpcRouter, type AntigravityRpcRouter } from "./rpc_router.js";
import type { OpenBoardPayload, TaskfoldScreen } from "./types.js";

export { createAntigravityProjectRegistry, createAntigravityRpcRouter };

export const TASKFOLD_APP_RESOURCE_URI = "ui://taskfold/board.html";
const MAX_APP_HTML_BYTES = 10 * 1024 * 1024;
const TASKFOLD_APP_UI_META = {
  prefersBorder: false,
  permissions: { clipboardWrite: {} },
};

const SCREEN_VALUES = [
  "overview",
  "board",
  "graph",
  "workflow",
  "pstack",
  "settings",
  "documents",
  "trash",
] as const;

export function resolveTaskfoldAppHtmlPath(explicitPath?: string): string {
  const explicit = explicitPath?.trim();
  if (explicit) {
    return path.resolve(explicit);
  }
  const fromEnv = process.env.TASKFOLD_APP_HTML?.trim();
  if (fromEnv) {
    return path.resolve(fromEnv);
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "app.html"),
    path.resolve(here, "dist", "app.html"),
    path.resolve(here, "..", "dist", "app.html"),
    path.resolve(here, "..", "antigravity", "dist", "app.html"),
    path.resolve(here, "..", "..", "antigravity", "dist", "app.html"),
    path.resolve(here, "..", "..", "..", "packages", "antigravity", "dist", "app.html"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return candidates[0]!;
}

export function readTaskfoldAppHtml(explicitPath?: string): string {
  const filePath = resolveTaskfoldAppHtmlPath(explicitPath);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`Taskfold MCP App HTML not found: ${filePath}`);
  }
  const size = fs.statSync(filePath).size;
  if (size <= 0) {
    throw new Error(`Taskfold MCP App HTML is empty: ${filePath}`);
  }
  if (size > MAX_APP_HTML_BYTES) {
    throw new Error(`Taskfold MCP App HTML exceeds 10 MiB limit (${size} bytes): ${filePath}`);
  }
  return fs.readFileSync(filePath, "utf8");
}

function okToolResult(summary: string, structuredContent: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: summary }],
    structuredContent,
    isError: false,
  };
}

function errorToolResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true,
  };
}

function isExistingDirectory(resolvedPath: string): boolean {
  try {
    return fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isDirectory();
  } catch {
    return false;
  }
}

function assertExistingDirectory(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error("Workspace directory does not exist: (empty path)");
  }
  const resolved = path.resolve(trimmed);
  if (!isExistingDirectory(resolved)) {
    throw new Error(`Workspace directory does not exist: ${resolved}`);
  }
  return resolved;
}

async function resolveTargetProjectForCreate(
  registry: AntigravityProjectRegistry,
  args: { projectKey?: string; workspacePath?: string },
): Promise<AntigravityProject> {
  if (args.projectKey) {
    return await registry.byKey(args.projectKey);
  }
  if (args.workspacePath) {
    const opened = await registry.registerWorkspaceIfInitialized(args.workspacePath);
    if (opened.length === 0) {
      throw new TaskfoldCliError(
        "NOT_INITIALIZED",
        `no .taskfold/ directory found from ${path.resolve(args.workspacePath)} up to the repository root; run \`taskfold init\` or initialize it from the board.`,
      );
    }
    if (opened.length > 1) {
      throw new TaskfoldCliError(
        "AMBIGUOUS",
        `workspace has multiple boards (${opened.map((p) => p.key).join(", ")}); specify projectKey.`,
        { projectKeys: opened.map((p) => p.key) },
      );
    }
    return opened[0]!;
  }
  const active = (await registry.listProjects()).filter((project) => project.archivedAt === undefined);
  if (active.length === 1) {
    return active[0]!;
  }
  if (active.length === 0) {
    throw new Error(
      "No active Taskfold project found; pass workspacePath or projectKey, or create a project via open_board.",
    );
  }
  throw new TaskfoldCliError(
    "AMBIGUOUS",
    `multiple active projects exist (${active.map((p) => p.key).join(", ")}); specify projectKey or workspacePath.`,
    { projectKeys: active.map((p) => p.key) },
  );
}

/**
 * 启动期最佳努力预登记已初始化的工作区目录；若目录不存在或尚未初始化（无 `.taskfold/` 与 `.scratch/`），
 * 静默跳过，绝不抛出异常或创建 `.taskfold/`。
 */
export async function registerInitialWorkspaceIfPresent(
  registry: AntigravityProjectRegistry,
  workspacePath?: string,
): Promise<void> {
  const trimmed = workspacePath?.trim();
  if (!trimmed) {
    return;
  }
  const resolved = path.resolve(trimmed);
  if (!isExistingDirectory(resolved)) {
    return;
  }
  try {
    await registry.registerWorkspaceIfInitialized(resolved);
  } catch {
    // 最佳努力自动登记，不因工作区问题阻塞 MCP server 启动
  }
}

export type CreateTaskfoldMcpServerOptions = {
  dataDir: string;
  appHtmlPath?: string;
  initialWorkspacePath?: string;
  registry?: AntigravityProjectRegistry;
  rpcRouter?: AntigravityRpcRouter;
};

export function createTaskfoldMcpServer(options: CreateTaskfoldMcpServerOptions): {
  server: McpServer;
  registry: AntigravityProjectRegistry;
  rpcRouter: AntigravityRpcRouter;
} {
  const registry =
    options.registry ?? createAntigravityProjectRegistry({ dataDir: options.dataDir });
  const rpcRouter = options.rpcRouter ?? createAntigravityRpcRouter(registry);
  if (options.initialWorkspacePath) {
    void registerInitialWorkspaceIfPresent(registry, options.initialWorkspacePath);
  }

  const server = new McpServer(
    { name: "taskfold", version: "0.2.0" },
    { capabilities: { tools: {}, resources: {} } },
  );

  registerAppResource(
    server,
    "Taskfold Board",
    TASKFOLD_APP_RESOURCE_URI,
    {
      description: "Interactive Taskfold kanban, graph, milestone, and document board.",
      _meta: { ui: TASKFOLD_APP_UI_META },
    },
    async () => ({
      contents: [
        {
          uri: TASKFOLD_APP_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: readTaskfoldAppHtml(options.appHtmlPath),
          _meta: { ui: TASKFOLD_APP_UI_META },
        },
      ],
    }),
  );

  // 1. open_board（挂载 aux_pane & global entrypoints）
  registerAppTool(
    server,
    "open_board",
    {
      title: "Taskfold",
      description:
        "Open the interactive Taskfold kanban board UI. Never initializes an uninitialized workspace silently.",
      inputSchema: z.object({
        workspacePath: z
          .string()
          .optional()
          .describe("Optional repository or workspace directory path."),
        projectKey: z.string().optional().describe("Optional registered Taskfold project key."),
        cardId: z
          .string()
          .optional()
          .describe("Optional card UUID, displayId (e.g. card-90), or unique prefix."),
        screen: z.enum(SCREEN_VALUES).optional().describe("Optional initial screen."),
      }),
      _meta: {
        ui: { resourceUri: TASKFOLD_APP_RESOURCE_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Taskfold" },
            { type: "global", title: "Taskfold" },
          ],
        },
      },
    },
    async (args) => {
      try {
        let focusedProjectKey: string | undefined;
        let initialCardId: string | undefined;
        let initialScreen: TaskfoldScreen | undefined = args.screen;
        let uninitializedWorkspace = false;
        let resolvedWorkspace: string | undefined;
        let uiPrefs = registry.getUiPrefs();

        if (args.workspacePath !== undefined) {
          resolvedWorkspace = assertExistingDirectory(args.workspacePath);
          const registered = await registry.registerWorkspaceIfInitialized(resolvedWorkspace);
          if (registered.length > 0) {
            if (args.projectKey) {
              const matched = registered.find((project) => project.key === args.projectKey);
              focusedProjectKey = matched ? matched.key : (await registry.byKey(args.projectKey)).key;
            } else {
              focusedProjectKey = registered[0]!.key;
            }
          } else {
            uninitializedWorkspace = true;
            initialScreen = args.screen ?? "overview";
          }
        }

        if (!focusedProjectKey && args.projectKey) {
          focusedProjectKey = (await registry.byKey(args.projectKey)).key;
        }

        if (args.cardId) {
          const resolved = await registry.resolveCardByQuery(args.cardId, {
            ...(focusedProjectKey ? { projectKey: focusedProjectKey } : {}),
            ...(resolvedWorkspace && !focusedProjectKey && !uninitializedWorkspace
              ? { workspacePath: resolvedWorkspace }
              : {}),
          });
          focusedProjectKey = resolved.project.key;
          initialCardId = resolved.card.id;
          if (!initialScreen || initialScreen === "overview") {
            initialScreen = "board";
          }
        }

        if (
          args.workspacePath === undefined &&
          !args.projectKey &&
          !args.cardId &&
          args.screen !== "overview" &&
          uiPrefs.lastProjectKey
        ) {
          const entries = await registry.listEntries();
          const lastEntry = entries.find((entry) => entry.key === uiPrefs.lastProjectKey);
          let restored = false;
          if (
            lastEntry &&
            lastEntry.archivedAt === undefined &&
            (isExistingDirectory(lastEntry.dataDir) ||
              (lastEntry.workspacePath &&
                isExistingDirectory(path.join(lastEntry.workspacePath, ".scratch"))))
          ) {
            try {
              const project = await registry.byKey(lastEntry.key);
              if (!(await project.store.isProjectArchived(project.boardId))) {
                focusedProjectKey = lastEntry.key;
                initialScreen = args.screen ?? "board";
                restored = true;
              }
            } catch {
              restored = false;
            }
          }
          if (!restored) {
            uiPrefs = registry.setUiPrefs({ lastProjectKey: null });
            focusedProjectKey = undefined;
            initialScreen = "overview";
          }
        }

        if (focusedProjectKey && !initialScreen) {
          initialScreen = "board";
        }

        const projectsSummary = await registry.listOpenBoardSummaries();
        const payload: OpenBoardPayload = {
          ok: true,
          ...(focusedProjectKey ? { focusedProjectKey } : {}),
          ...(initialCardId ? { initialCardId } : {}),
          ...(initialScreen ? { initialScreen } : {}),
          ...(resolvedWorkspace ? { workspacePath: resolvedWorkspace } : {}),
          projectsSummary,
          uiPrefs,
        };
        const summary = uninitializedWorkspace
          ? `No .taskfold/ directory found at ${resolvedWorkspace!}; opened Taskfold overview (${projectsSummary.length} registered project(s)).`
          : focusedProjectKey
            ? `Opened Taskfold project "${focusedProjectKey}"${initialCardId ? ` at card ${initialCardId}` : ""}.`
            : `Opened Taskfold overview (${projectsSummary.length} project(s)).`;
        return okToolResult(summary, payload as unknown as Record<string, unknown>);
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  // 2. taskfold_list
  registerAppTool(
    server,
    "taskfold_list",
    {
      title: "Taskfold List",
      description: "List Taskfold cards with phase, status, priority, and claim summary.",
      inputSchema: z.object({
        workspacePath: z.string().optional().describe("Optional repository directory path."),
        projectKey: z.string().optional().describe("Optional registered project key."),
        status: z
          .string()
          .optional()
          .describe("Optional status id or retired phase filter (ready, blocked, scheduled)."),
        phase: z
          .string()
          .optional()
          .describe("Optional phase filter (triage, todo, scheduled, ready, running, review, blocked, done, cancelled)."),
        milestoneId: z.string().optional().describe("Optional milestone id filter."),
        frontierOnly: z
          .boolean()
          .optional()
          .describe("When true, return only eligible unblocked and unclaimed Frontier cards."),
        includeArchived: z.boolean().optional().describe("Include archived cards (default false)."),
        limit: z.number().int().min(1).max(200).optional().describe("Maximum cards (default 50)."),
      }),
      _meta: { ui: { visibility: ["model"] } },
    },
    async (args) => {
      try {
        let projects: AntigravityProject[];
        if (args.projectKey) {
          projects = [await registry.byKey(args.projectKey)];
        } else if (args.workspacePath) {
          const opened = await registry.registerWorkspaceIfInitialized(args.workspacePath);
          if (opened.length === 0) {
            throw new TaskfoldCliError(
              "NOT_INITIALIZED",
              `no .taskfold/ directory found from ${path.resolve(args.workspacePath)} up to the repository root.`,
            );
          }
          projects = opened;
        } else {
          projects = (await registry.listProjects()).filter(
            (project) => project.archivedAt === undefined,
          );
        }

        const limit = args.limit ?? 50;
        const displayIdsByDir = new Map<string, Map<string, string>>();
        const results: Array<Record<string, unknown>> = [];
        let singleProjectStatuses: readonly unknown[] | undefined;

        for (const project of projects) {
          const statusRegistry: TaskfoldStatusRegistry = await project.store.statusRegistryFor(
            project.boardId,
          );
          if (projects.length === 1) {
            singleProjectStatuses = await project.store.listStatuses(project.boardId);
          }
          let displayIds = displayIdsByDir.get(project.dataDir);
          if (!displayIds) {
            displayIds = readCardDisplayIds(project.dataDir);
            displayIdsByDir.set(project.dataDir, displayIds);
          }
          const rawCards = await project.store.list({ boardId: project.boardId });
          const frontierIds = args.frontierOnly
            ? new Set(
                computeTaskfoldFrontier(rawCards, statusRegistry).map((entry) => entry.card.id),
              )
            : undefined;
          const cards = rawCards
            .filter((card) => args.includeArchived === true || !card.metadata?.archivedAt)
            .filter((card) => !args.milestoneId || card.milestoneId === args.milestoneId)
            .filter((card) => !frontierIds || frontierIds.has(card.id));

          for (const card of cards) {
            const phase = cardPhase(card, statusRegistry);
            const matchesStatus =
              !args.status || matchesTaskfoldStatusFilter(card, args.status, statusRegistry);
            const matchesPhase = !args.phase || phase === args.phase;
            if (!matchesStatus || !matchesPhase) {
              continue;
            }
            const redacted = redactClaimToken(card);
            results.push({
              projectKey: project.key,
              boardId: project.boardId,
              id: redacted.id,
              shortId: redacted.id.slice(0, SHORT_ID_LENGTH),
              displayId: redacted.displayId ?? displayIds.get(redacted.id) ?? null,
              title: redacted.title,
              status: redacted.status,
              phase,
              priority: redacted.priority,
              labels: [...redacted.labels],
              agentId: redacted.agentId ?? null,
              milestoneId: redacted.milestoneId ?? null,
              archived: Boolean(redacted.metadata?.archivedAt),
              revision: redacted.revision,
              updatedAt: redacted.updatedAt,
            });
            if (results.length >= limit) {
              break;
            }
          }
          if (results.length >= limit) {
            break;
          }
        }

        const payload = {
          cards: results,
          ...(singleProjectStatuses ? { statuses: singleProjectStatuses } : {}),
        };
        return okToolResult(`Found ${results.length} Taskfold card(s).`, payload);
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  // 3. taskfold_read
  registerAppTool(
    server,
    "taskfold_read",
    {
      title: "Taskfold Read",
      description:
        "Read one Taskfold card by UUID, displayId (e.g. card-90), or unique prefix, returning redacted card data and worker context.",
      inputSchema: z.object({
        cardId: z.string().describe("Card UUID, displayId (e.g. card-90), or unique prefix."),
        workspacePath: z.string().optional().describe("Optional repository directory path."),
        projectKey: z.string().optional().describe("Optional registered project key."),
      }),
      _meta: { ui: { visibility: ["model"] } },
    },
    async (args) => {
      try {
        const { project, card } = await registry.resolveCardByQuery(args.cardId, {
          projectKey: args.projectKey,
          workspacePath: args.workspacePath,
        });
        const [cards, statusRegistry] = await Promise.all([
          project.store.list({ boardId: project.boardId }),
          project.store.statusRegistryFor(project.boardId),
        ]);
        const redacted = redactClaimToken(card);
        const workerContext = buildWorkerContext(
          redacted,
          cards.map(redactClaimToken),
          Date.now(),
          statusRegistry,
        );
        return okToolResult(
          `Card ${redacted.displayId ?? redacted.id}: ${redacted.title}`,
          {
            projectKey: project.key,
            boardId: project.boardId,
            displayId: redacted.displayId ?? null,
            card: presentCard(project, redacted),
            workerContext,
          },
        );
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  // 4. taskfold_create
  registerAppTool(
    server,
    "taskfold_create",
    {
      title: "Taskfold Create",
      description: "Create a Taskfold card in a project.",
      inputSchema: z.object({
        title: z.string().min(1).describe("Card title."),
        workspacePath: z.string().optional().describe("Optional repository directory path."),
        projectKey: z.string().optional().describe("Optional registered project key."),
        notes: z.string().optional().describe("Card notes or acceptance criteria."),
        status: z
          .string()
          .optional()
          .describe(
            "Initial status id (needs-triage, needs-info, ready-for-agent, ready-for-human, claimed, resolved, wontfix).",
          ),
        priority: z.enum(TASKFOLD_PRIORITIES).optional().describe("Card priority."),
        agentId: z.string().optional().describe("Assigned agent id."),
        labels: z.array(z.string()).optional().describe("Card labels."),
        milestoneId: z.string().optional().describe("Target active milestone id."),
        requirementId: z.string().optional().describe("Parent requirement card UUID, displayId, or prefix."),
        kind: z.enum(TASKFOLD_CARD_KINDS).optional().describe("Card kind (task or requirement)."),
      }),
      _meta: { ui: { visibility: ["model"] } },
    },
    async (args) => {
      try {
        const project = await resolveTargetProjectForCreate(registry, {
          projectKey: args.projectKey,
          workspacePath: args.workspacePath,
        });
        let requirementId = args.requirementId?.trim();
        if (requirementId) {
          const displayIds = readCardDisplayIds(project.dataDir);
          const requirement = await resolveCard(project.store, requirementId, displayIds);
          requirementId = requirement.id;
        }
        const created = await project.store.create({
          title: args.title,
          boardId: project.boardId,
          ...(args.notes !== undefined ? { notes: args.notes } : {}),
          ...(args.status !== undefined ? { status: args.status } : {}),
          ...(args.priority !== undefined ? { priority: args.priority } : {}),
          ...(args.agentId !== undefined ? { agentId: args.agentId } : {}),
          ...(args.labels !== undefined ? { labels: args.labels } : {}),
          ...(args.milestoneId !== undefined ? { milestoneId: args.milestoneId } : {}),
          ...(requirementId ? { requirementId } : {}),
          ...(args.kind !== undefined ? { kind: args.kind } : {}),
        });
        // 新建卡片仅落盘后才有 codec.parse 注入的 displayId（card-N）与标准化时间戳
        const card = (await project.store.get(created.id)) ?? created;
        return okToolResult(
          `Created card ${card.displayId ?? card.id} in project "${project.key}": ${card.title}`,
          {
            projectKey: project.key,
            card: presentCard(project, card),
          },
        );
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  // 5. taskfold_update
  registerAppTool(
    server,
    "taskfold_update",
    {
      title: "Taskfold Update",
      description: "Update a Taskfold card's title, notes, priority, assignee, labels, or delivery facts.",
      inputSchema: z.object({
        cardId: z.string().describe("Card UUID, displayId (e.g. card-90), or unique prefix."),
        workspacePath: z.string().optional().describe("Optional repository directory path."),
        projectKey: z.string().optional().describe("Optional registered project key."),
        title: z.string().optional().describe("Updated title."),
        notes: z.string().optional().describe("Updated notes."),
        priority: z.enum(TASKFOLD_PRIORITIES).optional().describe("Updated priority."),
        agentId: z.string().optional().describe("Updated agent id."),
        labels: z.array(z.string()).optional().describe("Updated labels."),
        delivery: z
          .object({
            objective: z.string().optional(),
            deliverySummary: z.string().optional(),
            openItems: z.string().optional(),
            implementationState: z.enum(TASKFOLD_DELIVERY_IMPLEMENTATION_STATES).optional(),
            verificationState: z.enum(TASKFOLD_DELIVERY_VERIFICATION_STATES).optional(),
            releaseState: z.enum(TASKFOLD_DELIVERY_RELEASE_STATES).optional(),
          })
          .optional()
          .describe("Structured delivery facts."),
      }),
      _meta: { ui: { visibility: ["model"] } },
    },
    async (args) => {
      try {
        const { project, card } = await registry.resolveCardByQuery(args.cardId, {
          projectKey: args.projectKey,
          workspacePath: args.workspacePath,
        });
        const updated = await project.store.update(card.id, {
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.notes !== undefined ? { notes: args.notes } : {}),
          ...(args.priority !== undefined ? { priority: args.priority } : {}),
          ...(args.agentId !== undefined ? { agentId: args.agentId } : {}),
          ...(args.labels !== undefined ? { labels: args.labels } : {}),
          ...(args.delivery !== undefined ? { delivery: args.delivery } : {}),
        });
        return okToolResult(
          `Updated card ${updated.displayId ?? updated.id} (rev ${updated.revision}).`,
          {
            projectKey: project.key,
            card: presentCard(project, updated),
          },
        );
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  // 6. taskfold_move
  registerAppTool(
    server,
    "taskfold_move",
    {
      title: "Taskfold Move",
      description:
        "Transition a Taskfold card's status, milestone/position, or workflow flag (block / unblock / promote).",
      inputSchema: z.object({
        cardId: z.string().describe("Card UUID, displayId (e.g. card-90), or unique prefix."),
        workspacePath: z.string().optional().describe("Optional repository directory path."),
        projectKey: z.string().optional().describe("Optional registered project key."),
        status: z
          .string()
          .optional()
          .describe(
            "Target status id (needs-triage, needs-info, ready-for-agent, ready-for-human, claimed, resolved, wontfix).",
          ),
        milestoneId: z.string().optional().describe("Target milestone id (empty string to unassign)."),
        position: z.number().optional().describe("Target position within milestone."),
        action: z
          .enum(["block", "unblock", "promote"])
          .optional()
          .describe("Workflow action: block, unblock, or promote."),
        blockReason: z.string().optional().describe("Reason when action is 'block'."),
      }),
      _meta: { ui: { visibility: ["model"] } },
    },
    async (args) => {
      try {
        if (
          args.action === undefined &&
          args.status === undefined &&
          args.milestoneId === undefined &&
          args.position === undefined
        ) {
          throw new Error("Provide at least one of status, milestoneId, position, or action.");
        }
        const { project, card } = await registry.resolveCardByQuery(args.cardId, {
          projectKey: args.projectKey,
          workspacePath: args.workspacePath,
        });
        let updated = card;
        if (args.action === "block") {
          updated = await project.store.block(card.id, { reason: args.blockReason }, null);
        } else if (args.action === "unblock") {
          updated = await project.store.unblock(card.id);
        } else if (args.action === "promote") {
          updated = await project.store.promote(card.id, { reason: args.blockReason }, null);
        }
        if (args.status !== undefined) {
          updated = await project.store.move(updated.id, args.status, args.position);
        }
        if (args.milestoneId !== undefined || args.position !== undefined) {
          const targetMilestoneId =
            args.milestoneId !== undefined ? args.milestoneId : updated.milestoneId;
          updated = await project.store.moveMilestone(updated.id, {
            ...(targetMilestoneId !== undefined ? { milestoneId: targetMilestoneId } : {}),
            ...(args.position !== undefined ? { position: args.position } : {}),
          });
        }
        return okToolResult(
          `Moved card ${updated.displayId ?? updated.id} (status: ${updated.status}).`,
          {
            projectKey: project.key,
            card: presentCard(project, updated),
          },
        );
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  // 7. taskfold_claim
  registerAppTool(
    server,
    "taskfold_claim",
    {
      title: "Taskfold Claim",
      description:
        "Claim a Taskfold card and move startable cards into running. Returns the claim token for completion.",
      inputSchema: z.object({
        cardId: z.string().describe("Card UUID, displayId (e.g. card-90), or unique prefix."),
        workspacePath: z.string().optional().describe("Optional repository directory path."),
        projectKey: z.string().optional().describe("Optional registered project key."),
        ownerId: z.string().optional().describe("Claim owner id (defaults to 'antigravity')."),
        ttlSeconds: z.number().int().positive().optional().describe("Optional claim TTL in seconds."),
      }),
      _meta: { ui: { visibility: ["model"] } },
    },
    async (args) => {
      try {
        const { project, card } = await registry.resolveCardByQuery(args.cardId, {
          projectKey: args.projectKey,
          workspacePath: args.workspacePath,
        });
        const ownerId = args.ownerId?.trim() || "antigravity";
        const claimed = await project.store.claim(card.id, {
          ownerId,
          ...(args.ttlSeconds !== undefined ? { ttlSeconds: args.ttlSeconds } : {}),
        });
        return okToolResult(
          `Claimed card ${claimed.card.displayId ?? claimed.card.id} as "${ownerId}".`,
          {
            projectKey: project.key,
            token: claimed.token,
            card: presentCard(project, claimed.card),
          },
        );
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  // 8. taskfold_complete
  registerAppTool(
    server,
    "taskfold_complete",
    {
      title: "Taskfold Complete",
      description: "Complete a Taskfold card with an optional summary and verification proof.",
      inputSchema: z.object({
        cardId: z.string().describe("Card UUID, displayId (e.g. card-90), or unique prefix."),
        workspacePath: z.string().optional().describe("Optional repository directory path."),
        projectKey: z.string().optional().describe("Optional registered project key."),
        token: z.string().optional().describe("Claim token if card is claimed."),
        summary: z.string().optional().describe("Completion summary."),
        proof: z
          .object({
            status: z.enum(TASKFOLD_PROOF_STATUSES).describe("Verification outcome."),
            label: z.string().optional(),
            command: z.string().optional(),
            url: z.string().optional(),
            note: z.string().optional(),
          })
          .optional()
          .describe("Verification proof attached on completion."),
      }),
      _meta: { ui: { visibility: ["model"] } },
    },
    async (args) => {
      try {
        const { project, card } = await registry.resolveCardByQuery(args.cardId, {
          projectKey: args.projectKey,
          workspacePath: args.workspacePath,
        });
        const scope = {
          ownerId: "antigravity",
          ...(args.token !== undefined ? { token: args.token } : {}),
        };
        const completed = await project.store.complete(
          card.id,
          {
            ...(args.token !== undefined ? { token: args.token } : {}),
            ...(args.summary !== undefined ? { summary: args.summary } : {}),
            ...(args.proof !== undefined ? { proof: args.proof } : {}),
          },
          scope,
        );
        return okToolResult(
          `Completed card ${completed.displayId ?? completed.id}.`,
          {
            projectKey: project.key,
            card: presentCard(project, completed),
          },
        );
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  // 9. UI 专属隐藏工具：app_taskfold_rpc（绝不在业务冲突或 RPC 错误上设 isError: true）
  registerAppTool(
    server,
    "app_taskfold_rpc",
    {
      title: "App Taskfold RPC",
      description: "Internal RPC dispatcher for the Taskfold MCP App UI.",
      inputSchema: z.object({
        method: z.string().min(1),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
      _meta: { ui: { visibility: ["app"] } },
    },
    async (args) => {
      const response = await rpcRouter.call(args.method, args.params ?? {});
      return okToolResult(JSON.stringify(response), response as Record<string, unknown>);
    },
  );

  // 10. UI 专属隐藏工具：app_taskfold_changes
  registerAppTool(
    server,
    "app_taskfold_changes",
    {
      title: "App Taskfold Changes",
      description: "Poll aggregated non-destructive external change cursor for the Taskfold MCP App UI.",
      inputSchema: z.object({
        cursor: z
          .object({
            epoch: z.string(),
            revision: z.number(),
          })
          .optional(),
      }),
      _meta: { ui: { visibility: ["app"] } },
    },
    async (args) => {
      try {
        const response = await registry.pollChanges(args.cursor);
        return okToolResult(JSON.stringify(response), response as Record<string, unknown>);
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  return { server, registry, rpcRouter };
}
