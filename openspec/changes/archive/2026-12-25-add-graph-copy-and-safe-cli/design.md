# Design

## Context

See `proposal.md` for motivation and `specs/` for behavioral requirements.

TODOGraph currently persists all boards, tasks, and ideas in a single JSON file (`workspace.json`, `schemaVersion: 1`) located in the active `dataDir` resolved by `StorageManager` from `<configRoot>/app-config.json` (where `<configRoot>` defaults to `%APPDATA%\TODOGraph` for the packaged `TODOGraph-*-portable.exe` or `TODOGRAPH_USER_DATA_DIR`).

Today:
- Mutation logic lives directly inside Zustand actions in `src/store/useAppStore.ts`.
- The renderer holds the full workspace in memory and schedules a debounced (280ms) full-file overwrite via `ipcMain.handle('workspace:save', ...)`.
- `electron/main.ts` neither tracks revisions nor pushes external updates back to the renderer, and `electron/storage.ts` uses atomic temp-file rename (`atomicWriteJson`) without cross-process locking.
- Distribution uses `electron-builder` to emit `dist/TODOGraph-<version>-portable.exe` (Windows GUI subsystem + NSIS self-extractor). Local build toolchain runs Node.js v24.14.0 (supporting `--experimental-sea-config`).

## Goals / Non-Goals

**Goals:**
- Provide a single source of truth for workspace mutations (`src/domain/operations.ts` + `src/domain/copy.ts`) shared identically by the desktop GUI, Electron main-process RPC server, and offline CLI.
- Guarantee zero silent overwrites between GUI debounced saves, live CLI calls, and offline CLI calls.
- Deliver instant live UI updates when CLI commands run while the desktop app is open, and safe locked offline persistence when it is closed.
- Ship `dist/todograph.exe` as a standalone Win64 console executable requiring zero Node.js installation on target machines.
- Provide fast, intuitive branch and board duplication in both GUI and CLI without ID collisions or visual overlap.

**Non-Goals:**
- Multi-machine cloud sync or remote network API access (control channel is strictly local-only).
- Changing `workspace.json`'s `schemaVersion: 1` format or breaking compatibility with existing backups.
- Embedding `todograph.exe` inside `TODOGraph-*-portable.exe` (chosen distribution is side-by-side in `dist/` to keep the portable GUI package lean).
- Exposing raw full-file JSON replacement commands in the CLI.

## Decisions

### 1. Shared Pure Domain Operations Layer
- **Decision**: Introduce `src/domain/copy.ts` and `src/domain/operations.ts` containing pure, synchronous functions `(workspace, params, ctx) => { ok, workspace, data, ... } | { ok: false, code, message, ... }`. Refactor `useAppStore.ts` to delegate core CRUD, copy, layout, and idea mutations to these pure functions.
- **Rationale**: Ensures identical ID generation, validation, color assignment, layout positioning (`layoutInsertedMajorTasks`, `computeNewSubtaskPosition`, `autoLayoutMajorTasks`), and edge-case rules (e.g., never deleting the last active board) across GUI, live RPC, and offline CLI.
- **Alternatives Considered**: Duplicating mutation logic in `cli/` -> rejected because subtle layout/validation drift between GUI and CLI is a major source of bugs.

### 2. Content-Derived Workspace Revision (`sha256` prefix) Without Schema Bump
- **Decision**: Compute `revision` deterministically from the serialized workspace JSON (`sha256` hex prefix, 16 chars) whenever loading or saving `workspace.json`. Keep `workspace.json` strictly `schemaVersion: 1` with no extra on-disk counter file.
- **Rationale**: Both the running Electron main process and an offline CLI process compute the exact same `revision` for any given file on disk with zero extra state files to get out of sync.
- **Renderer Save Guard**:
  - `workspace:load` returns `{ workspace, revision, ... }`.
  - `workspace:save` accepts `{ workspace, baseRevision }`.
  - The main process serializes all writes through an async mutex queue. If `baseRevision !== currentRevision`, the main process rejects the stale write with `{ ok: false, conflict: true, latestWorkspace, latestRevision }`, preventing a 280ms debounced renderer snapshot from clobbering a newer CLI commit. Main-process workspace reads/writes/imports/backups are also serialized with data-directory switches, and live control-server execution is serialized with directory switches via `ControlServer.runExclusive`.
  - When a CLI mutation commits in the main process, the main process updates `currentRevision`, updates the tray tooltip, and immediately emits `workspace:externalUpdated` (`{ workspace, revision, source, op? }`) to `mainWindow.webContents`. On receipt, the renderer cancels any pending stale debounce timer and replaces its store workspace + `revision`. All renderer state replacements (hydrate, import, storage switch, conflict sync, external update) share one adoption path that cancels pending saves and invalidates in-flight saves; the editable UI is gated on `hydrated`. The optional `op` lets the UI warn when a CLI undo/restore replaced saved state.
