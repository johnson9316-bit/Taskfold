---
name: taskfold-board
description: >-
  使用 Taskfold 管理仓库内 `.taskfold/` 任务看板、任务卡、里程碑与项目文档。当用户要求打开看板界面、
  查看/检索/新建/更新/认领/流转/阻塞/完成 Taskfold 任务卡，或询问当前仓库任务状态与交付核验时激活。
---

# Taskfold 看板与任务管理指南

Taskfold 将看板数据保存在项目**主 checkout** 根目录的 `.taskfold/`（Markdown + frontmatter + `TASKFOLD` 元数据块）。即使当前会话位于 git worktree，Taskfold MCP 工具与 `taskfold` CLI 也会自动解析并读写主 checkout 的 `.taskfold/`。

## 一、何时调用 `open_board`

当用户希望**打开、浏览或交互操作可视化看板**（看板列、列表视图、G6 流程图与依赖图、里程碑、状态设置、资料库、回收站），或你想把已打开的面板导航到特定项目、页面或卡片详情时，调用 `open_board`：

```json
{
  "workspacePath": "/path/to/repo",
  "screen": "board",
  "cardId": "card-90"
}
```

- **全部参数可选**：无参 `{}` 可打开默认总览/上次项目。
- **合法 `screen` 值**：`"overview"` | `"board"` | `"graph"` | `"settings"` | `"statuses"` | `"documents"` | `"trash"`（**没有 `"list"`**，列表与看板布局在界面内切换）。
- **重复调用联动**：对已打开的 `aux_pane` 再次调用 `open_board` 可切换目标项目、页面或弹出指定卡片详情。
- **安全边界**：若 `workspacePath` 尚未初始化 `.taskfold/`，`open_board` **不会**静默创建目录，而是展示总览页由用户显式初始化（或由用户确认后执行 `taskfold init`）。

## 二、8 个模型可见 MCP 工具选用指南

日常任务管理优先使用 `board` MCP server 提供的 **8 个模型工具**（`open_board` + 7 个 `taskfold_*` 工具）。所有带 `cardId` 的工具均原生兼容 **完整 UUID**、**`card-N` 显示编号**（如 `card-90`）以及 **唯一短 ID 前缀**；可用 `workspacePath` 或 `projectKey` 定位项目（自动探测项目真实的 `boardId`，如 `"flowboard"` 或 `"default"`）。

| 工具 | 适用场景 | 关键参数说明 |
| :--- | :--- | :--- |
| `open_board` | 打开/聚焦看板面板或导航到特定视图/卡片 | `workspacePath?`, `projectKey?`, `cardId?`, `screen?` |
| `taskfold_list` | 批量浏览或筛选卡片（返回轻量列表，不含正文） | `workspacePath?`, `projectKey?`, `status?`, `phase?`, `milestoneId?`, `includeArchived?`, `limit?` |
| `taskfold_read` | 读取单张卡片的完整正文、问答、源码引用、交付记录与 `revision`（自动对 `claim.token` 脱敏） | `cardId`, `workspacePath?`, `projectKey?` |
| `taskfold_create` | 新建任务卡或需求卡（`kind: "requirement"`） | `title`, `workspacePath?`, `projectKey?`, `notes?`, `status?`, `priority?`, `agentId?`, `labels?`, `milestoneId?`, `requirementId?`, `kind?` |
| `taskfold_update` | 增量更新标题、正文、优先级、负责人、标签或交付信息 | `cardId`, `workspacePath?`, `projectKey?`, `title?`, `notes?`, `priority?`, `agentId?`, `labels?`, `delivery?` |
| `taskfold_move` | 变更业务状态、调整里程碑/排序，或标记阻塞/解除阻塞/提升优先级 | `cardId`, `workspacePath?`, `projectKey?`, `status?`, `milestoneId?`, `position?`, `action?: "block" \| "unblock" \| "promote"`, `blockReason?` |
| `taskfold_claim` | 认领卡片并获取 `token`（有未回答 `questions` 的卡片不可认领） | `cardId`, `workspacePath?`, `projectKey?`, `ownerId?`, `ttlSeconds?` |
| `taskfold_complete` | 提交验证/交付证明（`proof`）并推进到审核或完成状态 | `cardId`, `workspacePath?`, `projectKey?`, `token?`, `summary?`, `proof?: { status, label?, command?, url?, note? }` |

**操作建议**：
1. 状态名由各项目在 `.taskfold/config.yml` 自定义，**不要假设或硬编码状态名**（如 `"in_progress"` vs `"running"`）；先通过 `taskfold_list` / `taskfold_read` 或 `taskfold statuses` 确认当前项目真实状态列表。
2. 遇到阻塞无法继续时，不要静默结束，调用 `taskfold_move({ cardId, action: "block", blockReason: "..." })` 明确记录阻塞原因。
3. `taskfold_complete` 仅负责记录证据与推进完成/审核，不替未执行的验证造假结果。

## 三、何时使用 `taskfold` CLI

以下场景请使用 `taskfold` CLI（加 `--json` 解析结构化输出；若未全局安装且在 Taskfold 仓库内，可运行 `node packages/cli/dist/taskfold.js ...`，首次使用可跑 `taskfold instructions`）：

- **初始化仓库**：`taskfold init`（`open_board` 不会代建 `.taskfold/`）。
- **会话概览与严格正文 CAS 替换**：`taskfold brief --json`、`taskfold update <id> --notes-file ... --expect-revision <N> --json`。
- **问答流程**：`taskfold ask <id> "<question>"`、`taskfold wait <id>`、`taskfold answer`、`taskfold questions`。
- **结构与元信息管理**：`taskfold milestone`（创建/完成/归档/移动）、`taskfold statuses`（自定义状态）、`taskfold docs`（资料库登记）、`taskfold source`（源码引用）、`taskfold attach`（附加图片）、`taskfold verify`（核对提交是否进入主干）。
- **无 MCP 环境下的终端脚本工作流**：通过 CLI 保证文件锁与修订号检查。

## 四、严禁直接手改 `.taskfold/` 内部文件

- **严禁**使用文件编辑工具或 shell 重定向直接创建、修改或删除以下文件：
  - `.taskfold/cards/*.md`
  - `.taskfold/milestones/*.md`
  - `.taskfold/config.yml`
  - `.taskfold/documents/*.json`
  - `.taskfold/.runtime/**` 与 `.taskfold/.locks/**`
- 这些文件包含跨进程锁、递增 `revision`、`TASKFOLD` 哨兵 JSON 块与主 checkout 路由约定，手写会绕过锁和并发保护并导致数据损坏或状态错乱。
- 唯一可直接编辑的是**项目资料库所登记的普通 Markdown 文档正文**（例如 `.taskfold/documents/需求/*.md` 等用户文档文件），切勿编辑登记 JSON 本身。
