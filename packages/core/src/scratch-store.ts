// `.scratch/` 原生卡片与 `.taskfold/` 旁路存储双源适配器：
// - 只读扫描：读取 `.scratch/<feature>/` 特性与 `issues/*.md`，合并 `.taskfold/scratch-meta/`
//   与 `.taskfold/.runtime/scratch/` 旁路，不主动创建或修改 `.taskfold/` 与 `.scratch/`；
// - 条件写入 / CAS：持卡锁重读 → 检测外部 `contentHash` 改动（防覆盖）→ 原地最小改写
//   `.scratch/` 原文 + 原子写 `.taskfold/` 旁路（按需触发惰性建目录）。
import fs from "node:fs";
import path from "node:path";
import type {
  TaskfoldCard,
  TaskfoldClaim,
  TaskfoldDelivery,
  TaskfoldEvent,
  TaskfoldExecution,
  TaskfoldLink,
  TaskfoldMilestone,
  TaskfoldPriority,
  TaskfoldProof,
  TaskfoldQuestion,
  TaskfoldSourceReference,
  TaskfoldStatus,
} from "./contract/index.js";
import {
  listFileNamesSafe,
  readFileIfExists,
  removeFileIfExists,
  writeFileAtomic,
} from "./file-store-atomic.js";
import {
  isTaskfoldLockConflictError,
  tryWithTaskfoldCardLockSync,
  withTaskfoldCardLock,
} from "./file-store-locks.js";
import { TASKFOLD_FILE_STORE_FILE_MODE } from "./file-store-paths.js";
import type {
  PersistedTaskfoldCard,
  PersistedTaskfoldMilestone,
  TaskfoldCompareAndSwapFailure,
  TaskfoldStatusConfigPort,
} from "./persistence-types.js";
import {
  parseScratchFeatureOverview,
  parseScratchIssueMarkdown,
  parseTriageLabelsConfig,
  patchScratchIssueMarkdown,
  type ParsedScratchIssue,
} from "./scratch-format.js";
import {
  isScratchVirtualMilestoneId,
  listScratchFeatures,
  listScratchIssueFiles,
  parseScratchMilestoneFeature,
  resolveTaskfoldScratchRoot,
  scratchEntityKey,
  scratchMilestoneId,
} from "./scratch-paths.js";
import {
  createStatusRegistry,
  UNCONFIGURED_STATUS_REGISTRY,
  type TaskfoldStatusRegistry,
} from "./status-registry.js";

export type PersistedScratchCardMeta = {
  version: 1;
  uuid: string;
  key: string;
  scratchRoot: string;
  relativePath: string;
  feature: string;
  issueNumber?: number;
  contentHash: string;
  milestoneId?: string;
  position?: number;
  priority?: TaskfoldPriority;
  archivedAt?: number;
  statusOverride?: TaskfoldStatus;
  questions?: TaskfoldQuestion[];
  delivery?: TaskfoldDelivery;
  proof?: TaskfoldProof[];
  sourceReferences?: TaskfoldSourceReference[];
  links?: TaskfoldLink[];
  agentId?: string;
  createdAt?: number;
  updatedAt?: number;
};

export type PersistedScratchRuntime = {
  version: 1;
  uuid: string;
  key: string;
  contentHash: string;
  revision: number;
  updatedAt: number;
  claim?: TaskfoldClaim;
  execution?: TaskfoldExecution;
  events?: TaskfoldEvent[];
};

type ScannedScratchIssue = {
  key: string;
  filePath: string;
  rawContent: string;
  mtimeMs: number;
  parsed: ParsedScratchIssue;
  meta?: PersistedScratchCardMeta;
  metaKey?: string;
  runtime?: PersistedScratchRuntime;
  runtimeKey?: string;
  effectiveRevision: number;
  runtimeChanged: boolean;
};

const SIDE_EFFECT_LINK_TYPES = new Set<string>(["blocked_by"]);

function scratchMetaPath(scratchMetaDir: string, key: string): string {
  return path.join(scratchMetaDir, `${key}.json`);
}

function scratchRuntimePath(runtimeScratchDir: string, key: string): string {
  return path.join(runtimeScratchDir, `${key}.json`);
}

