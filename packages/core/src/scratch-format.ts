// `mattpocock/skills` `.scratch/` Markdown 解析与零哨兵无损写回器。
// 只负责字符解析/重构与状态映射；不含文件锁与旁路存储。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { TaskfoldComment, TaskfoldStatus } from "./contract/index.js";
import { parseScratchIssueFileName, scratchCardUuid } from "./scratch-paths.js";
import { UNCONFIGURED_STATUS_REGISTRY, type TaskfoldStatusRegistry } from "./status-registry.js";

export const SCRATCH_TRIAGE_ROLES = [
  "needs-triage",
  "needs-info",
  "ready-for-agent",
  "ready-for-human",
  "wontfix",
  "claimed",
  "resolved",
] as const;

export type ScratchTriageRole = (typeof SCRATCH_TRIAGE_ROLES)[number];

export type ScratchTriageMapping = {
  toTracker: Record<ScratchTriageRole, string>;
  toRole: Record<string, ScratchTriageRole>;
};

export type ScratchBlockedByRef = {
  /** 原文中的引用字符串（例如 `#01` 或 `auth/04`）。 */
  raw: string;
  /** 所属特性 slug。 */
  feature: string;
  /** 编号（存在时）。 */
  issueNumber?: number;
  /** 规范化显示键 `<feature>#<NN>`（或原文小写）。 */
  key: string;
};

export type ParsedScratchIssue = {
  id: string;
  displayId: string;
  title: string;
  feature: string;
  issueNumber?: number;
  relativePath: string;
  fileName: string;
  scratchRoot: string;
  status: TaskfoldStatus;
  rawStatus?: string;
  labels: string[];
  typeTag?: string;
  blockedBy: ScratchBlockedByRef[];
  notes: string;
  comments: TaskfoldComment[];
  contentHash: string;
};

export type ScratchFeatureOverview = {
  feature: string;
  title: string;
  hasSpec: boolean;
  hasMap: boolean;
  specPath?: string;
  mapPath?: string;
  updatedAt: number;
};

const DEFAULT_TRIAGE_ROLE_ENTRIES: Record<ScratchTriageRole, string> = {
  "needs-triage": "needs-triage",
  "needs-info": "needs-info",
  "ready-for-agent": "ready-for-agent",
  "ready-for-human": "ready-for-human",
  wontfix: "wontfix",
  claimed: "claimed",
  resolved: "resolved",
};

const MANAGED_SCRATCH_STATUS_LABELS = new Set(["needs-info", "ready-for-agent", "ready-for-human"]);

function buildTriageMapping(overrides: Partial<Record<ScratchTriageRole, string>>): ScratchTriageMapping {
  const toTracker: Record<ScratchTriageRole, string> = {
    ...DEFAULT_TRIAGE_ROLE_ENTRIES,
    ...overrides,
  };
  const toRole: Record<string, ScratchTriageRole> = {};
  for (const role of SCRATCH_TRIAGE_ROLES) {
    toRole[role] = role;
    const mapped = toTracker[role].trim().toLowerCase();
    if (mapped) {
      toRole[mapped] = role;
    }
  }
  toRole["in-progress"] = "claimed";
  toRole["in_progress"] = "claimed";
  toRole["running"] = "claimed";
  toRole["done"] = "resolved";
  toRole["closed"] = "resolved";
  toRole["completed"] = "resolved";
  toRole["cancelled"] = "wontfix";
  toRole["canceled"] = "wontfix";
  return { toTracker, toRole };
}

export const DEFAULT_SCRATCH_TRIAGE_MAPPING: ScratchTriageMapping = buildTriageMapping({});

function cleanTableCell(raw: string): string {
  return raw.trim().replace(/^`+|`+$/g, "").trim();
}

/**
 * 解析仓库中的 `docs/agents/triage-labels.md` 默认 Markdown 映射表；
 * 文件不存在或不含规范两列表格时静默回退默认角色表。
 */
