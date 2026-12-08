// 5 客户端 MCP 配置（Claude Code / Codex / VS Code / Antigravity / DeepSeek Harness）
// 的路径解析与非破坏性增删查改。所有用户级路径均按调用期传入的 `env` 实时解析，
// 确保测试中覆盖 `HOME` 时完全隔离真实宿主配置。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TaskfoldCliError } from "./errors.js";
import { gitTopLevel } from "./project.js";

export const MCP_CLIENT_IDS = ["claude", "codex", "vscode", "antigravity", "dsh"] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];
export type McpConfigScope = "project" | "user";

export type McpEntryCommand = {
  node: string;
  script: string;
  dataDir?: string;
  appHtmlPath?: string;
};

export type McpClientReport = {
  client: McpClientId;
  scope: McpConfigScope;
  path: string;
  action: "created" | "updated" | "removed" | "unchanged" | "status" | "skipped";
  configured: boolean;
  note?: string;
};

const ANTIGRAVITY_PROJECT_SKIP_NOTE =
  "Antigravity only supports user-level MCP configuration; rerun with `--scope user` or `npm run install:antigravity`.";

const DSH_PLUGIN_NAME = "@deepseek-ai/dsh-mcp-client";
const DSH_PLUGIN_ID = "taskfold-mcp";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function jsonDeepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== typeof right || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => jsonDeepEqual(item, right[index]));
  }
  if (typeof left === "object" && typeof right === "object") {
    const leftObj = left as Record<string, unknown>;
    const rightObj = right as Record<string, unknown>;
    const leftKeys = Object.keys(leftObj).filter((key) => leftObj[key] !== undefined);
    const rightKeys = Object.keys(rightObj).filter((key) => rightObj[key] !== undefined);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    return leftKeys.every(
      (key) => Object.hasOwn(rightObj, key) && jsonDeepEqual(leftObj[key], rightObj[key]),
    );
  }
  return false;
}

function arraysEqual(left: readonly string[] | undefined, right: readonly string[]): boolean {
  return Boolean(left && left.length === right.length && left.every((item, index) => item === right[index]));
}

export function resolveHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.HOME?.trim() || env.USERPROFILE?.trim();
  return path.resolve(fromEnv || os.homedir());
}

function resolveVscodeUserConfigDir(homeDir: string, env: NodeJS.ProcessEnv): string {
  const xdg = env.XDG_CONFIG_HOME?.trim();
  if (xdg) {
    return path.resolve(xdg);
  }
  if (process.platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support");
  }
  if (process.platform === "win32") {
    const appData = env.APPDATA?.trim();
    return appData ? path.resolve(appData) : path.join(homeDir, "AppData", "Roaming");
  }
  return path.join(homeDir, ".config");
}

export function buildMcpEntryArgs(entry: McpEntryCommand): string[] {
  return [
    entry.script,
    "mcp",
    ...(entry.dataDir ? ["--data-dir", entry.dataDir] : []),
    ...(entry.appHtmlPath ? ["--app-html", entry.appHtmlPath] : []),
  ];
}

export function resolveMcpTargetClients(
  client: McpClientId | "all",
  scope: McpConfigScope,
): McpClientId[] {
  if (client !== "all") {
    return [client];
  }
  return scope === "project" ? ["claude", "codex", "vscode", "dsh"] : [...MCP_CLIENT_IDS];
}

export function resolveMcpTargetPath(
  client: McpClientId,
  scope: McpConfigScope,
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): string {
  const env = options.env ?? process.env;
  const homeDir = resolveHomeDir(env);
  const root = scope === "project" ? (gitTopLevel(options.cwd) ?? path.resolve(options.cwd)) : homeDir;

  switch (client) {
    case "claude":
      return scope === "project" ? path.join(root, ".mcp.json") : path.join(homeDir, ".claude.json");
    case "vscode":
      return scope === "project"
        ? path.join(root, ".vscode", "mcp.json")
        : path.join(resolveVscodeUserConfigDir(homeDir, env), "Code", "User", "mcp.json");
    case "codex":
      return path.join(root, ".codex", "config.toml");
    case "dsh":
      return path.join(root, ".dsh", "taskfold-mcp.patch.yml");
    case "antigravity":
      return path.join(homeDir, ".gemini", "config", "plugins", "taskfold", "mcp_config.json");
  }
}

function readUtf8Strict(filePath: string): string | undefined {
  if (!fs.existsSync(filePath)) {
    return undefined;
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new TaskfoldCliError(
      "REJECTED",
      `${filePath} exists and is not a regular file (nothing was changed).`,
      { path: filePath },
    );
  }
  const raw = fs.readFileSync(filePath);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    throw new TaskfoldCliError(
      "REJECTED",
      `${filePath} is not valid UTF-8 text; fix it by hand first (nothing was changed).`,
      { path: filePath },
    );
  }
  if (text.includes("\0")) {
    throw new TaskfoldCliError(
      "REJECTED",
      `${filePath} contains NUL bytes and is not valid text (nothing was changed).`,
      { path: filePath },
    );
  }
  return text;
}

function writeFileAtomicSync(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, content, "utf8");
  fs.renameSync(temp, filePath);
}

// ---------------------------------------------------------------------------
// JSON 配置（claude / vscode / antigravity）
// ---------------------------------------------------------------------------