function readScratchMetaFile(filePath: string): PersistedScratchCardMeta | undefined {
  const raw = readFileIfExists(filePath);
  if (raw === undefined) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedScratchCardMeta>;
    if (parsed?.version !== 1 || typeof parsed.uuid !== "string" || typeof parsed.relativePath !== "string") {
      return undefined;
    }
    return parsed as PersistedScratchCardMeta;
  } catch {
    return undefined;
  }
}

function readScratchRuntimeFile(filePath: string): PersistedScratchRuntime | undefined {
  const raw = readFileIfExists(filePath);
  if (raw === undefined) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedScratchRuntime>;
    if (
      parsed?.version !== 1 ||
      typeof parsed.uuid !== "string" ||
      typeof parsed.revision !== "number" ||
      !Number.isSafeInteger(parsed.revision)
    ) {
      return undefined;
    }
    return parsed as PersistedScratchRuntime;
  } catch {
    return undefined;
  }
}

function listAllScratchMetaByKey(scratchMetaDir: string): Map<string, PersistedScratchCardMeta> {
  const result = new Map<string, PersistedScratchCardMeta>();
  for (const name of listFileNamesSafe(scratchMetaDir)) {
    if (!name.endsWith(".json")) continue;
    const parsed = readScratchMetaFile(path.join(scratchMetaDir, name));
    if (parsed) {
      result.set(name.slice(0, -".json".length), parsed);
    }
  }
  return result;
}

function listAllScratchRuntimeByKey(runtimeScratchDir: string): Map<string, PersistedScratchRuntime> {
  const result = new Map<string, PersistedScratchRuntime>();
  for (const name of listFileNamesSafe(runtimeScratchDir)) {
    if (!name.endsWith(".json")) continue;
    const parsed = readScratchRuntimeFile(path.join(runtimeScratchDir, name));
    if (parsed) {
      result.set(name.slice(0, -".json".length), parsed);
    }
  }
  return result;
}