- **Alternatives Considered**: Monotonic integer revision stored inside `workspace.json` -> rejected because modifying persisted schema complicates backup import/export validation and backwards compatibility.

### 3. Live Control Channel: Windows Named Pipe + Per-Session Token
- **Decision**: When the desktop app initializes, `electron/controlServer.ts` creates a local `net.createServer()` listening on a deterministic per-`configRoot` Windows Named Pipe (`\\.\pipe\todograph-ctl-<sha256(configRoot).slice(0,12)>`) and writes `<configRoot>/runtime.json` containing `{ pid, pipePath, token, configRoot, dataDir, startedAt, appVersion }` using atomic write.
  - Protocol: newline-delimited JSON request `{ token, op, params, ifRev?, dryRun?, confirm? }` -> newline-delimited JSON response `{ ok, mode: 'live', revision, data?, snapshotId?, error? }`.
  - Whenever `storage:updateConfig` switches `dataDir`, `main.ts` drains in-flight live commands (`ControlServer.runExclusive`) and queued renderer/backup operations, acquires the target directory's session lock, migrates, swaps the active service/data directory, then updates `runtime.json` immediately. Commands queued during the switch resolve the active service/dataDir when they actually execute. If updating `runtime.json` fails, the control server is closed rather than advertising a stale data directory.
  - On `before-quit`, `controlServer` closes the pipe and unlinks `runtime.json`.
- **Rationale**: Named Pipes on Windows never collide with TCP ports, never trigger Windows Defender Firewall prompts, are strictly local-only, and provide sub-millisecond IPC round-trips.
- **Alternatives Considered**:
  - `127.0.0.1` HTTP server -> adds port allocation/firewall concerns and allows arbitrary browser-local access if misconfigured.
  - `fs.watch` on `workspace.json` -> notoriously noisy on Windows during atomic temp-file renames and cannot atomically prevent stale renderer overwrites.

### 4. Offline Exclusive Locking & Startup Handshake (`workspace.lock`)
- **Decision**: Implement `electron/workspaceLock.ts` (shared with `cli/`) using exclusive file creation (`fs.open(lockPath, 'wx')`) at `<dataDir>/workspace.lock` storing `{ pid, createdAt, operation, token }`.
  - Acquire loops with short jittered backoff up to a bounded timeout (default 3000ms), checking the deadline on every loop iteration (including when a stale-lock reclaim guard is held) so it cannot spin past the timeout.
  - If the lock file exists, the waiter inspects its `pid` and probes liveness (`process.kill(pid, 0)` on Windows/POSIX; `ESRCH` means dead). Malformed locks use an age fallback; live-PID locks use an mtime heartbeat with a max-age fallback (`liveOwnerStaleMs`, default 60s) so reused PIDs/stalled owners can be reclaimed. Holders refresh mtime via `renew()`; the desktop refreshes its session lock every 10s. Stale locks are reclaimed through a short-lived exclusive reclaim guard and only unlinked if their content still matches.
  - Offline CLI flow: inspect `runtime.json` -> if the live pipe connects and authenticates, execute online -> if the descriptor points to a live PID and matching dataDir but the pipe is unreachable, fail with `CONTROL_UNAVAILABLE` instead of falling back offline -> otherwise read-only commands read the atomically replaced workspace directly, while write commands acquire `workspace.lock`, re-check `runtime.json` once inside the lock (closes the GUI-just-started race window), execute the mutation, and release the lock.
  - Desktop startup waits/retries until it acquires `workspace.lock` (never reads or starts the control server without it) and holds the session lock for the app's lifetime. A data-directory switch acquires the target lock while still holding the source lock, migrates, then releases the source lock; shutdown releases the session lock synchronously. This makes offline CLI writes mutually exclusive with the live desktop host.
- **Alternatives Considered**: Native advisory locking packages (`proper-lockfile` / native addons) -> rejected because native addons break Node SEA bundling and add unnecessary dependencies.

