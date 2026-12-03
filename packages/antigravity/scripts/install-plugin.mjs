// 安装 @taskfold/antigravity 插件到 Antigravity 插件目录（默认 ~/.gemini/config/plugins/taskfold）：
// 1. 解析并校验本机 Node.js >= 24.16.0（检查 TASKFOLD_NODE_BIN、process.execPath、PATH、~/.nvm/versions/node/）。
// 2. 将真实文件（零软链）原子写入目标目录，并在 bin/run-taskfold-mcp.sh 中锁定已验证的 Node 路径（0o755）。
// 3. 如未传 --dry-run / --no-refresh 且存在 ANTIGRAVITY_LS_ADDRESS 与 ANTIGRAVITY_CSRF_TOKEN，
//    使用 node:http 直连调用 RefreshMcpServers（绕过代理），连接失败仅告警不误报安装失败。
//
// 用法：`node scripts/install-plugin.mjs [--target <dir>] [--dry-run] [--no-refresh]`
import { execFileSync } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_TEMPLATE_DIR = path.join(PACKAGE_DIR, "plugin-template");
const DEFAULT_DIST_DIR = path.join(PACKAGE_DIR, "dist");
const DEFAULT_TARGET_DIR = path.join(os.homedir(), ".gemini", "config", "plugins", "taskfold");
const NODE_BIN_PLACEHOLDER = "__TASKFOLD_NODE_BIN__";
const MIN_NODE_MAJOR = 24;
const MIN_NODE_MINOR = 16;
const REFRESH_SERVER_NAME = "taskfold_board";
const REFRESH_PATH = "/exa.language_server_pb.LanguageServerService/RefreshMcpServers";

/** 解析语义化版本号（如 `v24.22.1` 或 `24.16.0`）。 */
export function parseNodeSemver(versionText) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(versionText ?? "").trim());
  if (!match) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    raw: `${match[1]}.${match[2]}.${match[3]}`,
  };
}

/** 校验 Node 版本是否满足 `>= 24.16.0`。 */
export function isSupportedNodeSemver(parsed) {
  if (!parsed) {
    return false;
  }
  return parsed.major > MIN_NODE_MAJOR || (parsed.major === MIN_NODE_MAJOR && parsed.minor >= MIN_NODE_MINOR);
}

function compareSemverDesc(a, b) {
  return b.major - a.major || b.minor - a.minor || b.patch - a.patch;
}

function probeNodeCandidate(candidatePath) {
  if (!candidatePath) {
    return null;
  }
  const resolved = path.resolve(candidatePath);
  try {
    const stat = fsSync.statSync(resolved);
    if (!stat.isFile()) {
      return null;
    }
    fsSync.accessSync(resolved, fsSync.constants.X_OK);
    const versionOut = execFileSync(resolved, ["-p", "process.versions.node"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const parsed = parseNodeSemver(versionOut);
    if (!isSupportedNodeSemver(parsed)) {
      return null;
    }
    return { path: resolved, version: parsed.raw };
  } catch {
    return null;
  }
}

/**
 * 按优先级探测满足 `>= 24.16.0` 的本机 Node 可执行路径：
 * `TASKFOLD_NODE_BIN` -> `process.execPath` -> `PATH` -> `~/.nvm/versions/node/`（按版本降序）。
 */
export async function resolveSupportedNodeBinary() {
  const candidates = [];
  const seen = new Set();
  const pushCandidate = (candidate) => {
    if (!candidate) {
      return;
    }
    const resolved = path.resolve(candidate);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      candidates.push(resolved);
    }
  };

  if (process.env.TASKFOLD_NODE_BIN) {
    const explicit = probeNodeCandidate(process.env.TASKFOLD_NODE_BIN);
    if (explicit) {
      return explicit;
    }
    console.warn(
      `[install-plugin] Warning: TASKFOLD_NODE_BIN='${process.env.TASKFOLD_NODE_BIN}' is missing or < ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0; probing fallback.`,
    );
  }

  pushCandidate(process.execPath);

  if (process.env.PATH) {
    for (const dir of process.env.PATH.split(path.delimiter)) {
      if (dir) {
        pushCandidate(path.join(dir, "node"));
      }
    }
  }

  const nvmDir = path.join(os.homedir(), ".nvm", "versions", "node");
  try {
    const entries = await fs.readdir(nvmDir, { withFileTypes: true });
    const parsedEntries = entries
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => ({
        name: entry.name,
        semver: parseNodeSemver(entry.name),
      }))
      .filter((entry) => isSupportedNodeSemver(entry.semver))
      .sort((a, b) => compareSemverDesc(a.semver, b.semver));
    for (const entry of parsedEntries) {
      pushCandidate(path.join(nvmDir, entry.name, "bin", "node"));
    }
  } catch {
    // ~/.nvm/versions/node 不存在时静默跳过
  }

  for (const candidate of candidates) {
    const found = probeNodeCandidate(candidate);
    if (found) {
      return found;
    }
  }

  throw new Error(
    `未找到满足 >= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 的 Node.js 可执行文件（已检查 TASKFOLD_NODE_BIN、process.execPath、PATH 与 ${nvmDir}）。`,
  );
}

