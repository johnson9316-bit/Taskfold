# Taskfold Global Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate test noise, trim ~410 KiB of unused upstream i18n strings, retire legacy SQLite migration code, add `oxlint` + unified typecheck, add `stat`-validated file-store caching + registry locking + mutation snapshot reuse, consolidate cross-host RPC routing, decompose oversized UI/Core/CLI files, and replace `@antv/g6` (>3.7 MiB raw inputs) with a lightweight CSP-safe custom graph/mindmap canvas across all hosts.

**Architecture:** Preserve `.taskfold/` disk-first source of truth and two-layer file locking (`proper-lockfile` + CAS `revision`). Perform changes across 4 sequential phases (12 bite-sized tasks) directly on the `feat/agent-guardrails` working tree without disturbing the 73 pre-existing uncommitted changes or `.taskfold/` managed files.

**Tech Stack:** Node >= 24.16 ESM, TypeScript 5.8 (`strict`), npm workspaces, `esbuild`, Lit 3, Milkdown, `marked`, `DOMPurify`, `proper-lockfile`, `commander`, `@modelcontextprotocol/sdk`, `vitest`, `jsdom`, `oxlint`.

---

## Global Constraints

1. **Working Tree Hygiene (CRITICAL):** Branch `feat/agent-guardrails` currently has 73 pre-existing uncommitted files (including `.taskfold/**`). NEVER touch `.taskfold/**` directly, NEVER revert/overwrite pre-existing uncommitted changes outside the task's scope, and NEVER run `git commit`, `git push`, `git add`, `git checkout --`, or `git clean`.
2. **Preserve Existing Overlapping Edits:** Files such as `packages/ui/src/i18n/locales/{en,zh-CN}.ts`, `packages/ui/src/pages/projects/project-view.ts`, `packages/antigravity/src/{project_registry,rpc_router}.ts`, `packages/core/src/store-normalizers.ts`, and `packages/ui/src/project-host.ts` already contain uncommitted work on `feat/agent-guardrails`. Always build on top of their current working-tree contents.
3. **Import Extensions:** `packages/core`, `packages/openclaw`, `packages/cli`, `packages/vscode`, and `packages/antigravity` use `.js` relative import extensions (`NodeNext`). `packages/ui` uses `.ts` relative extensions and `@taskfold/core/<file>.js`.
4. **Public Name Isolation:** `npm run check:public-names` enforces zero `workboard` occurrences in active `packages/core/src` and `packages/openclaw` files (except `ownerKind: "workboard"`) and exact alignment of `TASKFOLD_TOOL_NAMES` with `openclaw.plugin.json`.
5. **Status Model Rule:** `test/status-literals.test.ts` forbids literal status comparisons (`card.status === "..."`) or status string patches; always use `cardPhase`, `phasePatch`, and `status-registry.ts`.
6. **UI CSP Rules:** VS Code Webview (`packages/vscode/src/panel.ts`) forbids `<style>` tags and inline `style="..."` HTML attributes; use CSS classes in `packages/ui/src/styles/taskfold-project.css` or `styleProperties(...)` from `packages/ui/src/lib/style-properties.ts` (CSSOM `el.style.setProperty`). Antigravity (`packages/antigravity/scripts/build.mjs`) builds a single-file `app.html` with zero external URLs/scripts and `z.config({ jitless: true })`.
7. **Publish Packaging:** `packages/openclaw` is published to ClawHub/npm (`npm run pack:check`); `@taskfold/core` is `"private": true` and must NOT be added to `packages/openclaw`'s runtime `dependencies` (only `devDependencies` if needed).
8. **Typecheck Rule:** Root `tsconfig.json` intentionally uses `"moduleResolution": "Bundler"` because Milkdown's `.d.ts` has extensionless imports incompatible with `NodeNext`. Do not switch root `tsconfig.json` to `NodeNext`; instead run `packages/vscode` and `packages/antigravity` typechecks alongside root `typecheck`.

## Review Focus

- **File-store read cache vs R4 external edits & test guards:** `test/file-store.test.ts` explicitly asserts `codec.parse` is called `1` time on `lookup()` after `register()` and `CARD_COUNT` times on cold `entries()`, while `test/file-store-reconcile.test.ts` relies on external edits immediately appearing on the next `lookup()`. Cache must only populate on read paths (`lookup` / `entries`), validate `(ino, mtimeMs, ctimeMs, size)` on both `.md` and `.runtime/cards/*.json`, return `structuredClone`, and never bypass disk reads inside `compareAndSwap` locks.
- **Registry lock re-entrancy / deadlock:** Adding `withTaskfoldFileLock` to `file-store-boards.ts` (`projects.json`) and `antigravity/src/project_registry.ts` (`registry.json`, `card-sessions.json`) uses synchronous critical sections (`proper-lockfile`), so nested lock acquisition across card/global/registry locks must never occur inside a held lock.
- **Graph canvas CSP & interaction parity:** Replacing `@antv/g6` must preserve `taskfold-graph-canvas` and `taskfold-graph-mind-canvas` custom element names, public methods (`fit`, `zoomBy`, `focusNode`, `home`, `setLevel`), custom events (`graph-select`, `graph-open`, `graph-drop`, `graph-create`, `graph-delete`, `graph-rename`, `graph-level`, `graph-error`), near/far LOD at zoom `< 0.8`, keyboard navigation, drag-drop, and zero inline `style="..."` attributes.
- **i18n trimming without silent fallback:** Migrating the 6 `common.*` / `languages.*` keys used by `packages/ui/src/` into `taskfoldProject.*` must keep both `en.ts` and `zh-CN.ts` 100% key-synchronized.
- **SQLite test migration:** Removing `legacy-sqlite-store.ts` must preserve behavioral test coverage in `card-order.test.ts`, `card-revision.test.ts`, and `launch-state.test.ts` by pointing them at `createTaskfoldFileStores`.

