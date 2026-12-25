# Proposal

## Why

Users working across multiple boards in TODOGraph frequently need to reuse recurring task trees (a major task and its subtasks) or duplicate an entire board without manually rebuilding nodes one by one. At the same time, enabling AI Agents to inspect and manipulate boards, major tasks, subtasks, ideas, and layouts via CLI unlocks automation workflows—especially for users running the distributed portable Windows executable (`TODOGraph-*-portable.exe`)—but doing so safely requires preventing data loss from concurrent writes, stale renderer debounced overwrites, and accidental destructive deletions.

## What Changes

- **Shared pure domain operations layer (`src/domain/operations.ts`)**: Extract workspace mutation logic (board, major task, subtask, idea, layout, and deep-copy operations) into deterministic pure functions shared by the Electron renderer, Electron main-process RPC host, and standalone CLI.
- **Fast graph & board copying in GUI (and CLI)**:
  - Duplicate any major task branch (major task + all subtasks) into the current board, another existing board, or a newly created board via node actions, plus canvas `Ctrl+C` / `Ctrl+V` copy-paste across boards.
  - Duplicate an entire board as a new board or merge-copy all its major tasks into another existing board via the board menu.
  - Default copied items to incomplete (`completed: false`) with an explicit option to preserve existing completion progress (`保留当前完成状态` in GUI, `--keep-status` in CLI), regenerating all IDs and laying out inserted nodes without overlap via `layoutInsertedMajorTasks`.
- **Safe single-writer concurrency, revision guard, and snapshot rollback**:
  - Track a monotonic workspace `revision` across main process and renderer so stale 280ms debounced renderer saves cannot overwrite newer external edits; push `workspace:externalUpdated` to refresh the live UI immediately.
  - Expose an authenticated local control channel (Windows Named Pipe + per-session bearer token advertised via `runtime.json`) when the desktop app is running, and enforce an exclusive `workspace.lock` file lock (with PID liveness checks) when the CLI operates offline or during desktop startup.
  - Automatically capture pre-mutation snapshots under `<dataDir>/snapshots/` (rolling retention) before CLI writes and provide `undo` / `snapshot restore` recovery.
- **Zero-Node standalone CLI (`todograph.exe`) for AI Agents**:
  - Package a self-contained Win64 console executable (`todograph.exe`) using Node.js Single Executable Application (SEA) alongside `TODOGraph-<version>-portable.exe` in `dist/`, requiring no pre-installed Node.js on the target machine.
  - Support structured `--json` output, `--dry-run`, `--if-rev`, exact/name resolution that errors with candidates on ambiguity, and mandatory `--confirm` guards on all destructive `delete` commands.
  - Cover `status`/`info`, `board`, `task`, `sub`, `idea`, `layout auto`, and `snapshot`/`undo`, automatically resolving the active data directory from `%APPDATA%\TODOGraph\app-config.json` (with env/flag overrides).
  - Add a lightweight CLI status and path/usage helper panel in the desktop Settings modal.

## Capabilities

### New Capabilities
- `graph-quick-copy`: Fast duplication of major task branches and entire boards within or across boards via UI menus, keyboard copy-paste, and shared copy operations with ID regeneration, non-overlapping layout, and configurable completion-state reset.
- `safe-workspace-concurrency`: Revision-checked single-writer workspace persistence, authenticated live IPC control channel for real-time UI synchronization, offline exclusive file locking, and automatic pre-mutation snapshots with rollback.
- `agent-cli`: Standalone, zero-Node-dependency Win64 console CLI (`todograph.exe`) providing AI-Agent-friendly structured CRUD, copy, layout, and rollback commands with strict anti-deletion and anti-overwrite safeguards.

### Modified Capabilities
<!-- No existing specs exist under openspec/specs/ yet. -->

## Impact

- **Domain & Renderer (`src/domain/`, `src/store/`, `src/components/`)**: New `src/domain/operations.ts` and `src/domain/copy.ts`; updates to `useAppStore.ts`, `MajorTaskNode.tsx`, `TaskGraphCanvas.tsx`, `BoardSwitcher.tsx`, `AiSettingsModal.tsx`, and `App.tsx` (clipboard shortcuts, copy modals/menus, revision-aware save & external update listener).
- **Electron Host (`electron/`)**: Updates to `main.ts`, `preload.ts`, `storage.ts`, and `storageManager.ts`; new `electron/controlServer.ts`, `electron/workspaceLock.ts`, and `electron/snapshotManager.ts` for Named Pipe RPC, locking, revision tracking, and snapshots.
- **CLI & Build/Packaging (`cli/`, `scripts/`, `package.json`)**: New `cli/` entry & command router compiled to a single CJS bundle and packaged via Node 24 SEA (`postject` devDependency) into `dist/todograph.exe` alongside `TODOGraph-<version>-portable.exe` during `package:win`.
- **Tests (`tests/`)**: New unit and integration test suites covering copy operations, revision/locking/snapshot safety, live control-server synchronization, and CLI command behavior (online and offline).