/** 收集待安装的真实文件清单，校验模板与构建产物完整无缺。 */
async function collectInstallPlan(distDir, nodeBinPath) {
  const requiredFiles = [
    path.join(PLUGIN_TEMPLATE_DIR, "plugin.json"),
    path.join(PLUGIN_TEMPLATE_DIR, "mcp_config.json"),
    path.join(PLUGIN_TEMPLATE_DIR, "assets", "logo.svg"),
    path.join(PLUGIN_TEMPLATE_DIR, "bin", "run-taskfold-mcp.sh"),
    path.join(PLUGIN_TEMPLATE_DIR, "skills", "taskfold-board", "SKILL.md"),
    path.join(PLUGIN_TEMPLATE_DIR, "rules", "AGENTS.md"),
    path.join(distDir, "app.html"),
    path.join(distDir, "mcp-server.mjs"),
  ];

  for (const filePath of requiredFiles) {
    try {
      const realPath = await fs.realpath(filePath);
      const stat = await fs.stat(realPath);
      if (!stat.isFile() || stat.size === 0) {
        throw new Error(`文件无效或为空: ${filePath}`);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `缺少安装所需文件 ${filePath}（如尚未构建请先运行 npm run build:antigravity）：${detail}`,
      );
    }
  }

  // 验证 manifest 与包装脚本占位符
  JSON.parse(await fs.readFile(path.join(PLUGIN_TEMPLATE_DIR, "plugin.json"), "utf8"));
  const mcpConfig = JSON.parse(await fs.readFile(path.join(PLUGIN_TEMPLATE_DIR, "mcp_config.json"), "utf8"));
  if (!mcpConfig?.mcpServers?.board) {
    throw new Error("mcp_config.json 缺少 mcpServers.board");
  }

  const wrapperRaw = await fs.readFile(path.join(PLUGIN_TEMPLATE_DIR, "bin", "run-taskfold-mcp.sh"), "utf8");
  if (!wrapperRaw.includes(NODE_BIN_PLACEHOLDER)) {
    throw new Error(`bin/run-taskfold-mcp.sh 缺少占位符 ${NODE_BIN_PLACEHOLDER}`);
  }
  const wrapperRendered = wrapperRaw.split(NODE_BIN_PLACEHOLDER).join(nodeBinPath);

  const operations = [];
  async function walkTemplate(currentDir, relativeBase) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = path.join(currentDir, entry.name);
      const relPath = relativeBase ? path.join(relativeBase, entry.name) : entry.name;
      const realSrcPath = await fs.realpath(srcPath);
      const stat = await fs.stat(realSrcPath);
      if (stat.isDirectory()) {
        await walkTemplate(realSrcPath, relPath);
      } else if (stat.isFile()) {
        if (relPath === path.join("bin", "run-taskfold-mcp.sh")) {
          operations.push({
            relPath,
            kind: "text",
            content: wrapperRendered,
            mode: 0o755,
          });
        } else {
          const executable = (stat.mode & 0o111) !== 0 || entry.name.endsWith(".sh");
          operations.push({
            relPath,
            kind: "copy",
            srcPath: realSrcPath,
            mode: executable ? 0o755 : 0o644,
          });
        }
      }
    }
  }

  await walkTemplate(PLUGIN_TEMPLATE_DIR, "");
  operations.push(
    {
      relPath: path.join("dist", "app.html"),
      kind: "copy",
      srcPath: await fs.realpath(path.join(distDir, "app.html")),
      mode: 0o644,
    },
    {
      relPath: path.join("dist", "mcp-server.mjs"),
      kind: "copy",
      srcPath: await fs.realpath(path.join(distDir, "mcp-server.mjs")),
      mode: 0o755,
    },
  );

  operations.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return operations;
}

