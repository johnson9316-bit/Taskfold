// Taskfold 看板的 Antigravity MCP App 单文件入口。由 packages/antigravity/scripts/build.mjs
// 打包为 IIFE 后内联进 dist/app.html。
//
// 启动时序：先 `await host.connect()` 拿到 hostCapabilities / hostContext 与预读 uiPrefs，
// 再 `bindTaskfoldHost(host)` 并挂载 `<taskfold-app>`，确保 `project-host.ts` 挂载时同步读取的
// `capabilities` 与 `locale.initial()` 已就绪。
import {
  createAntigravityTaskfoldHost,
  type AntigravityTaskfoldHost,
  type AntigravityTaskfoldHostOptions,
} from "./antigravity-host.ts";
import { bindTaskfoldHost } from "./host.ts";
// 副作用导入：注册 <taskfold-app>（见 project-host.ts 末尾）。
import "./project-host.ts";
// 样式导入顺序：基础样式在前，antigravity-theme.css 放在最后以覆盖主题与弹窗样式。
import "./host.css";
import "./styles/taskfold-project.css";
import "./antigravity-theme.css";

function installExternalLinkInterceptor(
  container: HTMLElement,
  host: AntigravityTaskfoldHost,
): () => void {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented) {
      return;
    }
    const target = event.target;
    const anchor = target instanceof Element ? target.closest("a[href]") : null;
    if (!anchor || !container.contains(anchor)) {
      return;
    }
    const rawHref = anchor.getAttribute("href")?.trim();
    if (!rawHref || !/^https?:\/\//i.test(rawHref)) {
      return;
    }
    event.preventDefault();
    if (host.canOpenLinks) {
      void host.openExternalLink(rawHref);
    }
  };
  container.addEventListener("click", onClick);
  return () => container.removeEventListener("click", onClick);
}

export async function mountAntigravityTaskfoldApp(
  options?: AntigravityTaskfoldHostOptions,
): Promise<{
  host: AntigravityTaskfoldHost;
  app: HTMLElement;
  dispose: () => void;
}> {
  const host = createAntigravityTaskfoldHost(options);
  try {
    await host.connect();
  } catch (error) {
    console.error("Failed to connect Antigravity Taskfold host:", error);
  }
  const unbind = bindTaskfoldHost(host);
  const app = document.createElement("taskfold-app");
  const disposeLinks = installExternalLinkInterceptor(app, host);
  document.body.append(app);
  return {
    host,
    app,
    dispose: () => {
      disposeLinks();
      app.remove();
      unbind();
      host.disconnect();
    },
  };
}

const isVitest = typeof process !== "undefined" && Boolean(process.env?.VITEST);

if (typeof document !== "undefined" && !isVitest) {
  void mountAntigravityTaskfoldApp();
}
