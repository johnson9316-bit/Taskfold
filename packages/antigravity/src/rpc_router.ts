import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toCliError } from "@taskfold/cli/errors.js";
import { findTaskfoldDataDir } from "@taskfold/cli/project.js";
import { computeTaskfoldFrontier } from "@taskfold/core/board-frontier.js";
import { redactClaimToken } from "@taskfold/core/card-redaction.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { createTaskfoldDeliveryCache, deliveryTargetCards } from "@taskfold/core/delivery-verify.js";
import { findCardFilePath } from "@taskfold/core/file-store-cards.js";
import {
  isScratchVirtualMilestoneId,
  parseScratchMilestoneFeature,
} from "@taskfold/core/scratch-paths.js";
import {
  readTaskfoldProjectDocument,
  readTaskfoldProjectDocumentAsset,
  writeTaskfoldProjectDocumentAsset,
  writeTaskfoldProjectDocumentPath,
} from "@taskfold/core/project-document-reader.js";
import {
  createSharedTaskfoldRpcHandlers,
  isCardRevisionConflict,
  optionalExpectedRevisionParam,
  pickParams,
  requiredStringParam,
  type RpcHandler,
  type RpcParams,
} from "@taskfold/core/rpc-router.js";
import { inspectTaskfoldWorkflowEnv } from "@taskfold/core/workflow-env.js";
import {
  buildAntigravityDispatchPayload,
  buildAntigravityFeatureDispatchPayload,
  buildAntigravitySkillDispatchPayload,
} from "./dispatch_prompt.js";
import {
  AntigravityNotFoundError,
  AntigravityProjectRegistry,
  AntigravityUnsupportedMethodError,
  presentBoard,
  presentCard,
  presentDocument,
  presentMilestone,
  type AntigravityProject,
} from "./project_registry.js";
import type { AppRpcConflictPayload, AppRpcResponse } from "./types.js";

type MethodOutcome =
  | { kind: "ok"; result: unknown }
  | { kind: "conflict"; conflict: AppRpcConflictPayload };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toRpcError(error: unknown): { code: string; message: string } {
  if (error instanceof AntigravityNotFoundError) {
    return { code: "NOT_FOUND", message: error.message };
  }
  if (error instanceof AntigravityUnsupportedMethodError) {
    return { code: "UNSUPPORTED", message: error.message };
  }
  const cliError = toCliError(error);
  return { code: cliError.code, message: cliError.message };
}