type JsonMcpClient = "claude" | "vscode" | "antigravity";

function jsonLayoutFor(client: JsonMcpClient, entry?: McpEntryCommand) {
  const args = entry ? buildMcpEntryArgs(entry) : [];
  switch (client) {
    case "claude":
      return {
        containerKey: "mcpServers",
        entryKey: "taskfold",
        value: entry ? { command: entry.node, args } : undefined,
      };
    case "vscode":
      return {
        containerKey: "servers",
        entryKey: "taskfold",
        value: entry ? { type: "stdio", command: entry.node, args } : undefined,
      };
    case "antigravity":
      return {
        containerKey: "mcpServers",
        entryKey: "board",
        value: entry ? { command: entry.node, args } : undefined,
      };
  }
}

function parseJsonObject(raw: string | undefined, filePath: string): Record<string, unknown> {
  if (raw === undefined) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (isPlainObject(parsed)) {
      return parsed;
    }
  } catch {
    // 统一落入 REJECTED
  }
  throw new TaskfoldCliError(
    "REJECTED",
    `${filePath} is not a JSON object; fix it by hand first (nothing was changed).`,
    { path: filePath },
  );
}

function parseJsonContainer(
  root: Record<string, unknown>,
  containerKey: string,
  filePath: string,
): Record<string, unknown> {
  const existing = root[containerKey];
  if (existing === undefined) {
    return {};
  }
  if (isPlainObject(existing)) {
    return existing;
  }
  throw new TaskfoldCliError(
    "REJECTED",
    `${filePath} has non-object "${containerKey}"; fix it by hand first (nothing was changed).`,
    { path: filePath },
  );
}

export function upsertJsonMcpConfig(
  raw: string | undefined,
  client: JsonMcpClient,
  entry: McpEntryCommand,
  filePath = `${client}.json`,
): { content: string; changed: boolean } {
  const layout = jsonLayoutFor(client, entry);
  const root = parseJsonObject(raw, filePath);
  const container = parseJsonContainer(root, layout.containerKey, filePath);

  if (Object.hasOwn(container, layout.entryKey) && jsonDeepEqual(container[layout.entryKey], layout.value)) {
    return { content: raw ?? "", changed: false };
  }

  const nextRoot: Record<string, unknown> = {
    ...root,
    [layout.containerKey]: {
      ...container,
      [layout.entryKey]: layout.value,
    },
  };
  return { content: `${JSON.stringify(nextRoot, null, 2)}\n`, changed: true };
}

export function removeJsonMcpConfig(
  raw: string | undefined,
  client: JsonMcpClient,
  filePath = `${client}.json`,
): { content: string; changed: boolean } {
  if (raw === undefined) {
    return { content: "", changed: false };
  }
  const layout = jsonLayoutFor(client);
  const root = parseJsonObject(raw, filePath);
  const container = parseJsonContainer(root, layout.containerKey, filePath);
  if (!Object.hasOwn(container, layout.entryKey)) {
    return { content: raw, changed: false };
  }

  const nextContainer = { ...container };
  delete nextContainer[layout.entryKey];
  const nextRoot = { ...root };
  if (Object.keys(nextContainer).length > 0) {
    nextRoot[layout.containerKey] = nextContainer;
  } else {
    delete nextRoot[layout.containerKey];
  }
  return { content: `${JSON.stringify(nextRoot, null, 2)}\n`, changed: true };
}

export function hasJsonMcpConfig(
  raw: string | undefined,
  client: JsonMcpClient,
  filePath = `${client}.json`,
): boolean {
  if (raw === undefined) {
    return false;
  }
  const layout = jsonLayoutFor(client);
  const root = parseJsonObject(raw, filePath);
  const container = parseJsonContainer(root, layout.containerKey, filePath);
  return Object.hasOwn(container, layout.entryKey);
}

// ---------------------------------------------------------------------------
// Codex TOML（.codex/config.toml）非破坏性解析与更新
// ---------------------------------------------------------------------------

type TomlScanState = {
  multiline: '"""' | "'''" | null;
  bracketDepth: number;
  braceDepth: number;
};

type TomlSectionHeader = {
  lineIndex: number;
  path: string[];
  isArrayTable: boolean;
};

type TomlAssignment = {
  keyPath: string[];
  startLine: number;
  endLine: number;
  rhsText: string;
};

type ParsedToml = {
  eol: "\n" | "\r\n";
  lines: string[];
  headers: TomlSectionHeader[];
  assignments: TomlAssignment[];
};

function rejectToml(filePath: string, detail: string): never {
  throw new TaskfoldCliError(
    "REJECTED",
    `${filePath} is not valid TOML (${detail}); fix it by hand first (nothing was changed).`,
    { path: filePath },
  );
}

function skipTomlMultiline(
  line: string,
  start: number,
  delim: '"""' | "'''",
): { nextIndex: number; closed: boolean } {
  let i = start;
  while (i < line.length) {
    if (delim === '"""' && line[i] === "\\") {
      i += 2;
      continue;
    }
    if (line.startsWith(delim, i)) {
      let extra = 0;
      while (extra < 2 && line[i + 3 + extra] === delim[0]) {
        extra += 1;
      }
      return { nextIndex: i + 3 + extra, closed: true };
    }
    i += 1;
  }
  return { nextIndex: line.length, closed: false };
}

