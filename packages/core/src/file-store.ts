// Taskfold plugin module: the file-backed storage skeleton for 需求/16-文件存储改造.md
// 第 1 期. `createTaskfoldFileStores()` is the drop-in, same-shape replacement for
// sqlite-store.ts's `createTaskfoldSqliteStores()` -- see store.ts's
// `TaskfoldStore.fromSqliteStores`, the single wiring point both backends plug into.
//
// Scope note for whoever wires this into production (needs to touch store.ts /
// store-projects.ts / gateway.ts, all out of bounds for this change): this factory takes
// an already-resolved `dataDir` (one project's `.taskfold/` root) and, for OpenClaw only,
// `pluginDir`. It
// does not itself pick which project's directory to use for a given board/card -- that
// per-project routing, plus swapping `resolveTaskfoldDataDir`'s workspace-based
// resolution (file-store-paths.ts) into wherever a project's `defaultWorkspace` is read
// today, belongs to the later "切生产路径" milestone (需求/16 第八节 第 3 期), not to this
// storage skeleton.
import fs from "node:fs";
import path from "node:path";
import type {
  PersistedTaskfoldBoard,
  PersistedTaskfoldCard,
  PersistedTaskfoldMilestone,
  PersistedTaskfoldNotificationSubscription,
  TaskfoldCompareAndSwapFailure,
  TaskfoldKeyedStore,
} from "./persistence-types.js";
import {
  ensureTaskfoldDataDirectories,
  ensureTaskfoldPluginDirectories,
  resolveTaskfoldFileStoreLayout,
  type TaskfoldFileStoreLayout,
} from "./file-store-paths.js";
import { resolveTaskfoldMainCheckoutPath } from "./file-store-path-resolver.js";
import {
  assertTaskfoldFormatWritable,
  ensureTaskfoldFormatVersion,
  isTaskfoldFormatWritable,
  TASKFOLD_STATUS_MODEL_FORMAT_VERSION,
  taskfoldFormatVersionAtLeast,
  upgradeTaskfoldFormatVersion,
} from "./file-store-format.js";
import { withTaskfoldGlobalLock } from "./file-store-locks.js";
import {
  createTaskfoldFileChangeSource,
  ensureFileChangeEpoch,
  reserveFileChangeRevisions,
} from "./file-store-change-cursor.js";
import { createTaskfoldExternalChangeReconciler } from "./file-store-reconcile.js";
import {
  createMarkdownCardCodec,
  createMarkdownMilestoneCodec,
  type TaskfoldCardCodec,
  type TaskfoldMilestoneCodec,
} from "./file-store-codec.js";
import { createTaskfoldFileCardStore } from "./file-store-cards.js";
import { withProjectPaths } from "./file-store-project-paths.js";
import { unsupportedTaskfoldCompareAndSwap } from "./file-store-cas.js";
import { createTaskfoldFileMilestoneStore } from "./file-store-milestones.js";
import { createTaskfoldFileDocumentStore } from "./file-store-documents.js";
import { createTaskfoldFileSubscriptionStore } from "./file-store-subscriptions.js";
import { createTaskfoldFileAttachmentStore } from "./file-store-attachments.js";
import { createTaskfoldFileBoardStore } from "./file-store-boards.js";
import { createTaskfoldFileCardImageStore } from "./file-store-card-images.js";
import { upgradeFormatForQuestionWrites } from "./file-store-questions-format.js";
import { createTaskfoldScratchStore } from "./scratch-store.js";
import { isScratchVirtualMilestoneId } from "./scratch-paths.js";

export type { TaskfoldCardCodec, TaskfoldMilestoneCodec } from "./file-store-codec.js";
export {
  resolveTaskfoldDataDir,
  resolveTaskfoldFileStoreLayout,
  resolveTaskfoldPluginDir,
} from "./file-store-paths.js";
export { allocateNextTaskfoldCardId } from "./file-store-card-id.js";

export { resolveTaskfoldMainCheckoutPath } from "./file-store-path-resolver.js";
export {
  TaskfoldFormatTooNewError,
  TASKFOLD_BASE_FORMAT_VERSION,
  TASKFOLD_FORMAT_VERSION,
  TASKFOLD_QUESTIONS_FORMAT_VERSION,
  TASKFOLD_STATUS_MODEL_FORMAT_VERSION,
} from "./file-store-format.js";