function safeRealpath(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

function isPathInsideRoot(root: string, filePath: string): boolean {
  const relative = path.relative(root, filePath);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function mainCheckoutRoot(project: AntigravityProject): string | undefined {
  return project.standalone ? undefined : path.dirname(safeRealpath(project.dataDir));
}

export type AntigravityRpcRouter = {
  methods: string[];
  call(method: string, params?: Record<string, unknown>): Promise<AppRpcResponse>;
};

export function createAntigravityRpcRouter(
  registry: AntigravityProjectRegistry,
): AntigravityRpcRouter {
  const deliveryCache = createTaskfoldDeliveryCache();

  async function resolveOptionalProjectReadOnly(params: RpcParams): Promise<{
    project?: AntigravityProject;
    workspacePath?: string;
  }> {
    const projectKey =
      typeof params.projectKey === "string" && params.projectKey.trim()
        ? params.projectKey.trim()
        : typeof params.boardId === "string" && params.boardId.trim()
          ? params.boardId.trim()
          : undefined;
    const explicitWorkspace =
      typeof params.workspacePath === "string" && params.workspacePath.trim()
        ? path.resolve(params.workspacePath.trim())
        : undefined;

    let project: AntigravityProject | undefined;
    if (projectKey) {
      project = await registry.byKey(projectKey);
    } else if (explicitWorkspace) {
      const canonicalWorkspace = safeRealpath(explicitWorkspace);
      const entries = await registry.listEntries();
      const matches = entries.filter(
        (entry) =>
          !entry.standalone &&
          ((entry.workspacePath && safeRealpath(entry.workspacePath) === canonicalWorkspace) ||
            safeRealpath(path.dirname(entry.dataDir)) === canonicalWorkspace),
      );
      if (matches.length === 1) {
        const entry = matches[0]!;
        const hasDataDir = fs.existsSync(entry.dataDir) && fs.statSync(entry.dataDir).isDirectory();
        const hasScratch = fs.existsSync(path.join(canonicalWorkspace, ".scratch"));
        if (hasDataDir || hasScratch) {
          project = await registry.byKey(entry.key);
        }
      }
    }

    const workspacePath =
      explicitWorkspace ??
      (project && !project.standalone
        ? project.workspacePath ?? path.dirname(project.dataDir)
        : undefined);
    return { ...(project ? { project } : {}), ...(workspacePath ? { workspacePath } : {}) };
  }

  const cardMethod =
    (run: (project: AntigravityProject, card: TaskfoldCard, params: RpcParams) => Promise<unknown>): RpcHandler =>
    async (params) => {
      const { project, card } = await registry.byCardId(params.id);
      return await run(project, card, params);
    };

  const cardResult = (project: AntigravityProject, card: TaskfoldCard) => ({
    card: presentCard(project, card),
  });

  const documentPathAccess = (project: AntigravityProject) => async (filePath: string) => {
    const projectRoot = mainCheckoutRoot(project);
    if (!projectRoot) {
      throw new Error("path-based project documents are not allowed for standalone projects.");
    }
    const allowedRoots = [
      projectRoot,
      ...(project.workspacePath ? [safeRealpath(project.workspacePath)] : []),
    ];
    if (!allowedRoots.some((root) => isPathInsideRoot(root, filePath))) {
      throw new Error("project document path is outside the workspace.");
    }
  };

  async function runWithCasConflict(
    project: AntigravityProject,
    cardId: string,
    expectedRevision: number | undefined,
    write: () => Promise<TaskfoldCard>,
  ): Promise<MethodOutcome> {
    try {
      const card = await write();
      return { kind: "ok", result: cardResult(project, card) };
    } catch (error) {
      if (expectedRevision !== undefined && isCardRevisionConflict(error)) {
        const latest = await project.store.get(cardId);
        if (!latest) {
          throw new AntigravityNotFoundError("card", cardId);
        }
        return {
          kind: "conflict",
          conflict: {
            cardId,
            expectedRevision,
            latestCard: presentCard(project, latest),
            reason: error.reason,
          },
        };
      }
      throw error;
    }
  }

  const casHandlers: Record<string, (params: RpcParams) => Promise<MethodOutcome>> = {
    "taskfold.cards.update": async (params) => {
      const { project, card } = await registry.byCardId(params.id);
      const expectedRevision = optionalExpectedRevisionParam(params);
      const rawPatch = isPlainRecord(params.patch) ? params.patch : params;
      const patch = pickParams(rawPatch, ["title", "notes", "priority", "agentId", "labels", "delivery"]);
      return await runWithCasConflict(project, card.id, expectedRevision, () =>
        project.store.update(
          card.id,
          patch,
          expectedRevision === undefined ? {} : { expectedRevision },
        ),
      );
    },

    "taskfold.cards.move": async (params) => {
      const { project, card } = await registry.byCardId(params.id);
      const expectedRevision = optionalExpectedRevisionParam(params);
      return await runWithCasConflict(project, card.id, expectedRevision, () =>
        project.store.move(
          card.id,
          params.status,
          params.position,
          undefined,
          expectedRevision === undefined ? {} : { expectedRevision },
        ),
      );
    },

    "taskfold.cards.moveMilestone": async (params) => {
      const { project, card } = await registry.byCardId(params.id);
      const expectedRevision = optionalExpectedRevisionParam(params);
      const input = pickParams(params, ["milestoneId", "position"]);
      return await runWithCasConflict(project, card.id, expectedRevision, () =>
        project.store.moveMilestone(
          card.id,
          input,
          expectedRevision === undefined ? {} : { expectedRevision },
        ),
      );
    },
  };

  const sharedHandlers = createSharedTaskfoldRpcHandlers<AntigravityProject>({
    byKey: (key) => registry.byKey(key),
    byCardId: (id) => registry.byCardId(id),
    byMilestoneId: (id) => registry.byMilestoneId(id),
    byDocumentId: (id) => registry.byDocumentId(id),
    presentCard,
    presentMilestone,
    presentDocument,
    onCardImageAdded: () => registry.bumpChangeRevision(),
    verifyDelivery: async (project) => {
      if (project.standalone || !project.workspacePath) {
        return {
          report: {
            repoRoot: null,
            base: null,
            reason: "not-a-repository" as const,
            results: [],
            computedAt: Date.now(),
          },
        };
      }
      const view = await project.store.getProject(project.boardId);
      const statuses = await project.store.statusRegistryFor(project.boardId);
      return {
        report: await deliveryCache.verify({
          repoRoot: project.workspacePath,
          cards: deliveryTargetCards(view.cards, statuses),
        }),
      };
    },
  });

  const handlers: Record<string, RpcHandler> = {
    ...sharedHandlers,

    // 1. 项目与视图（宿主专有部分）
    "taskfold.projects.list": async (params) => ({
      projects: await registry.listBoardSummaries({
        includeArchived: params.includeArchived === true,
      }),
    }),

    "taskfold.projects.get": async (params) => {
      const project = await registry.byKey(params.id);
      const view = await project.store.getProject(project.boardId);
      return {
        project: {
          board: presentBoard(project, view.board),
          milestones: view.milestones.map((milestone) => presentMilestone(project, milestone)),
          cards: view.cards.map((card) => presentCard(project, card)),
          statuses: view.statuses,
          statusesConfigured: view.statusesConfigured,
        },
      };
    },

    "taskfold.projects.create": async (params) => ({
      project: await registry.createProject(params),
    }),

    "taskfold.projects.update": async (params) => {
      const project = await registry.byKey(params.id);
      if (project.standalone && params.defaultWorkspace !== undefined) {
        throw new Error(
          "standalone projects cannot bind a local workspace directory; initialize an existing project instead.",
        );
      }
      let nextWorkspacePath: string | undefined;
      if (!project.standalone && params.defaultWorkspace !== undefined) {
        if (!isPlainRecord(params.defaultWorkspace) || typeof params.defaultWorkspace.path !== "string") {
          throw new Error("defaultWorkspace.path must be a directory path.");
        }
        const candidatePath = params.defaultWorkspace.path.trim();
        if (!candidatePath || !fs.existsSync(candidatePath) || !fs.statSync(candidatePath).isDirectory()) {
          throw new Error(`workspace directory is unavailable: ${candidatePath}`);
        }
        const resolvedDataDir = findTaskfoldDataDir(candidatePath);
        if (resolvedDataDir && safeRealpath(resolvedDataDir) !== safeRealpath(project.dataDir)) {
          throw new Error("defaultWorkspace belongs to a different .taskfold repository.");
        }
        nextWorkspacePath = path.resolve(candidatePath);
      }
      const updateInput = pickParams(params, [
        "name",
        "description",
        "icon",
        "color",
        "position",
        "version",
        "currentObjective",
        "coreValue",
        "sourceOfTruth",
        "repositoryUrl",
        "planningPath",
        "homepageUrl",
        "orchestration",
        "boardView",
        ...(project.standalone ? [] : ["defaultWorkspace"]),
      ]);
      const board = await project.store.updateProject({
        ...updateInput,
        id: project.boardId,
      });
      const updatedProject = await registry.updateProjectEntry(project.key, {
        ...(board.name ? { name: board.name } : {}),
        ...(board.position !== undefined ? { position: board.position } : {}),
        ...(board.boardView ? { boardView: board.boardView } : {}),
        ...(nextWorkspacePath !== undefined ? { workspacePath: nextWorkspacePath } : {}),
        boardMetadata: board,
      });
      return { project: presentBoard(updatedProject, board) };
    },

    "taskfold.projects.boardView.update": async (params) => {
      const project = await registry.byKey(params.id);
      const board = await project.store.updateProject({
        id: project.boardId,
        boardView: params.boardView,
      });
      const updatedProject = await registry.updateProjectEntry(project.key, {
        ...(board.boardView ? { boardView: board.boardView } : {}),
        boardMetadata: board,
      });
      return { board: presentBoard(updatedProject, board) };
    },

    "taskfold.projects.reorder": async (params) => ({
      projects: await registry.reorderProjects(params.ids),
    }),

    "taskfold.projects.archive": async (params) => {
      const project = await registry.byKey(params.id);
      const archived = params.archived === false ? false : true;
      const result = await project.store.archiveProject(project.boardId, archived);
      const updatedProject = await registry.updateProjectEntry(project.key, {
        archivedAt: archived ? (result.board.archivedAt ?? Date.now()) : null,
        boardMetadata: result.board,
      });
      return {
        board: presentBoard(updatedProject, result.board),
        runningCards: result.runningCards.map((card) => presentCard(updatedProject, card)),
      };
    },

    "taskfold.projects.restore": async (params) => {
      const project = await registry.byKey(params.id);
      const result = await project.store.archiveProject(project.boardId, false);
      const updatedProject = await registry.updateProjectEntry(project.key, {
        archivedAt: null,
        boardMetadata: result.board,
      });
      return {
        board: presentBoard(updatedProject, result.board),
        runningCards: [],
      };
    },

    // 4. 资料库与资产（宿主路径读写，列表/排序/隐藏/恢复/删除走 sharedHandlers）

    "taskfold.projects.documents.read": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      const preview = await readTaskfoldProjectDocument({
        document,
        projectRoot: mainCheckoutRoot(project),
        assertPathAllowed: documentPathAccess(project),
      });
      return { preview: { ...preview, document: presentDocument(project, preview.document) } };
    },

    "taskfold.projects.documents.create": async (params) => {
      const project = await registry.byKey(params.boardId);
      if (project.standalone && params.type === "path") {
        throw new Error("path-based project documents are not allowed for standalone projects.");
      }
      const document = await project.store.createProjectDocument({
        ...pickParams(params, ["key", "section", "title", "type", "summary", "target", "content", "position"]),
        boardId: project.boardId,
      });
      return { document: presentDocument(project, document) };
    },

    "taskfold.projects.documents.update": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      if (
        project.standalone &&
        (params.type === "path" || (params.type === undefined && document.type === "path"))
      ) {
        throw new Error("path-based project documents are not allowed for standalone projects.");
      }
      const updated = await project.store.updateProjectDocument(
        document.id,
        pickParams(params, ["title", "type", "summary", "target", "content"]),
      );
      return { document: presentDocument(project, updated) };
    },

    "taskfold.projects.documents.write": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      const assertPathAllowed = documentPathAccess(project);
      const projectRoot = mainCheckoutRoot(project);
      if (document.type === "markdown") {
        const current = await readTaskfoldProjectDocument({
          document,
          projectRoot,
          assertPathAllowed,
        });
        if (typeof params.expectedRevision !== "string" || params.expectedRevision !== current.revision) {
          throw new Error("project document changed; reload it before saving.");
        }
        const updated = await project.store.updateProjectDocument(document.id, {
          content: params.content,
        });
        const preview = await readTaskfoldProjectDocument({
          document: updated,
          projectRoot,
          assertPathAllowed,
        });
        return { preview: { ...preview, document: presentDocument(project, preview.document) } };
      }
      const preview = await writeTaskfoldProjectDocumentPath({
        document,
        content: params.content,
        expectedRevision: params.expectedRevision,
        projectRoot,
        assertPathAllowed,
      });
      registry.bumpChangeRevision();
      return { preview: { ...preview, document: presentDocument(project, preview.document) } };
    },

    "taskfold.projects.documents.assets.add": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      const asset = await writeTaskfoldProjectDocumentAsset({
        document,
        fileName: params.fileName,
        mimeType: params.mimeType,
        contentBase64: params.contentBase64,
        projectRoot: mainCheckoutRoot(project),
        assertPathAllowed: documentPathAccess(project),
      });
      registry.bumpChangeRevision();
      return asset;
    },

    "taskfold.projects.documents.assets.get": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      return await readTaskfoldProjectDocumentAsset({
        document,
        ref: params.ref,
        projectRoot: mainCheckoutRoot(project),
        assertPathAllowed: documentPathAccess(project),
      });
    },

    // 5. 卡片核心与宿主专有流转
    "taskfold.cards.create": async (params) => {
      const project = await registry.byKey(params.boardId);
      const created = await project.store.create({
        ...pickParams(params, [
          "title",
          "notes",
          "status",
          "priority",
          "agentId",
          "labels",
          "milestoneId",
          "requirementId",
          "kind",
          "parents",
        ]),
        boardId: project.boardId,
      });
      // 新建后回读磁盘以补齐 displayId 与落盘精度一致的时间戳
      const card = (await project.store.get(created.id)) ?? created;
      return cardResult(project, card);
    },

    "taskfold.cards.moveProject": async (params) => {
      const moved = await registry.moveCardToProject({
        cardId: requiredStringParam(params, "id"),
        targetProjectKey: requiredStringParam(params, "boardId"),
        ...(typeof params.milestoneId === "string" ? { milestoneId: params.milestoneId } : {}),
        ...(typeof params.position === "number" ? { position: params.position } : {}),
      });
      return cardResult(moved.targetProject, moved.card);
    },

    "taskfold.cards.block": cardMethod(async (project, card, params) =>
      cardResult(project, await project.store.block(card.id, { reason: params.reason }, null)),
    ),

    "taskfold.cards.unblock": cardMethod(async (project, card) =>
      cardResult(project, await project.store.unblock(card.id)),
    ),

    "taskfold.cards.promote": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.promote(card.id, pickParams(params, ["force", "reason"]), null),
      ),
    ),

    // 7. 打开原文件（1）
    "taskfold.cards.openFile": cardMethod(async (project, card) => {
      const filePath = card.scratch
        ? path.join(card.scratch.scratchRoot, ...card.scratch.relativePath.split("/"))
        : findCardFilePath(project.cardsDir, card.id);
      if (!filePath || !fs.existsSync(filePath)) {
        throw new Error(`card file not found: ${card.id}`);
      }
      return {
        path: filePath,
        uri: pathToFileURL(filePath).toString(),
      };
    }),

    // 8. Antigravity 内部方法（6）
    "taskfold.antigravity.prefs.get": async () => ({
      uiPrefs: registry.getUiPrefs(),
    }),

    "taskfold.antigravity.prefs.set": async (params) => ({
      uiPrefs: registry.setUiPrefs({
        ...(Object.hasOwn(params, "locale") ? { locale: params.locale } : {}),
        ...(Object.hasOwn(params, "lastProjectKey")
          ? { lastProjectKey: params.lastProjectKey }
          : {}),
      }),
    }),

    "taskfold.antigravity.workflow.inspect": async (params) => {
      const { project, workspacePath } = await resolveOptionalProjectReadOnly(params);
      const globalSkillsDir =
        typeof params.globalSkillsDir === "string" && params.globalSkillsDir.trim()
          ? path.resolve(params.globalSkillsDir.trim())
          : undefined;
      const canReuseProjectCards =
        project !== undefined &&
        (!workspacePath ||
          (!project.standalone &&
            project.workspacePath !== undefined &&
            safeRealpath(project.workspacePath) === safeRealpath(workspacePath)));
      const [cards, statusRegistry] = canReuseProjectCards
        ? await Promise.all([
            project.store.list({ boardId: project.boardId }),
            project.store.statusRegistryFor(project.boardId),
          ])
        : [undefined, undefined];

      const report = inspectTaskfoldWorkflowEnv({
        ...(workspacePath ? { workspacePath } : {}),
        ...(project?.key ? { projectKey: project.key } : {}),
        ...(globalSkillsDir ? { globalSkillsDir } : {}),
        ...(cards ? { cards: cards.map(redactClaimToken) } : {}),
        ...(statusRegistry ? { statusRegistry } : {}),
        mcpConnected: true,
      });

      return { report };
    },

    "taskfold.antigravity.dispatch.prepare": async (params) => {
      const mode =
        params.mode === "feature" || params.mode === "frontier" || params.mode === "skill"
          ? params.mode
          : undefined;
      const skill = typeof params.skill === "string" && params.skill.trim() ? params.skill.trim() : undefined;

      if (mode === "skill") {
        if (!skill) {
          throw new Error("skill is required.");
        }
        const { project, workspacePath } = await resolveOptionalProjectReadOnly(params);
        const customPrompt =
          typeof params.prompt === "string" && params.prompt.trim() ? params.prompt.trim() : undefined;
        return buildAntigravitySkillDispatchPayload({
          ...(project ? { project } : {}),
          ...(workspacePath ? { workspacePath } : {}),
          skill,
          ...(customPrompt ? { customPrompt } : {}),
        });
      }

      if (mode === "feature") {
        const projectKey =
          typeof params.projectKey === "string" && params.projectKey.trim()
            ? params.projectKey.trim()
            : requiredStringParam(params, "boardId");
        const project = await registry.byKey(projectKey);
        const milestoneId = typeof params.milestoneId === "string" ? params.milestoneId.trim() : undefined;
        const featureSlug =
          (typeof params.featureSlug === "string" && params.featureSlug.trim()) ||
          (milestoneId && isScratchVirtualMilestoneId(milestoneId)
            ? parseScratchMilestoneFeature(milestoneId)
            : undefined);
        if (!featureSlug) {
          throw new Error("featureSlug or scratch milestoneId is required.");
        }
        return buildAntigravityFeatureDispatchPayload({
          project,
          featureSlug,
          skill: skill ?? "/wayfinder",
        });
      }

      if (mode === "frontier") {
        const projectKey =
          typeof params.projectKey === "string" && params.projectKey.trim()
            ? params.projectKey.trim()
            : requiredStringParam(params, "boardId");
        const project = await registry.byKey(projectKey);
        const featureSlug =
          typeof params.featureSlug === "string" && params.featureSlug.trim()
            ? params.featureSlug.trim()
            : undefined;
        const [cards, statusRegistry] = await Promise.all([
          project.store.list({ boardId: project.boardId }),
          project.store.statusRegistryFor(project.boardId),
        ]);
        const frontier = computeTaskfoldFrontier(
          cards,
          statusRegistry,
          featureSlug ? { feature: featureSlug } : {},
        );
        const top = frontier[0]?.card;
        if (!top) {
          throw new Error("No eligible unblocked frontier cards available.");
        }
        return buildAntigravityDispatchPayload({
          project,
          card: redactClaimToken(top),
          cards: cards.map(redactClaimToken),
          statusRegistry,
          ...(skill ? { skill } : {}),
          mode: "frontier",
        });
      }

      const cardRef =
        typeof params.id === "string" && params.id.trim() ? params.id : params.cardId;
      const { project, card } = await registry.byCardId(cardRef);
      const [cards, statusRegistry] = await Promise.all([
        project.store.list({ boardId: project.boardId }),
        project.store.statusRegistryFor(project.boardId),
      ]);
      return buildAntigravityDispatchPayload({
        project,
        card: redactClaimToken(card),
        cards: cards.map(redactClaimToken),
        statusRegistry,
        ...(skill ? { skill } : {}),
        mode: "card",
      });
    },

    "taskfold.antigravity.dispatch.record": async (params) => {
      const cardRef =
        typeof params.id === "string" && params.id.trim() ? params.id : params.cardId;
      const { card } = await registry.byCardId(cardRef);
      const conversationId = requiredStringParam(params, "conversationId");
      const surface =
        typeof params.surface === "string" && params.surface.trim()
          ? params.surface.trim()
          : "aux_pane";
      const title =
        typeof params.title === "string" && params.title.trim() ? params.title.trim() : card.title;
      const sessions = registry.recordCardSession(card.id, {
        conversationId,
        surface,
        title,
      });
      registry.bumpChangeRevision();
      return { sessions };
    },

    "taskfold.antigravity.sessions.list": async (params) => {
      const cardRef =
        typeof params.id === "string" && params.id.trim() ? params.id : params.cardId;
      const { card } = await registry.byCardId(cardRef);
      return { sessions: registry.listCardSessions(card.id) };
    },
  };

  const methods = [...Object.keys(casHandlers), ...Object.keys(handlers)];

  return {
    methods,
    async call(method: string, params: RpcParams = {}): Promise<AppRpcResponse> {
      try {
        const casHandler = casHandlers[method];
        if (casHandler) {
          const outcome = await casHandler(params);
          return outcome.kind === "conflict"
            ? { ok: false, conflict: outcome.conflict }
            : { ok: true, result: outcome.result };
        }
        const handler = handlers[method];
        if (!handler) {
          throw new AntigravityUnsupportedMethodError(method);
        }
        return { ok: true, result: await handler(params) };
      } catch (error) {
        return { ok: false, error: toRpcError(error) };
      }
    },
  };
}