function readTomlBasicString(line: string, start: number, filePath: string): { value: string; nextIndex: number } {
  let out = "";
  let i = start + 1;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '"') {
      return { value: out, nextIndex: i + 1 };
    }
    if (ch === "\\") {
      const esc = line[i + 1];
      if (esc === undefined) {
        rejectToml(filePath, "unterminated escape in string");
      }
      switch (esc) {
        case "b":
          out += "\b";
          i += 2;
          break;
        case "t":
          out += "\t";
          i += 2;
          break;
        case "n":
          out += "\n";
          i += 2;
          break;
        case "f":
          out += "\f";
          i += 2;
          break;
        case "r":
          out += "\r";
          i += 2;
          break;
        case '"':
          out += '"';
          i += 2;
          break;
        case "\\":
          out += "\\";
          i += 2;
          break;
        case "u":
        case "U": {
          const hexLen = esc === "u" ? 4 : 8;
          const hex = line.slice(i + 2, i + 2 + hexLen);
          if (!new RegExp(`^[0-9a-fA-F]{${hexLen}}$`).test(hex)) {
            rejectToml(filePath, `invalid unicode escape \\${esc}${hex}`);
          }
          out += String.fromCodePoint(Number.parseInt(hex, 16));
          i += 2 + hexLen;
          break;
        }
        default:
          rejectToml(filePath, `invalid escape \\${esc}`);
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  rejectToml(filePath, "unterminated double-quoted string");
}

function readTomlLiteralString(line: string, start: number, filePath: string): { value: string; nextIndex: number } {
  const end = line.indexOf("'", start + 1);
  if (end < 0) {
    rejectToml(filePath, "unterminated single-quoted string");
  }
  return { value: line.slice(start + 1, end), nextIndex: end + 1 };
}

function parseTomlKeySegments(
  line: string,
  start: number,
  stopChars: string,
  filePath: string,
): { segments: string[]; nextIndex: number } {
  const segments: string[] = [];
  let i = start;
  while (i < line.length) {
    while (i < line.length && (line[i] === " " || line[i] === "\t")) i += 1;
    if (i >= line.length || stopChars.includes(line[i]!)) {
      break;
    }
    let seg = "";
    if (line[i] === '"') {
      const parsed = readTomlBasicString(line, i, filePath);
      seg = parsed.value;
      i = parsed.nextIndex;
    } else if (line[i] === "'") {
      const parsed = readTomlLiteralString(line, i, filePath);
      seg = parsed.value;
      i = parsed.nextIndex;
    } else {
      const bareStart = i;
      while (i < line.length && /[A-Za-z0-9_-]/.test(line[i]!)) i += 1;
      if (i === bareStart) {
        rejectToml(filePath, `unexpected character '${line[i]}' in key`);
      }
      seg = line.slice(bareStart, i);
    }
    segments.push(seg);
    while (i < line.length && (line[i] === " " || line[i] === "\t")) i += 1;
    if (i < line.length && line[i] === ".") {
      i += 1;
      continue;
    }
    if (i < line.length && stopChars.includes(line[i]!)) {
      break;
    }
    rejectToml(filePath, "expected '.' or delimiter after key segment");
  }
  if (segments.length === 0) {
    rejectToml(filePath, "empty key");
  }
  return { segments, nextIndex: i };
}

function scanTomlRhsFragment(line: string, start: number, state: TomlScanState, filePath: string): void {
  let i = start;
  while (i < line.length) {
    if (state.multiline !== null) {
      const res = skipTomlMultiline(line, i, state.multiline);
      i = res.nextIndex;
      if (res.closed) {
        state.multiline = null;
      }
      continue;
    }
    const ch = line[i]!;
    if (ch === "#") {
      break;
    }
    if (line.startsWith('"""', i)) {
      state.multiline = '"""';
      i += 3;
      continue;
    }
    if (line.startsWith("'''", i)) {
      state.multiline = "'''";
      i += 3;
      continue;
    }
    if (ch === '"') {
      i = readTomlBasicString(line, i, filePath).nextIndex;
      continue;
    }
    if (ch === "'") {
      i = readTomlLiteralString(line, i, filePath).nextIndex;
      continue;
    }
    if (ch === "[") {
      state.bracketDepth += 1;
    } else if (ch === "]") {
      state.bracketDepth -= 1;
      if (state.bracketDepth < 0) {
        rejectToml(filePath, "unmatched ']'");
      }
    } else if (ch === "{") {
      state.braceDepth += 1;
    } else if (ch === "}") {
      state.braceDepth -= 1;
      if (state.braceDepth < 0) {
        rejectToml(filePath, "unmatched '}'");
      }
    }
    i += 1;
  }
}

function parseTomlDocument(content: string, filePath: string): ParsedToml {
  const eol: "\n" | "\r\n" = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.length === 0 ? [] : content.split(/\r?\n/);
  const state: TomlScanState = { multiline: null, bracketDepth: 0, braceDepth: 0 };
  const headers: TomlSectionHeader[] = [];
  const assignments: TomlAssignment[] = [];
  let activeAssignment: { keyPath: string[]; startLine: number; rhsChunks: string[] } | null = null;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!;
    let cursor = 0;

    if (state.multiline !== null) {
      const res = skipTomlMultiline(line, 0, state.multiline);
      cursor = res.nextIndex;
      if (!res.closed) {
        activeAssignment?.rhsChunks.push(line);
        continue;
      }
      state.multiline = null;
      if (activeAssignment) {
        activeAssignment.rhsChunks.push(line);
        scanTomlRhsFragment(line, cursor, state, filePath);
        if (state.multiline === null && state.bracketDepth === 0 && state.braceDepth === 0) {
          assignments.push({
            keyPath: activeAssignment.keyPath,
            startLine: activeAssignment.startLine,
            endLine: lineIndex,
            rhsText: activeAssignment.rhsChunks.join("\n"),
          });
          activeAssignment = null;
        }
        continue;
      }
    }

    if (activeAssignment) {
      activeAssignment.rhsChunks.push(line);
      scanTomlRhsFragment(line, 0, state, filePath);
      if (state.multiline === null && state.bracketDepth === 0 && state.braceDepth === 0) {
        assignments.push({
          keyPath: activeAssignment.keyPath,
          startLine: activeAssignment.startLine,
          endLine: lineIndex,
          rhsText: activeAssignment.rhsChunks.join("\n"),
        });
        activeAssignment = null;
      }
      continue;
    }

    while (cursor < line.length && (line[cursor] === " " || line[cursor] === "\t")) cursor += 1;
    if (cursor >= line.length || line[cursor] === "#") {
      continue;
    }

    if (line[cursor] === "[") {
      const isArrayTable = line[cursor + 1] === "[";
      const innerStart = cursor + (isArrayTable ? 2 : 1);
      const { segments, nextIndex } = parseTomlKeySegments(line, innerStart, "]", filePath);
      const closeSeq = isArrayTable ? "]]" : "]";
      if (!line.startsWith(closeSeq, nextIndex)) {
        rejectToml(filePath, `expected closing '${closeSeq}' in table header`);
      }
      let after = nextIndex + closeSeq.length;
      while (after < line.length && (line[after] === " " || line[after] === "\t")) after += 1;
      if (after < line.length && line[after] !== "#") {
        rejectToml(filePath, "unexpected trailing content after table header");
      }
      headers.push({ lineIndex, path: segments, isArrayTable });
      continue;
    }

    const { segments, nextIndex } = parseTomlKeySegments(line, cursor, "=", filePath);
    if (line[nextIndex] !== "=") {
      rejectToml(filePath, "expected '=' in key assignment");
    }
    const rhsInline = line.slice(nextIndex + 1);
    scanTomlRhsFragment(line, nextIndex + 1, state, filePath);
    if (state.multiline === null && state.bracketDepth === 0 && state.braceDepth === 0) {
      if (!rhsInline.replace(/#.*$/, "").trim()) {
        rejectToml(filePath, `missing value for key '${segments.join(".")}'`);
      }
      assignments.push({
        keyPath: segments,
        startLine: lineIndex,
        endLine: lineIndex,
        rhsText: rhsInline,
      });
    } else {
      activeAssignment = {
        keyPath: segments,
        startLine: lineIndex,
        rhsChunks: [rhsInline],
      };
    }
  }

  if (state.multiline !== null || state.bracketDepth !== 0 || state.braceDepth !== 0) {
    rejectToml(filePath, "unclosed multiline string, array, or inline table");
  }

  return { eol, lines, headers, assignments };
}

function parseTomlStringValue(rhsText: string, filePath: string): string | undefined {
  const trimmed = rhsText.trim();
  if (trimmed.startsWith('"') && !trimmed.startsWith('"""')) {
    const parsed = readTomlBasicString(trimmed, 0, filePath);
    const rest = trimmed.slice(parsed.nextIndex).trim();
    if (!rest || rest.startsWith("#")) {
      return parsed.value;
    }
  }
  if (trimmed.startsWith("'") && !trimmed.startsWith("'''")) {
    const parsed = readTomlLiteralString(trimmed, 0, filePath);
    const rest = trimmed.slice(parsed.nextIndex).trim();
    if (!rest || rest.startsWith("#")) {
      return parsed.value;
    }
  }
  return undefined;
}

function parseTomlStringArrayValue(rhsText: string, filePath: string): string[] | undefined {
  const trimmed = rhsText.trim();
  if (!trimmed.startsWith("[")) {
    return undefined;
  }
  const items: string[] = [];
  let i = 1;
  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i]!)) i += 1;
    if (trimmed[i] === "#") {
      const nl = trimmed.indexOf("\n", i);
      if (nl < 0) return undefined;
      i = nl + 1;
      continue;
    }
    if (trimmed[i] === "]") {
      const rest = trimmed.slice(i + 1).trim();
      return !rest || rest.startsWith("#") ? items : undefined;
    }
    if (trimmed[i] === '"') {
      const parsed = readTomlBasicString(trimmed, i, filePath);
      items.push(parsed.value);
      i = parsed.nextIndex;
    } else if (trimmed[i] === "'") {
      const parsed = readTomlLiteralString(trimmed, i, filePath);
      items.push(parsed.value);
      i = parsed.nextIndex;
    } else {
      return undefined;
    }
    while (i < trimmed.length && /\s/.test(trimmed[i]!)) i += 1;
    if (trimmed[i] === "#") {
      const nl = trimmed.indexOf("\n", i);
      if (nl < 0) return undefined;
      i = nl + 1;
      while (i < trimmed.length && /\s/.test(trimmed[i]!)) i += 1;
    }
    if (trimmed[i] === ",") {
      i += 1;
      continue;
    }
    if (trimmed[i] === "]") {
      const rest = trimmed.slice(i + 1).trim();
      return !rest || rest.startsWith("#") ? items : undefined;
    }
    return undefined;
  }
  return undefined;
}