export function parseTriageLabelsConfig(repoRoot: string): ScratchTriageMapping {
  const filePath = path.join(repoRoot, "docs", "agents", "triage-labels.md");
  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return DEFAULT_SCRATCH_TRIAGE_MAPPING;
  }

  const overrides: Partial<Record<ScratchTriageRole, string>> = {};
  const lines = content.split(/\r?\n/);
  let inFence = false;
  let roleCol = -1;
  let trackerCol = -1;
  let sawSeparator = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(?:```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    if (!trimmed.includes("|")) {
      if (roleCol >= 0 && sawSeparator) {
        break;
      }
      continue;
    }
    const cells = trimmed
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map(cleanTableCell);
    if (cells.length < 2) {
      continue;
    }
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) {
      sawSeparator = roleCol >= 0 && trackerCol >= 0;
      continue;
    }
    if (roleCol < 0) {
      const idxRole = cells.findIndex((c) => /mattpocock|role|skills/i.test(c));
      const idxTracker = cells.findIndex((c) => /tracker|taskfold|target/i.test(c));
      if (idxRole >= 0 && idxTracker >= 0 && idxRole !== idxTracker) {
        roleCol = idxRole;
        trackerCol = idxTracker;
      }
      continue;
    }
    if (!sawSeparator) {
      continue;
    }
    const roleRaw = (cells[roleCol] ?? "").toLowerCase() as ScratchTriageRole;
    const trackerRaw = (cells[trackerCol] ?? "").trim();
    if ((SCRATCH_TRIAGE_ROLES as readonly string[]).includes(roleRaw) && trackerRaw) {
      overrides[roleRaw] = trackerRaw;
    }
  }

  return Object.keys(overrides).length > 0 ? buildTriageMapping(overrides) : DEFAULT_SCRATCH_TRIAGE_MAPPING;
}

export function hashScratchContent(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function pickStatusByPredicate(
  registry: TaskfoldStatusRegistry,
  preferredIds: readonly string[],
  fallbackPredicate: (def: { id: string; category: string; role?: string }) => boolean,
): TaskfoldStatus {
  for (const id of preferredIds) {
    if (registry.has(id)) {
      return id;
    }
  }
  return (
    registry.list.find(fallbackPredicate)?.id ??
    registry.defaultStatus
  );
}

export function mapScratchStatusToTaskfold(
  rawStatus: string | undefined,
  options: {
    registry?: TaskfoldStatusRegistry;
    triageMapping?: ScratchTriageMapping;
    extraLabels?: readonly string[];
  } = {},
): { status: TaskfoldStatus; labels: string[] } {
  const registry = options.registry ?? UNCONFIGURED_STATUS_REGISTRY;
  const mapping = options.triageMapping ?? DEFAULT_SCRATCH_TRIAGE_MAPPING;
  const baseLabels = (options.extraLabels ?? []).filter(
    (label) => !MANAGED_SCRATCH_STATUS_LABELS.has(label),
  );
  const cleaned = rawStatus?.trim().toLowerCase();
  if (!cleaned) {
    const todo = pickStatusByPredicate(registry, ["todo"], (d) => d.category === "unstarted" && d.role !== "intake");
    return { status: todo, labels: baseLabels };
  }

  const role = mapping.toRole[cleaned] ?? cleaned;
  switch (role) {
    case "needs-triage": {
      const triage = pickStatusByPredicate(
        registry,
        ["triage"],
        (d) => d.role === "intake" || d.category === "unstarted",
      );
      return { status: triage, labels: baseLabels };
    }
    case "needs-info": {
      const triage = pickStatusByPredicate(
        registry,
        ["triage", "todo"],
        (d) => d.role === "intake" || d.category === "unstarted",
      );
      return { status: triage, labels: [...baseLabels, "needs-info"] };
    }
    case "ready-for-human": {
      const todo = pickStatusByPredicate(
        registry,
        ["todo"],
        (d) => d.category === "unstarted" && d.role !== "intake",
      );
      return { status: todo, labels: [...baseLabels, "ready-for-human"] };
    }
    case "ready-for-agent": {
      const todo = pickStatusByPredicate(
        registry,
        ["todo"],
        (d) => d.category === "unstarted" && d.role !== "intake",
      );
      return { status: todo, labels: [...baseLabels, "ready-for-agent"] };
    }
    case "claimed": {
      const running = pickStatusByPredicate(
        registry,
        ["running"],
        (d) => d.category === "started" && d.role !== "review",
      );
      return { status: running, labels: baseLabels };
    }
    case "resolved": {
      const done = pickStatusByPredicate(registry, ["done"], (d) => d.category === "completed");
      return { status: done, labels: baseLabels };
    }
    case "wontfix": {
      const cancelled = pickStatusByPredicate(
        registry,
        ["cancelled"],
        (d) => d.category === "cancelled",
      );
      return { status: cancelled, labels: baseLabels };
    }
    default: {
      if (registry.has(cleaned)) {
        return { status: cleaned, labels: baseLabels };
      }
      const fallback = pickStatusByPredicate(registry, ["todo"], (d) => d.category === "unstarted");
      return { status: fallback, labels: baseLabels };
    }
  }
}

export function mapTaskfoldStatusToScratch(
  status: TaskfoldStatus,
  labels: readonly string[] = [],
  options: { registry?: TaskfoldStatusRegistry; triageMapping?: ScratchTriageMapping } = {},
): string {
  const registry = options.registry ?? UNCONFIGURED_STATUS_REGISTRY;
  const mapping = options.triageMapping ?? DEFAULT_SCRATCH_TRIAGE_MAPPING;
  if (registry.isCompleted(status)) {
    return mapping.toTracker.resolved;
  }
  if (registry.isCancelled(status)) {
    return mapping.toTracker.wontfix;
  }
  if (registry.isStarted(status)) {
    return mapping.toTracker.claimed;
  }
  const def = registry.get(status);
  if (labels.includes("needs-info")) {
    return mapping.toTracker["needs-info"];
  }
  if (labels.includes("ready-for-human")) {
    return mapping.toTracker["ready-for-human"];
  }
  if (def?.role === "intake") {
    return mapping.toTracker["needs-triage"];
  }
  return mapping.toTracker["ready-for-agent"];
}

type FenceTracker = {
  inFence: boolean;
  markerChar: string;
  markerLen: number;
};

function updateFenceState(tracker: FenceTracker, line: string): void {
  const match = /^\s*(`{3,}|~{3,})/.exec(line);
  if (!match) return;
  const token = match[1]!;
  if (!tracker.inFence) {
    tracker.inFence = true;
    tracker.markerChar = token[0]!;
    tracker.markerLen = token.length;
  } else if (token[0] === tracker.markerChar && token.length >= tracker.markerLen) {
    tracker.inFence = false;
  }
}

