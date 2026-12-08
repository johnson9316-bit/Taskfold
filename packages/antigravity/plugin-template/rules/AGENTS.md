# Taskfold `.taskfold/` 安全操作规范

当 Taskfold 插件启用时，所有代理必须遵守以下数据与边界约束：

1. **禁止直接手改 Taskfold 受管文件**：严禁通过文本编辑工具或 shell 命令直接创建、修改、删除 `.taskfold/cards/*.md`、`.taskfold/milestones/*.md`、`.taskfold/config.yml`、`.taskfold/documents/*.json`、`.taskfold/.runtime/**` 或 `.taskfold/.locks/**`（包括禁止改动其中的 `<!-- SECTION:TASKFOLD:BEGIN --> ... <!-- SECTION:TASKFOLD:END -->` 哨兵块）。
2. **统一通过锁与 CAS 通道写入**：读写卡片、里程碑、状态、问答或资料库登记信息，必须使用 Taskfold MCP 工具（`taskfold_list` / `taskfold_read` / `taskfold_create` / `taskfold_update` / `taskfold_move` / `taskfold_claim` / `taskfold_complete`，支持 UUID、`card-N` 与短 ID）或 `taskfold` CLI（带 `--json`）。
3. **主 checkout 真相源与 worktree 隔离**：Taskfold 数据真相源始终位于仓库主 checkout 的 `.taskfold/`；禁止读写 git worktree 中过期的 `.taskfold/` 副本。
4. **不要静默初始化陌生仓库**：对尚未存在 `.taskfold/` 的项目，未得用户明确要求前不得自动初始化；引导用户通过 `open_board` 总览页或显式确认 `taskfold init`。
5. **遵循统一 7 态、不污染 Git 跟踪文件**：Taskfold 统一使用固定的 7 个 `mattpocock/skills` 状态（`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`claimed`、`resolved`、`wontfix`）；禁止把本机 Antigravity 会话 ID（`conversationId`）或凭据写入 Git 跟踪的卡片 Markdown 文件。
6. **允许编辑的区域**：仅项目资料库中登记的普通 Markdown 文档正文（如用户设计文档正文）可按常规文档流程编辑。