/** 原子将安装清单中的真实文件写入目标插件目录（绝不建软链）。 */
async function writeTargetAtomically(targetDir, operations) {
  const parentDir = path.dirname(targetDir);
  const baseName = path.basename(targetDir);
  await fs.mkdir(parentDir, { recursive: true });
  const stagingDir = await fs.mkdtemp(path.join(parentDir, `.${baseName}.staging-`));
  await fs.chmod(stagingDir, 0o755);

  try {
    for (const op of operations) {
      const destPath = path.join(stagingDir, op.relPath);
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      if (op.kind === "text") {
        await fs.writeFile(destPath, op.content, { encoding: "utf8", mode: op.mode });
      } else {
        await fs.copyFile(op.srcPath, destPath);
      }
      await fs.chmod(destPath, op.mode);
    }

    const targetExists = await fs.lstat(targetDir).then(
      () => true,
      (error) => {
        if (error && error.code === "ENOENT") {
          return false;
        }
        throw error;
      },
    );

    if (!targetExists) {
      await fs.rename(stagingDir, targetDir);
      return;
    }

    const backupDir = path.join(parentDir, `.${baseName}.backup-${process.pid}-${Date.now()}`);
    await fs.rename(targetDir, backupDir);
    try {
      await fs.rename(stagingDir, targetDir);
    } catch (error) {
      await fs.rename(backupDir, targetDir).catch(() => {});
      throw error;
    }
    await fs.rm(backupDir, { recursive: true, force: true });
  } catch (error) {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

/** 使用 node:http/https 直连（绕过 HTTP_PROXY）调用 RefreshMcpServers。 */
export function refreshAntigravityMcpServer(params = {}) {
  const lsAddress = (params.lsAddress ?? process.env.ANTIGRAVITY_LS_ADDRESS ?? "").trim();
  const csrfToken = (params.csrfToken ?? process.env.ANTIGRAVITY_CSRF_TOKEN ?? "").trim();
  if (!lsAddress || !csrfToken) {
    return Promise.resolve({
      attempted: false,
      ok: false,
      reason: "ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN not set",
    });
  }

  const baseUrl = /^https?:\/\//i.test(lsAddress) ? lsAddress : `http://${lsAddress}`;
  const url = new URL(REFRESH_PATH, baseUrl);
  const transport = url.protocol === "https:" ? https : http;
  const payload = JSON.stringify({ serverName: REFRESH_SERVER_NAME });

  return new Promise((resolve) => {
    const req = transport.request(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload, "utf8"),
          "x-codeium-csrf-token": csrfToken,
        },
        timeout: 5000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          const status = res.statusCode ?? 0;
          resolve({
            attempted: true,
            ok: status >= 200 && status < 300,
            status,
            body,
          });
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("request timeout after 5000ms"));
    });
    req.on("error", (error) => {
      resolve({
        attempted: true,
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      });
    });

    req.write(payload);
    req.end();
  });
}

export async function installAntigravityPlugin(options = {}) {
  const targetDir = path.resolve(options.target ?? DEFAULT_TARGET_DIR);
  const distDir = path.resolve(options.distDir ?? DEFAULT_DIST_DIR);
  const dryRun = Boolean(options.dryRun);
  const noRefresh = Boolean(options.noRefresh);

  const node = await resolveSupportedNodeBinary();
  const operations = await collectInstallPlan(distDir, node.path);

  if (dryRun) {
    console.log(
      [
        `[install-plugin] Dry run — no files written:`,
        `  target: ${targetDir}`,
        `  node:   ${node.path} (v${node.version})`,
        `  files (${operations.length}):`,
        ...operations.map((op) => `    - ${op.relPath} (0${op.mode.toString(8)})`),
      ].join("\n"),
    );
    return {
      dryRun: true,
      targetDir,
      node,
      files: operations.map((op) => op.relPath),
      refresh: { attempted: false, ok: false, reason: "dry-run" },
    };
  }

  await writeTargetAtomically(targetDir, operations);
  console.log(
    [
      `[install-plugin] Installed Taskfold plugin to ${targetDir}:`,
      `  node:  ${node.path} (v${node.version})`,
      `  files: ${operations.length} real files written (no symlinks)`,
    ].join("\n"),
  );

  let refreshResult = { attempted: false, ok: false, reason: "no-refresh" };
  if (!noRefresh) {
    refreshResult = await refreshAntigravityMcpServer();
    if (!refreshResult.attempted) {
      console.log(`[install-plugin] Refresh skipped: ${refreshResult.reason}.`);
    } else if (refreshResult.ok) {
      console.log(
        `[install-plugin] RefreshMcpServers(${REFRESH_SERVER_NAME}) succeeded (HTTP ${refreshResult.status})${
          refreshResult.body ? `: ${refreshResult.body.trim()}` : "."
        }`,
      );
    } else {
      console.warn(
        `[install-plugin] Warning: RefreshMcpServers(${REFRESH_SERVER_NAME}) failed (${
          refreshResult.status ? `HTTP ${refreshResult.status}` : refreshResult.reason
        }${refreshResult.body ? `: ${refreshResult.body.trim()}` : ""}); plugin files remain installed.`,
      );
    }
  } else {
    console.log("[install-plugin] Refresh skipped (--no-refresh).");
  }

  return {
    dryRun: false,
    targetDir,
    node,
    files: operations.map((op) => op.relPath),
    refresh: refreshResult,
  };
}

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      "dist-dir": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      "no-refresh": { type: "boolean", default: false },
    },
    strict: true,
  });

  installAntigravityPlugin({
    target: values.target,
    distDir: values["dist-dir"],
    dryRun: values["dry-run"] || process.env.npm_config_dry_run === "true",
    noRefresh: values["no-refresh"] || process.env.npm_config_no_refresh === "true",
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
