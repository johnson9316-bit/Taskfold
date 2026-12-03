// 构建 @taskfold/antigravity 插件产物：
// 1. 前端单文件 MCP App：把 packages/ui/src/antigravity-index.ts 打成 browser IIFE（write: false），
//    转义内联 JS/CSS 危险序列并写为单文件 HTML `dist/app.html`（硬校验 < 10 MiB、无外链）。
// 2. 后端 stdio MCP server：把 packages/antigravity/src/bin/mcp-server.ts 打成自包含 ESM
//    `dist/mcp-server.mjs`（target: node24），注入 createRequire banner 以兼容 CJS 依赖（如 proper-lockfile）。
// 3. 同步复制 `plugin-template/**` 真实文件到 `dist/plugin/`，并拷贝 `app.html` 与 `mcp-server.mjs`
//    到 `dist/plugin/dist/`，使 `dist/plugin/` 成为完整可核验的自包含插件目录（零软链）。
//
// 用法：`node scripts/build.mjs [--outdir <dir>]`
import * as esbuild from "esbuild";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_DIR = path.resolve(PACKAGE_DIR, "..", "..");
const UI_ENTRY = path.join(ROOT_DIR, "packages", "ui", "src", "antigravity-index.ts");
const MCP_SERVER_ENTRY = path.join(PACKAGE_DIR, "src", "bin", "mcp-server.ts");
const PLUGIN_TEMPLATE_DIR = path.join(PACKAGE_DIR, "plugin-template");
const MAX_APP_HTML_BYTES = 10 * 1024 * 1024;