function findStatusRegistrySync(configPath: string): TaskfoldStatusRegistry {
  // 读取 .taskfold/config.yml 中的自定义 statuses（同步兜底用）；通常异步路径先调用 statusConfig.read()。
  const raw = readFileIfExists(configPath);
  if (!raw) return UNCONFIGURED_STATUS_REGISTRY;
  return UNCONFIGURED_STATUS_REGISTRY;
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

export function createTaskfoldScratchStore(options: {
  dataDir: string;
  projectRoot: string;
  workspacePath?: string;
  scratchMetaDir: string;
  runtimeScratchDir: string;
  locksDir: string;
  configPath: string;
  statusConfig: TaskfoldStatusConfigPort;
  isDataDirPresent: () => boolean;
  ensureInitialized: () => void;
  canWrite: () => boolean;
  resolveDefaultBoardId?: () => Promise<string>;
}) {
  const {
    projectRoot,
    workspacePath,
    scratchMetaDir,
    runtimeScratchDir,
    locksDir,
    statusConfig,
    isDataDirPresent,
    ensureInitialized,
    canWrite,
    resolveDefaultBoardId,
  } = options;

  let cachedFingerprint = "";
  let cachedVersion = 0;

  async function resolveRegistry(): Promise<TaskfoldStatusRegistry> {
    try {
      const defs = await statusConfig.read("default");
      return defs && defs.length > 0 ? createStatusRegistry(defs) : UNCONFIGURED_STATUS_REGISTRY;
    } catch {
      return UNCONFIGURED_STATUS_REGISTRY;
    }
  }

  function resolveActiveScratchRoot(): { scratchRoot: string; worktreeScoped: boolean } | undefined {
    return resolveTaskfoldScratchRoot({
      workspacePath: workspacePath ?? projectRoot,
      mainCheckoutRoot: projectRoot,
    });
  }

  function scanRawEntries(registry: TaskfoldStatusRegistry): {
    scratchRoot: string;
    entries: ScannedScratchIssue[];
  } | undefined {
    const resolved = resolveActiveScratchRoot();
    if (!resolved) return undefined;

    const { scratchRoot } = resolved;
    const repoRoot = path.dirname(scratchRoot);
    const triageMapping = parseTriageLabelsConfig(repoRoot);
    const allMetas = listAllScratchMetaByKey(scratchMetaDir);
    const allRuntimes = listAllScratchRuntimeByKey(runtimeScratchDir);

    const features = listScratchFeatures(scratchRoot);
    const rawFiles: Array<{
      feature: string;
      fileName: string;
      relativePath: string;
      key: string;
      filePath: string;
      rawContent: string;
      mtimeMs: number;
      parsed: ParsedScratchIssue;
    }> = [];

    for (const feature of features) {
      for (const fileName of listScratchIssueFiles(scratchRoot, feature)) {
        const relativePath = `${feature}/issues/${fileName}`;
        const filePath = path.join(scratchRoot, feature, "issues", fileName);
        const rawContent = readFileIfExists(filePath);
        if (rawContent === undefined) continue;
        let mtimeMs = Date.now();
        try {
          mtimeMs = Math.trunc(fs.statSync(filePath).mtimeMs);
        } catch {
          // ignore race
        }
        const key = scratchEntityKey(scratchRoot, relativePath);
        const parsed = parseScratchIssueMarkdown(rawContent, {
          scratchRoot,
          feature,
          fileName,
          relativePath,
          triageMapping,
          registry,
        });
        rawFiles.push({
          feature,
          fileName,
          relativePath,
          key,
          filePath,
          rawContent,
          mtimeMs,
          parsed,
        });
      }
    }

    const activeRelPaths = new Set(rawFiles.map((item) => item.relativePath));
    const orphanMetas = [...allMetas.entries()].filter(
      ([, meta]) => meta.scratchRoot === scratchRoot && !activeRelPaths.has(meta.relativePath),
    );
    const claimedOrphanKeys = new Set<string>();

    const results: ScannedScratchIssue[] = [];
    for (const item of rawFiles) {
      let meta = allMetas.get(item.key);
      let metaKey: string | undefined = meta ? item.key : undefined;
      let runtime = allRuntimes.get(item.key);
      let runtimeKey: string | undefined = runtime ? item.key : undefined;

      // 外部改名对账：当新路径没有直属旁路时，先按 contentHash、再按同特性+序号延续孤立旁路。
      if (!meta) {
        const hashMatch = orphanMetas.find(
          ([orphanKey, candidate]) =>
            !claimedOrphanKeys.has(orphanKey) &&
            candidate.feature === item.feature &&
            candidate.contentHash === item.parsed.contentHash,
        );
        const ordinalMatch =
          hashMatch ??
          (item.parsed.issueNumber !== undefined
            ? orphanMetas.find(
                ([orphanKey, candidate]) =>
                  !claimedOrphanKeys.has(orphanKey) &&
                  candidate.feature === item.feature &&
                  candidate.issueNumber === item.parsed.issueNumber,
              )
            : undefined);
        if (ordinalMatch) {
          const [oldKey, matchedMeta] = ordinalMatch;
          claimedOrphanKeys.add(oldKey);
          meta = matchedMeta;
          metaKey = oldKey;
          runtime = allRuntimes.get(oldKey);
          if (runtime) {
            runtimeKey = oldKey;
          }
          // 保持原有稳定 UUID 不变，确保附件目录与外部链接延续
          item.parsed.id = matchedMeta.uuid;
        }
      } else {
        item.parsed.id = meta.uuid;
      }

      const baselineHash = runtime?.contentHash ?? meta?.contentHash;
      const runtimeChanged =
        baselineHash !== undefined && baselineHash !== item.parsed.contentHash;
      const baseRevision = runtime?.revision ?? 1;
      const effectiveRevision = runtimeChanged ? baseRevision + 1 : baseRevision;

      results.push({
        key: item.key,
        filePath: item.filePath,
        rawContent: item.rawContent,
        mtimeMs: item.mtimeMs,
        parsed: item.parsed,
        ...(meta ? { meta, metaKey } : {}),
        ...(runtime ? { runtime, runtimeKey } : {}),
        effectiveRevision,
        runtimeChanged,
      });
    }

    return { scratchRoot, entries: results };
  }

  function materializeCard(
    entry: ScannedScratchIssue,
    refLookup: ReadonlyMap<string, string>,
    boardId: string,
  ): TaskfoldCard {
    const { parsed, meta, runtime, effectiveRevision, mtimeMs } = entry;
    const now = meta?.updatedAt ?? runtime?.updatedAt ?? mtimeMs;
    const createdAt = meta?.createdAt ?? mtimeMs;

    const derivedBlockedLinks: TaskfoldLink[] = [];
    for (const ref of parsed.blockedBy) {
      const targetId = refLookup.get(ref.key.toLowerCase());
      if (targetId && targetId !== parsed.id) {
        derivedBlockedLinks.push({
          id: `scratch-blocked:${parsed.id}:${targetId}`,
          type: "blocked_by",
          targetCardId: targetId,
          createdAt,
        });
      }
    }

    const customLinks = (meta?.links ?? []).filter((link) => !SIDE_EFFECT_LINK_TYPES.has(link.type));
    const combinedLinks = [...derivedBlockedLinks, ...customLinks];

    const rawMilestone = meta?.milestoneId;
    const milestoneId =
      rawMilestone === "__unassigned__"
        ? undefined
        : rawMilestone ?? scratchMilestoneId(parsed.feature);

    const card: TaskfoldCard = {
      id: parsed.id,
      displayId: parsed.displayId,
      title: parsed.title,
      notes: parsed.notes,
      status: meta?.statusOverride ?? parsed.status,
      priority: meta?.priority ?? "normal",
      labels: parsed.labels,
      ...(meta?.agentId ? { agentId: meta.agentId } : {}),
      ...(milestoneId ? { milestoneId } : {}),
      position: meta?.position ?? (parsed.issueNumber ?? 1) * 1000,
      createdAt,
      updatedAt: now,
      revision: effectiveRevision,
      ...(runtime?.execution ? { execution: runtime.execution } : {}),
      ...(meta?.delivery ? { delivery: meta.delivery } : {}),
      ...(meta?.sourceReferences?.length ? { sourceReferences: meta.sourceReferences } : {}),
      ...(runtime?.events?.length ? { events: runtime.events } : {}),
      scratch: {
        source: "scratch",
        feature: parsed.feature,
        ...(parsed.issueNumber !== undefined ? { issueNumber: parsed.issueNumber } : {}),
        relativePath: parsed.relativePath,
        scratchRoot: parsed.scratchRoot,
        ...(parsed.blockedBy.length > 0
          ? { blockedByRefs: parsed.blockedBy.map((b) => b.raw) }
          : {}),
        ...(parsed.typeTag ? { typeTag: parsed.typeTag } : {}),
      },
      metadata: {
        ...(parsed.comments.length > 0 ? { comments: parsed.comments } : {}),
        ...(combinedLinks.length > 0 ? { links: combinedLinks } : {}),
        ...(meta?.questions?.length ? { questions: meta.questions } : {}),
        ...(meta?.proof?.length ? { proof: meta.proof } : {}),
        ...(meta?.archivedAt !== undefined ? { archivedAt: meta.archivedAt } : {}),
        ...(runtime?.claim ? { claim: runtime.claim } : {}),
        ...(boardId !== "default" ? { automation: { boardId } } : {}),
      },
    };
    return card;
  }

  function buildRefLookup(entries: readonly ScannedScratchIssue[]): Map<string, string> {
    const map = new Map<string, string>();
    for (const entry of entries) {
      for (const alias of refKeysForParsed(entry.parsed)) {
        map.set(alias, entry.parsed.id);
      }
    }
    return map;
  }

  function computeScratchDirectoryFingerprint(): string {
    const resolved = resolveActiveScratchRoot();
    if (!resolved) return "";
    const parts: string[] = [resolved.scratchRoot];
    for (const feature of listScratchFeatures(resolved.scratchRoot)) {
      const featureDir = path.join(resolved.scratchRoot, feature);
      for (const docName of ["spec.md", "map.md"]) {
        const docPath = path.join(featureDir, docName);
        try {
          const st = fs.statSync(docPath);
          parts.push(`${feature}/${docName}:${st.mtimeMs}:${st.size}`);
        } catch {
          // ignore
        }
      }
      for (const fileName of listScratchIssueFiles(resolved.scratchRoot, feature)) {
        const filePath = path.join(featureDir, "issues", fileName);
        try {
          const st = fs.statSync(filePath);
          parts.push(`${feature}/issues/${fileName}:${st.mtimeMs}:${st.size}`);
        } catch {
          // ignore
        }
      }
    }
    return parts.join("\n");
  }

  return {
    resolveActiveScratchRoot,

    /** 探测 `.scratch/` 外部修改；若 `.taskfold/` 已存在且已有运行态文件，则同步重盖运行态 revision。 */
    dataVersion(): number {
      const nextFingerprint = computeScratchDirectoryFingerprint();
      if (nextFingerprint !== cachedFingerprint) {
        if (cachedFingerprint !== "" || nextFingerprint !== "") {
          cachedVersion += 1;
        }
        cachedFingerprint = nextFingerprint;
        if (isDataDirPresent() && canWrite()) {
          const scanned = scanRawEntries(findStatusRegistrySync(options.configPath));
          if (scanned) {
            for (const entry of scanned.entries) {
              if (!entry.runtimeChanged && !(entry.metaKey && entry.metaKey !== entry.key)) {
                continue;
              }
              try {
                tryWithTaskfoldCardLockSync(locksDir, entry.parsed.id, entry.filePath, (guard) => {
                  const freshContent = readFileIfExists(entry.filePath);
                  if (freshContent === undefined) return;
                  const freshParsed = parseScratchIssueMarkdown(freshContent, {
                    scratchRoot: entry.parsed.scratchRoot,
                    feature: entry.parsed.feature,
                    fileName: entry.parsed.fileName,
                    relativePath: entry.parsed.relativePath,
                    triageMapping: parseTriageLabelsConfig(path.dirname(entry.parsed.scratchRoot)),
                    registry: UNCONFIGURED_STATUS_REGISTRY,
                  });
                  freshParsed.id = entry.parsed.id;
                  const existingRuntime = entry.runtimeKey
                    ? readScratchRuntimeFile(scratchRuntimePath(runtimeScratchDir, entry.runtimeKey))
                    : readScratchRuntimeFile(scratchRuntimePath(runtimeScratchDir, entry.key));
                  const prevHash = existingRuntime?.contentHash ?? entry.meta?.contentHash;
                  if (prevHash !== freshParsed.contentHash || entry.metaKey !== entry.key) {
                    const bumpedRevision =
                      (existingRuntime?.revision ?? 1) +
                      (prevHash !== undefined && prevHash !== freshParsed.contentHash ? 1 : 0);
                    const nextRuntime: PersistedScratchRuntime = {
                      ...(existingRuntime ?? { version: 1, uuid: entry.parsed.id, key: entry.key }),
                      version: 1,
                      uuid: entry.parsed.id,
                      key: entry.key,
                      contentHash: freshParsed.contentHash,
                      revision: bumpedRevision,
                      updatedAt: Date.now(),
                    };
                    writeFileAtomic(
                      scratchRuntimePath(runtimeScratchDir, entry.key),
                      JSON.stringify(nextRuntime, null, 2),
                      TASKFOLD_FILE_STORE_FILE_MODE,
                      guard.assertHeld,
                    );
                    if (entry.meta && entry.metaKey && entry.metaKey !== entry.key) {
                      const migratedMeta: PersistedScratchCardMeta = {
                        ...entry.meta,
                        key: entry.key,
                        relativePath: entry.parsed.relativePath,
                        contentHash: freshParsed.contentHash,
                        updatedAt: Date.now(),
                      };
                      writeFileAtomic(
                        scratchMetaPath(scratchMetaDir, entry.key),
                        JSON.stringify(migratedMeta, null, 2),
                        TASKFOLD_FILE_STORE_FILE_MODE,
                        guard.assertHeld,
                      );
                      removeFileIfExists(scratchMetaPath(scratchMetaDir, entry.metaKey));
                      if (entry.runtimeKey && entry.runtimeKey !== entry.key) {
                        removeFileIfExists(scratchRuntimePath(runtimeScratchDir, entry.runtimeKey));
                      }
                    }
                  }
                });
              } catch (error) {
                if (!isTaskfoldLockConflictError(error)) {
                  throw error;
                }
              }
            }
          }
        }
      }
      return cachedVersion;
    },

    async listCards(): Promise<Array<{ key: string; value: PersistedTaskfoldCard }>> {
      if (!resolveActiveScratchRoot()) {
        return [];
      }
      const registry = await resolveRegistry();
      const scanned = scanRawEntries(registry);
      if (!scanned || scanned.entries.length === 0) {
        return [];
      }
      const boardId = resolveDefaultBoardId ? await resolveDefaultBoardId() : "default";
      const refLookup = buildRefLookup(scanned.entries);
      return scanned.entries.map((entry) => {
        const card = materializeCard(entry, refLookup, boardId);
        return { key: card.id, value: { version: 1, card } };
      });
    },

    async lookupCard(cardId: string): Promise<PersistedTaskfoldCard | undefined> {
      if (!resolveActiveScratchRoot()) {
        return undefined;
      }
      const registry = await resolveRegistry();
      const scanned = scanRawEntries(registry);
      if (!scanned || scanned.entries.length === 0) {
        return undefined;
      }
      const entry = scanned.entries.find((item) => item.parsed.id === cardId);
      if (!entry) {
        return undefined;
      }
      const boardId = resolveDefaultBoardId ? await resolveDefaultBoardId() : "default";
      const refLookup = buildRefLookup(scanned.entries);
      return { version: 1, card: materializeCard(entry, refLookup, boardId) };
    },

    async hasCard(cardId: string): Promise<boolean> {
      const scanned = scanRawEntries(UNCONFIGURED_STATUS_REGISTRY);
      if (!scanned) return false;
      return scanned.entries.some((item) => item.parsed.id === cardId);
    },

    async compareAndSwapCard(
      cardId: string,
      expectedRevision: number,
      value: PersistedTaskfoldCard,
      onReject?: (reason: TaskfoldCompareAndSwapFailure) => void,
    ): Promise<boolean> {
      const registry = await resolveRegistry();
      const scanned = scanRawEntries(registry);
      const entry = scanned?.entries.find((item) => item.parsed.id === cardId);
      if (!entry) {
        onReject?.("missing");
        return false;
      }

      ensureInitialized();

      const repoRoot = path.dirname(entry.parsed.scratchRoot);
      const triageMapping = parseTriageLabelsConfig(repoRoot);

      try {
        return await withTaskfoldCardLock(locksDir, cardId, entry.filePath, (guard) => {
          const freshRaw = readFileIfExists(entry.filePath);
          if (freshRaw === undefined) {
            onReject?.("missing");
            return false;
          }
          const freshParsed = parseScratchIssueMarkdown(freshRaw, {
            scratchRoot: entry.parsed.scratchRoot,
            feature: entry.parsed.feature,
            fileName: entry.parsed.fileName,
            relativePath: entry.parsed.relativePath,
            triageMapping,
            registry,
          });
          freshParsed.id = entry.parsed.id;

          const existingMeta =
            readScratchMetaFile(scratchMetaPath(scratchMetaDir, entry.key)) ??
            (entry.metaKey ? readScratchMetaFile(scratchMetaPath(scratchMetaDir, entry.metaKey)) : undefined);
          const existingRuntime =
            readScratchRuntimeFile(scratchRuntimePath(runtimeScratchDir, entry.key)) ??
            (entry.runtimeKey
              ? readScratchRuntimeFile(scratchRuntimePath(runtimeScratchDir, entry.runtimeKey))
              : undefined);

          const prevHash = existingRuntime?.contentHash ?? existingMeta?.contentHash;
          const externallyChanged = prevHash !== undefined && prevHash !== freshParsed.contentHash;
          const baseRevision = existingRuntime?.revision ?? 1;
          const currentRevision = externallyChanged ? baseRevision + 1 : baseRevision;

          if (externallyChanged) {
            const bumpedRuntime: PersistedScratchRuntime = {
              ...(existingRuntime ?? { version: 1, uuid: cardId, key: entry.key }),
              version: 1,
              uuid: cardId,
              key: entry.key,
              contentHash: freshParsed.contentHash,
              revision: currentRevision,
              updatedAt: Date.now(),
            };
            writeFileAtomic(
              scratchRuntimePath(runtimeScratchDir, entry.key),
              JSON.stringify(bumpedRuntime, null, 2),
              TASKFOLD_FILE_STORE_FILE_MODE,
              guard.assertHeld,
            );
          }

          if (currentRevision !== expectedRevision) {
            onReject?.("revision");
            return false;
          }

          const nextCard = value.card;
          const isReviewStatus = registry.get(nextCard.status)?.role === "review";
          const currentStatus = existingMeta?.statusOverride ?? freshParsed.status;
          const statusChanged = nextCard.status !== currentStatus;
          const labelsChanged =
            JSON.stringify([...(nextCard.labels ?? [])].sort()) !==
            JSON.stringify([...freshParsed.labels].sort());
          const titleChanged = nextCard.title !== freshParsed.title;
          const notesChanged = (nextCard.notes ?? "") !== freshParsed.notes;

          const freshComments = freshParsed.comments;
          const nextComments = nextCard.metadata?.comments ?? [];
          const appendedComments =
            nextComments.length > freshComments.length
              ? nextComments.slice(freshComments.length).map((comment) => ({
                  body: comment.body,
                  ...(comment.createdAt ? { createdAt: comment.createdAt } : {}),
                }))
              : [];

          let nextMarkdown = freshRaw;
          const patchPayload: Parameters<typeof patchScratchIssueMarkdown>[1] = {
            statusRegistry: registry,
            triageMapping,
          };
          let needsNativePatch = false;

          if (titleChanged) {
            patchPayload.title = nextCard.title;
            needsNativePatch = true;
          }
          if (notesChanged) {
            patchPayload.notes = nextCard.notes ?? "";
            needsNativePatch = true;
          }
          if (statusChanged && !isReviewStatus) {
            patchPayload.status = nextCard.status;
            patchPayload.labels = nextCard.labels;
            needsNativePatch = true;
          } else if (!isReviewStatus && labelsChanged && registry.isUnstarted(nextCard.status)) {
            patchPayload.status = nextCard.status;
            patchPayload.labels = nextCard.labels;
            needsNativePatch = true;
          }
          if (appendedComments.length > 0) {
            patchPayload.addComments = appendedComments;
            needsNativePatch = true;
          }

          if (needsNativePatch) {
            nextMarkdown = patchScratchIssueMarkdown(freshRaw, patchPayload);
            if (nextMarkdown !== freshRaw) {
              writeFileAtomic(
                entry.filePath,
                nextMarkdown,
                TASKFOLD_FILE_STORE_FILE_MODE,
                guard.assertHeld,
              );
            }
          }

          const finalParsed =
            nextMarkdown === freshRaw
              ? freshParsed
              : parseScratchIssueMarkdown(nextMarkdown, {
                  scratchRoot: entry.parsed.scratchRoot,
                  feature: entry.parsed.feature,
                  fileName: entry.parsed.fileName,
                  relativePath: entry.parsed.relativePath,
                  triageMapping,
                  registry,
                });

          const nextRevision = Math.max(nextCard.revision, currentRevision + 1);
          nextCard.revision = nextRevision;

          const now = Date.now();
          const defaultMilestone = scratchMilestoneId(entry.parsed.feature);
          const customLinks = (nextCard.metadata?.links ?? []).filter(
            (link) => !SIDE_EFFECT_LINK_TYPES.has(link.type),
          );

          const nextMeta: PersistedScratchCardMeta = {
            version: 1,
            uuid: cardId,
            key: entry.key,
            scratchRoot: entry.parsed.scratchRoot,
            relativePath: entry.parsed.relativePath,
            feature: entry.parsed.feature,
            ...(entry.parsed.issueNumber !== undefined ? { issueNumber: entry.parsed.issueNumber } : {}),
            contentHash: finalParsed.contentHash,
            ...(nextCard.milestoneId === undefined
              ? { milestoneId: "__unassigned__" }
              : nextCard.milestoneId !== defaultMilestone
                ? { milestoneId: nextCard.milestoneId }
                : {}),
            ...(nextCard.position !== (entry.parsed.issueNumber ?? 1) * 1000
              ? { position: nextCard.position }
              : {}),
            ...(nextCard.priority !== "normal" ? { priority: nextCard.priority } : {}),
            ...(nextCard.metadata?.archivedAt !== undefined
              ? { archivedAt: nextCard.metadata.archivedAt }
              : {}),
            ...(isReviewStatus ? { statusOverride: nextCard.status } : {}),
            ...(nextCard.metadata?.questions?.length
              ? { questions: nextCard.metadata.questions }
              : {}),
            ...(nextCard.delivery ? { delivery: nextCard.delivery } : {}),
            ...(nextCard.metadata?.proof?.length ? { proof: nextCard.metadata.proof } : {}),
            ...(nextCard.sourceReferences?.length
              ? { sourceReferences: nextCard.sourceReferences }
              : {}),
            ...(customLinks.length > 0 ? { links: customLinks } : {}),
            ...(nextCard.agentId ? { agentId: nextCard.agentId } : {}),
            createdAt: existingMeta?.createdAt ?? nextCard.createdAt,
            updatedAt: now,
          };

          const nextRuntime: PersistedScratchRuntime = {
            version: 1,
            uuid: cardId,
            key: entry.key,
            contentHash: finalParsed.contentHash,
            revision: nextRevision,
            updatedAt: now,
            ...(nextCard.metadata?.claim ? { claim: nextCard.metadata.claim } : {}),
            ...(nextCard.execution ? { execution: nextCard.execution } : {}),
            ...(nextCard.events?.length ? { events: nextCard.events } : {}),
          };

          writeFileAtomic(
            scratchMetaPath(scratchMetaDir, entry.key),
            JSON.stringify(nextMeta, null, 2),
            TASKFOLD_FILE_STORE_FILE_MODE,
            guard.assertHeld,
          );
          writeFileAtomic(
            scratchRuntimePath(runtimeScratchDir, entry.key),
            JSON.stringify(nextRuntime, null, 2),
            TASKFOLD_FILE_STORE_FILE_MODE,
            guard.assertHeld,
          );
          if (entry.metaKey && entry.metaKey !== entry.key) {
            removeFileIfExists(scratchMetaPath(scratchMetaDir, entry.metaKey));
          }
          if (entry.runtimeKey && entry.runtimeKey !== entry.key) {
            removeFileIfExists(scratchRuntimePath(runtimeScratchDir, entry.runtimeKey));
          }
          cachedFingerprint = computeScratchDirectoryFingerprint();
          return true;
        });
      } catch (error) {
        if (isTaskfoldLockConflictError(error)) {
          onReject?.("lock-timeout");
          return false;
        }
        throw error;
      }
    },

    listVirtualMilestones(boardId: string): Array<{ key: string; value: PersistedTaskfoldMilestone }> {
      const resolved = resolveActiveScratchRoot();
      if (!resolved) return [];
      const features = listScratchFeatures(resolved.scratchRoot);
      return features.map((feature, index) => {
        const overview = parseScratchFeatureOverview(path.join(resolved.scratchRoot, feature), feature);
        const milestone: TaskfoldMilestone = {
          id: scratchMilestoneId(feature),
          boardId,
          title: overview.title,
          ...(overview.hasSpec || overview.hasMap
            ? {
                description: [
                  ...(overview.hasSpec ? [`.scratch/${feature}/spec.md`] : []),
                  ...(overview.hasMap ? [`.scratch/${feature}/map.md`] : []),
                ].join(" · "),
              }
            : {}),
          position: (index + 1) * 1000,
          state: "active",
          createdAt: overview.updatedAt,
          updatedAt: overview.updatedAt,
        };
        return { key: milestone.id, value: { version: 1, milestone } };
      });
    },

    lookupVirtualMilestone(
      id: string,
      boardId: string,
    ): PersistedTaskfoldMilestone | undefined {
      if (!isScratchVirtualMilestoneId(id)) return undefined;
      const feature = parseScratchMilestoneFeature(id);
      if (!feature) return undefined;
      const resolved = resolveActiveScratchRoot();
      if (!resolved) return undefined;
      const featureDir = path.join(resolved.scratchRoot, feature);
      if (!fs.existsSync(featureDir)) return undefined;
      const overview = parseScratchFeatureOverview(featureDir, feature);
      return {
        version: 1,
        milestone: {
          id: scratchMilestoneId(feature),
          boardId,
          title: overview.title,
          position: 1000,
          state: "active",
          createdAt: overview.updatedAt,
          updatedAt: overview.updatedAt,
        },
      };
    },
  };
}