type MetaLineKey = "status" | "blockedBy" | "type" | "labels" | "priority";

type MetaLineMatch = {
  lineIndex: number;
  key: MetaLineKey;
  bold: boolean;
  value: string;
};

const META_KEY_PATTERNS: Array<{ key: MetaLineKey; pattern: RegExp }> = [
  { key: "status", pattern: /^(?:\*\*\s*Status:\s*\*\*|Status:)\s*(.*)$/i },
  { key: "blockedBy", pattern: /^(?:\*\*\s*Blocked\s+by:\s*\*\*|Blocked\s+by:)\s*(.*)$/i },
  { key: "type", pattern: /^(?:\*\*\s*Type:\s*\*\*|Type:)\s*(.*)$/i },
  { key: "labels", pattern: /^(?:\*\*\s*Labels?:\s*\*\*|Labels?:)\s*(.*)$/i },
  { key: "priority", pattern: /^(?:\*\*\s*Priority:\s*\*\*|Priority:)\s*(.*)$/i },
];

type StructureScan = {
  h1LineIndex: number;
  h1Prefix?: string;
  title: string;
  metaLines: Map<MetaLineKey, MetaLineMatch>;
  lastMetaLineIndex: number;
  commentsHeadingIndex: number;
  commentsEndIndex: number;
};

