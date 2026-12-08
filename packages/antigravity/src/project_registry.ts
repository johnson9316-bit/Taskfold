import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { boardsInUse, defaultBoardFor, readCardDisplayIds, resolveCard } from "@taskfold/cli/cards.js";
import { TaskfoldCliError } from "@taskfold/cli/errors.js";
import { findTaskfoldDataDir, initTaskfoldProject, resolveTaskfoldWorkspaceDirs } from "@taskfold/cli/project.js";
import { resolveTaskfoldScratchRoot } from "@taskfold/core/scratch-paths.js";
import { defaultTaskfoldBoardView, normalizeBoardView } from "@taskfold/core/board-view.js";
import { redactClaimToken } from "@taskfold/core/card-redaction.js";
import type {
  TaskfoldBoardMetadata,
  TaskfoldBoardSummary,
  TaskfoldBoardViewSettings,
  TaskfoldCard,
  TaskfoldMilestone,
  TaskfoldProjectDocument,
  TaskfoldProjectView,
  TaskfoldWorkspace,
} from "@taskfold/core/contract/index.js";
import {
  createTaskfoldFileStores,
  resolveTaskfoldFileStoreLayout,
  resolveTaskfoldMainCheckoutPath,
} from "@taskfold/core/file-store.js";
import { readBufferIfExists, readFileIfExists, writeFileAtomic } from "@taskfold/core/file-store-atomic.js";
import {
  withTaskfoldFileLock,
  withTaskfoldFileLockSync,
  type TaskfoldLockGuard,
} from "@taskfold/core/file-store-locks.js";
import { copyTaskfoldCardImageDir } from "@taskfold/core/file-store-card-images.js";
import { assertTaskfoldFormatWritable } from "@taskfold/core/file-store-format.js";
import {
  cardBoardId,
  cardRequirementChildIds,
  cardRequirementId,
  isRequirementCard,
} from "@taskfold/core/store-card-helpers.js";
import { nextTaskfoldCardRevision, POSITION_STEP } from "@taskfold/core/store-constants.js";
import { TaskfoldDispatchStore } from "@taskfold/core/store-dispatch.js";
import {
  deriveUniqueTaskfoldBoardId,
  normalizeBoardIdRequired,
  normalizeBoardMetadata,
  normalizeOptionalString,
  normalizePosition,
  normalizeTitle,
} from "@taskfold/core/store-normalizers.js";
import type {
  AntigravityCardSessionsFile,
  AntigravityChangeCursor,
  AntigravityProjectMetadata,
  AntigravityRegistryFile,
  AntigravityRegistryProjectEntry,
  AntigravityUiLocale,
  AntigravityUiPrefs,
  AppChangesResponse,
  OpenBoardProjectSummary,
  TaskfoldCardSessionRecord,
} from "./types.js";

type FileStores = ReturnType<typeof createTaskfoldFileStores>;

type ProjectRoot = {
  dataDir: string;
  cardsDir: string;
  attachmentsDir: string;
  stores: FileStores;
  store: TaskfoldDispatchStore;
  unsubscribeChanges: () => void;
};

export type AntigravityProject = AntigravityRegistryProjectEntry & {
  cardsDir: string;
  attachmentsDir: string;
  store: TaskfoldDispatchStore;
  stores: FileStores;
};

export class AntigravityNotFoundError extends Error {
  constructor(
    readonly kind: "project" | "card" | "milestone" | "document",
    readonly id: string,
  ) {
    super(`${kind} not found: ${id}`);
    this.name = "AntigravityNotFoundError";
  }
}

export class AntigravityUnsupportedMethodError extends Error {
  constructor(readonly method: string) {
    super(`unsupported method: ${method}`);
    this.name = "AntigravityUnsupportedMethodError";
  }
}

function uniqueProjectKey(usedKeys: Set<string>, baseName: string): string {
  const candidate = deriveUniqueTaskfoldBoardId({ name: baseName, usedIds: usedKeys });
  usedKeys.add(candidate);
  return candidate;
}

function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function hasBackingEntry(entry: {
  dataDir: string;
  workspacePath?: string;
  standalone?: boolean;
}): boolean {
  if (isDirectory(entry.dataDir)) {
    return true;
  }
  if (entry.standalone) {
    return false;
  }
  const mainRoot = path.dirname(entry.dataDir);
  return Boolean(
    resolveTaskfoldScratchRoot({
      workspacePath: entry.workspacePath ?? mainRoot,
      mainCheckoutRoot: mainRoot,
    }),
  );
}

function safeRealpath(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    const parent = path.dirname(target);
    if (parent !== target) {
      try {
        return path.join(fs.realpathSync(parent), path.basename(target));
      } catch {
        // fall through
      }
    }
    return path.resolve(target);
  }
}

function safeNormalizeBoardView(value: unknown): TaskfoldBoardViewSettings {
  try {
    return normalizeBoardView(value);
  } catch {
    return defaultTaskfoldBoardView();
  }
}

const OPTIONAL_BOARD_METADATA_KEYS = [
  "description",
  "icon",
  "color",
  "version",
  "currentObjective",
  "coreValue",
  "sourceOfTruth",
  "repositoryUrl",
  "planningPath",
  "homepageUrl",
  "orchestration",
] as const;

function stripOptionalBoardMetadata<T extends Partial<TaskfoldBoardMetadata>>(board: T): T {
  const copy = { ...board };
  for (const key of OPTIONAL_BOARD_METADATA_KEYS) {
    delete copy[key];
  }
  return copy;
}

function extractProjectMetadata(board: TaskfoldBoardMetadata): AntigravityProjectMetadata {
  const metadata: AntigravityProjectMetadata = {
    ...(board.description ? { description: board.description } : {}),
    ...(board.icon ? { icon: board.icon } : {}),
    ...(board.color ? { color: board.color } : {}),
    ...(board.version ? { version: board.version } : {}),
    ...(board.currentObjective ? { currentObjective: board.currentObjective } : {}),
    ...(board.coreValue ? { coreValue: board.coreValue } : {}),
    ...(board.sourceOfTruth ? { sourceOfTruth: board.sourceOfTruth } : {}),
    ...(board.repositoryUrl ? { repositoryUrl: board.repositoryUrl } : {}),
    ...(board.planningPath ? { planningPath: board.planningPath } : {}),
    ...(board.homepageUrl ? { homepageUrl: board.homepageUrl } : {}),
    ...(board.orchestration ? { orchestration: board.orchestration } : {}),
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
  };
  return metadata;
}