export type TaskfoldFileStoresOptions = {
  /** One project's `.taskfold/` root, e.g. `resolveTaskfoldDataDir(board.defaultWorkspace)`.
   * 可以是某个 git worktree 里的路径：工厂会经 PathResolver 改到主 checkout 的同一位置
   * （需求/18 §3.6，file-store-path-resolver.ts），worktree 里那份副本不读不写。 */
  dataDir: string;
  /** 宿主的插件级目录，e.g. `resolveTaskfoldPluginDir(stateDir)`，只放项目注册表与通知订阅。
   * 由调用方注入，core 不再自行解析宿主的 state 目录。
   * 可选：只有 OpenClaw 有项目注册表与通知订阅（需求/18 §3.8）。CLI、VS Code 等不传，此时
   * `boards`/`subscriptions` 是本进程内存里的空 store（见 {@link createProcessLocalStore}），
   * `.taskfold/` 之外一个文件都不碰。 */
  pluginDir?: string;
  /**
   * Defaults to the real Markdown+frontmatter codec (file-store-codec.ts's
   * `createMarkdownCardCodec`). Override only for a test that deliberately wants a
   * different (e.g. the lightweight JSON placeholder) codec.
   */
  cardCodec?: TaskfoldCardCodec;
  /** Same default as `cardCodec`, see `createMarkdownMilestoneCodec`. */
  milestoneCodec?: TaskfoldMilestoneCodec;
  /** 当前工作区根目录（含 worktree 场景，优先从这里解析 `.scratch/`）。 */
  workspacePath?: string;
  /** true 时（`.scratch/`-only 仓库只读打开）不在打开阶段立即建 `.taskfold/`，等到首次真实写盘再按需创建。 */
  lazyInit?: boolean;
};

/** Mirrors sqlite-store.ts's (unexported) `TaskfoldSqliteStores` return shape exactly,
 * so `ReturnType<typeof createTaskfoldFileStores>` is interchangeable with
 * `ReturnType<typeof createTaskfoldSqliteStores>` at every call site that matters --
 * chiefly store.ts's `TaskfoldStore.fromSqliteStores`. */
const LEGACY_NINE_STATUSES = new Set([
  "triage",
  "backlog",
  "todo",
  "scheduled",
  "ready",
  "running",
  "review",
  "blocked",
  "done",
]);

function needsStatusModelFormat(value: PersistedTaskfoldCard): boolean {
  const card = value?.card;
  return Boolean(
    card && (!LEGACY_NINE_STATUSES.has(card.status) || card.metadata?.blocked || card.metadata?.dispatchReady),
  );
}

function upgradeFormatForStatusModelWrites(
  options: { configPath: string; locksDir: string },
  store: TaskfoldKeyedStore<PersistedTaskfoldCard>,
): TaskfoldKeyedStore<PersistedTaskfoldCard> {
  const { configPath, locksDir } = options;
  const ensure = async (value: PersistedTaskfoldCard) => {
    if (
      !needsStatusModelFormat(value) ||
      taskfoldFormatVersionAtLeast(configPath, TASKFOLD_STATUS_MODEL_FORMAT_VERSION)
    ) {
      return;
    }
    assertTaskfoldFormatWritable(configPath);
    await withTaskfoldGlobalLock(locksDir, (guard) => {
      upgradeTaskfoldFormatVersion(configPath, guard.assertHeld, TASKFOLD_STATUS_MODEL_FORMAT_VERSION);
    });
  };
  return {
    ...store,
    register: async (key, value) => {
      await ensure(value);
      await store.register(key, value);
    },
    compareAndSwap: async (key, expectedRevision, value, onReject) => {
      await ensure(value);
      return await store.compareAndSwap(key, expectedRevision, value, onReject);
    },
    ...(store.registerIfAbsent
      ? {
          registerIfAbsent: async (key: string, value: PersistedTaskfoldCard) => {
            await ensure(value);
            return await store.registerIfAbsent!(key, value);
          },
        }
      : {}),
  };
}