function scanScratchIssueLines(
  lines: readonly string[],
  fallbackTitle: string,
): StructureScan {
  const fence: FenceTracker = { inFence: false, markerChar: "", markerLen: 0 };
  let h1LineIndex = -1;
  let h1Prefix: string | undefined;
  let title = fallbackTitle;
  const metaLines = new Map<MetaLineKey, MetaLineMatch>();
  let lastMetaLineIndex = -1;
  let metaWindowClosed = false;
  let commentsHeadingIndex = -1;
  let commentsEndIndex = lines.length;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const wasInFence = fence.inFence;
    updateFenceState(fence, line);
    if (wasInFence || fence.inFence) {
      continue;
    }

    if (h1LineIndex < 0) {
      const h1 = /^#\s+(.+?)\s*$/.exec(line);
      if (h1) {
        h1LineIndex = i;
        const numbered = /^(\d+)\s*:\s*(.+)$/.exec(h1[1]!);
        if (numbered) {
          h1Prefix = numbered[1]!;
          title = numbered[2]!.trim();
        } else {
          title = h1[1]!.trim();
        }
        continue;
      }
    }

    if (commentsHeadingIndex >= 0) {
      if (/^#{1,2}\s+/.test(line)) {
        commentsEndIndex = i;
        break;
      }
      continue;
    }

    if (/^##\s+Comments\s*$/i.test(line.trim())) {
      metaWindowClosed = true;
      commentsHeadingIndex = i;
      continue;
    }

    if (/^#{1,6}\s+/.test(line)) {
      metaWindowClosed = true;
      continue;
    }

    if (h1LineIndex >= 0 && !metaWindowClosed) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      let matched = false;
      for (const spec of META_KEY_PATTERNS) {
        const m = spec.pattern.exec(trimmed);
        if (m) {
          if (!metaLines.has(spec.key)) {
            metaLines.set(spec.key, {
              lineIndex: i,
              key: spec.key,
              bold: trimmed.startsWith("**"),
              value: m[1]!.trim(),
            });
          }
          lastMetaLineIndex = i;
          matched = true;
          break;
        }
      }
      if (!matched) {
        metaWindowClosed = true;
      }
    }
  }

  return {
    h1LineIndex,
    ...(h1Prefix ? { h1Prefix } : {}),
    title,
    metaLines,
    lastMetaLineIndex,
    commentsHeadingIndex,
    commentsEndIndex,
  };
}

export function formatScratchDisplayIssueNumber(num: number | undefined, token?: string): string {
  if (token) return token;
  if (num === undefined) return "00";
  return num < 10 ? `0${num}` : String(num);
}

export function formatScratchCardDisplayId(
  feature: string,
  issueNumber?: number,
  token?: string,
): string {
  if (token) return `${feature}#${token}`;
  if (issueNumber !== undefined) {
    return `${feature}#${formatScratchDisplayIssueNumber(issueNumber)}`;
  }
  return feature;
}

export function parseBlockedByTokens(
  rawValue: string | undefined,
  defaultFeature: string,
): ScratchBlockedByRef[] {
  if (!rawValue) return [];
  const cleaned = rawValue.trim();
  if (!cleaned || /^(?:none(?:\s*\(.*\))?|n\/a|-)$/i.test(cleaned)) {
    return [];
  }
  const refs: ScratchBlockedByRef[] = [];
  const seen = new Set<string>();
  for (const part of cleaned.split(/[\s,;|]+/)) {
    const raw = part.trim().replace(/^\[|\]$/g, "");
    if (!raw || /^(?:none|and)$/i.test(raw)) continue;
    const cross = /^([a-z0-9._-]+)[/#](\d+)(?:-[a-z0-9._-]+)?$/i.exec(raw);
    if (cross) {
      const feature = cross[1]!;
      const num = Number.parseInt(cross[2]!, 10);
      const key = `${feature}#${formatScratchDisplayIssueNumber(num, cross[2]!.length >= 2 ? cross[2]! : undefined)}`.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ raw, feature, issueNumber: num, key });
      }
      continue;
    }
    const local = /^#?(\d+)(?:-[a-z0-9._-]+)?$/i.exec(raw);
    if (local) {
      const num = Number.parseInt(local[1]!, 10);
      const token = local[1]!.length >= 2 ? local[1]! : formatScratchDisplayIssueNumber(num);
      const key = `${defaultFeature}#${token}`.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ raw, feature: defaultFeature, issueNumber: num, key });
      }
      continue;
    }
    const fallbackKey = `${defaultFeature}#${raw}`.toLowerCase();
    if (!seen.has(fallbackKey)) {
      seen.add(fallbackKey);
      refs.push({ raw, feature: defaultFeature, key: fallbackKey });
    }
  }
  return refs;
}

