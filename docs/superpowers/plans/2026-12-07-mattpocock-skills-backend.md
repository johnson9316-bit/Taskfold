# Taskfold × mattpocock/skills 本地看板后端实施方案

> **For agentic workers:** 按任务顺序逐步实现，优先采用 TDD（先写失败测试，再实现最小代码并跑通验证）。**未经用户明确指令，禁止在执行过程中擅自执行 `git commit` 或 `git push`。**

**Goal:** 将 Taskfold 改造为零侵入兼容 `.scratch/` 原生工作流的 `mattpocock/skills` 本地看板后端与 Antigravity 控制面，同时保留自有 `.taskfold/` 机制与跨进程安全保证。

**Architecture:** 在 `@taskfold/core` 中新增原生 `.scratch/` 解析写回层、`.taskfold/` 旁路与惰性初始化机制，以及跨 `@taskfold/core` / UI 共用的纯函数 `board-frontier` 引擎，经 `createTaskfoldFileStores()` 统一对上层 `TaskfoldProjectStore`、`@taskfold/cli` 和 `@taskfold/antigravity` 暴露统一领域实体契约；`@taskfold/ui` 与 `antigravity-host.ts` 将默认一键动作改为向当前运行对话直发 `mattpocock/skills` 上下文指令，并补充 Frontier 过滤、阻塞徽标、特性规范快速预览与图谱高亮。

**Tech Stack:** TypeScript 5.8 (ESM, strict), Node >= 24.16.0, Vitest 3.2, Commander, `@modelcontextprotocol/sdk` / `@modelcontextprotocol/ext-apps`, Lit (`@taskfold/ui`), `oxlint`, `esbuild`

**Spec:** [`docs/superpowers/specs/2026-12-07-mattpocock-skills-backend-design.md`](../specs/2026-12-07-mattpocock-skills-backend-design.md)

## Global Constraints

- 所有 `.scratch/<feature>/`、`docs/agents/`、`GLOSSARY.md`、`docs/adr/`、`.out-of-scope/` 文件保持 `mattpocock/skills` 原生格式：**绝不**向 `.scratch/` 注入 `<!-- SECTION:TASKFOLD:BEGIN -->` 哨兵块，**绝不**在 `.scratch/` 下建 `.scratch/Taskfold/`，**绝不**在 `create` 时替代创建 `.scratch/` issue，**绝不**重命名或物理删除 `.scratch/` 文件。
- 保持 `.taskfold/config.yml` 的 `format_version: 5` 不递增；新增 `.taskfold/scratch-meta/*.json` 与 `.taskfold/.runtime/scratch/*.json` 各自携带 `version: 1`。
- 只读浏览 `.scratch/`、查 `frontier`、`brief` 或向当前对话发运行消息时，**不得**在仓库根创建 `.taskfold/` 目录；只有落盘或加锁写入（`claim`、`ask`、`submit`、`dispatch.record`、原生 `create`、拖拽重排等）才按需惰性初始化 `.taskfold/`。
- Worktree 下的 `.scratch/` 优先读当前工作区（若存在），不存在则回退主 checkout；旁路键包含规范化 `.scratch` 根标识。
- 完成门禁区分：`.taskfold/cards/` 维持 `card-89` 门禁；`.scratch/` 卡片允许直接流转到 `done` / `resolved`。
- `packages/core/src/board-frontier.ts` 与 `board-view.ts` 一样必须保持**零 Node 内置模块依赖**，供 `@taskfold/ui` 浏览器 bundle 直接复用。
- Antigravity `TaskfoldAgentBridge` 默认 `dispatchCard()` / `dispatchFeature()` / `dispatchFrontier()` **不传 `_meta`**（发往当前所属运行对话），仅 `target: "new"` 传 `_meta: { "com.google.antigravity/message": { target: "new" } }`；无 `message` 能力的 `global` 视图降级复制到剪贴板。
- 输出、注释（中文或沿用文件风格）及对外名称须通过 `npm run check:public-names`、`npm run typecheck`、`npm test`、`npm run build:cli`、`npm run build:antigravity`。

## Review Focus

- **未解析或跨特性 `Blocked by` 引用**：如 `Blocked by: #99` 指向不存在编号或未加载特性目录时，不能抛出异常拖垮整个看板，且在 Frontier 与界面徽标中必须保守判定为被阻塞并附带未解析阻塞提示（Task 2 测试钉死）。
- **`.scratch/` 被外部代理就地改写或重命名**：外部修改正文或将 `02-auth.md` 改为 `02-oauth.md` 时，`contentHash` 检测需自动抬高运行态 `revision`，且按内容哈希对账延续 `.taskfold/scratch-meta/` 与 `.taskfold/.runtime/scratch/` 中的 `questions`/`claim`/`priority`，不写入任何 Taskfold 哨兵块（Task 1 & Task 2 测试钉死）。
- **纯 `.scratch/` 仓库只读打开的惰性初始化边界**：仅含 `.scratch/` 且无 `.taskfold/` 的项目在运行 `open_board`、`taskfold_list`、`taskfold frontier`、`taskfold brief` 或向当前对话发 Prompt 后，磁盘上不得出现 `.taskfold/`；直到触发 `claim`/`ask`/`submit`/`comment` 旁路或 `create` 时才创建 `.taskfold/`（Task 2 & Task 4 测试钉死）。
- **`docs/agents/triage-labels.md` 缺省/异常文本及特殊 issue Markdown 格式**：文件缺失或无有效 Markdown 表格时静默回退默认角色表；`wayfinder` 缺少 `Status:` 行、`Blocked by: None (can start immediately)`、加粗 `**Status:**` 与普通 `Status:` 混合格式及代码块内的假标题均能无损往返（Task 1 测试钉死）。
- **双 worktree `.scratch/` 同名文件旁路隔离**：Branch A worktree 含 `.scratch/feat/issues/01-task.md`，Branch B worktree 含不同内容的同名文件或不含 `.scratch/` 需回退主 checkout 时，工作视角、展示状态与 `.taskfold/` 旁路键各自隔离不互踩（Task 2 测试钉死）。

---

## File Map