---

## Phase 1: Baseline Health, i18n Trim & SQLite Retirement

### Task 1: Fix `test/markdown-editor.test.ts` jsdom Uncaught Exceptions

**Files:**
- Modify: `test/markdown-editor.test.ts:17-34`

**Interfaces:**
- Consumes: `@taskfold/ui/lib/markdown-editor.js`
- Produces: Clean Vitest execution for `test/markdown-editor.test.ts` (0 uncaught ProseMirror `getClientRects` errors).

- [ ] **Step 1: Verify the current failure baseline**
  Run: `npx vitest run test/markdown-editor.test.ts`
  Expected: Tests pass assertions but Vitest reports 7 uncaught `TypeError: target.getClientRects is not a function` errors from ProseMirror `DOMObserver.flush`.

- [ ] **Step 2: Add minimal jsdom geometry stubs and flush wait**
  In `test/markdown-editor.test.ts`:
  - In `beforeAll`: define `getClientRects` (`() => [] as unknown as DOMRectList`) and `getBoundingClientRect` (`() => new DOMRect(0, 0, 0, 0)` or plain rect object) on `Range.prototype`, `Text.prototype`, and `Element.prototype` when missing (using `??=`), plus `globalThis.DOMRect ??= ...`.
  - In `afterEach`: wait one microtask/macrotask tick (`await new Promise((r) => setTimeout(r, 0))`) before destroying active editor handles so any pending `MutationObserver` / `DOMObserver` flush finishes while DOM nodes are still valid, then destroy handles and clear `document.body.innerHTML`.

- [ ] **Step 3: Verify clean run**
  Run: `npx vitest run test/markdown-editor.test.ts`
  Expected: All tests pass with 0 unhandled errors and exit code 0.

---

### Task 2: Trim Unused Upstream i18n Locales (`en.ts` & `zh-CN.ts`)

**Files:**
- Delete: `packages/ui/src/i18n/locales/en-agents.ts`
- Modify: `packages/ui/src/i18n/locales/en.ts`
- Modify: `packages/ui/src/i18n/locales/zh-CN.ts`
- Modify: `packages/ui/src/pages/projects/project-view.ts`
- Modify: `packages/ui/src/project-host.ts:1598`
- Modify: `test/browser-i18n.test.ts`

**Interfaces:**
- Consumes: `packages/ui/src/i18n/lib/translate.ts` (`t`, `i18n.t`)
- Produces: Minimal `en` and `zh_CN` translation maps containing `taskfoldProject.*` plus `taskfoldProject.common.{cancel,close,delete,save}` and `taskfoldProject.languages.{en,zhCN}` (or keeping top-level `common` & `languages` trimmed to only those 6 keys — **Decision:** migrate those 6 keys under `taskfoldProject.common.*` and `taskfoldProject.languages.*` so 100% of Taskfold UI translations live under `taskfoldProject.*` as documented in `CLAUDE.md`).

- [ ] **Step 1: Add a failing key-parity & namespace test in `test/browser-i18n.test.ts`**
  Import `en` from `../packages/ui/src/i18n/locales/en.ts` and `zh_CN` from `../packages/ui/src/i18n/locales/zh-CN.ts`, and assert:
  1. `Object.keys(en)` and `Object.keys(zh_CN)` equal `["taskfoldProject"]` (no ~5,000 lines of dead upstream Control UI keys).
  2. Recursive flattened key lists of `en.taskfoldProject` and `zh_CN.taskfoldProject` match identically (every key present in both, non-empty string values).

- [ ] **Step 2: Run test to verify it fails**
  Run: `npx vitest run test/browser-i18n.test.ts`
  Expected: FAIL (`Object.keys(en)` contains dozens of upstream sections).