function normalizeUiPrefs(raw: unknown): AntigravityUiPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  const locale: AntigravityUiLocale | undefined =
    record.locale === "en" || record.locale === "zh-CN" ? record.locale : undefined;
  const lastProjectKey =
    typeof record.lastProjectKey === "string" && record.lastProjectKey.trim()
      ? record.lastProjectKey.trim()
      : undefined;
  return {
    ...(locale ? { locale } : {}),
    ...(lastProjectKey ? { lastProjectKey } : {}),
  };
}

function normalizeWorkspaceInput(value: unknown): TaskfoldWorkspace | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (record.kind !== "dir" && record.kind !== "worktree") {
    return undefined;
  }
  const rawPath = typeof record.path === "string" ? record.path.trim() : "";
  if (!rawPath) {
    return undefined;
  }
  return { kind: record.kind, path: rawPath };
}

export function presentCard(
  project: Pick<AntigravityRegistryProjectEntry, "key">,
  card: TaskfoldCard,
): TaskfoldCard {
  const redacted = redactClaimToken(card);
  return {
    ...redacted,
    metadata: {
      ...redacted.metadata,
      automation: {
        ...redacted.metadata?.automation,
        boardId: project.key,
      },
    },
  } as TaskfoldCard;
}

export function presentMilestone(
  project: Pick<AntigravityRegistryProjectEntry, "key">,
  milestone: TaskfoldMilestone,
): TaskfoldMilestone {
  return { ...milestone, boardId: project.key };
}

export function presentDocument(
  project: Pick<AntigravityRegistryProjectEntry, "key">,
  document: TaskfoldProjectDocument,
): TaskfoldProjectDocument {
  return { ...document, boardId: project.key };
}

export function presentBoard<T extends TaskfoldBoardMetadata | TaskfoldBoardSummary>(
  project: AntigravityRegistryProjectEntry,
  board: T,
): T {
  const storedView = project.boardView ?? board.boardView;
  const defaultWorkspace: TaskfoldWorkspace | undefined = project.standalone
    ? undefined
    : project.workspacePath
      ? { kind: "dir", path: project.workspacePath }
      : board.defaultWorkspace;
  const baseBoard = project.metadata ? stripOptionalBoardMetadata(board) : board;
  const description =
    (project.metadata ? project.metadata.description : board.description) ?? project.workspacePath;
  const next: T = {
    ...baseBoard,
    ...project.metadata,
    id: project.key,
    name: project.name,
    ...(description ? { description } : {}),
    ...(project.position !== undefined ? { position: project.position } : {}),
    ...(storedView ? { boardView: safeNormalizeBoardView(storedView) } : {}),
  };
  if (project.archivedAt !== undefined) {
    next.archivedAt = project.archivedAt;
  } else {
    delete next.archivedAt;
  }
  if (project.standalone) {
    delete next.defaultWorkspace;
  } else if (defaultWorkspace) {
    next.defaultWorkspace = defaultWorkspace;
  }
  return next;
}

export class AntigravityProjectRegistry {
  readonly pluginDataDir: string;
  private readonly registryFilePath: string;
  private readonly cardSessionsFilePath: string;
  private readonly standaloneRootDir: string;
  private readonly roots = new Map<string, ProjectRoot>();
  private readonly changeEpoch = randomUUID();
  private changeRevision = 1;

  constructor(options: { dataDir: string }) {
    this.pluginDataDir = path.resolve(options.dataDir);
    this.registryFilePath = path.join(this.pluginDataDir, "registry.json");
    this.cardSessionsFilePath = path.join(this.pluginDataDir, "card-sessions.json");
    this.standaloneRootDir = path.join(this.pluginDataDir, "standalone");
  }

  bumpChangeRevision(): AntigravityChangeCursor {
    this.changeRevision += 1;
    return this.currentChangeCursor();
  }

  currentChangeCursor(): AntigravityChangeCursor {
    return { epoch: this.changeEpoch, revision: this.changeRevision };
  }