| 文件路径 | 职责边界 |
|---|---|
| `packages/core/src/contract/index.ts` | 在 `TaskfoldCard` 增加可选只读派生字段 `scratch?: TaskfoldScratchCardMeta`；定义 `TaskfoldScratchSourceKind` 类型 |
| `packages/core/src/scratch-paths.ts` | **新建**：`.scratch/` 根目录解析（当前 worktree 优先 + 主 checkout 回退）、特性列表枚举、旁路安全键生成、`docs/agents/triage-labels.md` 解析 |
| `packages/core/src/scratch-format.ts` | **新建**：`.scratch/<feature>/issues/*.md`、`spec.md`、`map.md` 解析器、状态双向映射与零哨兵无损写回器（含 `## Comments` 追加） |
| `packages/core/src/scratch-store.ts` | **新建**：`.taskfold/scratch-meta/*.json`（version 1）与 `.taskfold/.runtime/scratch/*.json`（version 1）读写、CAS、`contentHash` 变更检测与改名对账 |
| `packages/core/src/board-frontier.ts` | **新建（零 Node 依赖）**：`computeTaskfoldFrontier()`、`cardFrontierState()` 与 `skills` 情景推荐技能判断，供 core / CLI / UI 共享 |
| `packages/core/src/file-store-paths.ts` | 扩展 `TaskfoldFileStoreLayout`：`scratchMetaDir`、`.runtime/scratch` |
| `packages/core/src/file-store.ts` | 增加 `lazyInit?: boolean` 与 `workspacePath?: string`：双源聚合 `cards`/`milestones`/`documents`、惰性建目录、`.scratch/` 外部变更识别 |
| `packages/core/src/project-document-discovery.ts` | 扩展白名单安全收录 `GLOSSARY.md`、`GLOSSARY-MAP.md`、`docs/adr/*.md`、`docs/agents/*.md`、`.out-of-scope/*.md`、`.scratch/*/{spec,map}.md` |
| `packages/core/src/card-lookup.ts` | 扩展支持 `<feature>#<NN>`（大小写不敏感）与规范 UUID / 短前缀解析 |
| `packages/core/src/board-brief.ts` | `isCardStartableNow()` 纳管 `blocked_by` 完成/取消解除判定及 `needs-info` / `ready-for-human` 标签排除 |
| `packages/core/src/store-projects.ts` | 支持惰性只读打开 `getProject()` / `listProjectDocuments()`；禁止修改/完成/归档 `.scratch` 虚拟里程碑 |
| `packages/core/src/store-core.ts` | 放行 `.scratch/` `blocked_by` 不阻断手动状态流转；保留 `parent` 边既有行为 |
| `packages/cli/src/project.ts` | `findTaskfoldWorkspaceRoot` / `openTaskfoldProject` 识别 `.scratch/`-only 仓库并按读写意图支持惰性打开 |
| `packages/cli/src/hooks.ts` & `commands/hooks.ts` | `PreToolUse` 放行 `.scratch/**` 等原生文件、拦截 `.taskfold/scratch-meta/**`；`SessionStart`/`Stop` 兼容 `.scratch/` |
| `packages/cli/src/commands/cards.ts` / `workflow.ts` / `skills.ts` / `guidelines.ts` | 区分 `.scratch/` 卡放开 `card-89` 直改完成；新增 `frontier`、`claim`、`release`、`comment`、`setup-skills` 命令 |
| `packages/antigravity/src/project_registry.ts` | `registerWorkspaceIfInitialized()` 支持 `.scratch/`-only 惰性打开；`pollChanges()` 检测 `.scratch/`；支持 `<feature>#<NN>` 查找 |
| `packages/antigravity/src/dispatch_prompt.ts` | `.scratch/` 精简指针 Prompt（相对路径 + 斜杠技能 + 一句话说明）；Feature / Spec / Frontier Prompt 组装 |
| `packages/antigravity/src/mcp_server.ts` & `rpc_router.ts` & `types.ts` | `taskfold_list` 新增 `frontierOnly`；`.scratch/` 卡片读写及 `taskfold.antigravity.dispatch.prepare` 扩展卡/特性/frontier |
| `packages/ui/src/host.ts` & `antigravity-host.ts` | `TaskfoldAgentBridge` 支持 `target: "current" | "new"`（默认 `"current"` 不带 `_meta`）、`dispatchFeature`、`dispatchFrontier` |
| `packages/ui/src/project-host.ts` & `pages/projects/*` & `i18n/*` | `Frontier` 筛选开关、阻塞/人工/可领徽标、「运行下一项 Frontier」主按钮、情景技能菜单、特性文档快速预览、G6 图谱高亮 |

---

### Task 1: `.scratch/` 路径解析、`triage-labels.md` 映射与无损 Markdown 编解码器

**Files:**
- Modify: `packages/core/src/contract/index.ts:600-638`
- Create: `packages/core/src/scratch-paths.ts`
- Create: `packages/core/src/scratch-format.ts`
- Test: `test/scratch-format.test.ts`

**Interfaces:**
- Consumes: `resolveTaskfoldMainCheckoutPath` (`packages/core/src/file-store-path-resolver.ts`), `TaskfoldCard`, `TaskfoldComment`, `TaskfoldLink`, `TaskfoldStatus`, `TaskfoldStatusDefinition` (`packages/core/src/contract/index.ts`), `TaskfoldStatusRegistry` (`packages/core/src/status-registry.ts`)
- Produces:
  - `export type TaskfoldScratchCardMeta = { source: "scratch"; feature: string; issueNumber?: number; relativePath: string; scratchRoot: string; blockedByRefs?: string[]; typeTag?: string }` (`contract/index.ts`)
  - `resolveTaskfoldScratchRoot(options: { workspacePath?: string; mainCheckoutRoot?: string }): { scratchRoot: string; worktreeScoped: boolean } | undefined` (`scratch-paths.ts`)
  - `listScratchFeatures(scratchRoot: string): string[]` & `listScratchIssueFiles(scratchRoot: string, feature: string): string[]`
  - `scratchEntityKey(scratchRoot: string, relativePath: string): string` (SHA-256 hex digest of `${canonicalScratchRoot}\0${normalizedRelPath}`, filename-safe)
  - `scratchDeterministicUuid(seed: string): string` (deterministic RFC-4122-shaped v4-compatible lowercase UUID from SHA-256)
  - `parseTriageLabelsConfig(repoRoot: string): ScratchTriageMapping` & `mapScratchStatusToTaskfold(...)` & `mapTaskfoldStatusToScratch(...)` (`scratch-format.ts`)
  - `parseScratchIssueMarkdown(content: string, context: { scratchRoot: string; feature: string; fileName: string; relativePath: string; triageMapping?: ScratchTriageMapping; registry?: TaskfoldStatusRegistry; mtimeMs?: number }): ParsedScratchIssue`
  - `patchScratchIssueMarkdown(existingContent: string, patch: { title?: string; notes?: string; status?: string; blockedBy?: string[]; addComments?: string[]; statusRegistry?: TaskfoldStatusRegistry; triageMapping?: ScratchTriageMapping }): string`

- [ ] **Step 1: Write failing tests for `.scratch/` path resolution, `triage-labels.md` fallback, and Markdown round-trip**