- [ ] **Step 3: Migrate the 6 remaining keys and trim `en.ts` / `zh-CN.ts`**
  - Update `packages/ui/src/pages/projects/project-view.ts`: replace `t("common.cancel")` → `t("taskfoldProject.common.cancel")`, `t("common.close")` → `t("taskfoldProject.common.close")`, `t("common.delete")` → `t("taskfoldProject.common.delete")`, `t("common.save")` → `t("taskfoldProject.common.save")`, `t("languages.en")` → `t("taskfoldProject.languages.en")`, `t("languages.zhCN")` → `t("taskfoldProject.languages.zhCN")`.
  - Update `packages/ui/src/project-host.ts:1598`: replace `i18n.t("common.delete")` → `i18n.t("taskfoldProject.common.delete")`.
  - Add `common: { cancel, close, delete, save }` and `languages: { en, zhCN }` inside `taskfoldProject` in both `en.ts` and `zh-CN.ts` (preserving ALL existing uncommitted additions in `taskfoldProject`!).
  - Remove all upstream sections outside `taskfoldProject` from `en.ts` and `zh-CN.ts`, and delete `packages/ui/src/i18n/locales/en-agents.ts`.
  - Verify with `rg -n '(^|[^a-zA-Z0-9_$])(i18n\.)?t\(' packages/ui/src/ | grep -v 'taskfoldProject'` that zero non-`taskfoldProject` calls remain.

- [ ] **Step 4: Run tests & typecheck**
  Run: `npx vitest run test/browser-i18n.test.ts test/ui-questions.test.ts test/ui-statuses.test.ts && npm run typecheck`
  Expected: PASS.

---

### Task 3: Retire Legacy SQLite Migration Code & Tests

**Files:**
- Delete:
  - `packages/openclaw/src/backend/src/sqlite-store.ts`
  - `packages/openclaw/src/backend/src/sqlite-migration.ts`
  - `packages/openclaw/src/backend/src/sqlite-migration-check.ts`
  - `test/sqlite-migration.test.ts`
  - `test/sqlite-migration-check.test.ts`
  - `test/project-sqlite.test.ts`
  - `test/helpers/legacy-sqlite-store.ts`
- Modify:
  - `packages/openclaw/src/backend/index.ts`
  - `packages/openclaw/src/backend/src/cli.ts`
  - `packages/core/src/persistence-types.ts`
  - `test/card-order.test.ts`
  - `test/card-revision.test.ts`
  - `test/launch-state.test.ts`
  - `CLAUDE.md`
  - `README.md`

**Interfaces:**
- Consumes: `createTaskfoldFileStores` (`packages/core/src/file-store.ts`)
- Produces: Zero runtime or test dependencies on `sqlite-store.ts` / `sqlite-migration.ts` / `node:sqlite`.

- [ ] **Step 1: Remove SQLite runtime wiring from `packages/openclaw`**
  - In `packages/openclaw/src/backend/index.ts`: remove `sqlite-migration-check.js` import and `api.registerService(createTaskfoldSqliteMigrationCheckService(pluginDir))`; drop `pluginDir` from `registerTaskfoldCli({ program, store })` if `pluginDir` is unused inside `cli.ts`.
  - In `packages/openclaw/src/backend/src/cli.ts`: remove the `migrate-sqlite` command and unused `pluginDir` parameter (and verify all `registerTaskfoldCli` call sites in `test/` if any pass `pluginDir`).
  - Delete `sqlite-store.ts`, `sqlite-migration.ts`, `sqlite-migration-check.ts`.
  - In `packages/core/src/persistence-types.ts`: remove `TaskfoldReadOnlyKeyedStore` if no active files reference it.

- [ ] **Step 2: Migrate behavioral tests off `legacy-sqlite-store.ts` and remove SQLite tests**
  - Update `test/card-order.test.ts`: remove `createTaskfoldSqliteStores`, verify `createTaskfoldFileStores` `list()` returns tied cards in deterministic `id` byte order `["c-a", "c-b", "cb"]` regardless of write order.
  - Update `test/card-revision.test.ts`: replace `openSharedDatabase()` with `openSharedFileStore()` backed by `createTaskfoldFileStores({ dataDir, pluginDir })` (creating fresh store instances pointing at the same `.taskfold/`), and remove the obsolete `claim_owner_id` raw SQL column test while keeping all revision/CAS/cursor/promptVersion/diagnostics assertions.
  - Update `test/launch-state.test.ts`: remove the SQLite round-trip test and `createTaskfoldSqliteStores` import; retain the Markdown file store round-trip test and all state-machine tests.
  - Delete `test/sqlite-migration.test.ts`, `test/sqlite-migration-check.test.ts`, `test/project-sqlite.test.ts`, `test/helpers/legacy-sqlite-store.ts`.

- [ ] **Step 3: Update `CLAUDE.md` & `README.md`**
  - Remove outdated `migrate-sqlite` instructions from `README.md` and `CLAUDE.md`, and briefly document `packages/antigravity` + `npm run typecheck:antigravity` / `build:antigravity` in `CLAUDE.md`.

