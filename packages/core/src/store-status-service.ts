import type { TaskfoldCard, TaskfoldStatusDefinition } from "./contract/index.js";
import { TaskfoldFormatTooNewError } from "./file-store-format.js";
import type { TaskfoldStatusConfigPort } from "./persistence-types.js";
import {
  defaultMigratedStatuses,
  planStatusMigration,
  rewriteForMigration,
  type TaskfoldStatusMigrationReport,
} from "./status-migration.js";
import {
  createStatusRegistry,
  DEFAULT_TASKFOLD_STATUSES,
  isRetiredTaskfoldStatusId,
  resolveStatusRegistry,
  validateStatusDefinitions,
  type TaskfoldStatusRegistry,
} from "./status-registry.js";
import { removeUndefinedCardFields } from "./store-card-helpers.js";
import type { TaskfoldListOptions } from "./store-inputs.js";
import {
  metadataIsEmpty,
  normalizeBoardId,
  removeUndefinedMetadataFields,
} from "./store-normalizers.js";

export type StatusServiceContext = {
  statusConfig: TaskfoldStatusConfigPort | undefined;
  list: (options?: TaskfoldListOptions) => Promise<TaskfoldCard[]>;
  get: (id: string) => Promise<TaskfoldCard | undefined>;
  enqueueMutation: <T>(run: () => Promise<T>) => Promise<T>;
  updateCardStatus: (id: string, targetStatus: string | undefined) => Promise<TaskfoldCard>;
  persistCard: (card: TaskfoldCard, expectedRevision?: number) => Promise<void>;
  recordChange: () => Promise<void>;
  isRevisionConflict?: (error: unknown) => boolean;
};

/** 该项目当前生效的状态注册表；`config.yml` 里的 `statuses` 不合法时抛 {@link TaskfoldStatusConfigError}。 */
export async function statusRegistryFor(
  ctx: StatusServiceContext,
  boardId?: string,
): Promise<TaskfoldStatusRegistry> {
  const configured = await ctx.statusConfig?.read(normalizeBoardId(boardId) ?? "default");
  return resolveStatusRegistry(configured);
}

/** 共用同一份状态配置的卡片：单项目后端是数据目录里的全部卡片，按看板路由的后端是该看板的卡片。 */
export async function cardsSharingStatuses(
  ctx: StatusServiceContext,
  boardId: string,
): Promise<TaskfoldCard[]> {
  return ctx.statusConfig?.scope === "project"
    ? await ctx.list()
    : await ctx.list({ boardId });
}

/**
 * 新项目一开始就有自己的状态集（默认 5 个），不继承"未配置"时的 triage / backlog 两列。
 * 数据目录里已经有状态配置或已有卡片（接管一个现成的仓库）时不动。尽力而为：写不了（例如
 * 数据格式比本版新）就保持"未配置"，项目照常可用。
 */
export async function initializeProjectStatuses(
  ctx: StatusServiceContext,
  boardId: string,
): Promise<void> {
  if (!ctx.statusConfig || (await ctx.statusConfig.read(boardId))) {
    return;
  }
  if ((await cardsSharingStatuses(ctx, boardId)).length > 0) {
    return;
  }
  try {
    await ctx.statusConfig.write(boardId, DEFAULT_TASKFOLD_STATUSES);
  } catch (error) {
    if (!(error instanceof TaskfoldFormatTooNewError)) {
      throw error;
    }
  }
}

/** 项目是否有自己配置过的状态集（`config.yml` 里有 `statuses`）；没有就在用"未配置"默认集。 */
export async function hasStatusConfig(
  ctx: StatusServiceContext,
  boardId?: string,
): Promise<boolean> {
  return Boolean(await ctx.statusConfig?.read(normalizeBoardId(boardId) ?? "default"));
}

/**
 * 该项目的状态定义，按看板列顺序（界面的列与下拉）。项目还没有自己的状态集时，只列默认 5 个加上
 * 实际有卡在用的 triage / backlog——与迁移之后得到的一致，不会凭空多出两列空的旧状态；接受什么
 * 输入仍由 {@link statusRegistryFor} 决定（那里不看卡片，旧值照常能用）。
 */
export async function listStatuses(
  ctx: StatusServiceContext,
  boardId?: string,
): Promise<TaskfoldStatusDefinition[]> {
  const registry = await statusRegistryFor(ctx, boardId);
  if (!ctx.statusConfig || (await hasStatusConfig(ctx, boardId))) {
    return [...registry.list];
  }
  const usage: Record<string, number> = {};
  for (const card of await cardsSharingStatuses(ctx, normalizeBoardId(boardId) ?? "default")) {
    usage[card.status] = (usage[card.status] ?? 0) + 1;
  }
  return defaultMigratedStatuses(usage);
}

/**
 * 整体保存该项目的状态定义。还有卡片在用、却不在新列表里的状态时拒绝（先把卡移走），这样
 * 不会留下"状态不存在"的孤儿卡。需要项目已有可写的 `.taskfold/`（格式版本比本版新时拒绝）。
 */
