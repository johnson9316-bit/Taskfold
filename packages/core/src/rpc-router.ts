// 与宿主无关的 Taskfold RPC 参数校验与公共 method handler（供 VS Code 与 Antigravity 复用，
// 参数校验辅助函数也供 OpenClaw 网关复用）。各宿主只需提供项目定位、展示投影及少数钩子。
import type { TaskfoldCard, TaskfoldMilestone, TaskfoldProjectDocument } from "./contract/index.js";
import { TaskfoldRevisionConflictError } from "./store-core.js";
import type { TaskfoldDispatchStore } from "./store-dispatch.js";

export type RpcParams = Record<string, unknown>;
export type RpcHandler = (params: RpcParams) => Promise<unknown>;

/** 从参数对象里按白名单提取非 `undefined` 字段，避免把多余字段透传到 store。 */
export function pickParams(params: RpcParams, keys: readonly string[]): RpcParams {
  return Object.fromEntries(keys.filter((key) => params[key] !== undefined).map((key) => [key, params[key]]));
}

/** 读取必填字符串参数并去除首尾空白；缺失或为空白时抛错。 */
export function requiredStringParam(params: RpcParams, key: string): string {
  const value = params[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${key} is required.`);
  }
  return value.trim();
}

/** 读取可选 CAS `expectedRevision` 参数；存在时校验为非负安全整数。 */
export function optionalExpectedRevisionParam(params: RpcParams): number | undefined {
  const value = params.expectedRevision;
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error("expectedRevision must be a non-negative safe integer.");
  }
  return value;
}

/** 判断是否为并发写入导致的卡片 revision 冲突（排除等锁超时和卡片不存在）。 */
export function isCardRevisionConflict(error: unknown): error is TaskfoldRevisionConflictError {
  return (
    error instanceof TaskfoldRevisionConflictError &&
    error.reason !== "lock-timeout" &&
    error.reason !== "missing"
  );
}

/** 解析可选需求卡关联 ID；`undefined` / `null` / 空白字符串表示清空，非字符串报错。 */
export function parseOptionalRequirementIdParam(raw: unknown): string | undefined {
  if (raw !== undefined && raw !== null && typeof raw !== "string") {
    throw new Error("requirementId must be a card id or empty.");
  }
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

/** 校验并规范化卡片图谱关系参数（目标卡 ID 与允许的关系类型）。 */
export function parseGraphRelationParams(
  params: RpcParams,
): { target: string; type: "parent" | "blocks" | "relates_to" } {
  const target = params.target;
  const type = params.type;
  if (
    typeof target !== "string" ||
    !target.trim() ||
    (type !== "parent" && type !== "blocks" && type !== "relates_to")
  ) {
    throw new Error("target and supported relation type are required.");
  }
  return { target: target.trim(), type };
}

/** 公共 RPC handler 所需的最小项目上下文。 */
export interface SharedTaskfoldRpcProject {
  boardId: string;
  key: string;
  store: TaskfoldDispatchStore;
}

/** 宿主向公共 RPC router 提供的项目解析与投影适配接口。 */
export interface SharedTaskfoldRpcAdapter<TProject extends SharedTaskfoldRpcProject> {
  byKey(key: unknown): Promise<TProject>;
  byCardId(id: unknown): Promise<{ project: TProject; card: TaskfoldCard }>;
  byMilestoneId(id: unknown): Promise<TProject>;
  byDocumentId(id: unknown): Promise<{ project: TProject; document: TaskfoldProjectDocument }>;
  presentCard(project: TProject, card: TaskfoldCard): TaskfoldCard;
  presentMilestone(project: TProject, milestone: TaskfoldMilestone): TaskfoldMilestone;
  presentDocument(project: TProject, document: TaskfoldProjectDocument): TaskfoldProjectDocument;
  verifyDelivery?: (project: TProject) => Promise<unknown>;
  onCardImageAdded?: (project: TProject) => void;
}

/** 构建 VS Code 与 Antigravity 共用的状态、里程碑、资料库列表/生命周期、交付核对及卡片子资源 handler。 */
export function createSharedTaskfoldRpcHandlers<TProject extends SharedTaskfoldRpcProject>(
  adapter: SharedTaskfoldRpcAdapter<TProject>,
): Record<string, RpcHandler> {
  const cardMethod =
    (run: (project: TProject, card: TaskfoldCard, params: RpcParams) => Promise<unknown>): RpcHandler =>
    async (params) => {
      const { project, card } = await adapter.byCardId(params.id);
      return await run(project, card, params);
    };

  const cardResult = (project: TProject, card: TaskfoldCard) => ({
    card: adapter.presentCard(project, card),
  });

  const handlers: Record<string, RpcHandler> = {
    // 状态定义
    "taskfold.statuses.list": async (params) => {
      const project = await adapter.byKey(params.boardId);
      return { statuses: await project.store.listStatuses(project.boardId) };
    },

    "taskfold.statuses.save": async (params) => {
      const project = await adapter.byKey(params.boardId);
      return { statuses: await project.store.saveStatuses(project.boardId, params.statuses as never) };
    },

    "taskfold.statuses.delete": async (params) => {
      const project = await adapter.byKey(params.boardId);
      return await project.store.deleteStatus(
        project.boardId,
        String(params.id ?? ""),
        typeof params.moveCardsTo === "string" ? { moveCardsTo: params.moveCardsTo } : {},
      );
    },

    "taskfold.statuses.migrate": async (params) => {
      const project = await adapter.byKey(params.boardId);
      const report = await project.store.migrateStatusModel(project.boardId, {
        dryRun: params.dryRun === true,
      });
      return { ...report, boardId: project.key };
    },

    // 里程碑
    "taskfold.projects.milestones.list": async (params) => {
      const project = await adapter.byKey(params.boardId);
      const { milestones } = await project.store.listMilestones(project.boardId);
      return { milestones: milestones.map((milestone) => adapter.presentMilestone(project, milestone)) };
    },

    "taskfold.projects.milestones.create": async (params) => {
      const project = await adapter.byKey(params.boardId);
      const milestone = await project.store.createMilestone({
        ...pickParams(params, ["title", "description", "color", "position"]),
        boardId: project.boardId,
      });
      return { milestone: adapter.presentMilestone(project, milestone) };
    },

    "taskfold.projects.milestones.update": async (params) => {
      const project = await adapter.byMilestoneId(params.id);
      const milestone = await project.store.updateMilestone(
        requiredStringParam(params, "id"),
        pickParams(params, ["title", "description", "color"]),
      );
      return { milestone: adapter.presentMilestone(project, milestone) };
    },

    "taskfold.projects.milestones.complete": async (params) => {
      const project = await adapter.byMilestoneId(params.id);
      return {
        milestone: adapter.presentMilestone(
          project,
          await project.store.completeMilestone(requiredStringParam(params, "id")),
        ),
      };
    },

    "taskfold.projects.milestones.archive": async (params) => {
      const project = await adapter.byMilestoneId(params.id);
      return {
        milestone: adapter.presentMilestone(
          project,
          await project.store.archiveMilestone(requiredStringParam(params, "id")),
        ),
      };
    },

    "taskfold.projects.milestones.restore": async (params) => {
      const project = await adapter.byMilestoneId(params.id);
      return {
        milestone: adapter.presentMilestone(
          project,
          await project.store.restoreMilestone(requiredStringParam(params, "id")),
        ),
      };
    },

    "taskfold.projects.milestones.reorder": async (params) => {
      const project = await adapter.byKey(params.boardId);
      const { milestones } = await project.store.reorderMilestones({
        boardId: project.boardId,
        milestoneIds: params.milestoneIds,
      });
      return { milestones: milestones.map((milestone) => adapter.presentMilestone(project, milestone)) };
    },

    // 资料库（通用 store 操作）
    "taskfold.projects.documents.list": async (params) => {
      const project = await adapter.byKey(params.boardId);
      const result = await project.store.listProjectDocuments(project.boardId, {
        includeHidden: params.includeHidden,
      });
      return { documents: result.documents.map((document) => adapter.presentDocument(project, document)) };
    },

    "taskfold.projects.documents.reorder": async (params) => {
      const project = await adapter.byKey(params.boardId);
      const result = await project.store.reorderProjectDocuments({
        boardId: project.boardId,
        documentIds: params.documentIds,
      });
      return { documents: result.documents.map((document) => adapter.presentDocument(project, document)) };
    },

    "taskfold.projects.documents.hide": async (params) => {
      const { project, document } = await adapter.byDocumentId(params.id);
      return {
        document: adapter.presentDocument(
          project,
          await project.store.hideProjectDocument(document.id, true),
        ),
      };
    },

    "taskfold.projects.documents.restore": async (params) => {
      const { project, document } = await adapter.byDocumentId(params.id);
      return {
        document: adapter.presentDocument(
          project,
          await project.store.hideProjectDocument(document.id, false),
        ),
      };
    },

    "taskfold.projects.documents.delete": async (params) => {
      const { project, document } = await adapter.byDocumentId(params.id);
      return await project.store.deleteProjectDocument(document.id);
    },

    // 卡片公共子资源操作
    "taskfold.cards.archive": cardMethod(async (project, card, params) =>
      cardResult(project, await project.store.archive(card.id, params.archived)),
    ),

    "taskfold.cards.delete": cardMethod(async (project, card) => await project.store.delete(card.id)),

    "taskfold.cards.comment": cardMethod(async (project, card, params) =>
      cardResult(project, await project.store.addComment(card.id, { body: params.body })),
    ),

    "taskfold.cards.images.add": cardMethod(async (project, card, params) => {
      const added = await project.store.addCardImage(
        card.id,
        pickParams(params, ["fileName", "mimeType", "contentBase64"]),
      );
      adapter.onCardImageAdded?.(project);
      return added;
    }),

    "taskfold.cards.images.get": cardMethod(async (project, card, params) => {
      const name = requiredStringParam(params, "name");
      const image = await project.store.getCardImage(card.id, name);
      if (!image) {
        throw new Error(`card image not found: ${name}`);
      }
      return image;
    }),

    "taskfold.cards.requirement.set": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.setCardRequirement(card.id, parseOptionalRequirementIdParam(params.requirementId)),
      ),
    ),

    "taskfold.cards.relation.create": cardMethod(async (project, card, params) => {
      const { target, type } = parseGraphRelationParams(params);
      return cardResult(project, await project.store.createGraphRelation(card.id, target, type));
    }),

    "taskfold.cards.relation.delete": cardMethod(async (project, card, params) => {
      const { target, type } = parseGraphRelationParams(params);
      return cardResult(project, await project.store.deleteGraphRelation(card.id, target, type));
    }),

    "taskfold.cards.sources.create": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.addSourceReference(card.id, pickParams(params, ["label", "target", "note"])),
      ),
    ),

    "taskfold.cards.sources.update": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.updateSourceReference(
          card.id,
          pickParams(params, ["sourceReferenceId", "label", "target", "note"]),
        ),
      ),
    ),

    "taskfold.cards.sources.delete": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.deleteSourceReference(card.id, pickParams(params, ["sourceReferenceId"])),
      ),
    ),

    "taskfold.cards.sources.reorder": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.reorderSourceReferences(card.id, pickParams(params, ["sourceReferenceIds"])),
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
      cardResult(project, await project.store.withdrawQuestion(card.id, pickParams(params, ["questionId"]))),
    ),

    "taskfold.cards.proof": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.addProof(card.id, pickParams(params, ["status", "label", "command", "url", "note"])),
      ),
    ),

    "taskfold.cards.proof.delete": cardMethod(async (project, card, params) =>
      cardResult(project, await project.store.deleteProof(card.id, requiredStringParam(params, "proofId"))),
    ),

    "taskfold.cards.artifact": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.addArtifact(card.id, pickParams(params, ["label", "url", "path", "mimeType"])),
      ),
    ),

    "taskfold.cards.artifact.delete": cardMethod(async (project, card, params) =>
      cardResult(
        project,
        await project.store.deleteArtifact(card.id, requiredStringParam(params, "artifactId")),
      ),
    ),
  };

  if (adapter.verifyDelivery) {
    const verifyDelivery = adapter.verifyDelivery;
    handlers["taskfold.projects.delivery.verify"] = async (params) => {
      const project = await adapter.byKey(params.boardId);
      return await verifyDelivery(project);
    };
  }

  return handlers;
}