- [ ] **Step 4: Verify tests, typechecks & public-name isolation**
  Run: `npx vitest run test/card-order.test.ts test/card-revision.test.ts test/launch-state.test.ts && npm run typecheck && npm run check:public-names`
  Expected: PASS (0 references to deleted sqlite modules).

---

### Task 4: Introduce `oxlint`, Unify Root `typecheck`, and Verify Packaging

**Files:**
- Create: `.oxlintrc.json`
- Modify: `package.json`, `package-lock.json`
- Modify: `packages/openclaw/package.json` (add `"@taskfold/core": "0.2.0"` in `devDependencies` ONLY — never `dependencies`, so `pack:check` and ClawHub install stay clean!)

**Interfaces:**
- Produces: `npm run lint` script in root `package.json`; unified `npm run typecheck` covering root + `packages/vscode` + `packages/antigravity`.

- [ ] **Step 1: Install `oxlint` and create `.oxlintrc.json`**
  - Run `npm install -D oxlint` at repo root.
  - Create `.oxlintrc.json` ignoring `**/dist/**`, `packages/vscode/media/**`, `.taskfold/**`, `tpm/**`, `node_modules/**`, enabling core correctness categories (`correctness`) so existing codebase passes cleanly (fix any genuine correctness findings surfaced by `oxlint` in active `packages/*/src` files!).

- [ ] **Step 2: Update root `package.json` scripts & `packages/openclaw/package.json`**
  - Add `"lint": "oxlint"` to root `package.json`.
  - Update `"typecheck"` in root `package.json` to: `"tsc --noEmit -p tsconfig.json && npm run typecheck -w taskfold && npm run typecheck:antigravity"`.
  - Add `"@taskfold/core": "0.2.0"` to `devDependencies` of `packages/openclaw/package.json`.

- [ ] **Step 3: Run full Phase 1 verification**
  Run: `npm run lint && npm run typecheck && npm run check:public-names && npm run build && npm run pack:check && npm test`
  Expected: All checks and tests pass with exit code 0 and 0 unhandled errors!

---

## Phase 2: File Store Caching, Mutation Snapshot Reuse & Registry Locking

### Task 5: Add Process-Local `stat`-Validated Read Cache & UUID Index in `file-store-cards.ts`

**Files:**
- Modify: `packages/core/src/file-store-cards.ts`
- Create: `test/file-store-cards-cache.test.ts`

**Interfaces:**
- Consumes: `file-store-atomic.ts`, `file-store-card-runtime.ts`, `TaskfoldCardCodec`
- Produces: Same `createTaskfoldFileCardStore(...) => TaskfoldKeyedStore<PersistedTaskfoldCard>` contract, plus `O(1)` cached `lookup` / `entries` hits when file stats match.

- [ ] **Step 1: Write failing cache & correctness tests in `test/file-store-cards-cache.test.ts`**
  Test:
  1. Repeated `entries()` calls without disk changes invoke `codec.parse` only once per file (`CARD_COUNT` total across 2 calls, not `2 * CARD_COUNT`).
  2. External disk modification of one `.md` file invalidates only that file's cache entry (`entries()` re-parses 1 file; `lookup()` returns updated content & bumped revision).
  3. External deletion removes the cached entry (`entries()` / `lookup()` no longer return deleted card).
  4. Mutating a returned `card` object in caller memory does not corrupt subsequent `lookup()` / `entries()` results (`structuredClone` isolation).
  5. `test/file-store.test.ts` architectural guards (`lookup` parses 1 card after `register`, cold `entries` parses `CARD_COUNT` cards) STILL pass unchanged (so `register()` / `compareAndSwap()` / `registerIfAbsent()` update only the `uuid -> fileName` path index, while `lookup()` / `entries()` populate & read the parsed card cache!).

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run test/file-store-cards-cache.test.ts`
  Expected: FAIL (`codec.parse` called `2 * CARD_COUNT` times).

- [ ] **Step 3: Implement `stat`-validated cache & `uuid -> fileName` index in `file-store-cards.ts`**
  - Define file stat fingerprint key: `${st.ino}:${st.mtimeMs}:${st.ctimeMs}:${st.size}` (safe helper returning `undefined` on `ENOENT`).
  - Maintain `fileNameByUuid = new Map<string, string>()` updated on `register`, `registerIfAbsent`, `compareAndSwap`, `delete`, `lookup`, and `entries`. In `locateCardFilePath(key)`: check `fileNameByUuid.get(key)` first (confirming file exists and its `extractTaskfoldSectionUuid` matches `key`), falling back to `findCardFilePath(cardsDir, key)`.
  - Maintain `readCacheByFileName = new Map<string, { mdSig: string; runtimeSig: string | undefined; card: TaskfoldCard }>()` populated ONLY inside `lookup` and `entries` (when `!state.runtimeChanged`), invalidated on `register`/`compareAndSwap`/`delete`, and validated against current `.md` `stat` + `.runtime/cards/<uuid>.json` `stat` on every read. Always return `structuredClone(entry.card)`.
  - In `compareAndSwap`: NEVER use `readCacheByFileName`; always read and parse fresh from disk inside `withTaskfoldCardLock`.

- [ ] **Step 4: Verify cache tests + all file-store tests**
  Run: `npx vitest run test/file-store-cards-cache.test.ts test/file-store.test.ts test/file-store-reconcile.test.ts test/file-store-multiprocess.test.ts`
  Expected: PASS.

---

### Task 6: Eliminate Redundant `this.list()` Scans Inside `store-core.ts` & Optimize `byCardId()`

**Files:**
- Modify: `packages/core/src/store-core.ts`
- Modify: `packages/antigravity/src/project_registry.ts`
- Modify: `packages/vscode/src/projects.ts`
- Create: `test/store-core-scan-budget.test.ts`

**Interfaces:**
- Consumes: `TaskfoldCoreStore` internal methods (`createDirect`, `linkCardsDirect`, `dependsOn`, `assertRequirementMountAllowed`, `setCardRequirementDirect`)
- Produces: Single `list()` scan per mutation in `store-core.ts`; exact-ID-first lookup in `byCardId()` across Antigravity & VS Code registries.

- [ ] **Step 1: Write failing scan-budget test in `test/store-core-scan-budget.test.ts`**
  Wrap `keyedStore.entries` with a spy counter and call `store.create({ title: "Child", parents: [parent.id], requirementId: req.id })`. Assert `entries` is called at most `1` time during that `create()` call (currently called 4+ times).

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run test/store-core-scan-budget.test.ts`
  Expected: FAIL (`entries` call count >= 4).