### 5. Pre-Mutation Snapshots & Rollback (`<dataDir>/snapshots/`)
- **Decision**: Implement `electron/snapshotManager.ts` (shared with `cli/`):
  - Before any CLI write mutation (in either live or offline mode), capture a validated snapshot file `<dataDir>/snapshots/snap-<YYYYMMDD-HHMMSS-mmm>-<rand4>.json` containing `{ id, createdAt, op, summary, baseRevision, resultRevision, restoredSnapshotId?, workspace }`.
  - Retain the most recent `30` snapshots by default, pruning older ones automatically.
  - `todograph undo` locates the newest non-`undo` snapshot that has not already been restored by an earlier undo and whose workspace differs from the current state (so repeated undos keep walking backward even across unrelated GUI edits). It compares the current revision with the latest snapshot's recorded `resultRevision`: if saved changes happened after the latest CLI write, undo requires explicit `--confirm` (otherwise `CONFIRM_REQUIRED` with a preview) before capturing a pre-restore safety snapshot, validating the target with `validateWorkspaceData`, writing atomically, and pushing `workspace:externalUpdated` if live. `snapshot restore <id>` restores an explicit snapshot.
- **Rationale**: Keeps CLI rollback history separate from the user's scheduled `backups/` folder so frequent AI Agent operations do not flush out long-term periodic backups.

### 6. Zero-Node Win64 Console CLI via Node 24 SEA (`dist/todograph.exe`)
- **Decision**:
  - Implement CLI source under `cli/` using pure TypeScript + Node built-in modules only (`fs`, `path`, `net`, `crypto`, `os`, `process`) — zero third-party runtime dependencies.
  - Bundle `cli/index.ts` into a single CommonJS file `out/cli/todograph.cjs` using `esbuild` (already installed via Vite).
  - Build `dist/todograph.exe` via `scripts/build-cli-sea.mjs`:
    1. Write `out/cli/sea-config.json` (`main: out/cli/todograph.cjs`, `output: out/cli/sea-prep.blob`, `disableExperimentalSEAWarning: true`, `useCodeCache: true`).
    2. Run `node --experimental-sea-config out/cli/sea-config.json`.
    3. Copy `process.execPath` to `dist/todograph.exe`, strip any existing Authenticode signature if present (Node SEA requirement on Windows when copying signed `node.exe`), and inject the blob with `postject` (`devDependency`).
    4. Run an automated smoke verification executing `dist/todograph.exe --help` and `dist/todograph.exe status --json` against a temporary `--data-dir`.
  - Update `package.json` scripts: add `build:cli` and invoke it as part of `package:win` so `dist/` contains both `TODOGraph-<version>-portable.exe` and `todograph.exe`.
- **Rationale**: Pure Win64 CONSOLE subsystem guarantees reliable `stdout`/`stderr`/exit codes for AI Agents, ~40ms cold start, zero Node.js dependency on user machines, and no portable NSIS extraction penalty.
- **Alternatives Considered**:
  - `TODOGraph-portable.exe --cli ...` -> rejected due to Windows GUI subsystem stdout issues and 1-3s NSIS extraction overhead per command.
  - `pkg` / `nexe` -> unmaintained or fragile on Node 24.

### 7. Graph Quick Copy UX & Clipboard Architecture
- **Decision**:
  - **Pure copy helpers (`src/domain/copy.ts`)**:
    - `copyMajorTasksToBoard(workspace, { sourceBoardId, majorTaskIds, targetBoardId | newBoardName, keepStatus })`
    - `copyBoard(workspace, { sourceBoardId, mode: 'new-board' | 'merge-into', newBoardName?, targetBoardId?, keepStatus })`
    - Always deep-clones and regenerates all board, major task, and subtask IDs; resets `completed: false` unless `keepStatus: true`; runs `layoutInsertedMajorTasks` when appending to an existing board (or preserves/normalizes clean layout on a new board).
  - **GUI entry points**:
    - `MajorTaskNode.tsx`: add a Copy icon button (`Copy` from `lucide-react`) opening a focused `CopyTargetModal` (choose: duplicate in current board / copy to another active board / copy into a new board + checkbox `保留当前完成状态` defaulting to unchecked).
    - `BoardSwitcher.tsx`: add「复制看板」action in the board menu opening the same `CopyTargetModal` in board mode (copy as new board / merge tasks into an existing board + `保留当前完成状态`).
    - `TaskGraphCanvas.tsx`: keep an in-store `copiedMajorTasks` clipboard buffer. Listen for `Ctrl+C` / `Cmd+C` (copy currently selected `majorTask` nodes on the React Flow canvas) and `Ctrl+V` / `Cmd+V` (paste into the active board, even after switching boards, with default `keepStatus: false`), strictly ignoring events when `document.activeElement` is an `INPUT`, `TEXTAREA`, or `contentEditable` element.