function isTaskfoldTomlSection(header: TomlSectionHeader, includeSubtables: boolean): boolean {
  if (header.isArrayTable || header.path[0] !== "mcp_servers" || header.path[1] !== "taskfold") {
    return false;
  }
  return includeSubtables ? header.path.length >= 2 : header.path.length === 2;
}

function findLastSectionContentLine(lines: readonly string[], headerLine: number, sectionEnd: number): number {
  for (let idx = sectionEnd - 1; idx > headerLine; idx -= 1) {
    const trimmed = lines[idx]!.trim();
    if (trimmed !== "" && !trimmed.startsWith("#")) {
      return idx;
    }
  }
  return headerLine;
}

function joinTomlLines(lines: readonly string[], eol: "\n" | "\r\n"): string {
  const cleaned = [...lines];
  while (cleaned.length > 0 && cleaned[0]!.trim() === "") {
    cleaned.shift();
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1]!.trim() === "") {
    cleaned.pop();
  }
  return cleaned.length === 0 ? "" : `${cleaned.join(eol)}${eol}`;
}

export function upsertCodexMcpToml(
  content: string,
  entry: McpEntryCommand,
  filePath = "config.toml",
): { content: string; changed: boolean } {
  const parsed = parseTomlDocument(content, filePath);
  const desiredArgs = buildMcpEntryArgs(entry);
  const commandLine = `command = ${JSON.stringify(entry.node)}`;
  const argsLine = `args = [${desiredArgs.map((arg) => JSON.stringify(arg)).join(", ")}]`;

  const matches = parsed.headers
    .map((header, index) => ({
      header,
      sectionEnd: parsed.headers[index + 1]?.lineIndex ?? parsed.lines.length,
    }))
    .filter(({ header }) => isTaskfoldTomlSection(header, false));

  if (matches.length > 1) {
    rejectToml(filePath, "duplicate [mcp_servers.taskfold] section");
  }

  if (matches.length === 0) {
    const nextLines = [...parsed.lines];
    while (nextLines.length > 0 && nextLines[nextLines.length - 1]!.trim() === "") {
      nextLines.pop();
    }
    if (nextLines.length > 0) {
      nextLines.push("");
    }
    nextLines.push("[mcp_servers.taskfold]", commandLine, argsLine);
    return { content: `${nextLines.join(parsed.eol)}${parsed.eol}`, changed: true };
  }

  const section = matches[0]!;
  const sectionAssignments = parsed.assignments.filter(
    (assignment) => assignment.startLine > section.header.lineIndex && assignment.endLine < section.sectionEnd,
  );
  const cmdAssignment = sectionAssignments.find(
    (assignment) => assignment.keyPath.length === 1 && assignment.keyPath[0] === "command",
  );
  const argsAssignment = sectionAssignments.find(
    (assignment) => assignment.keyPath.length === 1 && assignment.keyPath[0] === "args",
  );

  const existingCommand = cmdAssignment ? parseTomlStringValue(cmdAssignment.rhsText, filePath) : undefined;
  const existingArgs = argsAssignment ? parseTomlStringArrayValue(argsAssignment.rhsText, filePath) : undefined;
  if (existingCommand === entry.node && arraysEqual(existingArgs, desiredArgs)) {
    return { content, changed: false };
  }

  // 从后向前替换行区间，避免前面的索引偏移。
  const nextLines = [...parsed.lines];
  const replacements: Array<{ start: number; end: number; insert: string[] }> = [];
  if (cmdAssignment) {
    replacements.push({ start: cmdAssignment.startLine, end: cmdAssignment.endLine, insert: [commandLine] });
  }
  if (argsAssignment) {
    replacements.push({ start: argsAssignment.startLine, end: argsAssignment.endLine, insert: [argsLine] });
  }
  replacements.sort((left, right) => right.start - left.start);
  for (const op of replacements) {
    nextLines.splice(op.start, op.end - op.start + 1, ...op.insert);
  }

  // 如果原区块缺少 command 或 args，补在 header 后面。
  const missing: string[] = [];
  if (!cmdAssignment) missing.push(commandLine);
  if (!argsAssignment) missing.push(argsLine);
  if (missing.length > 0) {
    nextLines.splice(section.header.lineIndex + 1, 0, ...missing);
  }

  return { content: joinTomlLines(nextLines, parsed.eol), changed: true };
}