- [ ] **Step 3: Thread mutation-local card map through `store-core.ts` & optimize `byCardId()`**
  - In `store-core.ts`: allow `createDirect`, `setCardRequirementDirect`, `assertRequirementMountAllowed`, `linkCardsDirect`, and `dependsOn` to accept an optional `cardsById?: Map<string, TaskfoldCard>` (updating the map in-place whenever a card is created or updated within that mutation) so nested calls reuse the same snapshot inside `enqueueMutation` without calling `this.list()` again.
  - In `packages/antigravity/src/project_registry.ts` (`byCardId`): try exact `project.store.get(query)` across candidate projects first (returning immediately if found unambiguously across projects or resolving multi-project ambiguity); only fall back to `readCardDisplayIds` + `resolveCard` prefix/display-id scanning when exact UUID lookup finds nothing!
  - In `packages/vscode/src/projects.ts` (`byCardId`): parallelize `project.store.get(id)` across projects or stop scanning once board matches cleanly.

- [ ] **Step 4: Run tests**
  Run: `npx vitest run test/store-core-scan-budget.test.ts test/store-core-compensation.test.ts test/requirement-tree.test.ts test/antigravity-registry.test.ts test/vscode-methods.test.ts && npm run typecheck`
  Expected: PASS.

---

### Task 7: Add File Locks to `file-store-boards.ts` and `antigravity/src/project_registry.ts`

**Files:**
- Modify: `packages/core/src/file-store-boards.ts`
- Modify: `packages/antigravity/src/project_registry.ts`
- Create: `test/file-store-boards-locking.test.ts`
- Modify: `test/antigravity-registry.test.ts`

**Interfaces:**
- Consumes: `withTaskfoldFileLock` from `packages/core/src/file-store-locks.ts`
- Produces: Cross-process & concurrent-async safe writes to `projects.json`, `registry.json`, and `card-sessions.json`.

