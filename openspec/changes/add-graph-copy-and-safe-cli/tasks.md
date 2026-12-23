# Tasks

## 1. Shared Domain Operations, Copy Engine & Revision Hashing

- [x] 1.1 Implement deterministic workspace revision hashing (`src/domain/revision.ts`) using SHA-256 hex prefix over validated workspace payloads and verify identical hashes for equivalent data via unit tests in `tests/domain/revision.test.ts` (`pnpm test`)
- [x] 1.2 Implement pure deep-copy helpers (`src/domain/copy.ts`) for duplicating major task branches (same board, target board, or new board) and duplicating/merging entire boards with ID regeneration, default `completed: false` reset + `keepStatus` option, and non-overlapping layout via `layoutInsertedMajorTasks`; verify all copy scenarios and ID uniqueness in `tests/domain/copy.test.ts` (`pnpm test`)
- [x] 1.3 Implement shared pure workspace mutation & entity-resolution operations (`src/domain/operations.ts`) covering boards, major tasks, subtasks, ideas, auto-layout, copy, and unambiguous ID/name lookup with candidate-list errors on duplicates; verify CRUD, guard rails (e.g., last active board protection), and ambiguity errors in `tests/domain/operations.test.ts` (`pnpm test`)

## 2. Graph Quick Copy UI & Cross-Board Keyboard Clipboard

- [x] 2.1 Refactor `src/store/useAppStore.ts` to delegate core mutations to `src/domain/operations.ts`, add `copyMajorTasksToBoard`, `copyBoard`, and in-store `copiedMajorTasks` clipboard actions (`copySelectedMajorTasks`, `pasteCopiedMajorTasks`), and verify store behaviors in `tests/domain/store.test.ts` (`pnpm test`)
- [x] 2.2 Create `src/components/Modals/CopyTargetModal.tsx` supporting both major-task-branch copy (current board / target active board / new board) and full-board copy (new board / merge into target board) with the「保留当前完成状态」toggle defaulting to unchecked; verify TypeScript compilation with `pnpm run typecheck`
- [x] 2.3 Wire copy triggers into `src/components/GraphCanvas/MajorTaskNode.tsx` (node copy button), `src/components/LeftSidebar/BoardSwitcher.tsx` (「复制看板」menu item), `src/components/GraphCanvas/TaskGraphCanvas.tsx` (canvas `Ctrl+C`/`Cmd+C` and `Ctrl+V`/`Cmd+V` with focused input/textarea exclusion), and `src/App.tsx`; verify clean build and store/UI tests with `pnpm run typecheck && pnpm test`

## 3. Safe Single-Writer Concurrency, File Lock, Snapshots & Live Control Server

- [x] 3.1 Implement exclusive cross-process file locking (`electron/workspaceLock.ts`) using atomic `wx` lockfile creation with PID liveness probing and stale-lock reclamation; verify contention serialization, timeout error, and dead-PID recovery in `tests/electron/workspaceLock.test.ts` (`pnpm test`)
- [x] 3.2 Implement pre-mutation snapshot capture, retention pruning, listing, and validated rollback (`electron/snapshotManager.ts`) under `<dataDir>/snapshots/`; verify snapshot creation, pruning cap, and undo/restore safety snapshot behavior in `tests/electron/snapshotManager.test.ts` (`pnpm test`)
- [x] 3.3 Upgrade `electron/storage.ts`, `electron/preload.ts`, `src/domain/types.ts`, `src/store/useAppStore.ts`, and `src/App.tsx` to carry workspace `revision` on load/save, reject stale renderer debounced overwrites in the main-process write queue, and handle `workspace:externalUpdated` events by canceling pending stale timers and syncing live UI state; verify stale-save rejection and live refresh in `tests/electron/storage.test.ts` and `tests/domain/store.test.ts` (`pnpm test`)
- [x] 3.4 Implement authenticated Windows Named Pipe control server (`electron/controlServer.ts`) and integrate it into `electron/main.ts` (startup locked load, `runtime.json` write/update on `storage:updateConfig`, serialized RPC execution with snapshots, tray tooltip refresh, renderer push, and graceful shutdown cleanup); verify live RPC auth rejection, serialized writes, and stale `runtime.json` handling in `tests/electron/controlServer.test.ts` (`pnpm test`)
- [x] 3.5 Add a CLI integration status & quick-copy usage section to `src/components/Modals/AiSettingsModal.tsx` (and expose read-only `cli:getInfo` via `electron/preload.ts` and `electron/main.ts`) showing live channel status, resolved `dataDir`, and sample AI Agent commands; verify with `pnpm run typecheck`

## 4. Zero-Node Standalone CLI & SEA Build Pipeline

- [x] 4.1 Implement zero-dependency CLI core (`cli/configResolver.ts`, `cli/transport.ts`, `cli/parser.ts`, `cli/index.ts`) supporting `%APPDATA%\TODOGraph\app-config.json` auto-discovery (`--data-dir` / `TODOGRAPH_USER_DATA_DIR` overrides), live Named Pipe transport with automatic offline locked fallback, `--json` envelope, deterministic exit codes (`0/1/2/3/4/5`), `--dry-run`, `--if-rev`, `--confirm` deletion guard, `--keep-status`, and commands `status`/`info`, `board`, `task`, `sub`, `idea`, `layout auto`, `snapshot`, and `undo`; verify online and offline flows in `tests/cli/cli.test.ts` (`pnpm test`)
- [x] 4.2 Add `postject` devDependency, create `scripts/build-cli-sea.mjs` to bundle `cli/index.ts` via `esbuild` into `out/cli/todograph.cjs` and inject a Node 24 SEA blob into standalone Win64 console executable `dist/todograph.exe` (handling Windows PE Authenticode signature stripping if present), and wire `build:cli` into `package.json` (`package:win` outputs both `TODOGraph-<version>-portable.exe` and `todograph.exe`); verify `pnpm run build:cli` produces a working `dist/todograph.exe`
- [x] 4.3 Add concise AI Agent CLI usage documentation (`docs/cli-agent-guide.md`) covering discovery, `--json` schema, exit codes, safety guards (`--confirm`, `--if-rev`, `undo`), and common command examples, and verify every documented example command runs cleanly against `dist/todograph.exe` using a temporary `--data-dir`

## 5. End-to-End Integration Verification

- [x] 5.1 Run full static checks, test suite, desktop build, and standalone CLI SEA smoke tests (`pnpm run typecheck && pnpm test && pnpm run build && pnpm run build:cli`) and execute an end-to-end offline CRUD + copy + delete-guard + undo sequence directly against `dist/todograph.exe` in a clean temp `--data-dir` verifying JSON responses and exit codes