export function removeCodexMcpToml(
  content: string,
  filePath = "config.toml",
): { content: string; changed: boolean } {
  if (!content) {
    return { content: "", changed: false };
  }
  const parsed = parseTomlDocument(content, filePath);
  const ranges = parsed.headers
    .map((header, index) => ({
      header,
      sectionEnd: parsed.headers[index + 1]?.lineIndex ?? parsed.lines.length,
    }))
    .filter(({ header }) => isTaskfoldTomlSection(header, true))
    .map(({ header, sectionEnd }) => ({
      start: header.lineIndex,
      end: findLastSectionContentLine(parsed.lines, header.lineIndex, sectionEnd),
    }));

  if (ranges.length === 0) {
    return { content, changed: false };
  }

  const nextLines = [...parsed.lines];
  for (const range of ranges.toSorted((left, right) => right.start - left.start)) {
    let deleteCount = range.end - range.start + 1;
    // 同时收掉紧跟在其后的一行多余空行，防止删除后出现双空行。
    if (
      range.start > 0 &&
      nextLines[range.start - 1]?.trim() === "" &&
      nextLines[range.end + 1]?.trim() === ""
    ) {
      deleteCount += 1;
    }
    nextLines.splice(range.start, deleteCount);
  }

  return { content: joinTomlLines(nextLines, parsed.eol), changed: true };
}