/** 转义内联 `<script>` 中的关闭标签与 HTML 注释起始符，防止浏览器提前截断脚本。 */
export function escapeInlineJs(js) {
  return js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

/** 转义内联 `<style>` 中的关闭标签，防止浏览器提前截断样式块。 */
export function escapeInlineCss(css) {
  return css.replace(/<\/(style)/gi, "<\\/$1");
}

/** 生成完全自包含的单文件 MCP App HTML。 */
export function buildSingleFileAppHtml(js, css) {
  const escapedJs = escapeInlineJs(js);
  const escapedCss = escapeInlineCss(css);

  if (/<\/script/i.test(escapedJs)) {
    throw new Error("内联 JS 转义后仍残留 </script 序列");
  }
  if (/<!--/.test(escapedJs)) {
    throw new Error("内联 JS 转义后仍残留 <!-- 序列");
  }
  if (/<\/style/i.test(escapedCss)) {
    throw new Error("内联 CSS 转义后仍残留 </style 序列");
  }

  const styleBlock = escapedCss.length > 0 ? `\n<style>${escapedCss}</style>` : "";
  const html = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `<title>Taskfold</title>${styleBlock}`,
    "</head>",
    "<body>",
    `<script>${escapedJs}</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");

  const shellOnly = html
    .replace(/<script>[\s\S]*?<\/script>/gi, "")
    .replace(/<style>[\s\S]*?<\/style>/gi, "");

  if (/<script\b[^>]*\bsrc\b/i.test(shellOnly) || /<link\b[^>]*\brel\s*=\s*["']?stylesheet/i.test(shellOnly)) {
    throw new Error("app.html 禁止包含外链 <script src> 或 <link rel=\"stylesheet\">");
  }

  const byteLength = Buffer.byteLength(html, "utf8");
  if (byteLength === 0) {
    throw new Error("生成的 app.html 为空");
  }
  if (byteLength >= MAX_APP_HTML_BYTES) {
    throw new Error(`app.html 体积 ${byteLength} 字节，达到或超过 10 MiB (${MAX_APP_HTML_BYTES} 字节) 上限`);
  }

  return { html, byteLength };
}

/** 递归复制真实文件到目标目录，不保留或创建任何软链接。 */
async function copyRealTree(srcDir, destDir) {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    const realSrcPath = await fs.realpath(srcPath);
    const stat = await fs.stat(realSrcPath);
    if (stat.isDirectory()) {
      await copyRealTree(realSrcPath, destPath);
    } else if (stat.isFile()) {
      await fs.copyFile(realSrcPath, destPath);
      const isExecutable = (stat.mode & 0o111) !== 0 || entry.name.endsWith(".sh");
      await fs.chmod(destPath, isExecutable ? 0o755 : 0o644);
    }
  }
}

async function validateTemplateManifests() {
  const pluginJson = JSON.parse(await fs.readFile(path.join(PLUGIN_TEMPLATE_DIR, "plugin.json"), "utf8"));
  if (!pluginJson || typeof pluginJson !== "object" || typeof pluginJson.name !== "string") {
    throw new Error("plugin-template/plugin.json 缺少有效的 name 字段");
  }
  const mcpConfig = JSON.parse(await fs.readFile(path.join(PLUGIN_TEMPLATE_DIR, "mcp_config.json"), "utf8"));
  if (!mcpConfig?.mcpServers?.board) {
    throw new Error("plugin-template/mcp_config.json 必须包含 mcpServers.board 配置");
  }
}

export async function buildAntigravityPlugin(options = {}) {
  const outDir = path.resolve(options.outdir ?? path.join(PACKAGE_DIR, "dist"));
  const appHtmlOutfile = path.join(outDir, "app.html");
  const mcpServerOutfile = path.join(outDir, "mcp-server.mjs");
  const pluginOutDir = path.join(outDir, "plugin");
  const pluginDistDir = path.join(pluginOutDir, "dist");

  await validateTemplateManifests();
  await fs.mkdir(outDir, { recursive: true });

  // 1. 打包前端 MCP App 并内联为单文件 app.html
  const uiResult = await esbuild.build({
    entryPoints: { app: UI_ENTRY },
    absWorkingDir: ROOT_DIR,
    outdir: outDir,
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    minify: true,
    legalComments: "none",
    write: false,
    metafile: true,
    tsconfigRaw: {
      compilerOptions: {
        experimentalDecorators: true,
        useDefineForClassFields: false,
      },
    },
    logLevel: "warning",
  });

  const externalImports = Object.values(uiResult.metafile.outputs)
    .flatMap((output) => output.imports)
    .filter((entry) => entry.external);
  if (externalImports.length > 0) {
    throw new Error(
      `antigravity UI 产物存在未内联的外部 import：${externalImports.map((entry) => entry.path).join(", ")}`,
    );
  }

  let jsText = "";
  let cssText = "";
  for (const file of uiResult.outputFiles) {
    const ext = path.extname(file.path).toLowerCase();
    if (ext === ".js") {
      jsText = file.text;
    } else if (ext === ".css") {
      cssText = file.text;
    } else {
      throw new Error(`antigravity UI 产出了未预期资源文件：${path.basename(file.path)}`);
    }
  }
  if (!jsText) {
    throw new Error("antigravity UI 构建未产出 JS 内容");
  }

  const { html, byteLength: appHtmlBytes } = buildSingleFileAppHtml(jsText, cssText);
  await fs.writeFile(appHtmlOutfile, html, "utf8");

  // 2. 打包后端 stdio MCP server（ESM + createRequire banner）
  await esbuild.build({
    entryPoints: [MCP_SERVER_ENTRY],
    absWorkingDir: PACKAGE_DIR,
    outfile: mcpServerOutfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    banner: {
      js: [
        "#!/usr/bin/env node",
        'import { createRequire as __taskfoldCreateRequire } from "node:module";',
        "const require = __taskfoldCreateRequire(import.meta.url);",
      ].join("\n"),
    },
    logLevel: "warning",
  });
  await fs.chmod(mcpServerOutfile, 0o755);
  const { size: mcpServerBytes } = await fs.stat(mcpServerOutfile);

  // 3. 复制 plugin-template/** 真实文件到 dist/plugin/ 并同步写入 dist/plugin/dist/{app.html,mcp-server.mjs}
  await fs.rm(pluginOutDir, { recursive: true, force: true });
  await copyRealTree(PLUGIN_TEMPLATE_DIR, pluginOutDir);
  await fs.mkdir(pluginDistDir, { recursive: true });
  await fs.copyFile(appHtmlOutfile, path.join(pluginDistDir, "app.html"));
  await fs.copyFile(mcpServerOutfile, path.join(pluginDistDir, "mcp-server.mjs"));
  await fs.chmod(path.join(pluginDistDir, "mcp-server.mjs"), 0o755);

  console.log(
    [
      `Built @taskfold/antigravity into ${outDir}:`,
      `  app.html       ${(appHtmlBytes / 1024).toFixed(1)} KiB (${appHtmlBytes} bytes)`,
      `  mcp-server.mjs ${(mcpServerBytes / 1024).toFixed(1)} KiB (${mcpServerBytes} bytes)`,
      `  plugin/        ${pluginOutDir}`,
    ].join("\n"),
  );

  return {
    outDir,
    appHtmlOutfile,
    mcpServerOutfile,
    pluginOutDir,
    appHtmlBytes,
    mcpServerBytes,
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
      outdir: { type: "string" },
    },
    strict: true,
  });
  buildAntigravityPlugin({ outdir: values.outdir }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
