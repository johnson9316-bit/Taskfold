import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toCliError } from "@taskfold/cli/errors.js";
import { findTaskfoldDataDir } from "@taskfold/cli/project.js";
import { redactClaimToken } from "@taskfold/core/card-redaction.js";
import type { TaskfoldCard } from "@taskfold/core/contract/index.js";
import { createTaskfoldDeliveryCache, deliveryTargetCards } from "@taskfold/core/delivery-verify.js";
import { findCardFilePath } from "@taskfold/core/file-store-cards.js";
import {
  readTaskfoldProjectDocument,
  readTaskfoldProjectDocumentAsset,
  writeTaskfoldProjectDocumentAsset,
  writeTaskfoldProjectDocumentPath,
} from "@taskfold/core/project-document-reader.js";
import { TaskfoldRevisionConflictError } from "@taskfold/core/store-core.js";
import { buildAntigravityDispatchPayload } from "./dispatch_prompt.js";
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

type Params = Record<string, unknown>;

type MethodOutcome =
  | { kind: "ok"; result: unknown }
  | { kind: "conflict"; conflict: AppRpcConflictPayload };

type RpcHandler = (params: Params) => Promise<unknown>;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function pick(params: Params, keys: readonly string[]): Params {
  return Object.fromEntries(
    keys.filter((key) => params[key] !== undefined).map((key) => [key, params[key]]),
  );
}