export function hasCodexMcpToml(content: string, filePath = "config.toml"): boolean {
  if (!content) {
    return false;
  }
  const parsed = parseTomlDocument(content, filePath);
  return parsed.headers.some((header) => isTaskfoldTomlSection(header, false));
}

// ---------------------------------------------------------------------------
// DSH Cordis Patch YAML（.dsh/taskfold-mcp.patch.yml）非破坏性读写
// ---------------------------------------------------------------------------

function formatYamlScalar(value: string): string {
  if (/^[A-Za-z0-9_./][A-Za-z0-9_./-]*$/.test(value) && !/^(?:true|false|yes|no|on|off|null|~)$/i.test(value)) {
    return value;
  }
  return JSON.stringify(value);
}

function parseYamlScalar(raw: string): string | boolean | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return undefined;
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed.startsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return typeof parsed === "string" ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed.replace(/\s+#.*$/, "");
}

function renderDshTaskfoldInsertItem(entry: McpEntryCommand, itemIndent: string): string[] {
  const args = buildMcpEntryArgs(entry);
  const pad2 = `${itemIndent}  `;
  const pad4 = `${itemIndent}    `;
  const pad6 = `${itemIndent}      `;
  return [
    `${itemIndent}- id: ${DSH_PLUGIN_ID}`,
    `${pad2}name: '${DSH_PLUGIN_NAME}'`,
    `${pad2}config:`,
    `${pad4}serverName: taskfold`,
    `${pad4}transport: stdio`,
    `${pad4}command: ${formatYamlScalar(entry.node)}`,
    `${pad4}args:`,
    ...args.map((arg) => `${pad6}- ${formatYamlScalar(arg)}`),
    `${pad4}failOnStartupError: false`,
  ];
}

function renderDshTopLevelBlock(entry: McpEntryCommand): string[] {
  return ["- insert:", ...renderDshTaskfoldInsertItem(entry, "    ")];
}

type DshPatchMatch = {
  blockIndex: number;
  childStartLine: number;
  childEndLine: number;
  childIndent: string;
  onlyChildInBlock: boolean;
  lines: string[];
};

function parseDshTopBlocks(
  content: string,
  filePath: string,
): { headerLines: string[]; blocks: string[][]; isEmptyListOnly: boolean } {
  const rawLines = content.length === 0 ? [] : content.split(/\r?\n/);
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const headerLines: string[] = [];
  const blocks: string[][] = [];
  let isEmptyListOnly = false;
  let current: string[] | null = null;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (current === null) {
      if (trimmed === "" || trimmed.startsWith("#")) {
        headerLines.push(line);
        continue;
      }
      if (trimmed === "[]" && blocks.length === 0) {
        isEmptyListOnly = true;
        continue;
      }
      if (/^-\s/.test(line) || line === "-") {
        current = [line];
        blocks.push(current);
        continue;
      }
      throw new TaskfoldCliError(
        "REJECTED",
        `${filePath} must be a YAML sequence of Cordis patch entries; fix it by hand first (nothing was changed).`,
        { path: filePath },
      );
    }

    if (/^-\s/.test(line) || line === "-") {
      current = [line];
      blocks.push(current);
    } else if (trimmed === "" || trimmed.startsWith("#") || /^\s+/.test(line)) {
      current.push(line);
    } else {
      throw new TaskfoldCliError(
        "REJECTED",
        `${filePath} contains unexpected top-level YAML syntax; fix it by hand first (nothing was changed).`,
        { path: filePath },
      );
    }
  }

  return { headerLines, blocks, isEmptyListOnly };
}

function findDshTaskfoldMatch(blocks: readonly string[][]): DshPatchMatch | undefined {
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex]!;
    if (!/^-\s+insert:\s*(?:#.*)?$/.test(block[0]!.trimEnd())) {
      continue;
    }

    const childRanges: Array<{ start: number; end: number; indent: string }> = [];
    let childIndent: string | undefined;

    for (let i = 1; i < block.length; i += 1) {
      const line = block[i]!;
      const itemMatch = /^(\s+)-\s+/.exec(line);
      if (!itemMatch) {
        continue;
      }
      const indent = itemMatch[1]!;
      if (childIndent === undefined) {
        childIndent = indent;
      }
      if (indent.length === childIndent.length) {
        if (childRanges.length > 0) {
          childRanges[childRanges.length - 1]!.end = i - 1;
        }
        childRanges.push({ start: i, end: block.length - 1, indent });
      }
    }

    for (const range of childRanges) {
      const slice = block.slice(range.start, range.end + 1);
      const hasTaskfoldId = slice.some((line) => {
        const match = /^\s*(?:-\s+)?id:\s*(.+)$/.exec(line);
        return Boolean(match && parseYamlScalar(match[1]!) === DSH_PLUGIN_ID);
      });
      if (hasTaskfoldId) {
        return {
          blockIndex,
          childStartLine: range.start,
          childEndLine: range.end,
          childIndent: range.indent,
          onlyChildInBlock: childRanges.length === 1,
          lines: slice,
        };
      }
    }
  }
  return undefined;
}