function parseScratchComments(lines: readonly string[], scan: StructureScan): TaskfoldComment[] {
  if (scan.commentsHeadingIndex < 0) return [];
  const comments: TaskfoldComment[] = [];
  const bodyLines = lines.slice(scan.commentsHeadingIndex + 1, scan.commentsEndIndex);
  let index = 0;
  for (const line of bodyLines) {
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    if (!bullet) continue;
    const raw = bullet[1]!.trim();
    const dated = /^\[([^\]]+)\]\s*(?:\(([^)]+)\)\s*:)?\s*(.+)$/.exec(raw);
    if (dated) {
      const ts = Date.parse(dated[1]!);
      const author = dated[2]?.trim();
      const body = author ? `${author}: ${dated[3]!.trim()}` : dated[3]!.trim();
      comments.push({
        id: `scratch-comment-${index + 1}`,
        body,
        createdAt: Number.isFinite(ts) ? ts : 0,
      });
      index += 1;
      continue;
    }
    comments.push({
      id: `scratch-comment-${index + 1}`,
      body: raw,
      createdAt: 0,
    });
    index += 1;
  }
  return comments;
}

function buildBodyNotes(lines: readonly string[], scan: StructureScan): string {
  const skip = new Set<number>();
  if (scan.h1LineIndex >= 0) skip.add(scan.h1LineIndex);
  for (const meta of scan.metaLines.values()) {
    skip.add(meta.lineIndex);
  }
  const commentsRange =
    scan.commentsHeadingIndex >= 0
      ? { start: scan.commentsHeadingIndex, end: scan.commentsEndIndex }
      : undefined;

  const kept: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (skip.has(i)) continue;
    if (commentsRange && i >= commentsRange.start && i < commentsRange.end) continue;
    kept.push(lines[i]!);
  }
  return kept.join("\n").replace(/^\n+/, "").replace(/\n+$/, "");
}

export function parseScratchIssueMarkdown(
  content: string,
  context: {
    scratchRoot: string;
    feature: string;
    fileName: string;
    relativePath: string;
    triageMapping?: ScratchTriageMapping;
    registry?: TaskfoldStatusRegistry;
  },
): ParsedScratchIssue {
  const fileMeta = parseScratchIssueFileName(context.fileName);
  const lines = content.split(/\r?\n/);
  const scan = scanScratchIssueLines(lines, fileMeta.slug);
  const issueNumber =
    fileMeta.issueNumber ?? (scan.h1Prefix ? Number.parseInt(scan.h1Prefix, 10) : undefined);
  const displayId = formatScratchCardDisplayId(context.feature, issueNumber, fileMeta.token ?? scan.h1Prefix);

  const rawType = scan.metaLines.get("type")?.value.trim().toLowerCase() || undefined;
  const extraLabels: string[] = [];
  const labelsRaw = scan.metaLines.get("labels")?.value;
  if (labelsRaw) {
    for (const item of labelsRaw.split(",")) {
      const cleaned = item.trim();
      if (cleaned) extraLabels.push(cleaned);
    }
  }
  if (rawType) {
    const typeLabel = `wayfinder:${rawType}`;
    if (!extraLabels.includes(typeLabel)) {
      extraLabels.push(typeLabel);
    }
  }

  const rawStatus = scan.metaLines.get("status")?.value;
  const mappedStatus = mapScratchStatusToTaskfold(rawStatus, {
    registry: context.registry,
    triageMapping: context.triageMapping,
    extraLabels,
  });

  const blockedBy = parseBlockedByTokens(scan.metaLines.get("blockedBy")?.value, context.feature);
  const notes = buildBodyNotes(lines, scan);
  const comments = parseScratchComments(lines, scan);

  return {
    id: scratchCardUuid(context.scratchRoot, context.relativePath),
    displayId,
    title: scan.title,
    feature: context.feature,
    ...(issueNumber !== undefined ? { issueNumber } : {}),
    relativePath: context.relativePath,
    fileName: context.fileName,
    scratchRoot: context.scratchRoot,
    status: mappedStatus.status,
    ...(rawStatus !== undefined ? { rawStatus } : {}),
    labels: mappedStatus.labels,
    ...(rawType ? { typeTag: rawType } : {}),
    blockedBy,
    notes,
    comments,
    contentHash: hashScratchContent(content),
  };
}