function requiredString(params: Params, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${key} is required.`);
  }
  return value.trim();
}

function optionalExpectedRevision(params: Params): number | undefined {
  const value = params.expectedRevision;
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("expectedRevision must be a non-negative safe integer.");
  }
  return value;
}

function isRevisionConflict(error: unknown): error is TaskfoldRevisionConflictError {
  return (
    error instanceof TaskfoldRevisionConflictError &&
    error.reason !== "lock-timeout" &&
    error.reason !== "missing"
  );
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

export type AntigravityRpcRouter = {
  methods: string[];
  call(method: string, params?: Record<string, unknown>): Promise<AppRpcResponse>;
};

export function createAntigravityRpcRouter(
  registry: AntigravityProjectRegistry,
): AntigravityRpcRouter {
  const deliveryCache = createTaskfoldDeliveryCache();

  const cardMethod =
    (run: (project: AntigravityProject, card: TaskfoldCard, params: Params) => Promise<unknown>): RpcHandler =>
    async (params) => {
      const { project, card } = await registry.byCardId(params.id);
      return await run(project, card, params);
    };

  const cardResult = (project: AntigravityProject, card: TaskfoldCard) => ({
    card: presentCard(project, card),
  });

  const documentPathAccess = (project: AntigravityProject) => async (filePath: string) => {
    if (project.standalone || !project.workspacePath) {
      throw new Error("path-based project documents are not allowed for standalone projects.");
    }
    const root = safeRealpath(project.workspacePath);
    const relative = path.relative(root, filePath);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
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
      if (expectedRevision !== undefined && isRevisionConflict(error)) {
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

  const casHandlers: Record<string, (params: Params) => Promise<MethodOutcome>> = {
    "taskfold.cards.update": async (params) => {
      const { project, card } = await registry.byCardId(params.id);
      const expectedRevision = optionalExpectedRevision(params);
      const rawPatch = isPlainRecord(params.patch) ? params.patch : params;
      const patch = pick(rawPatch, ["title", "notes", "priority", "agentId", "labels", "delivery"]);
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
      const expectedRevision = optionalExpectedRevision(params);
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
      const expectedRevision = optionalExpectedRevision(params);
      const input = pick(params, ["milestoneId", "position"]);
      return await runWithCasConflict(project, card.id, expectedRevision, () =>
        project.store.moveMilestone(
          card.id,
          input,
          expectedRevision === undefined ? {} : { expectedRevision },
        ),
      );
    },
  };

  const handlers: Record<string, RpcHandler> = {
    // 1. 项目与视图（9）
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
      const updateInput = pick(params, [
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

    "taskfold.projects.delivery.verify": async (params) => {
      const project = await registry.byKey(params.boardId);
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

    // 2. 状态（3 + 1 只读辅助）
    "taskfold.statuses.list": async (params) => {
      const project = await registry.byKey(params.boardId);
      return { statuses: await project.store.listStatuses(project.boardId) };
    },

    "taskfold.statuses.save": async (params) => {
      const project = await registry.byKey(params.boardId);
      return {
        statuses: await project.store.saveStatuses(project.boardId, params.statuses as never),
      };
    },

    "taskfold.statuses.delete": async (params) => {
      const project = await registry.byKey(params.boardId);
      return await project.store.deleteStatus(project.boardId, String(params.id ?? ""), {
        ...(typeof params.moveCardsTo === "string" ? { moveCardsTo: params.moveCardsTo } : {}),
      });
    },

    "taskfold.statuses.migrate": async (params) => {
      const project = await registry.byKey(params.boardId);
      const report = await project.store.migrateStatusModel(project.boardId, {
        dryRun: params.dryRun === true,
      });
      return { ...report, boardId: project.key };
    },

    // 3. 里程碑（6 + 1 只读辅助）
    "taskfold.projects.milestones.list": async (params) => {
      const project = await registry.byKey(params.boardId);
      const { milestones } = await project.store.listMilestones(project.boardId);
      return { milestones: milestones.map((milestone) => presentMilestone(project, milestone)) };
    },

    "taskfold.projects.milestones.create": async (params) => {
      const project = await registry.byKey(params.boardId);
      const milestone = await project.store.createMilestone({
        ...pick(params, ["title", "description", "color", "position"]),
        boardId: project.boardId,
      });
      return { milestone: presentMilestone(project, milestone) };
    },

    "taskfold.projects.milestones.update": async (params) => {
      const project = await registry.byMilestoneId(params.id);
      const milestone = await project.store.updateMilestone(
        requiredString(params, "id"),
        pick(params, ["title", "description", "color"]),
      );
      return { milestone: presentMilestone(project, milestone) };
    },

    "taskfold.projects.milestones.complete": async (params) => {
      const project = await registry.byMilestoneId(params.id);
      return {
        milestone: presentMilestone(
          project,
          await project.store.completeMilestone(requiredString(params, "id")),
        ),
      };
    },

    "taskfold.projects.milestones.archive": async (params) => {
      const project = await registry.byMilestoneId(params.id);
      return {
        milestone: presentMilestone(
          project,
          await project.store.archiveMilestone(requiredString(params, "id")),
        ),
      };
    },

    "taskfold.projects.milestones.restore": async (params) => {
      const project = await registry.byMilestoneId(params.id);
      return {
        milestone: presentMilestone(
          project,
          await project.store.restoreMilestone(requiredString(params, "id")),
        ),
      };
    },

    "taskfold.projects.milestones.reorder": async (params) => {
      const project = await registry.byKey(params.boardId);
      const { milestones } = await project.store.reorderMilestones({
        boardId: project.boardId,
        milestoneIds: params.milestoneIds,
      });
      return { milestones: milestones.map((milestone) => presentMilestone(project, milestone)) };
    },

    // 4. 资料库与资产（11）
    "taskfold.projects.documents.list": async (params) => {
      const project = await registry.byKey(params.boardId);
      const result = await project.store.listProjectDocuments(project.boardId, {
        includeHidden: params.includeHidden,
      });
      return { documents: result.documents.map((doc) => presentDocument(project, doc)) };
    },

    "taskfold.projects.documents.read": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      const preview = await readTaskfoldProjectDocument({
        document,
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
        ...pick(params, ["key", "section", "title", "type", "summary", "target", "content", "position"]),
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
        pick(params, ["title", "type", "summary", "target", "content"]),
      );
      return { document: presentDocument(project, updated) };
    },

    "taskfold.projects.documents.write": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      const assertPathAllowed = documentPathAccess(project);
      if (document.type === "markdown") {
        const current = await readTaskfoldProjectDocument({ document, assertPathAllowed });
        if (typeof params.expectedRevision !== "string" || params.expectedRevision !== current.revision) {
          throw new Error("project document changed; reload it before saving.");
        }
        const updated = await project.store.updateProjectDocument(document.id, {
          content: params.content,
        });
        const preview = await readTaskfoldProjectDocument({ document: updated, assertPathAllowed });
        return { preview: { ...preview, document: presentDocument(project, preview.document) } };
      }
      const preview = await writeTaskfoldProjectDocumentPath({
        document,
        content: params.content,
        expectedRevision: params.expectedRevision,
        assertPathAllowed,
      });
      registry.bumpChangeRevision();
      return { preview: { ...preview, document: presentDocument(project, preview.document) } };
    },

    "taskfold.projects.documents.reorder": async (params) => {
      const project = await registry.byKey(params.boardId);
      const result = await project.store.reorderProjectDocuments({
        boardId: project.boardId,
        documentIds: params.documentIds,
      });
      return { documents: result.documents.map((doc) => presentDocument(project, doc)) };
    },

    "taskfold.projects.documents.hide": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      return {
        document: presentDocument(
          project,
          await project.store.hideProjectDocument(document.id, true),
        ),
      };
    },

    "taskfold.projects.documents.restore": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      return {
        document: presentDocument(
          project,
          await project.store.hideProjectDocument(document.id, false),
        ),
      };
    },

    "taskfold.projects.documents.delete": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      return await project.store.deleteProjectDocument(document.id);
    },

    "taskfold.projects.documents.assets.add": async (params) => {
      const { project, document } = await registry.byDocumentId(params.id);
      const asset = await writeTaskfoldProjectDocumentAsset({
        document,
        fileName: params.fileName,
        mimeType: params.mimeType,
        contentBase64: params.contentBase64,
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
        assertPathAllowed: documentPathAccess(project),
      });
    },

    // 5. 卡片核心、移动、流转与图片（其余 10 个，与上面 3 个 CAS 方法合计 13）
    "taskfold.cards.create": async (params) => {
      const project = await registry.byKey(params.boardId);
      const created = await project.store.create({
        ...pick(params, [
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
        cardId: requiredString(params, "id"),
        targetProjectKey: requiredString(params, "boardId"),
        ...(typeof params.milestoneId === "string" ? { milestoneId: params.milestoneId } : {}),
        ...(typeof params.position === "number" ? { position: params.position } : {}),
      });
      return cardResult(moved.targetProject, moved.card);
    },

    "taskfold.cards.archive": cardMethod(async (project, card, params) =>
      cardResult(project, await project.store.archive(card.id, params.archived)),
    ),

    "taskfold.cards.delete": cardMethod(async (project, card) => await project.store.delete(card.id)),

    "taskfold.cards.comment": cardMethod(async (project, card, params) =>
      cardResult(project, await project.store.addComment(card.id, { body: params.body })),
    ),

    "taskfold.cards.block": cardMethod(async (project, card, params) =>
      cardResult(project, await project.store.block(card.id, { reason: params.reason }, null)),
    ),

    "taskfold.cards.unblock": cardMethod(async (project, card) =>
      cardResult(project, await project.store.unblock(card.id)),
    ),

    "taskfold.cards.promote": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.promote(card.id, pick(params, ["force", "reason"]), null),
      ),
    ),

    "taskfold.cards.images.add": cardMethod(async (project, card, params) => {
      const added = await project.store.addCardImage(
        card.id,
        pick(params, ["fileName", "mimeType", "contentBase64"]),
      );
      registry.bumpChangeRevision();
      return added;
    }),

    "taskfold.cards.images.get": cardMethod(async (project, card, params) => {
      const name = requiredString(params, "name");
      const image = await project.store.getCardImage(card.id, name);
      if (!image) {
        throw new Error(`card image not found: ${name}`);
      }
      return image;
    }),

    // 6. 卡片关系、需求、来源、问答与交付证明（13）
    "taskfold.cards.requirement.set": cardMethod(async (project, card, params) => {
      const raw = params.requirementId;
      if (raw !== undefined && raw !== null && typeof raw !== "string") {
        throw new Error("requirementId must be a card id or empty.");
      }
      const requirementId = typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
      return cardResult(project, await project.store.setCardRequirement(card.id, requirementId));
    }),

    "taskfold.cards.relation.create": cardMethod(async (project, card, params) => {
      const target = params.target;
      const type = params.type;
      if (
        typeof target !== "string" ||
        !target.trim() ||
        (type !== "parent" && type !== "blocks" && type !== "relates_to")
      ) {
        throw new Error("target and supported relation type are required.");
      }
      return cardResult(project, await project.store.createGraphRelation(card.id, target.trim(), type));
    }),

    "taskfold.cards.relation.delete": cardMethod(async (project, card, params) => {
      const target = params.target;
      const type = params.type;
      if (
        typeof target !== "string" ||
        !target.trim() ||
        (type !== "parent" && type !== "blocks" && type !== "relates_to")
      ) {
        throw new Error("target and supported relation type are required.");
      }
      return cardResult(project, await project.store.deleteGraphRelation(card.id, target.trim(), type));
    }),

    "taskfold.cards.sources.create": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.addSourceReference(card.id, pick(params, ["label", "target", "note"])),
      ),
    ),

    "taskfold.cards.sources.update": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.updateSourceReference(
          card.id,
          pick(params, ["sourceReferenceId", "label", "target", "note"]),
        ),
      ),
    ),

    "taskfold.cards.sources.delete": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.deleteSourceReference(card.id, pick(params, ["sourceReferenceId"])),
      ),
    ),

    "taskfold.cards.sources.reorder": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.reorderSourceReferences(card.id, pick(params, ["sourceReferenceIds"])),
      ),
    ),

    "taskfold.cards.questions.answer": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.answerQuestions(card.id, {
          answers: params.answers,
          answeredBy: params.answeredBy ?? "board",
        }),
      ),
    ),

    "taskfold.cards.questions.withdraw": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.withdrawQuestion(card.id, pick(params, ["questionId"])),
      ),
    ),

    "taskfold.cards.proof": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.addProof(card.id, pick(params, ["status", "label", "command", "url", "note"])),
      ),
    ),

    "taskfold.cards.proof.delete": cardMethod(async (project, card, params) =>
      cardResult(project, await project.store.deleteProof(card.id, requiredString(params, "proofId"))),
    ),

    "taskfold.cards.artifact": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.addArtifact(card.id, pick(params, ["label", "url", "path", "mimeType"])),
      ),
    ),

    "taskfold.cards.artifact.delete": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.deleteArtifact(card.id, requiredString(params, "artifactId")),
      ),
    ),

    // 7. 打开原文件（1）
    "taskfold.cards.openFile": cardMethod(async (project, card) => {
      const filePath = findCardFilePath(project.cardsDir, card.id);
      if (!filePath) {
        throw new Error(`card file not found: ${card.id}`);
      }
      return {
        path: filePath,
        uri: pathToFileURL(filePath).toString(),
      };
    }),

    // 8. Antigravity 内部方法（5）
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

    "taskfold.antigravity.dispatch.prepare": async (params) => {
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
      });
    },

    "taskfold.antigravity.dispatch.record": async (params) => {
      const cardRef =
        typeof params.id === "string" && params.id.trim() ? params.id : params.cardId;
      const { card } = await registry.byCardId(cardRef);
      const conversationId = requiredString(params, "conversationId");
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
    async call(method: string, params: Params = {}): Promise<AppRpcResponse> {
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