function dshMatchEqualsEntry(match: DshPatchMatch, entry: McpEntryCommand): boolean {
  const desiredArgs = buildMcpEntryArgs(entry);
  let name: string | boolean | undefined;
  let serverName: string | boolean | undefined;
  let transport: string | boolean | undefined;
  let command: string | boolean | undefined;
  let failOnStartupError: string | boolean | undefined;
  let parsedArgs: string[] | undefined;

  for (let i = 0; i < match.lines.length; i += 1) {
    const line = match.lines[i]!;
    const kv = /^(\s*)(?:-\s+)?([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const indentLen = kv[1]!.length;
    const key = kv[2]!;
    const rawVal = kv[3]!;
    switch (key) {
      case "name":
        name = parseYamlScalar(rawVal);
        break;
      case "serverName":
        serverName = parseYamlScalar(rawVal);
        break;
      case "transport":
        transport = parseYamlScalar(rawVal);
        break;
      case "command":
        command = parseYamlScalar(rawVal);
        break;
      case "failOnStartupError":
        failOnStartupError = parseYamlScalar(rawVal);
        break;
      case "args": {
        const trimmedVal = rawVal.trim();
        if (trimmedVal.startsWith("[")) {
          try {
            const parsed = JSON.parse(trimmedVal) as unknown;
            if (Array.isArray(parsed) && parsed.every((v) => typeof v === "string")) {
              parsedArgs = parsed;
            }
          } catch {
            // ignore
          }
          break;
        }
        const collected: string[] = [];
        for (let j = i + 1; j < match.lines.length; j += 1) {
          const itemLine = match.lines[j]!;
          if (itemLine.trim() === "" || itemLine.trim().startsWith("#")) continue;
          const itemIndent = /^(\s*)/.exec(itemLine)?.[1]?.length ?? 0;
          if (itemIndent <= indentLen) break;
          const seqMatch = /^\s*-\s+(.+)$/.exec(itemLine);
          if (!seqMatch) break;
          const itemVal = parseYamlScalar(seqMatch[1]!);
          if (typeof itemVal === "string") {
            collected.push(itemVal);
          }
        }
        parsedArgs = collected;
        break;
      }
      default:
        break;
    }
  }

  return (
    name === DSH_PLUGIN_NAME &&
    serverName === "taskfold" &&
    transport === "stdio" &&
    command === entry.node &&
    failOnStartupError === false &&
    arraysEqual(parsedArgs, desiredArgs)
  );
}

export function upsertDshMcpPatchYaml(
  content: string,
  entry: McpEntryCommand,
  filePath = "taskfold-mcp.patch.yml",
): { content: string; changed: boolean } {
  const { headerLines, blocks } = parseDshTopBlocks(content, filePath);
  const match = findDshTaskfoldMatch(blocks);

  if (match && dshMatchEqualsEntry(match, entry)) {
    return { content, changed: false };
  }

  const nextBlocks = blocks.map((block) => [...block]);
  if (match) {
    if (match.onlyChildInBlock) {
      nextBlocks[match.blockIndex] = renderDshTopLevelBlock(entry);
    } else {
      const targetBlock = nextBlocks[match.blockIndex]!;
      targetBlock.splice(
        match.childStartLine,
        match.childEndLine - match.childStartLine + 1,
        ...renderDshTaskfoldInsertItem(entry, match.childIndent),
      );
    }
  } else {
    nextBlocks.push(renderDshTopLevelBlock(entry));
  }

  const outLines = [...headerLines, ...nextBlocks.flat()];
  return { content: `${outLines.join("\n")}\n`, changed: true };
}

export function removeDshMcpPatchYaml(
  content: string,
  filePath = "taskfold-mcp.patch.yml",
): { content: string; changed: boolean } {
  if (!content) {
    return { content: "", changed: false };
  }
  const { headerLines, blocks } = parseDshTopBlocks(content, filePath);
  const match = findDshTaskfoldMatch(blocks);
  if (!match) {
    return { content, changed: false };
  }

  const nextBlocks = blocks.map((block) => [...block]);
  if (match.onlyChildInBlock) {
    nextBlocks.splice(match.blockIndex, 1);
  } else {
    const targetBlock = nextBlocks[match.blockIndex]!;
    targetBlock.splice(match.childStartLine, match.childEndLine - match.childStartLine + 1);
  }

  const outLines = nextBlocks.length > 0 ? [...headerLines, ...nextBlocks.flat()] : [...headerLines, "[]"];
  return { content: `${outLines.join("\n")}\n`, changed: true };
}

export function hasDshMcpPatchYaml(content: string, filePath = "taskfold-mcp.patch.yml"): boolean {
  if (!content) {
    return false;
  }
  const { blocks } = parseDshTopBlocks(content, filePath);
  return Boolean(findDshTaskfoldMatch(blocks));
}

// ---------------------------------------------------------------------------
// 统一按客户端执行的 install / uninstall / status
// ---------------------------------------------------------------------------

function noteForClient(client: McpClientId, targetPath: string): string | undefined {
  if (client === "dsh") {
    return `Run with: dsh <profile> --patch ${targetPath}`;
  }
  return undefined;
}

function applyClientConfig(
  client: McpClientId,
  raw: string | undefined,
  entry: McpEntryCommand,
  filePath: string,
): { content: string; changed: boolean } {
  switch (client) {
    case "claude":
    case "vscode":
    case "antigravity":
      return upsertJsonMcpConfig(raw, client, entry, filePath);
    case "codex":
      return upsertCodexMcpToml(raw ?? "", entry, filePath);
    case "dsh":
      return upsertDshMcpPatchYaml(raw ?? "", entry, filePath);
  }
}

function removeClientConfig(
  client: McpClientId,
  raw: string | undefined,
  filePath: string,
): { content: string; changed: boolean } {
  switch (client) {
    case "claude":
    case "vscode":
    case "antigravity":
      return removeJsonMcpConfig(raw, client, filePath);
    case "codex":
      return removeCodexMcpToml(raw ?? "", filePath);
    case "dsh":
      return removeDshMcpPatchYaml(raw ?? "", filePath);
  }
}

function isClientConfigured(client: McpClientId, raw: string | undefined, filePath: string): boolean {
  switch (client) {
    case "claude":
    case "vscode":
    case "antigravity":
      return hasJsonMcpConfig(raw, client, filePath);
    case "codex":
      return hasCodexMcpToml(raw ?? "", filePath);
    case "dsh":
      return hasDshMcpPatchYaml(raw ?? "", filePath);
  }
}

export function installMcpClients(options: {
  client: McpClientId | "all";
  scope: McpConfigScope;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  entry: McpEntryCommand;
  dryRun?: boolean;
}): McpClientReport[] {
  const dryRun = options.dryRun === true;
  const targets = resolveMcpTargetClients(options.client, options.scope);
  return targets.map((client) => {
    const targetPath = resolveMcpTargetPath(client, options.scope, {
      cwd: options.cwd,
      env: options.env,
    });
    if (client === "antigravity" && options.scope === "project") {
      return {
        client,
        scope: options.scope,
        path: targetPath,
        action: "skipped",
        configured: false,
        note: ANTIGRAVITY_PROJECT_SKIP_NOTE,
      };
    }

    const raw = readUtf8Strict(targetPath);
    const { content, changed } = applyClientConfig(client, raw, options.entry, targetPath);
    const existed = raw !== undefined;
    if (changed && !dryRun) {
      writeFileAtomicSync(targetPath, content);
    }
    const action: McpClientReport["action"] = changed ? (existed ? "updated" : "created") : "unchanged";
    const note = noteForClient(client, targetPath);
    return {
      client,
      scope: options.scope,
      path: targetPath,
      action,
      configured: true,
      ...(note ? { note } : {}),
    };
  });
}

export function uninstallMcpClients(options: {
  client: McpClientId | "all";
  scope: McpConfigScope;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  dryRun?: boolean;
}): McpClientReport[] {
  const dryRun = options.dryRun === true;
  const targets = resolveMcpTargetClients(options.client, options.scope);
  return targets.map((client) => {
    const targetPath = resolveMcpTargetPath(client, options.scope, {
      cwd: options.cwd,
      env: options.env,
    });
    if (client === "antigravity" && options.scope === "project") {
      return {
        client,
        scope: options.scope,
        path: targetPath,
        action: "skipped",
        configured: false,
        note: ANTIGRAVITY_PROJECT_SKIP_NOTE,
      };
    }

    const raw = readUtf8Strict(targetPath);
    const { content, changed } = removeClientConfig(client, raw, targetPath);
    if (changed && !dryRun) {
      writeFileAtomicSync(targetPath, content);
    }
    const configured = changed ? false : isClientConfigured(client, raw, targetPath);
    return {
      client,
      scope: options.scope,
      path: targetPath,
      action: changed ? "removed" : "unchanged",
      configured,
    };
  });
}

export function statusMcpClients(options: {
  client: McpClientId | "all";
  scope: McpConfigScope;
  cwd: string;
  env?: NodeJS.ProcessEnv;
}): McpClientReport[] {
  const targets = resolveMcpTargetClients(options.client, options.scope);
  return targets.map((client) => {
    const targetPath = resolveMcpTargetPath(client, options.scope, {
      cwd: options.cwd,
      env: options.env,
    });
    if (client === "antigravity" && options.scope === "project") {
      return {
        client,
        scope: options.scope,
        path: targetPath,
        action: "skipped",
        configured: false,
        note: ANTIGRAVITY_PROJECT_SKIP_NOTE,
      };
    }

    const raw = readUtf8Strict(targetPath);
    const configured = isClientConfigured(client, raw, targetPath);
    const note = configured ? noteForClient(client, targetPath) : undefined;
    return {
      client,
      scope: options.scope,
      path: targetPath,
      action: "status",
      configured,
      ...(note ? { note } : {}),
    };
  });
}