function formatMetaLine(label: string, value: string, bold: boolean): string {
  return bold ? `**${label}:** ${value}` : `${label}: ${value}`;
}

export function patchScratchIssueMarkdown(
  existingContent: string,
  patch: {
    title?: string;
    notes?: string;
    status?: TaskfoldStatus;
    labels?: readonly string[];
    blockedBy?: readonly string[];
    addComments?: ReadonlyArray<{ body: string; author?: string; createdAt?: number }>;
    statusRegistry?: TaskfoldStatusRegistry;
    triageMapping?: ScratchTriageMapping;
  },
): string {
  const eol = existingContent.includes("\r\n") ? "\r\n" : "\n";
  const trailingNewline = existingContent.endsWith("\n");
  const lines = existingContent.split(/\r?\n/);
  if (trailingNewline && lines.at(-1) === "") {
    lines.pop();
  }
  const scan = scanScratchIssueLines(lines, "Untitled");
  const preferBold = [...scan.metaLines.values()].some((m) => m.bold);

  // 1. Replace or update body notes when notes is explicitly provided (preserving metadata & comments)
  let workingLines = [...lines];
  if (patch.notes !== undefined) {
    const headerLines: string[] = [];
    if (scan.h1LineIndex >= 0) {
      headerLines.push(workingLines[scan.h1LineIndex]!);
    }
    const metaIndices = [...scan.metaLines.values()]
      .map((m) => m.lineIndex)
      .toSorted((a, b) => a - b);
    if (metaIndices.length > 0) {
      if (headerLines.length > 0) headerLines.push("");
      for (const idx of metaIndices) {
        headerLines.push(workingLines[idx]!);
      }
    }
    const commentsLines =
      scan.commentsHeadingIndex >= 0
        ? workingLines.slice(scan.commentsHeadingIndex, scan.commentsEndIndex)
        : [];
    const noteBody = patch.notes.replace(/^\n+|\n+$/g, "");
    workingLines = [
      ...headerLines,
      ...(noteBody ? ["", ...noteBody.split(/\r?\n/)] : []),
      ...(commentsLines.length > 0 ? ["", ...commentsLines] : []),
    ];
  }

  // Re-scan workingLines after any notes rebuild so line indices are exact.
  const currentScan = scanScratchIssueLines(workingLines, scan.title);

  // 2. Title update
  if (patch.title !== undefined) {
    const cleanTitle = patch.title.trim();
    const headingText = currentScan.h1Prefix
      ? `# ${currentScan.h1Prefix}: ${cleanTitle}`
      : `# ${cleanTitle}`;
    if (currentScan.h1LineIndex >= 0) {
      workingLines[currentScan.h1LineIndex] = headingText;
    } else {
      workingLines.unshift(headingText, "");
    }
  }

  // Re-scan if title insertion shifted line numbers
  const afterTitleScan = scanScratchIssueLines(workingLines, scan.title);

  const upsertMetaLine = (key: MetaLineKey, label: string, value: string): void => {
    const latestScan = scanScratchIssueLines(workingLines, afterTitleScan.title);
    const existing = latestScan.metaLines.get(key);
    if (existing) {
      workingLines[existing.lineIndex] = formatMetaLine(label, value, existing.bold);
      return;
    }
    const formatted = formatMetaLine(label, value, preferBold);
    if (latestScan.lastMetaLineIndex >= 0) {
      workingLines.splice(latestScan.lastMetaLineIndex + 1, 0, formatted);
      return;
    }
    if (latestScan.h1LineIndex >= 0) {
      const insertAt = latestScan.h1LineIndex + 1;
      const needsGap = workingLines[insertAt] !== "";
      workingLines.splice(insertAt, 0, ...(needsGap ? [formatted, ""] : [formatted]));
      return;
    }
    workingLines.unshift(formatted, "");
  };

  // 3. Status update
  if (patch.status !== undefined) {
    const scratchStatus = mapTaskfoldStatusToScratch(patch.status, patch.labels ?? [], {
      registry: patch.statusRegistry,
      triageMapping: patch.triageMapping,
    });
    upsertMetaLine("status", "Status", scratchStatus);
  }

  // 4. Blocked by update
  if (patch.blockedBy !== undefined) {
    const blockedText =
      patch.blockedBy.length === 0 ? "None (can start immediately)" : patch.blockedBy.join(", ");
    upsertMetaLine("blockedBy", "Blocked by", blockedText);
  }

  // 5. Append comments
  if (patch.addComments && patch.addComments.length > 0) {
    const commentLines = patch.addComments.map((entry) => {
      const stamp = new Date(entry.createdAt ?? Date.now()).toISOString().slice(0, 16).replace("T", " ");
      const authorPart = entry.author?.trim() ? ` (${entry.author.trim()}):` : ":";
      return `- [${stamp}]${authorPart} ${entry.body.trim().replace(/\s*\r?\n\s*/g, " ")}`;
    });
    const latestScan = scanScratchIssueLines(workingLines, afterTitleScan.title);
    if (latestScan.commentsHeadingIndex >= 0) {
      let insertAt = latestScan.commentsEndIndex;
      while (insertAt > latestScan.commentsHeadingIndex + 1 && workingLines[insertAt - 1] === "") {
        insertAt -= 1;
      }
      workingLines.splice(insertAt, 0, ...commentLines);
    } else {
      if (workingLines.length > 0 && workingLines.at(-1) !== "") {
        workingLines.push("");
      }
      workingLines.push("## Comments", ...commentLines);
    }
  }

  return `${workingLines.join(eol)}${trailingNewline || workingLines.length > 0 ? eol : ""}`;
}

