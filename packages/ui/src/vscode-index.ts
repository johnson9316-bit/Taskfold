// Taskfold 看板的 VS Code Webview 入口（需求/18 §5）。由 packages/vscode/scripts/build.mjs
// 打包到 packages/vscode/media/webview.{js,css}，扩展进程在 WebviewPanel 里加载。
import { bindTaskfoldHost } from "./host.ts";
import { createVsCodeTaskfoldHost, type TaskfoldVsCodeWebviewApi } from "./vscode-host.ts";
// 样式加载顺序：host.css 与主题映射排在组件与视图样式之前。
import "./host.css";
import "./vscode-theme.css";
// 副作用导入：注册 <taskfold-app>（见 project-host.ts 末尾）。
import "./project-host.ts";

declare function acquireVsCodeApi(): TaskfoldVsCodeWebviewApi;

bindTaskfoldHost(
  createVsCodeTaskfoldHost(acquireVsCodeApi(), {
    locale: document.body.dataset.taskfoldLocale ?? "en",
  }),
);
document.body.append(document.createElement("taskfold-app"));