  private readRegistry(): AntigravityRegistryFile {
    const content = readFileIfExists(this.registryFilePath);
    if (content === undefined) {
      return { version: 1, projects: [], uiPrefs: {} };
    }
    const parsed = JSON.parse(content) as Partial<AntigravityRegistryFile>;
    const projects: AntigravityRegistryProjectEntry[] = [];
    if (Array.isArray(parsed.projects)) {
      for (const raw of parsed.projects) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        if (
          typeof raw.key !== "string" ||
          !raw.key.trim() ||
          typeof raw.name !== "string" ||
          !raw.name.trim() ||
          typeof raw.boardId !== "string" ||
          !raw.boardId.trim() ||
          typeof raw.dataDir !== "string" ||
          !raw.dataDir.trim()
        ) {
          continue;
        }
        const entry: AntigravityRegistryProjectEntry = {
          key: raw.key.trim(),
          name: raw.name.trim(),
          boardId: raw.boardId.trim(),
          dataDir: path.resolve(raw.dataDir),
          ...(raw.standalone === true ? { standalone: true } : {}),
          ...(raw.standalone !== true && typeof raw.workspacePath === "string" && raw.workspacePath.trim()
            ? { workspacePath: path.resolve(raw.workspacePath) }
            : {}),
          ...(typeof raw.position === "number" && Number.isFinite(raw.position)
            ? { position: raw.position }
            : {}),
          ...(typeof raw.archivedAt === "number" && Number.isFinite(raw.archivedAt)
            ? { archivedAt: raw.archivedAt }
            : {}),
          ...(raw.boardView ? { boardView: safeNormalizeBoardView(raw.boardView) } : {}),
          ...(raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)
            ? { metadata: raw.metadata }
            : {}),
        };
        projects.push(entry);
      }
    }
    return {
      version: 1,
      projects,
      uiPrefs: normalizeUiPrefs(parsed.uiPrefs),
    };
  }

  private writeRegistry(registry: AntigravityRegistryFile, beforeRename?: () => void): void {
    writeFileAtomic(
      this.registryFilePath,
      `${JSON.stringify(registry, null, 2)}\n`,
      undefined,
      beforeRename,
    );
  }

  private ensureRegistryLockTarget(): string {
    const lockTarget = path.dirname(this.registryFilePath);
    fs.mkdirSync(lockTarget, { recursive: true });
    return lockTarget;
  }

  private runRegistryMutation<T>(
    guard: TaskfoldLockGuard,
    mutate: (registry: AntigravityRegistryFile) => { changed: boolean; result: T },
  ): T {
    const registry = this.readRegistry();
    const { changed, result } = mutate(registry);
    if (changed) {
      this.writeRegistry(registry, guard.assertHeld);
    }
    return result;
  }

  private mutateRegistrySync<T>(
    mutate: (registry: AntigravityRegistryFile) => { changed: boolean; result: T },
  ): T {
    const lockTarget = this.ensureRegistryLockTarget();
    return withTaskfoldFileLockSync(lockTarget, `${this.registryFilePath}.lock`, (guard) =>
      this.runRegistryMutation(guard, mutate),
    );
  }

  private async mutateRegistry<T>(
    mutate: (registry: AntigravityRegistryFile) => { changed: boolean; result: T },
  ): Promise<T> {
    const lockTarget = this.ensureRegistryLockTarget();
    return await withTaskfoldFileLock(lockTarget, `${this.registryFilePath}.lock`, (guard) =>
      this.runRegistryMutation(guard, mutate),
    );
  }

  private mutateCardSessionsSync<T>(mutate: (file: AntigravityCardSessionsFile) => T): T {
    const lockTarget = path.dirname(this.cardSessionsFilePath);
    fs.mkdirSync(lockTarget, { recursive: true });
    return withTaskfoldFileLockSync(
      lockTarget,
      `${this.cardSessionsFilePath}.lock`,
      (guard: TaskfoldLockGuard) => {
        const file = this.readCardSessionsFile();
        const result = mutate(file);
        writeFileAtomic(
          this.cardSessionsFilePath,
          `${JSON.stringify(file, null, 2)}\n`,
          undefined,
          guard.assertHeld,
        );
        return result;
      },
    );
  }

  private nextProjectPosition(
    registry: AntigravityRegistryFile,
    explicitPosition?: number,
  ): number {
    if (explicitPosition !== undefined) {
      return explicitPosition;
    }
    const maxPosition = Math.max(0, ...registry.projects.map((entry) => entry.position ?? 0));
    return maxPosition + POSITION_STEP;
  }

  private readCardSessionsFile(): AntigravityCardSessionsFile {
    const content = readFileIfExists(this.cardSessionsFilePath);
    if (content === undefined) {
      return { version: 1, sessions: {} };
    }
    try {
      const parsed = JSON.parse(content) as Partial<AntigravityCardSessionsFile>;
      if (parsed?.version !== 1 || !parsed.sessions || typeof parsed.sessions !== "object") {
        return { version: 1, sessions: {} };
      }
      return { version: 1, sessions: parsed.sessions };
    } catch {
      return { version: 1, sessions: {} };
    }
  }

  getUiPrefs(): AntigravityUiPrefs {
    return this.readRegistry().uiPrefs;
  }

  setUiPrefs(patch: { locale?: unknown; lastProjectKey?: unknown }): AntigravityUiPrefs {
    let nextLocale: AntigravityUiLocale | undefined;
    if (Object.hasOwn(patch, "locale") && patch.locale !== undefined) {
      if (patch.locale !== "en" && patch.locale !== "zh-CN") {
        throw new Error('locale must be "en" or "zh-CN".');
      }
      nextLocale = patch.locale;
    }

    let clearLastProjectKey = false;
    let nextLastProjectKey: string | undefined;
    if (Object.hasOwn(patch, "lastProjectKey")) {
      if (patch.lastProjectKey === null || patch.lastProjectKey === "") {
        clearLastProjectKey = true;
      } else if (typeof patch.lastProjectKey === "string" && patch.lastProjectKey.trim()) {
        nextLastProjectKey = patch.lastProjectKey.trim();
      } else if (patch.lastProjectKey !== undefined) {
        throw new Error("lastProjectKey must be a string or null.");
      }
    }

    return this.mutateRegistrySync((registry) => {
      const next: AntigravityUiPrefs = { ...registry.uiPrefs };
      if (nextLocale !== undefined) {
        next.locale = nextLocale;
      }
      if (clearLastProjectKey) {
        delete next.lastProjectKey;
      } else if (nextLastProjectKey !== undefined) {
        next.lastProjectKey = nextLastProjectKey;
      }
      registry.uiPrefs = next;
      return { changed: true, result: next };
    });
  }

  listCardSessions(cardId: string): TaskfoldCardSessionRecord[] {
    const file = this.readCardSessionsFile();
    return [...(file.sessions[cardId] ?? [])];
  }

  recordCardSession(
    cardId: string,
    input: { conversationId: string; surface?: string; title?: string; createdAt?: number },
  ): TaskfoldCardSessionRecord[] {
    const conversationId = input.conversationId.trim();
    if (!conversationId) {
      throw new Error("conversationId is required.");
    }
    const surface = input.surface?.trim() || "aux_pane";
    const title = input.title?.trim() || undefined;
    const createdAt =
      typeof input.createdAt === "number" && Number.isFinite(input.createdAt)
        ? Math.trunc(input.createdAt)
        : Date.now();
    return this.mutateCardSessionsSync((file) => {
      const existing = [...(file.sessions[cardId] ?? [])];
      const index = existing.findIndex((item) => item.conversationId === conversationId);
      const record: TaskfoldCardSessionRecord = {
        conversationId,
        createdAt,
        surface,
        ...(title ? { title } : {}),
      };
      if (index >= 0) {
        existing[index] = record;
      } else {
        existing.push(record);
      }
      file.sessions[cardId] = existing;
      return [...existing];
    });
  }

  private async openRoot(
    dataDir: string,
    options: {
      createIfMissing: boolean;
      workspacePath?: string;
      entries?: readonly AntigravityRegistryProjectEntry[];
    },
  ): Promise<ProjectRoot> {
    const canonical = safeRealpath(resolveTaskfoldMainCheckoutPath(path.resolve(dataDir)));
    let root = this.roots.get(canonical);
    const workspacePath = options.workspacePath ?? options.entries?.[0]?.workspacePath;
    if (!root) {
      const mainRoot = path.dirname(canonical);
      const hasScratch = Boolean(
        resolveTaskfoldScratchRoot({
          workspacePath: workspacePath ?? mainRoot,
          mainCheckoutRoot: mainRoot,
        }),
      );
      if (!options.createIfMissing && !isDirectory(canonical) && !hasScratch) {
        throw new Error(`Taskfold data directory does not exist: ${canonical}`);
      }
      const stores = createTaskfoldFileStores({
        dataDir: canonical,
        ...(workspacePath ? { workspacePath } : {}),
        lazyInit: !options.createIfMissing,
      });
      const layout = resolveTaskfoldFileStoreLayout({ dataDir: canonical });
      const store = new TaskfoldDispatchStore(stores.cards, stores);
      const unsubscribeChanges = store.subscribeChanges(() => {
        this.bumpChangeRevision();
      });
      root = {
        dataDir: canonical,
        cardsDir: layout.cardsDir,
        attachmentsDir: layout.attachmentsDir,
        stores,
        store,
        unsubscribeChanges,
      };
      this.roots.set(canonical, root);
    }
    const entries =
      options.entries ??
      this.readRegistry().projects.filter((entry) => safeRealpath(entry.dataDir) === canonical);
    await this.hydrateRootBoards(root, entries);
    return root;
  }

  /** 将注册表中的项目元信息与 workspacePath 同步到进程内 boardStore，确保资料库自动发现生效。 */
  private async hydrateRootBoards(
    root: ProjectRoot,
    entries: readonly AntigravityRegistryProjectEntry[],
  ): Promise<void> {
    for (const entry of entries) {
      const existing = await root.stores.boards.lookup(entry.boardId);
      const now = Date.now();
      const workspacePath = entry.standalone
        ? undefined
        : entry.workspacePath ?? path.dirname(entry.dataDir);
      const defaultWorkspace: TaskfoldWorkspace | undefined =
        !entry.standalone && workspacePath ? { kind: "dir", path: workspacePath } : undefined;
      const baseBoard: Partial<TaskfoldBoardMetadata> =
        existing?.version === 1
          ? entry.metadata
            ? stripOptionalBoardMetadata(existing.board)
            : existing.board
          : {};
      const board: TaskfoldBoardMetadata = {
        ...baseBoard,
        ...entry.metadata,
        id: entry.boardId,
        name: entry.name,
        ...(entry.position !== undefined ? { position: entry.position } : {}),
        ...(entry.archivedAt !== undefined ? { archivedAt: entry.archivedAt } : {}),
        ...(entry.boardView ? { boardView: safeNormalizeBoardView(entry.boardView) } : {}),
        ...(defaultWorkspace ? { defaultWorkspace } : {}),
        createdAt: entry.metadata?.createdAt ?? existing?.board?.createdAt ?? now,
        updatedAt: entry.metadata?.updatedAt ?? existing?.board?.updatedAt ?? now,
      };
      if (entry.standalone) {
        delete board.defaultWorkspace;
      }
      if (entry.archivedAt === undefined) {
        delete board.archivedAt;
      }
      await root.stores.boards.register(entry.boardId, { version: 1, board });
    }
  }

  private async toProject(
    entry: AntigravityRegistryProjectEntry,
    entriesInRoot?: readonly AntigravityRegistryProjectEntry[],
  ): Promise<AntigravityProject> {
    const root = await this.openRoot(entry.dataDir, {
      createIfMissing: false,
      entries: entriesInRoot ?? [entry],
    });
    return {
      ...entry,
      cardsDir: root.cardsDir,
      attachmentsDir: root.attachmentsDir,
      store: root.store,
      stores: root.stores,
    };
  }

  async listEntries(): Promise<AntigravityRegistryProjectEntry[]> {
    return this.readRegistry().projects.toSorted(
      (left, right) =>
        (left.position ?? Number.MAX_SAFE_INTEGER) - (right.position ?? Number.MAX_SAFE_INTEGER) ||
        left.key.localeCompare(right.key),
    );
  }

  async listProjects(): Promise<AntigravityProject[]> {
    const entries = await this.listEntries();
    const result: AntigravityProject[] = [];
    for (const entry of entries) {
      if (hasBackingEntry(entry)) {
        result.push(await this.toProject(entry, entries.filter((candidate) => candidate.dataDir === entry.dataDir)));
      }
    }
    return result;
  }

  async listBoardSummaries(options: { includeArchived?: boolean } = {}): Promise<TaskfoldBoardSummary[]> {
    const entries = await this.listEntries();
    const includeArchived = options.includeArchived === true;
    const filtered = entries.filter((entry) => includeArchived || entry.archivedAt === undefined);
    const boardsCache = new Map<string, TaskfoldBoardSummary[]>();
    const summaries: TaskfoldBoardSummary[] = [];

    for (const entry of filtered) {
      const canonical = safeRealpath(entry.dataDir);
      let boards = boardsCache.get(canonical);
      if (!boards) {
        if (hasBackingEntry(entry)) {
          const root = await this.openRoot(canonical, {
            createIfMissing: false,
            workspacePath: entry.workspacePath,
            entries: entries.filter((candidate) => safeRealpath(candidate.dataDir) === canonical),
          });
          boards = (await root.store.listBoards()).boards;
        } else {
          boards = [];
        }
        boardsCache.set(canonical, boards);
      }
      const rawSummary = boards.find((board) => board.id === entry.boardId) ?? {
        id: entry.boardId,
        total: 0,
        active: 0,
        archived: 0,
        byStatus: {},
      };
      summaries.push(presentBoard(entry, rawSummary));
    }
    return summaries;
  }

  async listOpenBoardSummaries(): Promise<OpenBoardProjectSummary[]> {
    const summaries = await this.listBoardSummaries({ includeArchived: false });
    const entriesByKey = new Map((await this.listEntries()).map((entry) => [entry.key, entry]));
    return summaries.map((summary) => {
      const entry = entriesByKey.get(summary.id);
      return {
        key: summary.id,
        name: summary.name ?? summary.id,
        boardId: entry?.boardId ?? "default",
        ...(!entry?.standalone && entry?.workspacePath ? { workspacePath: entry.workspacePath } : {}),
        total: summary.total,
        active: summary.active,
      };
    });
  }

  async byKey(key: unknown): Promise<AntigravityProject> {
    if (typeof key !== "string" || !key.trim()) {
      throw new AntigravityNotFoundError("project", String(key));
    }
    const trimmed = key.trim();
    const entries = await this.listEntries();
    const entry = entries.find((candidate) => candidate.key === trimmed);
    if (!entry) {
      throw new AntigravityNotFoundError("project", trimmed);
    }
    return await this.toProject(
      entry,
      entries.filter((candidate) => safeRealpath(candidate.dataDir) === safeRealpath(entry.dataDir)),
    );
  }

  async byCardId(id: unknown): Promise<{ project: AntigravityProject; card: TaskfoldCard }> {
    if (typeof id !== "string" || !id.trim()) {
      throw new Error("id is required.");
    }
    const cardId = id.trim();
    const projects = await this.listProjects();
    const lookups = await Promise.all(
      projects.map(async (project) => ({
        project,
        card: await project.store.get(cardId),
      })),
    );
    const match = lookups.find(
      (entry): entry is { project: AntigravityProject; card: TaskfoldCard } =>
        Boolean(entry.card && cardBoardId(entry.card) === entry.project.boardId),
    );
    if (match) {
      return match;
    }
    throw new AntigravityNotFoundError("card", cardId);
  }

  async byMilestoneId(id: unknown): Promise<AntigravityProject> {
    if (typeof id !== "string" || !id.trim()) {
      throw new Error("id is required.");
    }
    const milestoneId = id.trim();
    for (const project of await this.listProjects()) {
      const { milestones } = await project.store.listMilestones(project.boardId);
      if (milestones.some((milestone) => milestone.id === milestoneId)) {
        return project;
      }
    }
    throw new AntigravityNotFoundError("milestone", milestoneId);
  }

  async byDocumentId(id: unknown): Promise<{ project: AntigravityProject; document: TaskfoldProjectDocument }> {
    if (typeof id !== "string" || !id.trim()) {
      throw new Error("id is required.");
    }
    const documentId = id.trim();
    for (const project of await this.listProjects()) {
      try {
        const document = await project.store.getProjectDocument(documentId);
        if (document.boardId === project.boardId) {
          return { project, document };
        }
      } catch (error) {
        if (!(error instanceof Error) || error.message !== `project document not found: ${documentId}`) {
          throw error;
        }
      }
    }
    throw new AntigravityNotFoundError("document", documentId);
  }

  /**
   * 登记已存在 `.taskfold/` 的仓库目录；若目录及其上级主 checkout 不存在 `.taskfold/`，
   * 绝不静默初始化，直接返回空数组。
   */
  async registerWorkspaceIfInitialized(workspacePath: string): Promise<AntigravityProject[]> {
    const resolved = resolveTaskfoldWorkspaceDirs(workspacePath);
    if (!resolved) {
      return [];
    }
    const canonicalDataDir = safeRealpath(resolved.dataDir);
    const canonicalWorkspace = safeRealpath(resolved.workspacePath);
    const root = await this.openRoot(canonicalDataDir, {
      createIfMissing: false,
      workspacePath: canonicalWorkspace,
    });
    const cards = await root.store.list();
    const boards = boardsInUse(cards);
    const defaultBoardId = defaultBoardFor(cards) ?? "default";
    const folderName = path.basename(canonicalWorkspace) || "project";

    const { changed, matchingEntries } = await this.mutateRegistry((registry) => {
      const existingForDir = registry.projects.filter(
        (entry) => safeRealpath(entry.dataDir) === canonicalDataDir,
      );

      const usedKeys = new Set(registry.projects.map((entry) => entry.key));
      let maxPosition = Math.max(0, ...registry.projects.map((entry) => entry.position ?? 0));
      let changed = false;

      const targetBoards =
        existingForDir.length > 0
          ? boards.filter((boardId) => !existingForDir.some((entry) => entry.boardId === boardId))
          : boards.length <= 1
            ? [defaultBoardId]
            : boards;

      for (const entry of existingForDir) {
        if (!entry.standalone && entry.workspacePath !== canonicalWorkspace) {
          entry.workspacePath = canonicalWorkspace;
          changed = true;
        }
      }

      const multiBoard =
        existingForDir.length + targetBoards.length > 1 || boards.length > 1;
      for (const boardId of targetBoards) {
        maxPosition += POSITION_STEP;
        const name = multiBoard ? `${folderName} · ${boardId}` : folderName;
        const key = uniqueProjectKey(usedKeys, multiBoard ? `${folderName}.${boardId}` : folderName);
        registry.projects.push({
          key,
          name,
          boardId,
          dataDir: canonicalDataDir,
          workspacePath: canonicalWorkspace,
          position: maxPosition,
        });
        changed = true;
      }

      const matchingEntries = registry.projects
        .filter((entry) => safeRealpath(entry.dataDir) === canonicalDataDir)
        .map((entry) => ({ ...entry }));
      return {
        changed,
        result: { changed, matchingEntries },
      };
    });

    if (changed) {
      await this.hydrateRootBoards(root, matchingEntries);
      this.bumpChangeRevision();
    }
    return await Promise.all(matchingEntries.map((entry) => this.toProject(entry, matchingEntries)));
  }

  private collectUsedProjectKeys(
    registry: AntigravityRegistryFile,
    options?: { includeStandaloneDirs?: boolean; extra?: Iterable<string> },
  ): Set<string> {
    const used = new Set(registry.projects.map((entry) => entry.key));
    if (options?.extra) {
      for (const key of options.extra) {
        used.add(key);
      }
    }
    if (options?.includeStandaloneDirs && isDirectory(this.standaloneRootDir)) {
      for (const entry of fs.readdirSync(this.standaloneRootDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          used.add(entry.name);
        }
      }
    }
    return used;
  }

  async createProject(params: Record<string, unknown>): Promise<TaskfoldProjectView> {
    const rawId = typeof params.id === "string" ? params.id.trim() : "";
    const explicitKey = rawId ? normalizeBoardIdRequired(rawId) : undefined;
    const name = normalizeTitle(params.name);
    const projectMode =
      params.projectMode === undefined || params.projectMode === "new"
        ? "new"
        : params.projectMode === "existing"
          ? "existing"
          : (() => {
              throw new Error("project mode must be new or existing.");
            })();

    const explicitPosition =
      typeof params.position === "number" && Number.isFinite(params.position)
        ? params.position
        : undefined;
    const initialRegistry = this.readRegistry();
    if (explicitKey && initialRegistry.projects.some((entry) => entry.key === explicitKey)) {
      throw new Error(`project already exists: ${explicitKey}`);
    }
    const initialPosition = this.nextProjectPosition(initialRegistry, explicitPosition);

    if (projectMode === "new") {
      const triedKeys = new Set<string>();
      for (let attempt = 0; ; attempt += 1) {
        const registrySnapshot = attempt === 0 ? initialRegistry : this.readRegistry();
        const key =
          explicitKey ??
          deriveUniqueTaskfoldBoardId({
            name,
            usedIds: this.collectUsedProjectKeys(registrySnapshot, {
              includeStandaloneDirs: true,
              extra: triedKeys,
            }),
          });
        triedKeys.add(key);
        const dataDir = path.join(this.standaloneRootDir, key);
        const dirExistedBefore = fs.existsSync(dataDir);
        const root = await this.openRoot(dataDir, { createIfMissing: true, entries: [] });
        const boardId = "default";
        const created = await root.store.createProject({
          id: boardId,
          name,
          projectMode: "new",
          initialMilestoneTitle: params.initialMilestoneTitle,
          description: params.description,
          icon: params.icon,
          color: params.color,
          position: initialPosition,
          version: params.version,
          currentObjective: params.currentObjective,
          coreValue: params.coreValue,
          sourceOfTruth: params.sourceOfTruth,
          repositoryUrl: params.repositoryUrl,
          planningPath: params.planningPath,
          homepageUrl: params.homepageUrl,
          orchestration: params.orchestration,
          boardView: params.boardView,
        });
        const entryOrRetry = await this.mutateRegistry((registry) => {
          if (registry.projects.some((candidate) => candidate.key === key)) {
            if (!explicitKey && attempt < 5) {
              return { changed: false, result: undefined };
            }
            throw new Error(`project already exists: ${key}`);
          }
          const position = this.nextProjectPosition(registry, explicitPosition);
          const nextEntry: AntigravityRegistryProjectEntry = {
            key,
            name,
            boardId,
            dataDir: root.dataDir,
            standalone: true,
            position,
            ...(created.board.boardView ? { boardView: created.board.boardView } : {}),
            metadata: extractProjectMetadata(created.board),
          };
          registry.projects.push(nextEntry);
          return { changed: true, result: nextEntry };
        });
        if (!entryOrRetry) {
          if (!dirExistedBefore) {
            this.roots.delete(root.dataDir);
            root.unsubscribeChanges();
            fs.rmSync(dataDir, { recursive: true, force: true });
          }
          continue;
        }
        await this.hydrateRootBoards(root, [entryOrRetry]);
        this.bumpChangeRevision();
        return {
          board: presentBoard(entryOrRetry, created.board),
          milestones: created.milestones.map((milestone) => presentMilestone(entryOrRetry, milestone)),
          cards: [],
          statuses: created.statuses,
        };
      }
    }

    const ws = normalizeWorkspaceInput(params.defaultWorkspace);
    const workspaceInput =
      ws?.path ??
      (typeof params.workspacePath === "string" && params.workspacePath.trim()
        ? params.workspacePath.trim()
        : "");
    if (!workspaceInput || !path.isAbsolute(workspaceInput)) {
      throw new Error("existing project requires an absolute local directory.");
    }
    if (!isDirectory(workspaceInput)) {
      throw new Error(`existing project directory is unavailable: ${workspaceInput}`);
    }

    const existingDataDir = findTaskfoldDataDir(workspaceInput);
    if (existingDataDir) {
      const canonicalDataDir = safeRealpath(existingDataDir);
      const canonicalWorkspace = path.dirname(canonicalDataDir);
      const root = await this.openRoot(canonicalDataDir, { createIfMissing: false });
      const cards = await root.store.list();
      const boards = boardsInUse(cards);
      const preferredBoardId =
        explicitKey ??
        deriveUniqueTaskfoldBoardId({
          name,
          workspacePath: canonicalWorkspace,
          usedIds: new Set(),
        });
      const boardId =
        boards.length === 0
          ? "default"
          : boards.length === 1
            ? boards[0]!
            : boards.includes(preferredBoardId)
              ? preferredBoardId
              : boards[0]!;
      if (
        initialRegistry.projects.some(
          (candidate) =>
            safeRealpath(candidate.dataDir) === canonicalDataDir && candidate.boardId === boardId,
        )
      ) {
        throw new Error(`project already exists for workspace: ${canonicalWorkspace}`);
      }
      const normalizedMeta = normalizeBoardMetadata(
        {
          id: boardId,
          name,
          description: params.description,
          icon: params.icon,
          color: params.color,
          position: initialPosition,
          version: params.version,
          currentObjective: params.currentObjective,
          coreValue: params.coreValue,
          sourceOfTruth: params.sourceOfTruth,
          repositoryUrl: params.repositoryUrl,
          planningPath: params.planningPath,
          homepageUrl: params.homepageUrl,
          orchestration: params.orchestration,
          boardView: params.boardView,
          defaultWorkspace: { kind: "dir", path: canonicalWorkspace },
        },
        undefined,
      );
      const { entry, dirEntries } = await this.mutateRegistry((registry) => {
        const key =
          explicitKey ??
          deriveUniqueTaskfoldBoardId({
            name,
            workspacePath: canonicalWorkspace,
            usedIds: this.collectUsedProjectKeys(registry),
          });
        if (registry.projects.some((candidate) => candidate.key === key)) {
          throw new Error(`project already exists: ${key}`);
        }
        if (
          registry.projects.some(
            (candidate) =>
              safeRealpath(candidate.dataDir) === canonicalDataDir &&
              candidate.boardId === boardId,
          )
        ) {
          throw new Error(`project already exists for workspace: ${canonicalWorkspace}`);
        }
        const position = this.nextProjectPosition(registry, explicitPosition);
        const nextEntry: AntigravityRegistryProjectEntry = {
          key,
          name,
          boardId,
          dataDir: canonicalDataDir,
          workspacePath: canonicalWorkspace,
          position,
          ...(normalizedMeta.boardView ? { boardView: normalizedMeta.boardView } : {}),
          metadata: extractProjectMetadata(normalizedMeta),
        };
        registry.projects.push(nextEntry);
        const usedKeys = new Set(registry.projects.map((candidate) => candidate.key));
        let nextPos = position;
        for (const extraBoardId of boards) {
          if (extraBoardId === boardId) continue;
          if (
            registry.projects.some(
              (candidate) =>
                safeRealpath(candidate.dataDir) === canonicalDataDir &&
                candidate.boardId === extraBoardId,
            )
          ) {
            continue;
          }
          nextPos += POSITION_STEP;
          const folderName = path.basename(canonicalWorkspace) || "project";
          registry.projects.push({
            key: uniqueProjectKey(usedKeys, `${folderName}.${extraBoardId}`),
            name: `${folderName} · ${extraBoardId}`,
            boardId: extraBoardId,
            dataDir: canonicalDataDir,
            workspacePath: canonicalWorkspace,
            position: nextPos,
          });
        }
        const dirEntries = registry.projects
          .filter((candidate) => safeRealpath(candidate.dataDir) === canonicalDataDir)
          .map((candidate) => ({ ...candidate }));
        return { changed: true, result: { entry: nextEntry, dirEntries } };
      });
      await this.hydrateRootBoards(root, dirEntries);
      this.bumpChangeRevision();
      const view = await root.store.getProject(boardId);
      return {
        board: presentBoard(entry, view.board),
        milestones: view.milestones.map((milestone) => presentMilestone(entry, milestone)),
        cards: view.cards.map((card) => presentCard(entry, card)),
        statuses: view.statuses,
      };
    }

    // 显式初始化不存在 `.taskfold/` 的仓库目录
    const initialized = initTaskfoldProject(workspaceInput);
    const canonicalDataDir = safeRealpath(initialized.dataDir);
    const canonicalWorkspace = path.dirname(canonicalDataDir);
    const root = await this.openRoot(canonicalDataDir, { createIfMissing: false, entries: [] });
    const boardId = "default";
    const created = await root.store.createProject({
      id: boardId,
      name,
      projectMode: "existing",
      initialMilestoneTitle: params.initialMilestoneTitle,
      description: params.description,
      icon: params.icon,
      color: params.color,
      position: initialPosition,
      version: params.version,
      currentObjective: params.currentObjective,
      coreValue: params.coreValue,
      sourceOfTruth: params.sourceOfTruth,
      repositoryUrl: params.repositoryUrl,
      planningPath: params.planningPath,
      homepageUrl: params.homepageUrl,
      orchestration: params.orchestration,
      boardView: params.boardView,
      defaultWorkspace: { kind: "dir", path: canonicalWorkspace },
    });
    const entry = await this.mutateRegistry((registry) => {
      const key =
        explicitKey ??
        deriveUniqueTaskfoldBoardId({
          name,
          workspacePath: canonicalWorkspace,
          usedIds: this.collectUsedProjectKeys(registry),
        });
      if (registry.projects.some((candidate) => candidate.key === key)) {
        throw new Error(`project already exists: ${key}`);
      }
      if (
        registry.projects.some(
          (candidate) =>
            safeRealpath(candidate.dataDir) === canonicalDataDir && candidate.boardId === boardId,
        )
      ) {
        throw new Error(`project already exists for workspace: ${canonicalWorkspace}`);
      }
      const position = this.nextProjectPosition(registry, explicitPosition);
      const nextEntry: AntigravityRegistryProjectEntry = {
        key,
        name,
        boardId,
        dataDir: canonicalDataDir,
        workspacePath: canonicalWorkspace,
        position,
        ...(created.board.boardView ? { boardView: created.board.boardView } : {}),
        metadata: extractProjectMetadata(created.board),
      };
      registry.projects.push(nextEntry);
      return { changed: true, result: nextEntry };
    });
    await this.hydrateRootBoards(root, [entry]);
    this.bumpChangeRevision();
    return {
      board: presentBoard(entry, created.board),
      milestones: created.milestones.map((milestone) => presentMilestone(entry, milestone)),
      cards: [],
      statuses: created.statuses,
    };
  }

  async updateProjectEntry(
    key: string,
    patch: {
      name?: string;
      position?: number;
      archivedAt?: number | null;
      boardView?: TaskfoldBoardViewSettings;
      workspacePath?: string;
      boardMetadata?: TaskfoldBoardMetadata;
    },
  ): Promise<AntigravityProject> {
    const { next, sameDirEntries } = await this.mutateRegistry((registry) => {
      const index = registry.projects.findIndex((entry) => entry.key === key);
      if (index < 0) {
        throw new AntigravityNotFoundError("project", key);
      }
      const current = registry.projects[index]!;
      const next: AntigravityRegistryProjectEntry = {
        ...current,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.position !== undefined ? { position: patch.position } : {}),
        ...(patch.boardView !== undefined
          ? { boardView: safeNormalizeBoardView(patch.boardView) }
          : {}),
        ...(patch.boardMetadata ? { metadata: extractProjectMetadata(patch.boardMetadata) } : {}),
      };
      if (patch.archivedAt === null) {
        delete next.archivedAt;
      } else if (patch.archivedAt !== undefined) {
        next.archivedAt = patch.archivedAt;
      }
      if (!current.standalone && patch.workspacePath !== undefined) {
        next.workspacePath = path.resolve(patch.workspacePath);
      }
      registry.projects[index] = next;
      const nextCanonicalDir = safeRealpath(next.dataDir);
      const sameDirEntries = registry.projects
        .filter((entry) => safeRealpath(entry.dataDir) === nextCanonicalDir)
        .map((entry) => ({ ...entry }));
      return { changed: true, result: { next, sameDirEntries } };
    });
    const project = await this.toProject(next, sameDirEntries);
    this.bumpChangeRevision();
    return project;
  }

  async reorderProjects(ids: unknown): Promise<TaskfoldBoardMetadata[]> {
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== "string" || !id.trim())) {
      throw new Error("project ids are required.");
    }
    const keys = ids.map((id) => (id as string).trim());
    if (new Set(keys).size !== keys.length) {
      throw new Error("project ids must not contain duplicates.");
    }
    const reorderedEntries = await this.mutateRegistry((registry) => {
      const byKey = new Map(registry.projects.map((entry) => [entry.key, entry]));
      const entries: AntigravityRegistryProjectEntry[] = [];
      for (const [index, key] of keys.entries()) {
        const entry = byKey.get(key);
        if (!entry) {
          throw new AntigravityNotFoundError("project", key);
        }
        entry.position = (index + 1) * POSITION_STEP;
        entries.push({ ...entry });
      }
      return { changed: true, result: entries };
    });
    const updatedBoards: TaskfoldBoardMetadata[] = [];
    for (const entry of reorderedEntries) {
      const project = await this.toProject(entry);
      const board = await project.store.updateProject({
        id: project.boardId,
        position: entry.position,
      });
      updatedBoards.push(presentBoard(entry, board));
    }
    this.bumpChangeRevision();
    return updatedBoards;
  }

  /** 跨项目移卡：支持同仓库多 board 与跨仓库/standalone 间原子搬迁（含图片目录与附件 blob）。 */
  async moveCardToProject(params: {
    cardId: string;
    targetProjectKey: string;
    milestoneId?: string;
    position?: number;
  }): Promise<{ targetProject: AntigravityProject; card: TaskfoldCard }> {
    const { project: sourceProject, card } = await this.byCardId(params.cardId);
    const targetProject = await this.byKey(params.targetProjectKey);
    if (targetProject.archivedAt !== undefined || (await targetProject.store.isProjectArchived(targetProject.boardId))) {
      throw new Error("project is archived and cannot receive cards.");
    }

    const milestoneId = normalizeOptionalString(params.milestoneId);
    if (targetProject.key !== sourceProject.key) {
      if (isRequirementCard(card) || cardRequirementId(card) || cardRequirementChildIds(card).length > 0) {
        throw new Error("cards with requirement hierarchy cannot move between projects.");
      }
      if (!milestoneId) {
        throw new Error("target milestone is required when moving a card to another project.");
      }
    }
    if (milestoneId) {
      const { milestones } = await targetProject.store.listMilestones(targetProject.boardId);
      const milestone = milestones.find((candidate) => candidate.id === milestoneId);
      if (!milestone || milestone.state !== "active") {
        throw new Error("target milestone must be an active milestone in the target project.");
      }
    }

    if (safeRealpath(sourceProject.dataDir) === safeRealpath(targetProject.dataDir)) {
      const moved = await sourceProject.store.moveProject(card.id, {
        boardId: targetProject.boardId,
        ...(milestoneId ? { milestoneId } : {}),
        ...(params.position !== undefined ? { position: params.position } : {}),
      });
      return { targetProject, card: moved };
    }

    assertTaskfoldFormatWritable(path.join(targetProject.dataDir, "config.yml"));
    const targetCards = await targetProject.store.list({ boardId: targetProject.boardId });
    const nextPosition =
      params.position === undefined
        ? Math.max(
            0,
            ...targetCards
              .filter((candidate) => candidate.id !== card.id && candidate.milestoneId === milestoneId)
              .map((candidate) => candidate.position),
          ) + POSITION_STEP
        : normalizePosition(params.position, card.position);

    const now = Date.now();
    const nextCard: TaskfoldCard = {
      ...card,
      ...(milestoneId ? { milestoneId } : {}),
      position: nextPosition,
      updatedAt: now,
      revision: nextTaskfoldCardRevision(card.revision),
      metadata: {
        ...card.metadata,
        automation: {
          ...card.metadata?.automation,
          boardId: targetProject.boardId,
        },
      },
      events: [
        ...(card.events ?? []),
        {
          id: randomUUID(),
          kind: "milestone_moved" as const,
          at: now,
          ...(card.milestoneId ? { fromMilestoneId: card.milestoneId } : {}),
          ...(milestoneId ? { toMilestoneId: milestoneId } : {}),
        },
      ].slice(-50),
    };
    if (!milestoneId) {
      delete nextCard.milestoneId;
    }

    copyTaskfoldCardImageDir(sourceProject.attachmentsDir, targetProject.attachmentsDir, card.id);
    for (const attachment of card.metadata?.attachments ?? []) {
      const targetBlob = path.join(targetProject.attachmentsDir, attachment.id);
      const bytes = readBufferIfExists(path.join(sourceProject.attachmentsDir, attachment.id));
      if (bytes !== undefined && !fs.existsSync(targetBlob)) {
        writeFileAtomic(targetBlob, bytes);
      }
    }

    await targetProject.stores.cards.register(card.id, { version: 1, card: nextCard });
    await targetProject.stores.changeSource.record();
    await sourceProject.store.delete(card.id);
    const persisted = (await targetProject.store.get(card.id)) ?? nextCard;
    this.bumpChangeRevision();
    return { targetProject, card: persisted };
  }

  /** 解析模型工具传入的 cardId（支持 UUID、`card-N` 展示编号、唯一前缀）。 */
  async resolveCardByQuery(
    cardIdQuery: string,
    scope: { projectKey?: string; workspacePath?: string } = {},
  ): Promise<{ project: AntigravityProject; card: TaskfoldCard }> {
    const query = cardIdQuery.trim();
    if (!query) {
      throw new TaskfoldCliError("INVALID_ARGUMENT", "cardId must not be empty.");
    }

    let candidates: AntigravityProject[];
    if (scope.projectKey) {
      candidates = [await this.byKey(scope.projectKey)];
    } else if (scope.workspacePath) {
      const opened = await this.registerWorkspaceIfInitialized(scope.workspacePath);
      if (opened.length === 0) {
        throw new TaskfoldCliError(
          "NOT_INITIALIZED",
          `no .taskfold/ directory found from ${path.resolve(scope.workspacePath)} up to the repository root.`,
        );
      }
      candidates = opened;
    } else {
      candidates = await this.listProjects();
    }

    const exactLookups = await Promise.all(
      candidates.map(async (project) => ({
        project,
        card: await project.store.get(query),
      })),
    );
    const exactMatches = exactLookups.filter(
      (entry): entry is { project: AntigravityProject; card: TaskfoldCard } =>
        Boolean(entry.card && cardBoardId(entry.card) === entry.project.boardId),
    );
    if (exactMatches.length === 1) {
      return exactMatches[0]!;
    }
    if (exactMatches.length > 1) {
      throw new TaskfoldCliError(
        "AMBIGUOUS",
        `card id "${query}" matches multiple projects (${exactMatches.map((m) => m.project.key).join(", ")}); specify projectKey or workspacePath.`,
        { query, projectKeys: exactMatches.map((m) => m.project.key) },
      );
    }

    const displayIdsByDir = new Map<string, Map<string, string>>();
    const matches: Array<{ project: AntigravityProject; card: TaskfoldCard }> = [];
    for (const project of candidates) {
      const canonical = safeRealpath(project.dataDir);
      let displayIds = displayIdsByDir.get(canonical);
      if (!displayIds) {
        displayIds = readCardDisplayIds(project.dataDir);
        displayIdsByDir.set(canonical, displayIds);
      }
      try {
        const card = await resolveCard(project.store, query, displayIds);
        if (cardBoardId(card) === project.boardId) {
          matches.push({ project, card });
        }
      } catch (error) {
        if (error instanceof TaskfoldCliError && error.code === "NOT_FOUND") {
          continue;
        }
        throw error;
      }
    }

    if (matches.length === 1) {
      return matches[0]!;
    }
    if (matches.length > 1) {
      throw new TaskfoldCliError(
        "AMBIGUOUS",
        `card id "${query}" matches multiple projects (${matches.map((m) => m.project.key).join(", ")}); specify projectKey or workspacePath.`,
        { query, projectKeys: matches.map((m) => m.project.key) },
      );
    }
    throw new AntigravityNotFoundError("card", query);
  }

  /** 轮询所有已打开项目的外部变更并维护非破坏性全局单调游标。 */
  async pollChanges(cursor?: AntigravityChangeCursor): Promise<AppChangesResponse> {
    // 若注册表中有尚未打开过的已有目录，静默打开以便多窗口/后台轮询覆盖全部已登记项目
    for (const entry of await this.listEntries()) {
      const canonical = safeRealpath(resolveTaskfoldMainCheckoutPath(entry.dataDir));
      if (!this.roots.has(canonical) && hasBackingEntry(entry)) {
        await this.openRoot(canonical, {
          createIfMissing: false,
          workspacePath: entry.workspacePath,
        });
      }
    }
    for (const root of this.roots.values()) {
      root.store.reconcileExternalChanges();
    }
    const current = this.currentChangeCursor();
    if (!cursor) {
      return { changed: false, cursor: current };
    }
    if (cursor.epoch !== current.epoch) {
      return { changed: true, cursor: current };
    }
    return {
      changed: current.revision > cursor.revision,
      cursor: current,
    };
  }
}

export function createAntigravityProjectRegistry(options: {
  dataDir: string;
}): AntigravityProjectRegistry {
  return new AntigravityProjectRegistry(options);
}