export function extractFirstMarkdownHeading(content: string): string | undefined {
  const fence: FenceTracker = { inFence: false, markerChar: "", markerLen: 0 };
  for (const line of content.split(/\r?\n/)) {
    const wasInFence = fence.inFence;
    updateFenceState(fence, line);
    if (wasInFence || fence.inFence) continue;
    const m = /^#\s+(.+?)\s*$/.exec(line);
    if (m) return m[1]!.trim();
  }
  return undefined;
}

export function parseScratchFeatureOverview(featureDir: string, feature: string): ScratchFeatureOverview {
  const specPath = path.join(featureDir, "spec.md");
  const mapPath = path.join(featureDir, "map.md");
  let specText: string | undefined;
  let mapText: string | undefined;
  let updatedAt = 0;

  try {
    updatedAt = Math.max(updatedAt, fs.statSync(featureDir).mtimeMs);
  } catch {
    // ignore missing
  }
  if (fs.existsSync(specPath)) {
    try {
      specText = fs.readFileSync(specPath, "utf8");
      updatedAt = Math.max(updatedAt, fs.statSync(specPath).mtimeMs);
    } catch {
      specText = undefined;
    }
  }
  if (fs.existsSync(mapPath)) {
    try {
      mapText = fs.readFileSync(mapPath, "utf8");
      updatedAt = Math.max(updatedAt, fs.statSync(mapPath).mtimeMs);
    } catch {
      mapText = undefined;
    }
  }

  const title =
    (specText ? extractFirstMarkdownHeading(specText) : undefined) ??
    (mapText ? extractFirstMarkdownHeading(mapText) : undefined) ??
    feature;

  return {
    feature,
    title,
    hasSpec: specText !== undefined,
    hasMap: mapText !== undefined,
    ...(specText !== undefined ? { specPath } : {}),
    ...(mapText !== undefined ? { mapPath } : {}),
    updatedAt: Math.trunc(updatedAt || Date.now()),
  };
}
