# Taskfold UI Phase & Final Verification Re-Plan (Task 2 -> Task 9B -> Task 11 -> Task 12)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the remaining UI cleanup/decomposition, replace `@antv/g6` with a CSP-safe lightweight SVG/HTML graph implementation, and verify all packages, builds, lint, typechecks, and tests across the Taskfold monorepo after the parallel UI session finishes.

**Architecture:** Preserve the single-master `.taskfold/` store contracts and shared `TaskfoldHost` / Lit Light-DOM UI architecture across OpenClaw Control UI, VS Code Webview, and Antigravity MCP App. Decompose `packages/ui/src/pages/projects/project-view.ts` (currently 5,617 lines) into cohesive domain modules behind a backward-compatible facade, isolate all Taskfold locales under `taskfoldProject.*`, and eliminate the ~1.5+ MB `@antv/g6` bundle weight using pure TypeScript layout/viewport modules plus CSSOM-based custom elements.

**Master Plan Reference:** [docs/superpowers/plans/2026-12-07-global-optimization.md](file:///home/john/src/personal/Taskfold/docs/superpowers/plans/2026-12-07-global-optimization.md) (Phase 1 non-UI, Phase 2, Phase 3 non-UI, and Phase 3 CLI split `Tasks 1, 3, 4-nonUI, 5, 6, 7, 8, 9A, 10` are DONE and Approved).

## Global Constraints & Current Baseline (`2026-12-07 12:02+08:00`)

- **Hard Gate Before Starting Task 2:** A parallel session was actively modifying `packages/ui/src/lib/markdown-editor.ts`, `packages/ui/src/pages/projects/project-view.ts`, `test/markdown-editor.test.ts`, and `test/ui-card-detail.test.ts` at `12:00-12:01`. At baseline `12:01`, `test/markdown-editor.test.ts:427` (`空行序列化（card-99）`) is failing (`expected '第一段\n\n\n\n第二段' to be '第一段\n\n第二段'`). **Do NOT touch `packages/ui/**` or UI tests until the user confirms the parallel UI session has stopped and `find packages/ui test -type f -mmin -5` shows no live edits; snapshot fresh `scratch/sdd/task-N-before/` copies right before each task.**
- **Working Tree Rules:** Work directly on `feat/agent-guardrails`; NEVER modify `.taskfold/**`, revert pre-existing WIP, or run `git commit` / `git push` / `git add` / `git checkout --`.
- **Import Extensions & Naming:** Relative imports in `packages/ui` MUST end with `.ts` (NodeNext packages use `.js`); zero active `workboard` identifiers (`npm run check:public-names`); zero status literal comparisons (`test/status-literals.test.ts`).
- **VS Code Webview Strict CSP:** Zero `<style>` tags and zero inline `style="..."` string attributes (CSS rules go in `packages/ui/src/styles/taskfold-project.css`; dynamic CSS custom properties must use CSSOM `styleProperties(...)` from `packages/ui/src/lib/style-properties.ts` or `el.style.setProperty(...)`).
- **Antigravity Bundle Invariant:** `packages/antigravity/dist/app.html` must pass `test/antigravity-build.test.ts` (single `<script>`, `zod` jitless intact, no external script/stylesheet links, inline JS has no `</script` or `<!--`).
- **Dependency Removal Gate (Task 11):** Removing `"@antv/g6"` edits `packages/ui/package.json` and root `package-lock.json` — get explicit user approval before running `npm uninstall @antv/g6 -w @taskfold/ui` (user approval of this re-plan authorizes that lockfile change when Task 11 executes).
- **Non-UI Baseline Already Clean:** `./node_modules/.bin/oxlint packages/core packages/cli packages/openclaw packages/vscode packages/antigravity test scripts` reports `Found 0 warnings and 0 errors` on 230 files; `npm run typecheck && npm run typecheck -w @taskfold/cli && npm run check:public-names` exits 0.

## Review Focus (Top Risk Areas)

1. **Missed non-`taskfoldProject` i18n keys (`common.back` & `test/browser-i18n.test.ts`):** Parallel UI edits introduced `t("common.back")` at `project-view.ts:3493`, bringing non-`taskfoldProject` UI keys to 7 (`common.{back,cancel,close,delete,save}`, `languages.{en,zhCN}`), and `test/browser-i18n.test.ts:200` still tests `common.ok`. Trimming without migrating all 7 and updating `browser-i18n.test.ts` will break runtime labels or tests.
2. **Parallel UI additions inside 5,617-line `project-view.ts`:** `project-view.ts` gained ~1,300 lines (card-detail back stack, card image lightbox, inline delivery/source-reference/evidence forms, document preview & Milkdown draft editing, board-view modal, multiple `<taskfold-markdown-editor>` mounts). Task 9B must preserve 100% of current exports and behavior against post-parallel-session snapshots.
3. **`renderedMarkdownHtml` cache key isolation:** `packages/ui/src/lib/markdown.ts` (250 lines) toggles `acceptDocumentImages` for DOMPurify hooks; any memoization cache key MUST incorporate `${documentImages ? "1" : "0"}:${content}` (never `content` alone) so document images and card notes cannot cross-contaminate sanitization.
4. **CSP violations in Task 11 & board templates:** G6 replacement must avoid setting `element.setAttribute("style", ...)` or Lit `style=` strings on nodes/edges/viewport wrappers; position and zoom transforms must go through CSSOM `--tf-*` custom properties and SVG presentation/CSS classes. Also convert the 3 remaining `style=` bindings (`project-view.ts:1342,1618,1892`) to `styleProperties(...)` during Task 9B.
5. **Dual-engine graph parity (`<taskfold-graph-canvas>` & `<taskfold-graph-mind-canvas>`):** Must retain public properties, methods (`fit`, `zoomBy`, `focusNode`, `home`, `setLevel`), custom events (`graph-select`, `graph-open`, `graph-drop`, `graph-create`, `graph-delete`, `graph-rename`, `graph-level`, `graph-error`), `zoom < 0.8` `.tf-lod-far` switching, keyboard navigation, inline rename/create (`F2`/`Tab`/`Enter`), and `document.elementsFromPoint` drop targeting without G6.

---

## Execution Sequence

### Task 2: Trim Upstream i18n Locales (`en.ts` & `zh-CN.ts`) and Enforce Parity

**Current Delta vs Original Plan:**
- `en.taskfoldProject` and `zh_CN.taskfoldProject` currently match 1:1 with **503 leaf keys** each (`missingZh: []`, `extraZh: []`).
- Calls outside `taskfoldProject.*` in `packages/ui/src/` are now **7 keys** (not 6):
  - `common.back` (`packages/ui/src/pages/projects/project-view.ts:3493`) — *newly added by parallel UI session*
  - `common.cancel` (`packages/ui/src/pages/projects/project-view.ts`)
  - `common.close` (`packages/ui/src/pages/projects/project-view.ts`)
  - `common.delete` (`packages/ui/src/pages/projects/project-view.ts` & `packages/ui/src/project-host.ts:1857`)
  - `common.save` (`packages/ui/src/pages/projects/project-view.ts`)
  - `languages.en` (`packages/ui/src/pages/projects/project-view.ts:5577`)
  - `languages.zhCN` (`packages/ui/src/pages/projects/project-view.ts:5576`)
- `test/browser-i18n.test.ts:199-200` currently asserts `manager.t("common.ok") === "OK"` to verify missing-key English fallback; it must switch to a `taskfoldProject.*` key (e.g., `taskfoldProject.common.cancel` or `taskfoldProject.title`).

**Files:**
- Delete: `packages/ui/src/i18n/locales/en-agents.ts` (41 lines)
- Modify: `packages/ui/src/i18n/locales/en.ts` (5,551 lines -> keep only `taskfoldProject`)
- Modify: `packages/ui/src/i18n/locales/zh-CN.ts` (5,291 lines -> keep only `taskfoldProject`)
- Modify: `packages/ui/src/pages/projects/project-view.ts` (migrate all `common.*` & `languages.*` calls to `taskfoldProject.*`)
- Modify: `packages/ui/src/project-host.ts` (migrate `i18n.t("common.delete")` to `i18n.t("taskfoldProject.common.delete")`)
- Modify: `test/browser-i18n.test.ts` (update fallback assertion + add namespace & full 1:1 key/placeholder parity test)

- [ ] **Step 0: Re-scan live i18n keys after parallel UI session ends**
  Run `rg -n '(^|[^a-zA-Z0-9_$])(i18n\.)?t\(' packages/ui/src/ | grep -v 'taskfoldProject'` and verify no additional non-`taskfoldProject` keys were added after `12:02`. Snapshot all files to modify into `scratch/sdd/task-2-before/`.
- [ ] **Step 1: Add failing namespace & full parity test + update fallback assertion in `test/browser-i18n.test.ts`**
  - Update line 199-200 fallback check from `"common.ok"` to `"taskfoldProject.common.cancel"` (`"Cancel"`).
  - Add a describe block importing `en` and `zh_CN` asserting:
    1. `Object.keys(en)` and `Object.keys(zh_CN)` equal `["taskfoldProject"]`.
    2. Recursive flattened key sets and `{param}` placeholders of `en.taskfoldProject` and `zh_CN.taskfoldProject` match 1:1 with non-empty strings.
- [ ] **Step 2: Run `npx vitest run test/browser-i18n.test.ts` to verify failure.**
- [ ] **Step 3: Migrate the 7 keys, trim locales, and delete `en-agents.ts`**
  - Add `common: { back, cancel, close, delete, save }` and `languages: { en, zhCN }` inside `taskfoldProject` in both `en.ts` (preserve existing values from top-level `common`/`languages`: `Back`, `Cancel`, `Close`, `Delete`, `Save`, `English`, `简体中文 (Simplified Chinese)` -> or check current `zh-CN.ts` `common`/`languages`: `返回`, `取消`, `关闭`, `删除`, `保存`, `英语`, `简体中文 (简体中文)`).
  - Replace all `common.{back,cancel,close,delete,save}` and `languages.{en,zhCN}` call sites in `project-view.ts` and `project-host.ts` with `taskfoldProject.common.*` and `taskfoldProject.languages.*`.
  - Remove all upstream sections outside `taskfoldProject` from `en.ts` and `zh-CN.ts` (removing the `en-agents.ts` import in `en.ts`), and delete `packages/ui/src/i18n/locales/en-agents.ts`.
  - Verify `rg -n '(^|[^a-zA-Z0-9_$])(i18n\.)?t\(' packages/ui/src/ | grep -v 'taskfoldProject'` shows only helper wrappers (`t(key)`, `t(item.label)`) whose inputs all start with `taskfoldProject.`.
- [ ] **Step 4: Verify**
  Run: `npx vitest run test/browser-i18n.test.ts test/ui-questions.test.ts test/ui-statuses.test.ts test/ui-card-detail.test.ts && npm run typecheck && npm run check:public-names`
  Expected: All PASS.

---

### Task 9B: Split `project-view.ts` (5,617L), Memoize Markdown/Tree Renders & Fix All 15 UI `oxlint` Errors

**Current Delta vs Original Plan:**
- `project-view.ts` grew from ~4,300 lines to **5,617 lines** with substantial new card-detail and document-reader/editor sections. Splitting `card-detail-view.ts` plus an optional `card-detail-sections.ts` prevents creating another 1,700-line file.
- `packages/ui/` currently has **15 `oxlint` errors** (0 warnings) that were deferred from Task 4 while the UI session was editing:
  - `packages/ui/src/openclaw-host.ts:97` (`no-useless-spread`: `[...listeners]` -> `listeners`)
  - `packages/ui/src/index.ts:48` (`no-useless-spread`: `[...listeners]` -> `listeners`)
  - `packages/ui/src/vscode-host.ts:49` (`no-useless-spread`: `[...listeners]` -> `listeners`)
  - `packages/ui/src/antigravity-host.ts:547,553,691,778` (`no-useless-spread`, `no-useless-fallback-in-spread`: `[...listeners]`, `[...routeListeners]`, `...(params ?? {})` -> `...params`, `{ ...(changeCursor ? { cursor: changeCursor } : {}) }` -> `changeCursor ? { cursor: changeCursor } : {}`)
  - `packages/ui/src/pages/projects/project-view.ts:47,48,51,53,541` (`no-unused-vars`: `clearBoardViewFilter`, `createBoardView`, `removeBoardView`, `updateBoardViewEntry`, `activeBoardView`) and `:1347,1713,1722` (`no-unused-expressions`: `event.dataTransfer && (...)`, `moveMilestoneUp && ...`, `moveMilestoneDown && ...` -> explicit `if (...)` statements).
- `packages/ui/src/pages/projects/project-view.ts` has 3 `style=` bindings (`:1342`, `:1618`, `:1892`) that should switch to `styleProperties(...)` for strict VS Code CSP parity.
- `packages/ui/src/lib/markdown.ts` (250 lines) should add bounded LRU/FIFO memoization on `renderedMarkdownHtml(content, documentImages)` keyed by both `documentImages` and `content`.

**Module Layout (target: every file ~150-800 lines, acyclic imports):**
- `packages/ui/src/pages/projects/project-view-types.ts`: Exported modal/draft/execution/UI-state/controller types + `createTaskfoldProjectUiState()` (~350-450L)
- `packages/ui/src/pages/projects/project-view-helpers.ts`: Pure helpers (board/status/priority/delivery/document/time/URL labels, `readForm`, `submitAfterPendingUploads`, `reorderVisibleItemIds`, `taskfoldNativeChatHref`, `shortConversationId`, common `<select>` option renderers) (~250-350L)
- `packages/ui/src/pages/projects/overview-view.ts`: `renderProjectSwitcher`, `renderOverview`, `renderSettings`, `renderStatuses`, `renderTrash` (~550-700L)
- `packages/ui/src/pages/projects/board-view.ts`: `resolveRequirementFocus`, `applyRequirementFocus`, `renderRequirementFocusBar`, `renderBoardViewSwitcher`, `renderCard`, `renderColumn`, `renderCardList`, `renderBoard` + WeakMap/identity memoization around `buildRequirementTreeIndex(visible)` (~700-850L)
- `packages/ui/src/pages/projects/graph-view.ts`: `renderGraph` (~180-220L)
- `packages/ui/src/pages/projects/documents-view.ts`: `documentIndexGroups`, `renderDocumentIndex`, `renderDocuments`, `renderDocumentPreviewBody`, `renderDocumentPreview` (~450-550L)
- `packages/ui/src/pages/projects/card-detail-sections.ts`: `renderExecutionSection`, `renderAntigravitySessionsSection`, `renderDeliverySection`, `renderSourceReferenceSection`, `renderEvidenceSection`, `renderCardLightbox` (~650-750L)
- `packages/ui/src/pages/projects/card-detail-view.ts`: `renderCardDetail`, detail history navigation, `renderCardFlow`, `renderCardActivity`, `renderCardLabelEditor`, `renderCardRelationsSection`, `renderRequirementBreadcrumb`, `renderSubRequirements`, `renderCardEditForm` (~800-950L)
- `packages/ui/src/pages/projects/project-modals.ts`: `renderMoveProjectModal`, `renderExecutionStartModal`, `renderBoardViewModal`, `renderStatusDeleteModal`, `renderModal` (~500-600L)
- `packages/ui/src/pages/projects/project-view.ts`: Thin facade (<150L) with side-effect custom-element imports (`modal-dialog.ts`, `markdown-editor.ts`, `graph-canvas.ts`, `graph-mind-canvas.ts`), `taskfold-project.css`, `renderProjectTabs`, `renderTaskfoldProjects`, and 100% re-exports of existing public API.

**Other Files Modified:**
- `packages/ui/src/lib/markdown.ts` (add bounded cache `MAX_MARKDOWN_CACHE = 128` for `renderedMarkdownHtml(content, documentImages)`)
- `packages/ui/src/openclaw-host.ts`, `packages/ui/src/index.ts`, `packages/ui/src/vscode-host.ts`, `packages/ui/src/antigravity-host.ts` (fix the 7 remaining `oxlint` errors)
- `test/markdown-render.test.ts` (add test verifying `renderedMarkdownHtml` isolation between `documentImages: false` vs `true` and cache reuse / eviction stability)

- [ ] **Step 0: Re-inspect `project-view.ts` top imports/exports and live `oxlint` output after parallel UI work stops**
  Run `./node_modules/.bin/oxlint --format=unix` and verify exact exports/types of `project-view.ts` before snapshotting into `scratch/sdd/task-9-ui-before/`.
- [ ] **Step 1: Add failing/contract test in `test/markdown-render.test.ts` for mode-isolated markdown cache**
  Verify calling `renderTaskfoldMarkdown("![doc](img/a.png)", { documentImages: false })` vs `{ documentImages: true }` produces distinct sanitized output (stripping relative document image in card mode while preserving `data-tf-ref` in document mode), even on repeated calls.
- [ ] **Step 2: Split `project-view.ts` cleanly and fix all 15 UI `oxlint` errors**
  - Extract the domain modules listed above with strictly acyclic imports and zero duplicated helpers.
  - Convert the 3 remaining `style=` bindings (`--tf-depth` on card/list row and `--tf-column-accent` on column) to `styleProperties(...)`.
  - Replace short-circuit expression statements (`&&`) with `if (...)`, drop the 5 unused `board-views`/`activeBoardView` symbols in UI, and fix the 7 spread/fallback `oxlint` issues across the 4 host files.
  - Implement bounded FIFO/LRU cache (`Map<string, string>`, max 128 entries) keyed by `${documentImages ? "1" : "0"}:${content}` in `packages/ui/src/lib/markdown.ts`.
  - Memoize `buildRequirementTreeIndex` in `board-view.ts` using a module-level cache keyed on `visible` array / `project.cards` + card ID/parent tuple or `WeakMap<readonly TaskfoldCard[], TaskfoldRequirementTreeIndex>`.
  - Re-export all existing exports from `project-view.ts`.
- [ ] **Step 3: Verify UI suite + whole-repo `oxlint` + typecheck**
  Run:
  `./node_modules/.bin/oxlint` (must report `0 warnings and 0 errors`)
  `npx vitest run test/browser-project-view-state.test.ts test/ui-questions.test.ts test/ui-statuses.test.ts test/ui-card-detail.test.ts test/markdown-render.test.ts test/markdown-editor.test.ts test/card-images-client.test.ts test/antigravity-host.test.ts`
  `npm run typecheck && npm run check:public-names`
  Expected: All PASS.

---

### Task 11: Replace `@antv/g6` with Lightweight Custom Layout & SVG/HTML Canvas

**Current Baseline:**
- Only `packages/ui/src/pages/projects/graph-canvas.ts` (150 lines) and `packages/ui/src/pages/projects/graph-mind-canvas.ts` (578 lines) import `@antv/g6` (`^5.1.1`).
- Current bundled sizes carrying `@antv/g6`:
  - `packages/openclaw/dist/control-ui/index.js`: **2.6 MB**
  - `packages/vscode/media/webview.js`: **2.6 MB**
  - `packages/antigravity/dist/app.html`: **3.2 MB**
- `packages/ui/src/pages/projects/graph-model.ts` (203 lines) and `graph-mind-tree.ts` (144 lines) are already pure TypeScript models and stay preserved.

**Files:**
- Create: `packages/ui/src/pages/projects/graph-layout.ts`
- Create: `packages/ui/src/pages/projects/graph-viewport.ts`
- Modify: `packages/ui/src/pages/projects/graph-canvas.ts`
- Modify: `packages/ui/src/pages/projects/graph-mind-canvas.ts`
- Modify: `packages/ui/src/styles/taskfold-project.css`
- Modify: `packages/ui/package.json` & root `package-lock.json` (remove `@antv/g6`)
- Create: `test/graph-layout.test.ts`
- Create: `test/graph-canvas.test.ts`

**Preserved Contracts:**
- `graph-layout.ts`:
  - `layoutFlowGraph(nodes, edges, options)` -> `{ width, height, positions: Map<id, { x, y }>, routedEdges: Array<{ id, source, target, relation, path }> }` (cycle-safe DFS topological Sugiyama-lite DAG layout when `edges.length > 0`; 2-column non-overlapping grid when edgeless; smooth orthogonal/rounded polyline SVG `d` paths).
  - `layoutMindTree(tree, sideOf, nodeSize, gaps)` -> `{ minX, minY, maxX, maxY, positions: Map<id, { x, y }>, edges: Array<{ id, source, target, branch, path }> }` (balanced horizontal left/right tree with collision-free subtree heights and cubic Bezier SVG paths).
- `graph-viewport.ts`:
  - Pan (`wheel`, background pointer drag), zoom (`Ctrl`/`Meta` + `wheel` anchored around pointer), `fitBounds(bounds, viewportSize, options)`, `focusPoint(point, viewportSize)`, zoom clamping, updating CSSOM custom properties (`--tf-tx`, `--tf-ty`, `--tf-scale`) without writing `style="..."` HTML attributes.
- Custom elements & public surface:
  - `<taskfold-graph-canvas>`: `model`, `editable`, `fit()`, `zoomBy(ratio)`, `focusNode(id)`, events `graph-select`, `graph-open`, `graph-drop`, `graph-error`.
  - `<taskfold-graph-mind-canvas>`: `model`, `editable`, `categoryOf`, `level`, `fit()`, `home()`, `zoomBy(ratio)`, `focusNode(id)`, `setLevel(level)`, events `graph-select`, `graph-open`, `graph-drop`, `graph-create`, `graph-delete`, `graph-rename`, `graph-level`, `graph-error`, `tf-lod-far` toggle at `zoom < 0.8`, keyboard navigation, inline `F2` rename & `Tab`/`Enter` create, `elementsFromPoint` drop highlight.

- [ ] **Step 1: Write failing tests `test/graph-layout.test.ts` and `test/graph-canvas.test.ts`**
  - Verify DAG rank placement (parents strictly above children, cyclic graph termination, edgeless grid spacing).
  - Verify symmetric left/right mindmap subtree vertical spacing with zero overlapping bounding boxes.
  - Verify jsdom custom elements mount SVG `<path>` + HTML nodes, dispatch all expected custom events, handle keyboard shortcuts (`Arrow*`, `Space`, `F2`, `Tab`, `Enter`, `Delete`, `Alt+0..3`, `+`/`-`, `Ctrl+0`), toggle `.tf-lod-far` below `0.8`, and emit **zero** `<style>` elements or `style="..."` HTML attributes (`querySelectorAll("[style]").length` strictly inspected — wait: note in jsdom setting `el.style.setProperty(...)` populates CSSStyleDeclaration and serializes `style` attribute on HTML elements via DOM mutation, whereas **initial HTML markup / SVG tags** must contain zero inline `<style>` tags and zero `style=` string bindings in template markup; specifically assert `zoom/branch/progress` work via CSS custom properties and zero `<style>` tags are injected).
- [ ] **Step 2: Run `npx vitest run test/graph-layout.test.ts test/graph-canvas.test.ts` to verify failure.**
- [ ] **Step 3: Implement `graph-layout.ts`, `graph-viewport.ts`, rewrite `graph-canvas.ts` & `graph-mind-canvas.ts`, update `taskfold-project.css`, uninstall `@antv/g6`**
  - Implement layout + viewport + SVG/HTML renderers.
  - Update CSS rules for flow canvas, SVG edge marker/relation classes (`blocks`, `parent`, `relates_to`, `contains`), and viewport transform layer (`transform: translate(var(--tf-tx, 0px), var(--tf-ty, 0px)) scale(var(--tf-scale, 1))`).
  - Uninstall `@antv/g6`: `npm uninstall @antv/g6 -w @taskfold/ui`.
  - Confirm `rg -n '@antv/g6' packages/ test/` returns empty.
- [ ] **Step 4: Run graph + UI tests, typecheck, and compare bundle sizes**
  Run:
  `npx vitest run test/graph-*.test.ts test/ui-questions.test.ts test/ui-card-detail.test.ts`
  `npm run typecheck && npm run build:control-ui && npm run build -w taskfold && npm run build:antigravity`
  `ls -lh packages/openclaw/dist/control-ui/ packages/vscode/media/ packages/antigravity/dist/`
  Expected: PASS, zero `@antv/g6` references, and dramatic bundle reduction (>50% JS drop from 2.6 MB / 3.2 MB baseline).

---

### Task 12: Documentation Sync, Tooling Alignment & Final Whole-Repo Verification

**Scope & Adjustments from Earlier Phases:**
- Update [CLAUDE.md](file:///home/john/src/personal/Taskfold/CLAUDE.md):
  - Line 10: Reflect that root `npm run typecheck` now covers root + `taskfold` (VS Code) + `@taskfold/antigravity` + `@taskfold/core` (and `@taskfold/cli` if added below).
  - Line 22: Document `npm run lint` (`oxlint`) instead of "没有 lint / format 脚本".
  - Line 51: Reflect Task 2 completion (`en.ts` and `zh-CN.ts` contain only `taskfoldProject.*`, kept 1:1 synchronized and verified by `test/browser-i18n.test.ts`).
- Check root [package.json](file:///home/john/src/personal/Taskfold/package.json) `typecheck` script: append `&& npm run typecheck -w @taskfold/cli` so a single `npm run typecheck` covers all 5 workspace tsconfigs cleanly.
- Ensure [test/status-literals.test.ts](file:///home/john/src/personal/Taskfold/test/status-literals.test.ts) and [scripts/check-public-names.mjs](file:///home/john/src/personal/Taskfold/scripts/check-public-names.mjs) pass across all newly split modules.

- [ ] **Step 1: Sync `CLAUDE.md` and root `package.json` `typecheck` script**
- [ ] **Step 2: Full rebuild of all targets**
  Run:
  - `npm run build`
  - `npm run build -w taskfold`
  - `npm run build:antigravity`
- [ ] **Step 3: Full verification gate**
  Run:
  - `npm run lint`
  - `npm run typecheck`
  - `npm run check:public-names`
  - `npm run pack:check`
  - `npm test`
  Expected: Every command exits 0; all expected tests pass cleanly without skipped regressions or unhandled errors.
- [ ] **Step 4: Independent final branch review & boundary audit**
  - Run `task-reviewer` against the final workspace diff (`git status -s`, `git diff --stat`) verifying `.taskfold/**` untouched, zero `workboard` regressions, zero G6 leftovers, zero stray temporary files, and all plan contracts met.