- [ ] **Step 1: Write failing concurrency test in `test/file-store-boards-locking.test.ts` and `test/antigravity-registry.test.ts`**
  - In `test/file-store-boards-locking.test.ts`: simulate 20 concurrent `register()` calls across independent `createTaskfoldFileBoardStore({ projectsJsonPath })` instances (and verify lockfile doesn't break missing-file initial writes), asserting all 20 boards survive in `entries()`.
  - In `test/antigravity-registry.test.ts`: fire concurrent `recordCardSession` / `setUiPrefs` calls across two `AntigravityProjectRegistry` instances sharing the same `dataDir` and assert zero lost sessions/prefs.

- [ ] **Step 2: Run tests to confirm baseline failure (or add lock verification)**
  Run: `npx vitest run test/file-store-boards-locking.test.ts test/antigravity-registry.test.ts`

- [ ] **Step 3: Guard read-modify-write paths with `withTaskfoldFileLock`**
  - In `packages/core/src/file-store-boards.ts`: ensure parent directory + empty/existing `projectsJsonPath` exists before locking (since `proper-lockfile` locks a target path — if `projectsJsonPath` does not exist yet on first write, lock on a dedicated target or `ensureTargetFile` atomically; even cleaner: pass lockfile path `${projectsJsonPath}.lock` and lock `path.dirname(projectsJsonPath)` after `mkdirSync(..., { recursive: true })` so `target` always exists before `lockfile.lock`!).
  - Apply the same pattern in `packages/antigravity/src/project_registry.ts` for mutating `registry.json` (`writeRegistry` mutations: `setUiPrefs`, `createProject`, `updateProjectEntry`, `reorderProjects`, etc.) and `card-sessions.json` (`recordCardSession`), ensuring synchronous critical sections (no `await` inside the lock callback!).

- [ ] **Step 4: Run tests & typecheck**
  Run: `npx vitest run test/file-store-boards-locking.test.ts test/antigravity-registry.test.ts test/file-store.test.ts && npm run typecheck`
  Expected: PASS.

---

## Phase 3: Cross-Host RPC Consolidation & Large File Splitting

### Task 8: Extract Shared Host-Neutral RPC Helpers & Common Method Handlers (`@taskfold/core/rpc-router.ts`)

**Files:**
- Create: `packages/core/src/rpc-router.ts`
- Modify: `packages/vscode/src/methods.ts`
- Modify: `packages/antigravity/src/rpc_router.ts`
- Modify: `packages/openclaw/src/backend/src/gateway.ts` (reuse shared validation/relation/card-result helpers where clean)
- Create: `test/rpc-router-core.test.ts`

**Interfaces:**
- Produces from `packages/core/src/rpc-router.ts`:
  - `pickParams(params, keys)`
  - `requiredStringParam(params, key)`
  - `optionalExpectedRevisionParam(params)`
  - `isCardRevisionConflict(error)`
  - `createSharedTaskfoldRpcHandlers(adapter)` returning common `taskfold.statuses.*`, `taskfold.projects.milestones.*`, `taskfold.projects.documents.*` (list/reorder/hide/restore/delete), `taskfold.cards.{archive,comment,delete,images.*,requirement.set,relation.*,sources.*,questions.*,proof*,artifact*}` handlers parameterized over host adapter (`byKey`, `byCardId`, `byMilestoneId`, `byDocumentId`, `presentCard`, `presentMilestone`, `presentDocument`, `deliveryVerify?`, etc.).

- [ ] **Step 1: Write unit tests in `test/rpc-router-core.test.ts`**
  Test `pickParams`, `requiredStringParam`, `optionalExpectedRevisionParam`, `isCardRevisionConflict`, and shared handlers against a minimal mock host adapter.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run test/rpc-router-core.test.ts`
  Expected: FAIL (`Cannot find module '@taskfold/core/rpc-router.js'`).

- [ ] **Step 3: Implement `packages/core/src/rpc-router.ts` and adopt it in `vscode/src/methods.ts` & `antigravity/src/rpc_router.ts`**
  - Keep host-specific differences (VS Code modal CAS conflict dialog + `openFile` + read-only capabilities; Antigravity structured `conflict` payload + `standalone` guards + `bumpChangeRevision()` + `moveProject`; OpenClaw Gateway scopes + `workspaceAccess` guards) in their respective host adapters.
  - Eliminate the verbatim duplication between `vscode/src/methods.ts` and `antigravity/src/rpc_router.ts`.

- [ ] **Step 4: Run tests & typecheck**
  Run: `npx vitest run test/rpc-router-core.test.ts test/vscode-methods.test.ts test/antigravity-rpc.test.ts test/project-gateway.test.ts test/host-contract.test.ts && npm run typecheck && npm run check:public-names`
  Expected: PASS.

---

### Task 9: Split `packages/ui/src/pages/projects/project-view.ts` & `packages/cli/src/cli.ts`

**Files:**
- Create (UI split):
  - `packages/ui/src/pages/projects/project-view-types.ts`
  - `packages/ui/src/pages/projects/project-view-helpers.ts`
  - `packages/ui/src/pages/projects/overview-view.ts`
  - `packages/ui/src/pages/projects/board-view.ts`
  - `packages/ui/src/pages/projects/graph-view.ts`
  - `packages/ui/src/pages/projects/documents-view.ts`
  - `packages/ui/src/pages/projects/card-detail-view.ts`
  - `packages/ui/src/pages/projects/project-modals.ts`
- Modify: `packages/ui/src/pages/projects/project-view.ts` (facade re-exporting public API + `renderTaskfoldProjects`, <200 lines)
- Modify: `packages/ui/src/lib/markdown.ts` (add small LRU/WeakMap memoization on `renderedMarkdownHtml` to avoid re-running `marked` + `DOMPurify` on unchanged content during unrelated UI re-renders!)
- Create (CLI split):
  - `packages/cli/src/commands/shared.ts`
  - `packages/cli/src/commands/cards.ts`
  - `packages/cli/src/commands/workflow.ts`
  - `packages/cli/src/commands/milestones.ts`
  - `packages/cli/src/commands/sources.ts`
  - `packages/cli/src/commands/docs.ts`
  - `packages/cli/src/commands/statuses.ts`
  - `packages/cli/src/commands/hooks.ts`
- Modify: `packages/cli/src/cli.ts` (slim coordinator wiring all command groups, <350 lines)

**Interfaces:**
- Must preserve 100% of existing exports from `packages/ui/src/pages/projects/project-view.ts` and `packages/cli/src/cli.ts` (`runCli`, `RunCliOptions`, `createTaskfoldProjectUiState`, `renderTaskfoldProjects`, `resolveRequirementFocus`, `applyRequirementFocus`, `reorderVisibleItemIds`, `taskfoldNativeChatHref`, `shortConversationId`, and all exported types).

- [ ] **Step 1: Split `project-view.ts` into domain view modules + add markdown render cache**
  - Extract types/state factory into `project-view-types.ts`, shared pure helpers into `project-view-helpers.ts`, and render sections into the 6 focused view files (`overview-view.ts`, `board-view.ts`, `graph-view.ts`, `documents-view.ts`, `card-detail-view.ts`, `project-modals.ts`).
  - Add a bounded (e.g., max 128 entries) cache in `packages/ui/src/lib/markdown.ts` for `renderedMarkdownHtml(content, documentImages)` and memoize `buildRequirementTreeIndex(visible)` by `visible` / `project.cards` array identity in `board-view.ts`!
  - Re-export all public symbols from `project-view.ts`.

- [ ] **Step 2: Split `packages/cli/src/cli.ts` into `packages/cli/src/commands/*`**
  - Move option parsers & `withProject` helper into `commands/shared.ts`, and move each command group (`registerCardCommands`, `registerWorkflowCommands`, `registerQuestionCommands`, `registerMilestoneCommands`, `registerSourceCommands`, `registerDocsCommands`, `registerStatusCommands`, `registerHooksCommands`) into its dedicated module.

- [ ] **Step 3: Run full UI + CLI tests, lint & typecheck**
  Run: `npx vitest run test/ui-questions.test.ts test/ui-statuses.test.ts test/browser-project-view-state.test.ts test/markdown-render.test.ts test/cli-*.test.ts test/hooks.test.ts && npm run typecheck && npm run lint`
  Expected: PASS.

---

### Task 10: Decompose `packages/core/src/store-core.ts` & `store-normalizers.ts`

**Files:**
- Create:
  - `packages/core/src/store-status-service.ts`
  - `packages/core/src/store-link-service.ts`
  - `packages/core/src/normalizers-board.ts`
  - `packages/core/src/normalizers-execution.ts`
- Modify:
  - `packages/core/src/store-core.ts` (delegate status management/migration and link/requirement DAG operations to the extracted services; remove `/* oxlint-disable max-lines ... */` once `store-core.ts` is under reasonable size ~1,000 lines or smaller)
  - `packages/core/src/store-normalizers.ts` (re-export board & execution normalizers cleanly)

**Interfaces:**
- Must preserve 100% of existing public & protected methods and exports on `TaskfoldCoreStore`, `TaskfoldRevisionConflictError`, and `store-normalizers.ts`.

- [ ] **Step 1: Extract `store-status-service.ts` and `store-link-service.ts` from `store-core.ts`**
  - Move status config reading, listing, saving, deleting, and migration orchestration into focused functions in `store-status-service.ts` receiving a narrow `StatusServiceContext` port.
  - Move `dependsOn`, `assertRequirementMountAllowed`, `dependencyTargetPhase`, `linkCardsDirect`, `setCardRequirementDirect`, and `removeReferencesToCard` into `store-link-service.ts` receiving a narrow `LinkServiceContext` port.

- [ ] **Step 2: Extract `normalizers-board.ts` and `normalizers-execution.ts` from `store-normalizers.ts`**
  - Move board metadata/view normalizers into `normalizers-board.ts` and execution/attempt/launch/proof/diagnostic/workerLog normalizers into `normalizers-execution.ts`, re-exporting everything from `store-normalizers.ts`.

- [ ] **Step 3: Verify core & workflow tests + typecheck + lint**
  Run: `npx vitest run test/status-*.test.ts test/store-*.test.ts test/requirement-tree.test.ts test/lifecycle.test.ts test/launch-state.test.ts && npm run typecheck && npm run lint && npm run check:public-names`
  Expected: PASS.

---

## Phase 4: Replace `@antv/g6` & Whole-Repo Verification

### Task 11: Replace `@antv/g6` with Lightweight Custom Layout & SVG/HTML Canvas

**Files:**
- Create: `packages/ui/src/pages/projects/graph-layout.ts`
- Create: `packages/ui/src/pages/projects/graph-viewport.ts`
- Modify: `packages/ui/src/pages/projects/graph-canvas.ts`
- Modify: `packages/ui/src/pages/projects/graph-mind-canvas.ts`
- Modify: `packages/ui/src/styles/taskfold-project.css`
- Modify: `packages/ui/package.json` & `package-lock.json` (uninstall `@antv/g6`)
- Create: `test/graph-layout.test.ts`
- Create: `test/graph-canvas.test.ts`

**Interfaces:**
- `graph-layout.ts` exports:
  - `layoutFlowGraph(nodes, edges, options)` → `{ width, height, positions: Map<id, { x, y }>, routedEdges: Array<{ id, source, target, relation, path }> }` (layered topological Sugiyama-lite DAG layout when `edges.length > 0`, 2-column grid when edgeless; breaks cycles cleanly via DFS back-edge reversal).
  - `layoutMindTree(tree, sideOf, nodeSize, gaps)` → `{ minX, minY, maxX, maxY, positions: Map<id, { x, y }>, edges: Array<{ id, source, target, branch, path }> }` (balanced left/right horizontal tree with vertical subtree spacing and smooth cubic Bezier SVG paths).
- Preserved custom elements:
  - `<taskfold-graph-canvas>` (`model`, `editable`, `fit()`, `zoomBy(ratio)`, `focusNode(id)`, events: `graph-select`, `graph-open`, `graph-drop`, `graph-error`).
  - `<taskfold-graph-mind-canvas>` (`model`, `editable`, `categoryOf`, `level`, `fit()`, `home()`, `zoomBy(ratio)`, `focusNode(id)`, `setLevel(level)`, events: `graph-select`, `graph-open`, `graph-drop`, `graph-create`, `graph-delete`, `graph-rename`, `graph-level`, `graph-error`, LOD switching at `zoom < 0.8`, keyboard navigation, inline rename `F2`, inline create `Tab`/`Enter`, drag-and-drop highlight via `elementsFromPoint`).

- [ ] **Step 1: Write failing layout & component tests (`test/graph-layout.test.ts`, `test/graph-canvas.test.ts`)**
  - `test/graph-layout.test.ts`: test layered DAG ordering (parents above children, cycle handling, edgeless grid fallback) and balanced two-sided mindmap tree layout (zero overlapping sibling boxes, left/right symmetry).
  - `test/graph-canvas.test.ts` (`// @vitest-environment jsdom`): test `<taskfold-graph-canvas>` & `<taskfold-graph-mind-canvas>` rendering, click/dblclick events, keyboard navigation (`Arrow*`, `Space`, `F2`, `Tab`, `Enter`, `Delete`, `Alt+1`, `+`/`-`, `Ctrl+0`), zoom LOD class `tf-lod-far` toggle, and zero inline `style="..."` HTML attributes (only CSSOM properties via `styleProperties`).

- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run test/graph-layout.test.ts test/graph-canvas.test.ts`
  Expected: FAIL (`Cannot find module .../graph-layout.ts`).

- [ ] **Step 3: Implement `graph-layout.ts`, `graph-viewport.ts`, rewrite `graph-canvas.ts` & `graph-mind-canvas.ts`, update CSS, and remove `@antv/g6`**
  - Implement pure layout algorithms in `graph-layout.ts`.
  - Implement CSP-safe pan/zoom viewport interaction (`wheel` pan, `Ctrl/Meta + wheel` zoom around pointer, background drag pan, `fitBounds`, `focusPoint`) in `graph-viewport.ts` using CSSOM `styleProperties` (`--tf-tx`, `--tf-ty`, `--tf-scale`).
  - Rewrite `graph-canvas.ts` and `graph-mind-canvas.ts` to render SVG `<path>` edges + positioned HTML node cards without importing `@antv/g6`.
  - Add flow canvas + SVG edge + viewport CSS rules to `packages/ui/src/styles/taskfold-project.css`.
  - Remove `"@antv/g6"` from `packages/ui/package.json` and update `package-lock.json` via `npm uninstall @antv/g6 -w @taskfold/ui`.

- [ ] **Step 4: Run graph tests + bundle size verification**
  Run: `npx vitest run test/graph-*.test.ts test/ui-questions.test.ts && npm run typecheck && npm run build:control-ui && npm run build -w taskfold && npm run build:antigravity`
  Expected: PASS, and `dist/control-ui/index.js`, `packages/vscode/media/webview.js`, and `packages/antigravity/dist/app.html` show dramatic size reduction (dropping >50% of previous JS weight!).

---

### Task 12: Final Full Build, Lint, Typecheck, Packaging & Whole-Suite Verification

**Files:**
- Rebuild tracked OpenClaw artifacts (`packages/openclaw/dist/index.js`, `packages/openclaw/dist/control-ui/*`) + local build verification for CLI, VS Code, Antigravity.

- [ ] **Step 1: Rebuild all packages**
  Run:
  - `npm run build`
  - `npm run build -w taskfold`
  - `npm run build:antigravity`

- [ ] **Step 2: Run full quality & verification suite**
  Run:
  - `npm run lint`
  - `npm run typecheck`
  - `npm run check:public-names`
  - `npm run pack:check`
  - `npm test`
  Expected: Every command passes with exit code 0 and 0 unhandled errors.

- [ ] **Step 3: Audit working tree boundaries**
  Run: `git status -s`
  Expected: Pre-existing `.taskfold/` and unrelated `feat/agent-guardrails` WIP remain untouched/preserved; zero stray temporary files left in the repo.