Create `test/scratch-format.test.ts` covering:
1. Worktree resolution: returns workspace `.scratch` when it exists (`worktreeScoped: true`), falls back to `mainCheckoutRoot/.scratch` when worktree lacks `.scratch` (`worktreeScoped: false`), returns `undefined` when neither exists; `scratchEntityKey` differs when `scratchRoot` differs.
2. `parseTriageLabelsConfig`: extracts two-column Markdown table from `docs/agents/triage-labels.md` (custom tracker label mapping) and silently returns defaults when missing or containing freeform prose without a table.
3. Parsing `to-tickets` & `wayfinder` samples: extracts `# 03: Implement OAuth callback`, both bold `**Status:** ready-for-agent` and plain `Status: needs-info`, missing `Status:` (defaults to `todo` without inventing tags), `**Blocked by:** #01, auth/02`, `None (can start immediately)`, `Type: research` (`wayfinder:research` label), fenced code blocks containing fake `# Header` or `Status: bogus`, `- [ ]` checkboxes, `## Comments`, and `## Answer`.
4. Round-trip write-back via `patchScratchIssueMarkdown`:
   - Preserves all unparsed sections, code blocks, checklists, and `## Answer` verbatim;
   - Contains zero `TASKFOLD` sentinel comments (`!/TASKFOLD/.test(output)`);
   - Updating status to a completed status (`done`) writes `Status: resolved` (or preserves `**Status:** resolved` bold prefix style); updating `cancelled` writes `wontfix`; updating when `Status:` was originally absent inserts cleanly right under H1;
   - Updating `blockedBy: []` writes `Blocked by: None (can start immediately)`;
   - Appending comments creates or appends to `## Comments` without disturbing preceding sections.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/scratch-format.test.ts`
Expected: FAIL with missing module `./scratch-format.js` / `./scratch-paths.js`.

- [ ] **Step 3: Extend `TaskfoldCard` with optional non-persisted `scratch` metadata in `packages/core/src/contract/index.ts`**

Add `TaskfoldScratchCardMeta` right above `TaskfoldCard` and add `scratch?: TaskfoldScratchCardMeta;` on `TaskfoldCard` (explicitly marked as non-persisted derived runtime view metadata, matching `displayId`). Ensure `markdown-card-format.ts` does not serialize `scratch` (it already uses an explicit whitelist).

- [ ] **Step 4: Implement `packages/core/src/scratch-paths.ts`**

Implement `resolveTaskfoldScratchRoot`, `canonicalScratchPath`, `listScratchFeatures`, `listScratchIssueFiles`, `scratchEntityKey`, `scratchMilestoneUuid`, `scratchDocumentUuid`, and `scratchDeterministicUuid`. Ignore hidden files starting with `.` inside `.scratch/` and ignore non-directory entries when enumerating features; read `issueNumber` via leading `/^(\d+)(?:-|$)/.exec(fileName)`.

- [ ] **Step 5: Implement `packages/core/src/scratch-format.ts`**

Implement:
- Fenced code-block-aware Markdown line scanner (track ``` / ~~~ fences so code examples inside issue descriptions never misparse as `Status:`/`Blocked by:`/`## Comments` headings).
- `parseTriageLabelsConfig(repoRoot)`: parse `docs/agents/triage-labels.md` first two columns in Markdown table matching `mattpocock/skills` roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`, `claimed`, `resolved`), caching fallback defaults cleanly.
- `mapScratchStatusToTaskfold` & `mapTaskfoldStatusToScratch`:
  - `needs-triage` -> `triage` (or first unstarted status in `registry`)
  - `needs-info` -> `triage` (or `todo`) + `needs-info` label
  - `ready-for-agent` -> `todo` + `ready-for-agent` label (missing `Status:` -> `todo` with no synthetic label)
  - `ready-for-human` -> `todo` + `ready-for-human` label
  - `claimed` / `in-progress` -> `running`
  - `resolved` / `done` / `closed` -> `done`
  - `wontfix` -> `cancelled`
  - Write-back: completed -> `resolved`; cancelled -> `wontfix`; started -> `claimed`; intake -> `needs-triage`; unstarted with `ready-for-human` -> `ready-for-human`; unstarted with `needs-info` -> `needs-info`; default unstarted -> `ready-for-agent`.
- `parseScratchIssueMarkdown`: extract metadata header block, clean `notes` body, `blockedByRefs` (filtering `None` / `None (...)`), `comments`, `displayId` = `<feature>#<NN>` (padded/raw matching filename `<NN>`), deterministic UUID, and `contentHash` (SHA-256).
- `patchScratchIssueMarkdown`: surgical line/section replacement keeping original bold style (`**Status:**` vs `Status:`), H1 `<NN>:` prefix, code fences, and trailing sections untouched.

- [ ] **Step 6: Run test and typecheck to verify Task 1 passes**

Run: `npx vitest run test/scratch-format.test.ts test/markdown-card-format.test.ts test/contract.test.ts && npm run typecheck -w @taskfold/core`
Expected: PASS (zero failures).

---

### Task 2: `.scratch/` 旁路存储、惰性 `.taskfold/` 初始化、Frontier 纯引擎与 `file-store` 双源聚合

**Files:**
- Create: `packages/core/src/board-frontier.ts`
- Create: `packages/core/src/scratch-store.ts`
- Modify: `packages/core/src/file-store-paths.ts:44-105`
- Modify: `packages/core/src/file-store-format.ts:30-55`
- Modify: `packages/core/src/file-store.ts:80-292`
- Modify: `packages/core/src/project-document-discovery.ts:30-256`
- Modify: `packages/core/src/board-brief.ts:45-100`
- Test: `test/scratch-store.test.ts`
- Test: `test/board-frontier.test.ts`

**Interfaces:**
- Consumes: Task 1 exports from `scratch-paths.ts` & `scratch-format.ts`; `resolveTaskfoldFileStoreLayout`, `withTaskfoldGlobalLock`, `withTaskfoldFileLock`, `writeFileAtomic`, `TaskfoldKeyedStore`
- Produces:
  - `board-frontier.ts` (zero Node built-ins!):
    - `export type CardFrontierStatus = { cardId: string; eligible: boolean; reason: "ready" | "archived" | "non_unstarted" | "needs_info" | "ready_for_human" | "intake" | "claimed" | "open_questions" | "blocked"; blockerRefs: string[]; unresolvedBlockerRefs: string[] }`
    - `export function analyzeCardFrontier(card: TaskfoldCard, cardsById: ReadonlyMap<string, TaskfoldCard>, registry: TaskfoldStatusRegistry, now?: number): CardFrontierStatus`
    - `export function computeTaskfoldFrontier(cards: readonly TaskfoldCard[], registry: TaskfoldStatusRegistry, options?: { feature?: string; now?: number }): Array<{ card: TaskfoldCard; status: CardFrontierStatus }>`
    - `export function recommendedScratchSkillForCard(card: TaskfoldCard, frontierStatus: CardFrontierStatus, registry: TaskfoldStatusRegistry): "/triage" | "/implement" | "/code-review"`
    - `export function recommendedScratchSkillForFeature(cards: readonly TaskfoldCard[], docs: readonly TaskfoldProjectDocument[]): "/wayfinder" | "/to-spec" | "/to-tickets" | "/implement-spec"`
  - `scratch-store.ts`:
    - `createTaskfoldScratchStore(options: { dataDir: string; layout: TaskfoldFileStoreLayout; scratchRoot: string; worktreeScoped: boolean; ensureWritableInitialized: () => void; statusConfig: TaskfoldStatusConfigPort; changeSource: TaskfoldChangeSource; readOnlySnapshot?: boolean })` implementing dual-source card read/write/CAS, rename reconciliation by `contentHash`, virtual feature `milestones` list, and `.scratch` external change fingerprint calculation.
  - `file-store.ts`:
    - `TaskfoldFileStoresOptions` adds `lazyInit?: boolean; workspacePath?: string;`
    - Returned object adds optional read helpers `scratchRoot?: string; ensureInitialized(): void; isDataDirPresent(): boolean; scratchDataVersion(): string`
  - `project-document-discovery.ts`:
    - Recognizes & validates root `GLOSSARY.md` / `GLOSSARY-MAP.md`, `docs/adr/*.md`, `docs/agents/*.md`, `.out-of-scope/*.md`, and `.scratch/<feature>/{spec,map}.md`.