export function createTaskfoldFileStores(options: TaskfoldFileStoresOptions) {
  const layout: TaskfoldFileStoreLayout = resolveTaskfoldFileStoreLayout({
    dataDir: resolveTaskfoldMainCheckoutPath(options.dataDir),
    ...(options.pluginDir === undefined ? {} : { pluginDir: options.pluginDir }),
  });
  const projectRoot = path.basename(layout.dataDir) === ".taskfold"
    ? path.dirname(layout.dataDir)
    : layout.dataDir;
  // 需求/18 §3.9：格式版本高于本版 core 时只读不写——不初始化 `.taskfold/`，写入一律拒绝。
  // 每次写入前都重读 config.yml，运行期间被别的进程升级了格式也能拦住。
  const canWrite = () => isTaskfoldFormatWritable(layout.configPath);
  const assertWritable = () => assertTaskfoldFormatWritable(layout.configPath);
  const isDataDirPresent = () => fs.existsSync(layout.configPath);
  let initialized = false;
  const ensureInitialized = () => {
    assertWritable();
    if (!initialized || !isDataDirPresent()) {
      ensureTaskfoldDataDirectories(layout);
      ensureTaskfoldFormatVersion(layout.configPath);
      initialized = true;
    }
  };
  const writableAtOpen = canWrite();
  if (writableAtOpen && options.lazyInit !== true) {
    ensureInitialized();
  }
  ensureTaskfoldPluginDirectories(layout);

  const cardCodec = withProjectPaths(options.cardCodec ?? createMarkdownCardCodec(), projectRoot);
  const milestoneCodec = options.milestoneCodec ?? createMarkdownMilestoneCodec();

  // 需求/16 R4：既是"要不要广播一下"的目录级 mtime 信号，也是"外部改动过后重盖
  // revision"的探测器与执行者（file-store-reconcile.ts）。
  const externalChangeReconciler = createTaskfoldExternalChangeReconciler({
    cardsDir: layout.cardsDir,
    runtimeCardsDir: layout.runtimeCardsDir,
    locksDir: layout.locksDir,
    codec: cardCodec,
    canWrite: () => canWrite() && isDataDirPresent(),
  });

  const formatUpgradeOptions = { configPath: layout.configPath, locksDir: layout.locksDir };
  const nativeCardStore = createTaskfoldFileCardStore({
    cardsDir: layout.cardsDir,
    archiveCardsDir: layout.archiveCardsDir,
    attachmentsDir: layout.attachmentsDir,
    codec: cardCodec,
    locksDir: layout.locksDir,
    runtimeCardsDir: layout.runtimeCardsDir,
  });

  // 项目注册表与通知订阅在宿主的插件目录里，不归 `.taskfold/` 的格式版本管。
  const boards =
    layout.projectsJsonPath === undefined
      ? createProcessLocalStore<PersistedTaskfoldBoard>()
      : createTaskfoldFileBoardStore({ projectsJsonPath: layout.projectsJsonPath });

  const resolvePrimaryBoardId = async (): Promise<string> => {
    const boardEntries = await boards.entries();
    if (boardEntries.length > 0) {
      return boardEntries[0]!.key;
    }
    // 仅从 `.taskfold/cards/` TASKFOLD 区块轻量读取 boardId，避免触发 cardCodec.parse 全量解析与缓存抖动。
    const counts = new Map<string, number>();
    let cardFiles: string[];
    try {
      cardFiles = fs
        .readdirSync(layout.cardsDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        .map((entry) => entry.name);
    } catch {
      cardFiles = [];
    }
    for (const fileName of cardFiles) {
      try {
        const raw = fs.readFileSync(path.join(layout.cardsDir, fileName), "utf8");
        const block = /<!-- SECTION:TASKFOLD:BEGIN -->\s*([\s\S]*?)\s*<!-- SECTION:TASKFOLD:END -->/.exec(
          raw,
        );
        if (!block) continue;
        const parsed = JSON.parse(block[1]!) as {
          metadata?: { automation?: { boardId?: string } };
        };
        const id = parsed.metadata?.automation?.boardId;
        if (id) {
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      } catch {
        // ignore unreadable/malformed files
      }
    }
    let primary = "default";
    let maxCount = 0;
    for (const [id, count] of counts) {
      if (count > maxCount) {
        primary = id;
        maxCount = count;
      }
    }
    return primary;
  };

  const scratchStore = createTaskfoldScratchStore({
    dataDir: layout.dataDir,
    projectRoot,
    workspacePath: options.workspacePath,
    scratchMetaDir: layout.scratchMetaDir,
    runtimeScratchDir: layout.runtimeScratchDir,
    locksDir: layout.locksDir,
    configPath: layout.configPath,
    isDataDirPresent,
    ensureInitialized,
    canWrite,
    resolveDefaultBoardId: resolvePrimaryBoardId,
  });

  const dualSourceCards: TaskfoldKeyedStore<PersistedTaskfoldCard> = {
    async register(key, value) {
      if (await scratchStore.hasCard(key)) {
        const current = await scratchStore.lookupCard(key);
        const targetRev = current?.card.revision ?? value.card.revision;
        await scratchStore.compareAndSwapCard(key, targetRev, value);
        return;
      }
      await nativeCardStore.register(key, value);
    },
    async lookup(key) {
      const fromScratch = await scratchStore.lookupCard(key);
      if (fromScratch) return fromScratch;
      return await nativeCardStore.lookup(key);
    },
    async delete(key) {
      if (await scratchStore.hasCard(key)) {
        return false;
      }
      return await nativeCardStore.delete(key);
    },
    async entries() {
      const scratchList = scratchStore.resolveActiveScratchRoot()
        ? await scratchStore.listCards()
        : [];
      const nativeEntries = await nativeCardStore.entries();
      if (scratchList.length === 0) {
        return nativeEntries;
      }
      const seen = new Set(scratchList.map((entry) => entry.key));
      return [
        ...scratchList,
        ...nativeEntries.filter((entry) => !seen.has(entry.key)),
      ];
    },
    async compareAndSwap(key, expectedRevision, value, onReject) {
      if (await scratchStore.hasCard(key)) {
        return await scratchStore.compareAndSwapCard(key, expectedRevision, value, onReject);
      }
      return await nativeCardStore.compareAndSwap(key, expectedRevision, value, onReject);
    },
    registerIfAbsent: async (key, value) => {
      if (await scratchStore.hasCard(key)) {
        return false;
      }
      return await nativeCardStore.registerIfAbsent!(key, value);
    },
  };

  const cards = rejectWritesUnlessFormatWritable(
    assertWritable,
    upgradeFormatForQuestionWrites(
      formatUpgradeOptions,
      upgradeFormatForStatusModelWrites(formatUpgradeOptions, dualSourceCards),
    ),
    ensureInitialized,
  );
  const nativeMilestones = rejectWritesUnlessFormatWritable(
    assertWritable,
    createTaskfoldFileMilestoneStore({
      milestonesDir: layout.milestonesDir,
      configPath: layout.configPath,
      codec: milestoneCodec,
      locksDir: layout.locksDir,
    }),
    ensureInitialized,
  );
  const milestones: TaskfoldKeyedStore<PersistedTaskfoldMilestone> = {
    async register(key, value) {
      if (isScratchVirtualMilestoneId(key)) {
        throw new Error("Virtual .scratch feature milestones are read-only and managed by .scratch/ files.");
      }
      await nativeMilestones.register(key, value);
    },
    async lookup(key) {
      if (isScratchVirtualMilestoneId(key)) {
        return scratchStore.lookupVirtualMilestone(key, await resolvePrimaryBoardId());
      }
      return await nativeMilestones.lookup(key);
    },
    async delete(key) {
      if (isScratchVirtualMilestoneId(key)) {
        throw new Error("Virtual .scratch feature milestones are read-only and managed by .scratch/ files.");
      }
      return await nativeMilestones.delete(key);
    },
    async entries() {
      const [nativeList, boardId] = await Promise.all([
        nativeMilestones.entries(),
        resolvePrimaryBoardId(),
      ]);
      const virtualList = scratchStore.listVirtualMilestones(boardId);
      const seen = new Set(nativeList.map((item) => item.key));
      return [
        ...nativeList,
        ...virtualList.filter((item) => !seen.has(item.key)),
      ];
    },
    compareAndSwap: nativeMilestones.compareAndSwap,
  };
  const documents = rejectWritesUnlessFormatWritable(
    assertWritable,
    createTaskfoldFileDocumentStore({ documentsDir: layout.documentsDir, projectRoot }),
    ensureInitialized,
  );
  const subscriptions =
    layout.subscriptionsDir === undefined
      ? createProcessLocalStore<PersistedTaskfoldNotificationSubscription>()
      : createTaskfoldFileSubscriptionStore({ subscriptionsDir: layout.subscriptionsDir });
  const attachments = rejectWritesUnlessFormatWritable(
    assertWritable,
    createTaskfoldFileAttachmentStore({
      attachmentsDir: layout.attachmentsDir,
      cardsDir: layout.cardsDir,
      cardCodec,
    }),
    ensureInitialized,
  );
  // 卡片图片：`attachments/<卡 uuid>/`，自己在写入时检查格式版本并惰性升到 3。
  const cardImages = createTaskfoldFileCardImageStore({
    attachmentsDir: layout.attachmentsDir,
    locksDir: layout.locksDir,
    configPath: layout.configPath,
  });
  const cardImagesWithInit: typeof cardImages = {
    ...cardImages,
    put: async (cardId, extension, bytes) => {
      ensureInitialized();
      return await cardImages.put(cardId, extension, bytes);
    },
  };

  const combinedDataVersion = () =>
    externalChangeReconciler.dataVersion() + scratchStore.dataVersion();

  const changeEpoch = ensureFileChangeEpoch(
    layout.changesLogPath,
    layout.locksDir,
    writableAtOpen && (options.lazyInit !== true || isDataDirPresent()),
  );
  const changeSource = createTaskfoldFileChangeSource({
    changesLogPath: layout.changesLogPath,
    locksDir: layout.locksDir,
    dataVersion: combinedDataVersion,
    canWrite,
    canWriteLog: () => canWrite() && isDataDirPresent(),
  });

  return {
    dataDir: layout.dataDir,
    workspaceRoot: options.workspacePath ? path.resolve(options.workspacePath) : projectRoot,
    isDataDirPresent,
    ensureInitialized,
    scratchRoot: () => scratchStore.resolveActiveScratchRoot()?.scratchRoot,
    cards,
    boards,
    milestones,
    documents,
    subscriptions,
    attachments,
    cardImages: cardImagesWithInit,
    dataVersion: combinedDataVersion,
    changeEpoch,
    reserveChangeRevisions: (count: number) => {
      ensureInitialized();
      return reserveFileChangeRevisions(layout.changesLogPath, count, layout.locksDir);
    },
    changeSource,
    close: () => {},
  };
}

/**
 * 没注入 `pluginDir` 时的项目注册表 / 通知订阅：只活在本进程内存里，起始为空。
 * 这两样只有 OpenClaw 真正需要（需求/18 §3.8）；业务层仍会顺手写它们（新建卡片时
 * `ensureBoardDirect` 给没登记过的 board 补一条骨架记录），写进内存即可——骨架随时能重建，
 * 看板归属本身记在卡片的 `metadata.automation.boardId` 上，不依赖注册表。
 */
function createProcessLocalStore<T>(): TaskfoldKeyedStore<T> {
  const values = new Map<string, T>();
  return {
    register: async (key, value) => {
      values.set(key, structuredClone(value));
    },
    lookup: async (key) => {
      const value = values.get(key);
      return value === undefined ? undefined : structuredClone(value);
    },
    delete: async (key) => values.delete(key),
    entries: async () => [...values].map(([key, value]) => ({ key, value: structuredClone(value) })),
    // 没有条件写的调用方；显式拒绝（file-store-cas.ts），绝不静默穿透成无条件写。
    compareAndSwap: unsupportedTaskfoldCompareAndSwap,
  };
}

/** 包一层：每个会改动 `.taskfold/` 的方法先确认格式版本可写（需求/18 §3.9），读方法原样透传。
 * CAS 是所有 store 的必选方法（persistence-types.ts），无条件透传；`registerIfAbsent` 仍是
 * 可选方法，原来有才有，条件展开保留。 */
function rejectWritesUnlessFormatWritable<T>(
  assertWritable: () => void,
  store: TaskfoldKeyedStore<T>,
  beforeWrite?: () => void,
): TaskfoldKeyedStore<T> {
  return {
    register: async (key, value) => {
      assertWritable();
      beforeWrite?.();
      await store.register(key, value);
    },
    lookup: async (key) => await store.lookup(key),
    delete: async (key) => {
      assertWritable();
      beforeWrite?.();
      return await store.delete(key);
    },
    entries: async () => await store.entries(),
    compareAndSwap: async (
      key: string,
      expectedRevision: number,
      value: T,
      onReject?: (reason: TaskfoldCompareAndSwapFailure) => void,
    ) => {
      assertWritable();
      beforeWrite?.();
      return await store.compareAndSwap(key, expectedRevision, value, onReject);
    },
    ...(store.registerIfAbsent
      ? {
          registerIfAbsent: async (key: string, value: T) => {
            assertWritable();
            beforeWrite?.();
            return await store.registerIfAbsent!(key, value);
          },
        }
      : {}),
  };
}