- **Rationale**: Combines discoverable mouse UI with fast cross-board keyboard workflow while reusing a single modal and pure copy engine.

### 8. AI-Agent CLI Surface, Entity Resolution, and Exit Codes
- **Command Hierarchy**:
  - `status` / `info` — connection mode (`live`/`offline`), `configRoot`, `dataDir`, `revision`, board/task counts.
  - `board list|show|create|rename|switch|archive|unarchive|copy|delete`
  - `task list|show|add|update|toggle|collapse|reorder|copy|delete`
  - `sub add|update|toggle|reorder|delete`
  - `idea list|add|update|promote|delete`
  - `layout auto [--board <ref>]`
  - `snapshot list|restore <id>` and `undo [--confirm]`
- **Target Resolution (`<ref>`)**: Match exact `id` first; if no ID matches, match exact trimmed `name`/`title` (case-insensitive fallback if unique). If `> 1` items match by name, fail with exit code `2` (`AMBIGUOUS_TARGET`) and return all matching `{ id, title/name }` candidates.
- **Global Flags**: `--json`, `--data-dir <path>`, `--if-rev <rev>`, `--dry-run`, `--confirm`, `--keep-status`, `--help`.
- **Deterministic Exit Codes**:
  - `0`: success
  - `1`: unexpected / IO / validation / control-channel-unavailable / outcome-unknown error
  - `2`: invalid arguments or ambiguous name match
  - `3`: target not found
  - `4`: safety guard blocked (e.g., `delete` without `--confirm`, attempt to delete the last active board, or `undo` without `--confirm` when newer saved changes would be overwritten)
  - `5`: concurrency conflict (`--if-rev` mismatch, lock timeout, or data directory changed while a command was queued)
- **Settings UI (`AiSettingsModal.tsx`)**: Add a dedicated `cli` tab (or compact section under Storage) displaying live control channel status (`已就绪` / `未启动`), resolved `dataDir`, and one-click copy buttons for `todograph.exe` AI Agent example commands.

## Risks / Trade-offs

- **[Risk] Windows `node.exe` Authenticode signature blocks `postject` SEA injection** → Mitigation: In `scripts/build-cli-sea.mjs`, detect and clear the PE security directory entry (pure JS PE header strip on the copied `dist/todograph.exe` or `signtool remove /s` when available) before `postject`, and enforce a post-build smoke test executing `dist/todograph.exe status --json`.
- **[Risk] User has unsaved 280ms debounced GUI edit when a CLI command arrives simultaneously** → Mitigation: The `revision` guard prevents the stale renderer save from overwriting the CLI commit; on receiving `workspace:externalUpdated`, the renderer cancels pending stale saves and reflects the committed state cleanly (and surfaces a subtle notice if an in-flight stale UI save was superseded).
- **[Risk] `runtime.json` becomes stale if the desktop app is force-killed via Task Manager** → Mitigation: CLI validates pipe connectivity with a short connect timeout (~500ms) and checks PID liveness; if dead, it automatically removes/ignores the stale descriptor and switches to offline locked mode. If the advertised PID is alive and owns the same dataDir but the pipe is unreachable, the CLI fails with `CONTROL_UNAVAILABLE` instead of falling back offline; if a request was already sent and its outcome times out, it reports `OUTCOME_UNKNOWN` so callers re-read state instead of blindly retrying.
- **[Risk] `todograph.exe` binary size (~40–50MB due to embedded Node runtime)** → Mitigation: Distributed side-by-side in `dist/` rather than bundled inside `TODOGraph-*-portable.exe`, keeping the portable GUI executable size unchanged while honoring the zero-Node-dependency requirement.
- **[Risk] Offline CLI and Electron dev vs packaged `userData` directory naming (`todograph` vs `TODOGraph`)** → Mitigation: On Windows NTFS paths are case-insensitive (`%APPDATA%\TODOGraph` == `%APPDATA%\todograph`), and `TODOGraph` is used consistently as default `configRoot` with `TODOGRAPH_USER_DATA_DIR` and `--data-dir` overrides.

## Migration Plan

1. Zero data migration required: `workspace.json` remains `schemaVersion: 1`, and `app-config.json` remains backwards-compatible.
2. Existing backups exported by earlier TODOGraph versions continue to import cleanly.
3. Rollback of this release is trivial: removing `dist/todograph.exe` and `<dataDir>/snapshots/` leaves `workspace.json` completely valid for prior versions of TODOGraph.