export async function saveStatuses(
  ctx: StatusServiceContext,
  boardId: string | undefined,
  definitions: readonly TaskfoldStatusDefinition[],
): Promise<TaskfoldStatusDefinition[]> {
  if (!ctx.statusConfig) {
    throw new Error("this store does not support custom statuses.");
  }
  const id = normalizeBoardId(boardId) ?? "default";
  const next = validateStatusDefinitions(definitions);
  return await ctx.enqueueMutation(async () => {
    const nextIds = new Set(next.map((definition) => definition.id));
    const stranded = new Map<string, number>();
    for (const card of await cardsSharingStatuses(ctx, id)) {
      if (!nextIds.has(card.status)) {
        stranded.set(card.status, (stranded.get(card.status) ?? 0) + 1);
      }
    }
    if (stranded.size > 0) {
      const detail = [...stranded].map(([status, count]) => `${status} (${count})`).join(", ");
      throw new Error(`cannot remove statuses that cards still use: ${detail}. Move those cards first.`);
    }
    const saved = await ctx.statusConfig!.write(id, next);
    await ctx.recordChange();
    return saved;
  });
}

/**
 * 删除一个状态：还有卡在用时必须给 `moveCardsTo`，先把这些卡移过去再从列表里删掉。分两步（先移卡、
 * 再保存），第二步失败时卡已经移走、状态还在，重跑即可。移卡是管理员式的重新归类，不检查依赖 /
 * 定时约束（卡的依赖状态不变，只是换列）。
 */
export async function deleteStatus(
  ctx: StatusServiceContext,
  boardId: string | undefined,
  statusId: string,
  options: { moveCardsTo?: string } = {},
): Promise<{ statuses: TaskfoldStatusDefinition[]; moved: number }> {
  const id = normalizeBoardId(boardId) ?? "default";
  const current = await listStatuses(ctx, id);
  if (!current.some((status) => status.id === statusId)) {
    throw new Error(`status not found: ${statusId}`);
  }
  const next = current.filter((status) => status.id !== statusId);
  const target = options.moveCardsTo;
  if (target !== undefined && (target === statusId || !next.some((status) => status.id === target))) {
    throw new Error(`moveCardsTo must be another status of the project: ${target}`);
  }
  const stranded = (await cardsSharingStatuses(ctx, id)).filter((card) => card.status === statusId);
  if (stranded.length > 0 && target === undefined) {
    throw new Error(
      `status "${statusId}" is used by ${stranded.length} card(s); choose the status to move them to.`,
    );
  }
  validateStatusDefinitions(next);
  for (const card of stranded) {
    await ctx.enqueueMutation(async () => await ctx.updateCardStatus(card.id, target));
  }
  return { statuses: await saveStatuses(ctx, id, next), moved: stranded.length };
}

/**
 * 状态模型迁移（需求/22-状态模型 第 3 步）：把项目的状态集写进 `.taskfold/config.yml`（升到格式版本 4），
 * 并把磁盘上已退役的 ready / scheduled / blocked 换成新表示。幂等：迁移过的项目再跑是空操作；
 * 中途中断（崩溃、有卡输给并发写入）重跑即可补完。`dryRun` 只返回计划，什么都不写。
 *
 * 顺序：备份 → 写状态集（同时把旧版 core 挡进只读）→ 逐卡重写（保持更新时间、不记历史事件）。
 * 先升格式再改卡，是为了不让旧版 core 在卡片已经半转换时还能写。
 */
export async function migrateStatusModel(
  ctx: StatusServiceContext,
  boardId: string | undefined,
  options: { dryRun?: boolean; now?: number } = {},
): Promise<TaskfoldStatusMigrationReport> {
  if (!ctx.statusConfig) {
    throw new Error("this store does not support custom statuses.");
  }
  const id = normalizeBoardId(boardId) ?? "default";
  const dryRun = options.dryRun === true;
  return await ctx.enqueueMutation(async () => {
    const configured = await ctx.statusConfig!.read(id);
    const cards = await cardsSharingStatuses(ctx, id);
    const plan = planStatusMigration(cards, configured);
    if (plan.orphans.length > 0) {
      throw new Error(
        `cannot migrate: cards use statuses that are not in the project's status list: ${plan.orphans.join(", ")}. ` +
          "Add them to the project's statuses or move those cards first.",
      );
    }
    const report: TaskfoldStatusMigrationReport = {
      boardId: id,
      dryRun,
      changed: false,
      statuses: plan.statuses,
      wroteStatuses: false,
      total: cards.length,
      usage: plan.usage,
      rewrites: plan.rewrites,
      conflicts: [],
    };
    if (dryRun || (!plan.writeStatuses && plan.rewrites.length === 0)) {
      return report;
    }
    const label = new Date(options.now ?? Date.now()).toISOString().replace(/[:.]/g, "-");
    const backupDir = await ctx.statusConfig!.backup?.(id, label);
    if (plan.writeStatuses) {
      await ctx.statusConfig!.write(id, plan.statuses);
    }
    const registry = createStatusRegistry(plan.statuses);
    for (const rewrite of plan.rewrites) {
      const card = await ctx.get(rewrite.cardId);
      if (!card || !isRetiredTaskfoldStatusId(card.status) || registry.has(card.status)) {
        continue;
      }
      const target = rewriteForMigration(card, registry);
      const metadata = removeUndefinedMetadataFields({ ...card.metadata, ...target.flags });
      const next = removeUndefinedCardFields({
        ...card,
        status: target.status,
        ...(metadataIsEmpty(metadata) ? { metadata: undefined } : { metadata }),
      });
      try {
        await ctx.persistCard(next, card.revision);
      } catch (error) {
        const isConflict =
          ctx.isRevisionConflict?.(error) ??
          (error instanceof Error && error.name === "TaskfoldRevisionConflictError");
        if (isConflict) {
          report.conflicts.push(card.id);
          continue;
        }
        throw error;
      }
    }
    return {
      ...report,
      changed: true,
      wroteStatuses: plan.writeStatuses,
      ...(backupDir ? { backupDir } : {}),
    };
  });
}