- [ ] **Step 1: Write failing tests for `board-frontier.ts` and `scratch-store.ts` (including Review Focus cases #1, #2, #3, #5)**

Create `test/board-frontier.test.ts` and `test/scratch-store.test.ts` covering:
1. Frontier ranking & rules:
   - Excludes `archivedAt`, `running`/`done`/`cancelled`, `needs-info`, `ready-for-human`, `triage` without `wayfinder:*`/`ready-for-agent`, active `claim`, and open `questions`;
   - Resolves `blocked_by` across `done` AND `wontfix`/`cancelled` (both unblock!);
   - Unresolved/missing blocker ref (`Blocked by: #99` or missing feature) marks `eligible: false`, `reason: "blocked"`, and populates `unresolvedBlockerRefs: ["#99"]` without throwing;
   - Sorts `.scratch/` cards by `issueNumber` ascending ahead of native cards ordered by `position`.
2. Lazy `.taskfold/` init:
   - Opening `createTaskfoldFileStores({ dataDir, workspacePath, lazyInit: true })` against a directory containing ONLY `.scratch/` succeeds for `cards.entries()`, `milestones.entries()`, `dataVersion()`, and leaves `.taskfold/` non-existent on disk;
   - Triggering a write (`cards.compareAndSwap` with claim/questions/archive/priority) lazily creates `.taskfold/` with `config.yml` (`format_version: 5`), `.gitignore`, `.taskfold/scratch-meta/*.json` (`version: 1`), and `.taskfold/.runtime/scratch/*.json` (`version: 1`) without mutating `.scratch/` files' body or inserting sentinel blocks!
   - Setting `status: "review"` on a `.scratch/` card writes `statusOverride: "review"` in `.taskfold/scratch-meta/` while leaving `Status:` in `.scratch/` clean; clearing back to `done` removes `statusOverride` and writes `Status: resolved` in `.scratch/`.
   - Archiving a `.scratch/` card sets `archivedAt` in `scratch-meta` and keeps the `.scratch/` file intact on disk; cross-milestone move sets `milestoneIdOverride` in `scratch-meta` and does NOT move the `.scratch/` file.
3. External edit & rename reconciliation + multi-worktree isolation:
   - External edit to `.scratch/feat/issues/01-init.md` advances `dataVersion()` and bumps `revision` on next read so stale CAS fails with `revision` conflict;
   - External rename `01-init.md` -> `01-bootstrap.md` with same/minor-edited content reconciles old sidecar `questions`/`priority` onto the renamed issue;
   - Two worktrees with different `.scratch/feat/issues/01-task.md` read their own `.scratch/` (or fall back to main checkout when worktree lacks `.scratch/`) and maintain separate `.taskfold/scratch-meta/<hash>.json` sidecars!

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/board-frontier.test.ts test/scratch-store.test.ts`
Expected: FAIL with missing modules `./board-frontier.js` / `./scratch-store.js`.

- [ ] **Step 3: Implement `packages/core/src/board-frontier.ts` (zero Node dependencies)**

Implement `analyzeCardFrontier`, `computeTaskfoldFrontier`, `recommendedScratchSkillForCard`, `recommendedScratchSkillForFeature`, plus `resolveCardBlockerTargets(cards)` which extracts both resolved link targets and unresolved raw `blockedByRefs`. Keep imports strictly to `./contract/index.js`, `./card-phase.js`, `./card-questions.js`, `./status-registry.js`, and `./store-card-helpers.js`.

- [ ] **Step 4: Update `packages/core/src/board-brief.ts`**

Update `isCardStartableNow()` so in addition to `parent` links, any `blocked_by` link must also resolve to a completed (`registry.isCompleted`) OR cancelled (`registry.isTerminal`) card, and cards labelled `needs-info` or `ready-for-human` are excluded from `next` (matching `computeTaskfoldFrontier`). Run existing `test/board-brief.test.ts` to verify backwards compatibility.

- [ ] **Step 5: Implement `packages/core/src/file-store-paths.ts` & `packages/core/src/scratch-store.ts`**

- Add `scratchMetaDir: path.join(dataDir, "scratch-meta")` and `runtimeScratchDir: path.join(dataDir, ".runtime", "scratch")` to `TaskfoldFileStoreLayout` (`file-store-paths.ts`); add `scratchMetaDir` creation inside `ensureTaskfoldDataDirectories` ONLY when initialized (`file-store-format.ts`). Keep `TASKFOLD_FORMAT_VERSION = 5`.
- Implement `createScratchBackedStores()` (`scratch-store.ts`):
  - Scans `.scratch/<feature>/issues/*.md`, maps `Blocked by` refs to resolved UUIDs in `metadata.links` (`type: "blocked_by"`) and preserves raw unresolved refs in `card.scratch.blockedByRefs`.
  - Reads/merges `.taskfold/scratch-meta/<key>.json` & `.taskfold/.runtime/scratch/<key>.json` (lazy: reads return `undefined` silently when `.taskfold/` doesn't exist).
  - External edit / rename reconciliation: on hash mismatch, updates runtime `revision += 1`; on new path with no sidecar matching key, scans unreferenced `scratch-meta` entries in same `featureSlug` matching `contentHash` (or same `featureSlug` + `issueNumber`) and migrates UUID/sidecar safely.
  - Wraps write operations in `withTaskfoldFileLock` (`locksDir`, calling `ensureWritableInitialized()` before acquiring lock so `.taskfold/.locks` exists!) + CAS on `runtime.revision`; never writes TASKFOLD sentinel blocks into `.scratch/` and never deletes `.scratch/` files on `delete` / `archivedAt`.
  - Generates read-only virtual `TaskfoldMilestone` entries (`id: "scratch-feature:" + featureSlug`) whose `title` prefers H1 of `spec.md` or `map.md` (else `featureSlug`).

- [ ] **Step 6: Update `packages/core/src/project-document-discovery.ts` & `packages/core/src/file-store.ts`**

- In `project-document-discovery.ts`, safely enumerate `docs/adr/*.md`, `docs/agents/*.md`, `.out-of-scope/*.md`, and `.scratch/<feature>/{spec,map}.md` (ensuring `GLOSSARY.md` / `GLOSSARY-MAP.md` at root continue working and all paths stay jailed inside `workspaceRoot`); update `isTaskfoldProjectDocumentDiscoveryPath()` symmetrically.
- In `file-store.ts`:
  - Accept `lazyInit?: boolean` and `workspacePath?: string` in `TaskfoldFileStoresOptions`.
  - Resolve `scratchLocation = resolveTaskfoldScratchRoot({ workspacePath: options.workspacePath ?? projectRoot, mainCheckoutRoot: projectRoot })`.
  - Wrap `.taskfold/` stores and merge `.scratch/` cards + virtual milestones cleanly; when `lazyInit` and `.taskfold/` does not yet exist (`!fs.existsSync(layout.configPath)`), defer `ensureTaskfoldDataDirectories`, `ensureTaskfoldFormatVersion`, and `ensureFileChangeEpoch` into `ensureInitialized()`, invoked automatically prior to any native `.taskfold/` write (`cards.register`/`compareAndSwap`, `scratch` sidecar/lock write, `milestones`, `documents`, `statusConfig`, `cardImages`, `attachments`).
  - Include `.scratch/` directory & file mtimes/sizes in `dataVersion()` so external `.scratch/` edits immediately invalidate `TaskfoldCoreStore` / Antigravity `pollChanges()` caches even when `.taskfold/.runtime/changes.log` doesn't exist!

- [ ] **Step 7: Run tests and verify Task 2 passes**

Run: `npx vitest run test/board-frontier.test.ts test/scratch-store.test.ts test/board-brief.test.ts test/file-store.test.ts test/file-store-no-plugin-dir.test.ts test/file-store-worktree.test.ts test/project-document-assets.test.ts && npm run typecheck -w @taskfold/core`
Expected: PASS across all tests and typecheck.

---

### Task 3: CoreStore / ProjectStore / Lookup / Workflow `.scratch/` 语义兼容

**Files:**
- Modify: `packages/core/src/card-lookup.ts:1-25`
- Modify: `packages/core/src/store-projects.ts:210-366,505-710,825-865`
- Modify: `packages/core/src/store-workflow.ts:690-805`
- Test: `test/scratch-project-store.test.ts`

**Interfaces:**
- Consumes: `card.scratch`, `isScratchVirtualMilestoneId` (`scratch-paths.ts`), `isTaskfoldDataInitialized` / `ensureInitialized` (`file-store.ts`), `discoverTaskfoldProjectDocuments` (`project-document-discovery.ts`)
- Produces:
  - `resolveTaskfoldCardByIdOrPrefix(cards, id)` supporting exact UUID, unique UUID prefix, `displayId` (`card-N` and `<feature>#<NN>`), and unique `<feature>/<NN>` / bare `#<NN>` fallback.
  - `TaskfoldProjectStore` read-only `getProject()` & `listProjectDocuments()` work cleanly without triggering writes into `.taskfold/` when `.taskfold/` is uninitialized (`lazyInit` mode); virtual `.scratch` milestones reject `updateMilestone` / `completeMilestone` / `archiveMilestone` / `restoreMilestone` / `reorderMilestones` gracefully; manual status transitions on `.scratch` cards never fail on `blocked_by` links.

- [ ] **Step 1: Write failing tests in `test/scratch-project-store.test.ts`**

Verify:
1. `TaskfoldProjectStore` backed by lazy `.scratch/` store executes `getProject("default")` and `listProjectDocuments("default")` (including `spec.md`, `map.md`, `GLOSSARY.md`, `docs/agents/*`) without creating `.taskfold/` on disk.
2. `updateMilestone`, `completeMilestone`, `archiveMilestone` on a `.scratch` virtual milestone throw clear validation errors; `create()` creates a standard `.taskfold/cards/card-1 - ....md` card and lazily creates `.taskfold/`.
3. `moveCardMilestone` on a `.scratch/` card succeeds by recording `milestoneIdOverride` in `.taskfold/scratch-meta/`, without moving `.scratch/` files.
4. Changing status of a `.scratch/` card with an active `blocked_by` edge succeeds (does not block manual status override), while `claim()` works on a `todo` `.scratch/` ticket without requiring `dispatchReady` first.
5. Lookup resolves `"auth#02"`, `"AUTH#2"`, UUID, and short prefix.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/scratch-project-store.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement updates in `card-lookup.ts`, `store-projects.ts`, and `store-workflow.ts`**

- In `card-lookup.ts`: check exact `id`, normalized `card.displayId` (`<feature>#<NN>` case-insensitive & stripped leading-zero matching like `#2` vs `#02`), then UUID prefix.
- In `store-projects.ts`:
  - Add read-only fast-path when `boardStore` lookup misses AND the backing stores report uninitialized read-only `.scratch` mode (`listBoards` / `getProject` synthesizes default board metadata in-memory and `listProjectDocuments` returns discovered documents dynamically without writing `.taskfold/documents/*.json` when `.taskfold/` does not yet exist — remember: once `.taskfold/` DOES exist, keep caching them in `documentStore` as before so custom hidden/reordered docs work identically!).
  - Reject mutations on virtual `.scratch` milestones (`updateMilestone`, `completeMilestone`, `archiveMilestone`, `restoreMilestone`, and ignore/reject virtual milestones inside `reorderMilestones`? Check: allow native-only reorder or reject clearly when modifying virtual milestone). Let's check existing tests: only native projects pass native milestone IDs; virtual milestone IDs fail with `"Virtual .scratch feature milestones are read-only and managed by .scratch/ files."`.
  - Allow `moveCardMilestone` onto a virtual `.scratch` milestone ID in `milestoneStore.lookup()` (since `milestones.lookup` in `scratch-store` resolves virtual milestones as `state: "active"`!).
- In `store-workflow.ts`: verify `claimOnce` handles `blocked_by` accurately? Note: `blocked_by` is advisory + frontier-only per spec §5.2.C, whereas `claim()` IS explicit when requested on an unblocked or manually targeted card — keep `parent` guard untouched, keep `openQuestions` guard untouched, and allow `claim` on `.scratch` `todo` cards naturally.

- [ ] **Step 4: Run tests to verify Task 3 passes**

Run: `npx vitest run test/scratch-project-store.test.ts test/store-compensation.test.ts test/project-store.test.ts test/card-phase.test.ts && npm run typecheck -w @taskfold/core`
Expected: PASS.

---

### Task 4: CLI 兼容扩展（惰性打开、`frontier`/`claim`/`release`/`comment`/`setup-skills` 与 Hook 边界）

**Files:**
- Modify: `packages/cli/src/project.ts:1-127`
- Modify: `packages/cli/src/cards.ts:75-180`
- Modify: `packages/cli/src/hooks.ts:150-345`
- Modify: `packages/cli/src/commands/shared.ts:265-320`
- Modify: `packages/cli/src/commands/cards.ts:200-520`
- Modify: `packages/cli/src/commands/hooks.ts:1-310`
- Create: `packages/cli/src/commands/skills.ts`
- Modify: `packages/cli/src/cli.ts:55-75`
- Modify: `packages/cli/src/guidelines.ts:15-100`
- Test: `test/cli-scratch.test.ts`
- Test: `test/cli-hooks.test.ts` (update/extend)

**Interfaces:**
- Consumes: `@taskfold/core/board-frontier.js`, `@taskfold/core/scratch-paths.js`, `openTaskfoldProject`, `TaskfoldProjectStore`
- Produces:
  - `openTaskfoldProject(cwd, options?: { allowScratchOnly?: boolean; writeIntent?: boolean })` & `findTaskfoldWorkspaceProject(cwd)` (`packages/cli/src/project.ts`)
  - CLI commands in `cli.ts`:
    - `taskfold frontier [--feature <slug>] [--board <id>] [--json]` (`kind: "frontier"`)
    - `taskfold claim <id> [--owner <name>] [--ttl <sec>] [--json]` (`kind: "claim"`)
    - `taskfold release <id> [--token <token>] [--force] [--json]` (`kind: "release"`)
    - `taskfold comment <id> <text...> [--author <name>] [--json]` (`kind: "comment"`)
    - `taskfold setup-skills [--json]` (`kind: "setup-skills"`)
  - Updated `checkTaskfoldWrite(filePath, cwd)` (`hooks.ts`): permits `.scratch/**`, `docs/agents/**`, `GLOSSARY*.md`, `docs/adr/**`, `.out-of-scope/**`; blocks `.taskfold/{cards,archive,milestones,config.yml,documents/*.json,.runtime,.locks,attachments,scratch-meta}`.

- [ ] **Step 1: Write failing tests in `test/cli-scratch.test.ts` and extend `test/cli-hooks.test.ts`**

Test cases:
1. Pure `.scratch/` repo (no `.taskfold/`):
   - `taskfold frontier --json` exits 0, returns sorted frontier cards (`<feature>#<NN>`), AND `.taskfold/` does NOT exist afterwards!
   - `taskfold brief --json`, `taskfold list --json`, `taskfold show feat#01 --json` exit 0 without creating `.taskfold/`.
   - `taskfold update feat#01 --status done --json` succeeds directly (NO `card-89` block) and updates `.scratch/feat/issues/01-*.md` to `Status: resolved`!
   - Native `.taskfold/cards/card-1` STILL fails `taskfold update card-1 --status done` with `REJECTED` (`card-89` preserved).
   - `taskfold comment feat#01 "Looks good" --json` appends under `## Comments` in `.scratch/feat/issues/01-*.md`.
   - `taskfold claim feat#01 --owner agent-1 --json` lazily creates `.taskfold/`, writes runtime claim, returns token; `taskfold release feat#01 --token <tok> --json` clears claim.
   - `taskfold setup-skills --json` idempotently generates missing `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md` (and never clobbers custom existing content, or merges/reports existing) plus updates `AGENTS.md`/`CLAUDE.md` marker block.
2. Hooks (`cli-hooks.test.ts`):
   - `checkTaskfoldWrite` returns `{ block: false }` for `.scratch/feat/issues/01-x.md`, `docs/agents/issue-tracker.md`, `GLOSSARY.md`, `docs/adr/001.md`, `.out-of-scope/foo.md`;
   - `checkTaskfoldWrite` returns `{ block: true }` for `.taskfold/scratch-meta/foo.json` and `.taskfold/cards/card-1.md`.
   - `stopReminder` in a `.scratch/` repo treats modifications under `.scratch/` as card progress updates (does not fire nagging reminder) and `brief` hook outputs `.scratch/` cards cleanly.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/cli-scratch.test.ts test/cli-hooks.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `packages/cli/src/project.ts`, `cards.ts`, `commands/shared.ts` & `commands/cards.ts`**

- Extend `findTaskfoldDataDir` with `findTaskfoldWorkspaceRoot` searching upward up to `gitTopLevel` for `.taskfold/` or `.scratch/`. `openTaskfoldProject` opens `createTaskfoldFileStores({ dataDir, workspacePath: root, lazyInit: true })` whenever either `.taskfold/` or `.scratch/` exists!
- In `cards.ts`: `resolveCard` supports matching `card.displayId` (`<feature>#<NN>`) directly alongside `readCardDisplayIds`.
- In `commands/cards.ts`: in `update`, skip `assertNotCompletingDirectly` if `card.scratch?.source === "scratch"`; retain `assertNotCompletingDirectly` on `create` and native `.taskfold/cards/`.
- Register `frontier`, `claim`, `release`, `comment` commands cleanly using `withProject` (lazy reads for `frontier`; runtime/lock writes for `claim`/`release`/`comment`). Wait: remember CLI rule in `cli.ts` line 2 comment: update comment if outdated since `claim`/`frontier` are now sanctioned control-plane commands.

- [ ] **Step 4: Implement `packages/cli/src/commands/skills.ts`, update `guidelines.ts`, `hooks.ts`, `commands/hooks.ts`, and `cli.ts`**

- Implement `taskfold setup-skills [--json]`:
  - Checks repo root (works with or without `.taskfold/`, matching `init` root logic);
  - Writes non-destructively (creates if absent; skips user-authored files reporting `skipped`/`unchanged`, keeping `--force` out of scope or explicit if ever needed, never deleting customizations):
    - `docs/agents/issue-tracker.md` (documents `.scratch/<feature>/issues/*.md` native writes + optional `taskfold frontier --json` / `taskfold claim` / `taskfold verify` commands),
    - `docs/agents/triage-labels.md` (default role mapping table aligned with Task 1),
    - `docs/agents/domain.md` (points to `GLOSSARY.md` & `docs/adr/`),
    - updates `TASKFOLD GUIDELINES` block in `AGENTS.md` / `CLAUDE.md` via `writeGuidelines()`.
- Update `hooks.ts`:
  - Never block `.scratch/` or `docs/agents/` / `GLOSSARY*` / `docs/adr/` / `.out-of-scope/`. Block `.taskfold/scratch-meta/` with helpful message referencing `taskfold claim` / `taskfold ask` / board UI.
  - `workTreeSnapshot` excludes `.taskfold/` and tracks `.scratch/` separately so `stopReminder` considers `.scratch/` mtimes/git changes as recorded ticket progress; `hook SessionStart` / `brief` works on `.scratch/`-only repos without crashing or requiring `taskfold init`.

- [ ] **Step 5: Run tests to verify Task 4 passes**

Run: `npx vitest run test/cli-scratch.test.ts test/cli-hooks.test.ts test/cli-brief.test.ts test/cli-contract.test.ts test/cli-guidelines.test.ts && npm run build:cli && npm run typecheck`
Expected: PASS and `cli` builds cleanly.

---

### Task 5: Antigravity 注册表、MCP 工具、情景 Prompt 与一键直连当前对话桥接

**Files:**
- Modify: `packages/antigravity/src/types.ts:70-115`
- Modify: `packages/antigravity/src/project_registry.ts:100-275,524-830,1270-1375`
- Modify: `packages/antigravity/src/dispatch_prompt.ts:1-70`
- Modify: `packages/antigravity/src/mcp_server.ts:240-620`
- Modify: `packages/antigravity/src/rpc_router.ts:250-350,510-579`
- Modify: `packages/ui/src/host.ts:70-95`
- Modify: `packages/ui/src/antigravity-host.ts:855-940`
- Test: `test/antigravity-scratch.test.ts`
- Modify/Extend: `test/antigravity-registry.test.ts`, `test/antigravity-mcp.test.ts`, `test/antigravity-host.test.ts`, `test/antigravity-rpc.test.ts`

**Interfaces:**
- Consumes: `computeTaskfoldFrontier`, `recommendedScratchSkillForCard`, `recommendedScratchSkillForFeature` (`board-frontier.ts`); `resolveTaskfoldScratchRoot`, `listScratchFeatures` (`scratch-paths.ts`); `createTaskfoldFileStores({ ..., lazyInit: true })`
- Produces:
  - `TaskfoldAgentDispatchTarget = "current" | "new"` & `TaskfoldAgentDispatchOptions = { target?: TaskfoldAgentDispatchTarget; skill?: string }` (`packages/ui/src/host.ts`)
  - `TaskfoldAgentDispatchResult`: `mode: "current_conversation" | "background_conversation" | "clipboard"`
  - `TaskfoldAgentBridge`:
    - `dispatchCard(cardId: string, options?: TaskfoldAgentDispatchOptions): Promise<TaskfoldAgentDispatchResult>`
    - `dispatchFeature?(input: { projectId: string; featureSlug?: string; milestoneId?: string; skill: string; target?: TaskfoldAgentDispatchTarget }): Promise<TaskfoldAgentDispatchResult>`
    - `dispatchFrontier?(input: { projectId: string; featureSlug?: string; target?: TaskfoldAgentDispatchTarget }): Promise<TaskfoldAgentDispatchResult>`
  - RPC method `taskfold.antigravity.dispatch.prepare` accepts `{ cardId?, skill?, featureSlug?, milestoneId?, projectKey?, mode?: "card" | "feature" | "frontier" }` and returns `{ cardId?, displayId?, projectKey, title, skill?, prompt, contextSummary, workspacePath? }` WITHOUT writing `.taskfold/`.

- [ ] **Step 1: Write failing tests covering Antigravity `.scratch/` registry, MCP tools, pointer prompts, and host `sendMessage` targeting**

Create `test/antigravity-scratch.test.ts` and extend `test/antigravity-host.test.ts`:
1. `registerWorkspaceIfInitialized(workspace)` opens a `.scratch/`-only workspace (`lazyInit: true`), lists virtual milestones + `.scratch/` cards + `.scratch/*/spec.md` & `map.md` docs, and leaves `.taskfold/` non-existent on disk! `open_board` focuses the `.scratch/` workspace instead of returning `uninitializedWorkspace`.
2. `taskfold_list({ frontierOnly: true })` returns only eligible unblocked Frontier cards; `taskfold_move` on a `.scratch/` card can transition directly to `done` (`Status: resolved`).
3. `dispatch_prompt`: for a `.scratch/` card, `prompt` contains relative paths (e.g., `.scratch/auth/issues/02-login.md`, `spec.md`), recommended slash command (`/implement` or `/triage` or `/code-review`), and does NOT contain legacy `taskfold_claim(...)` boilerplate; for Feature / Frontier, emits `/wayfinder` / `/to-spec` / `/to-tickets` / `/implement-spec` pointer prompts cleanly.
4. `antigravity-host`:
   - Default `agentBridge.dispatchCard(cardId)` calls `app.sendMessage({ role: "user", content: [...] })` with NO `_meta` (`mode: "current_conversation"`) and does NOT call `dispatch.record`;
   - Calling with `{ target: "new" }` calls `app.sendMessage` WITH `_meta: { "com.google.antigravity/message": { target: "new" } }` and calls `dispatch.record` (`mode: "background_conversation"`);
   - When `hostCaps.message` is `false` (global surface), degrades to clipboard (`mode: "clipboard"`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run test/antigravity-scratch.test.ts test/antigravity-host.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `packages/antigravity/src/project_registry.ts` and `packages/antigravity/src/types.ts`**

- In `registerWorkspaceIfInitialized(workspacePath)`: if `findTaskfoldDataDir(workspacePath)` is `undefined`, check `resolveTaskfoldScratchRoot({ workspacePath })`; if present, use `canonicalWorkspace` as repo root and `canonicalDataDir = path.join(canonicalWorkspace, ".taskfold")` with `{ createIfMissing: false, allowScratchOnly: true }`, opening `createTaskfoldFileStores({ dataDir: canonicalDataDir, workspacePath: canonicalWorkspace, lazyInit: true })`.
- Update `openRoot()` & `pollChanges()` & `isProjectBackedByDirectory()` checks (`open_board` lines 295-305 in `mcp_server.ts` checked `isExistingDirectory(lastEntry.dataDir)` -> change to `isExistingDirectory(lastEntry.dataDir) || Boolean(lastEntry.workspacePath && resolveTaskfoldScratchRoot({ workspacePath: lastEntry.workspacePath }))`).
- Make `hydrateRootBoards` skip writing when `dataDir` does not exist and root uses `boardStore` process-local fallback, or let `boardStore` be process-local when `.taskfold/` doesn't exist yet so no disk file is created on read! (Remember `createTaskfoldFileStores` already uses `createProcessLocalStore()` for `boards` when `pluginDir === undefined`! So `hydrateRootBoards` writes to in-memory `boardStore`, not `.taskfold/`!)
- Ensure `resolveCardByQuery()` checks `<feature>#<NN>` and UUIDs via `resolveCard()` across both `.taskfold/` and `.scratch/` cards.
- Add `prepareFeatureDispatch(params)` & `prepareFrontierDispatch(params)` on `AntigravityProjectRegistry` / RPC router.

- [ ] **Step 4: Update `packages/antigravity/src/dispatch_prompt.ts`, `mcp_server.ts`, `rpc_router.ts`, `packages/ui/src/host.ts`, and `antigravity-host.ts`**

- `dispatch_prompt.ts`: add `buildScratchCardPrompt(...)`, `buildScratchFeaturePrompt(...)`, keeping legacy `buildAntigravityDispatchPayload(...)` intact for native `.taskfold/` cards.
- `mcp_server.ts`: add `frontierOnly: z.boolean().optional()` to `taskfold_list`; allow `taskfold_list`, `open_board`, and `resolveCardByQuery` on `.scratch/`-only workspaces; allow `taskfold_move` direct completion on `.scratch/` cards.
- `rpc_router.ts`: extend `taskfold.antigravity.dispatch.prepare` for optional `skill`, `featureSlug`, `milestoneId`, `mode: "card" | "feature" | "frontier"`.
- `host.ts` & `antigravity-host.ts`: implement `"current"` (default, no `_meta`) vs `"new"` (`_meta: { "com.google.antigravity/message": { target: "new" } }` + `dispatch.record`) + `dispatchFeature` + `dispatchFrontier` + clipboard fallback.

- [ ] **Step 5: Run tests and typecheck to verify Task 5 passes**

Run: `npx vitest run test/antigravity-scratch.test.ts test/antigravity-host.test.ts test/antigravity-registry.test.ts test/antigravity-mcp.test.ts test/antigravity-rpc.test.ts && npm run typecheck:antigravity`
Expected: PASS.

---

### Task 6: UI 面板增强（Frontier 筛选、阻塞/人工徽标、特性规范速览与情景技能一键运行、G6 图谱高亮）

**Files:**
- Modify: `packages/ui/src/pages/projects/project-view-types.ts:155-245,320-411`
- Modify: `packages/ui/src/project-host.ts:710-810,2290-2410`
- Modify: `packages/ui/src/pages/projects/board-view.ts:270-380,895-1120`
- Modify: `packages/ui/src/pages/projects/card-detail-view.ts:740-955`
- Modify: `packages/ui/src/pages/projects/graph-model.ts:10-120`
- Modify: `packages/ui/src/pages/projects/graph-canvas.ts` (read before edit to match node styling)
- Modify: `packages/ui/src/i18n/locales/en.ts` & `packages/ui/src/i18n/locales/zh-CN.ts`
- Modify: `packages/ui/src/styles/taskfold-project.css`
- Test: `test/ui-scratch-frontier.test.ts`
- Verify/Update: `test/ui-card-detail.test.ts`, `test/board-views.test.ts`, `test/graph-model.test.ts`, `test/antigravity-build.test.ts`

**Interfaces:**
- Consumes: `analyzeCardFrontier`, `computeTaskfoldFrontier`, `recommendedScratchSkillForCard`, `recommendedScratchSkillForFeature` (`@taskfold/core/board-frontier.js`), `TaskfoldAgentBridge` (`host.ts`)
- Produces:
  - `state.frontierFilter: boolean` (`project-view-types.ts`)
  - Controller callbacks `dispatchCardToAgent(cardId, options)`, `dispatchFeatureToAgent(milestoneId, skill, target)`, `dispatchFrontierToAgent(target)`, `openDocumentPreviewByTarget(pathOrId)` (`project-host.ts` / `project-view-types.ts`)
  - `GraphNode.isFrontier?: boolean` (`graph-model.ts`)

- [ ] **Step 1: Read unread UI lines needed for exact edits (`board-view.ts` milestone column header & toolbar, `graph-canvas.ts`, `locales/en.ts`, `locales/zh-CN.ts`, `card-detail-view.ts`) and write failing UI/graph tests**

Create `test/ui-scratch-frontier.test.ts`:
- Verifies `buildGraphModel` sets `isFrontier: true` on Frontier nodes and keeps `blocked_by` edges mapped as `relation: "blocks"` (`test/graph-model.test.ts` compatibility preserved);
- Verifies DOM render of `board-view` with Frontier filter active shows eligible cards and hides `blocked` / `ready-for-human` / `claimed` cards, renders badges (`Frontier`, `Blocked by #01`, `Human`), and renders `spec.md`/`map.md` quick-open + `/wayfinder`/`/to-spec`/`/to-tickets`/`/implement-spec` action on `.scratch` virtual milestone column headers;
- Verifies `card-detail-view` toolbar renders primary Run button (e.g. `运行 (/implement)` for `.scratch` frontier card) targeting `"current"`, secondary `"在新后台对话运行"` targeting `"new"`, and `"附着到对话上下文"`, while triggering controller callbacks cleanly;
- Verifies `en.ts` and `zh-CN.ts` have identical complete key sets (`test/browser-i18n.test.ts`).

- [ ] **Step 2: Run tests to verify failure before UI changes**

Run: `npx vitest run test/ui-scratch-frontier.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `project-view-types.ts`, `project-host.ts`, `i18n/locales/*.ts`**

- Add `frontierFilter: boolean`, `agentActionFeedback` localization, `dispatchCardToAgent`, `dispatchFeatureToAgent`, `dispatchFrontierToAgent`, `openScratchFeatureDoc` controller hooks.
- Update English & Simplified Chinese translation dictionaries in lockstep (`browser-i18n.test.ts` checks parity).

- [ ] **Step 4: Update `board-view.ts`, `card-detail-view.ts`, `graph-model.ts`, `graph-canvas.ts`, and `taskfold-project.css`**

- In `board-view.ts`:
  - Add `Frontier` toggle button next to `questionFilter` + top header **「运行下一项 Frontier」** button (disabled/tooltip if no eligible frontier item or `!connected`).
  - Render compact status pills on cards: `Frontier` (`tf-badge--frontier`), `Blocked by #XX` (`tf-badge--blocked`), `Human` (`ready-for-human`, `tf-badge--human`).
  - On milestone column headers matching `.scratch` virtual milestones (`milestone.id.startsWith("scratch-feature:")`): show quick action to preview `spec.md` / `map.md` in document drawer + contextual skill trigger button (`/wayfinder`, `/to-spec`, `/to-tickets`, `/implement-spec`).
- In `card-detail-view.ts`:
  - Primary toolbar button invokes `dispatchCardToAgent(card.id, { target: "current", skill })` labeled with recommended skill (`运行 (/implement)` / `分诊 (/triage)` / `代码审查 (/code-review)` / `发送到当前对话`);
  - Keep secondary `"在新后台对话运行"` (`target: "new"`) and `"附着到对话上下文"` buttons cleanly formatted.
- In `graph-model.ts` & `graph-canvas.ts`:
  - Compute frontier set once via `computeTaskfoldFrontier`; tag `GraphNode.isFrontier = true` on eligible frontier nodes and style highlight ring/accent cleanly in `graph-canvas.ts`.

- [ ] **Step 5: Run full verification suite across all packages & builds**

Run:
1. `npm run typecheck` (includes `tsconfig.json`, `taskfold`, `@taskfold/antigravity`, `@taskfold/core`)
2. `npm test` (full Vitest suite, zero skipped/failing tests)
3. `npm run check:public-names`
4. `npm run build:cli`
5. `npm run build:antigravity`
6. `npm run lint`

Expected: ALL commands exit `0`, zero TypeScript/lint/test errors, browser UI & Antigravity MCP bundle build cleanly.
