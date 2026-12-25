# Design

## Context

See `proposal.md` for motivation and scope, and `specs/*/spec.md` for normative behavior contracts.

TODOGraph is a local-first Electron + React + Zustand + React Flow desktop application paired with a standalone agent CLI (`cli/`). Both the desktop renderer/main process and the CLI share a single pure domain layer (`src/domain/types.ts`, `validation.ts`, `operations.ts`, `commands.ts`, `revision.ts`). Persistence is managed through `LocalStorageService` (`electron/storage.ts`) with content-derived revision checks, file-level exclusive locks (`electron/workspaceLock.ts`), pre-mutation snapshots (`electron/snapshotManager.ts`), and live external-update broadcasts (`workspace:externalUpdated`) from Electron's main process (`electron/main.ts`) to the renderer.

Currently:
- `Board` supports whole-board archiving (`archived`, `archivedAt`), while `MajorTask` and `Subtask` have no archive state or timestamps.
- Nearly 70 call sites across canvas rendering, progress ring computation, auto-layout, mini pinned view, copying, and CLI commands treat `board.majorTasks` as the active tasks of that board.
- `ArchivedBoardsModal.tsx` renders only a flat list of archived boards.
- `TaskGraphCanvas.tsx` has an open top-right overlay area occupied only by the compact `.canvas-idea-trigger` button.

## Goals / Non-Goals

**Goals:**
- Keep `WorkspaceData` backward-compatible with `schemaVersion: 1` so existing `workspace.json` files and exported JSON backups upgrade seamlessly without manual migration.
- Reuse existing React Flow canvas, progress ring, AI breakdown, reordering, mini pinned view, and domain task operations for the built-in Daily Board with minimal duplication.
- Guarantee deterministic, idempotent daily rollover across desktop startup, running midnight transitions, and offline/live CLI invocations.
- Isolate archived major tasks from active board workflows so no existing layout, progress, or copy logic can accidentally include archived items.
- Share one pure analytics module (`src/domain/analytics.ts`) between the desktop Archive & Statistics Center and the CLI `daily stats` / `task archived` commands.

**Non-Goals:**
- Custom per-user rollover cutoff hours (rollover strictly uses local `00:00`).
- Cloud sync, multi-device conflict resolution, or external database engines (remains single-file local JSON with atomic writes).
- Per-task "today-only" ephemeral exceptions on the Daily Board (single-track template editing is sufficient for v1).
- Editing historical archived daily snapshots retroactively.

## Decisions

### 1. Represent the Built-in Daily Board as a Special `Board` (`kind: 'daily'`) + `workspace.daily`
- **Choice**: Add `kind?: 'normal' | 'daily'` to `Board` (default `'normal'`, with one built-in board `'daily-board'` having `kind: 'daily'`), and add `daily?: DailyWorkspaceState` to `WorkspaceData`:
  ```ts
  export interface DailyArchiveSubtaskSnapshot {
    id: string;
    title: string;
    completed: boolean;
    completedAt?: string | null;
  }

  export interface DailyArchiveMajorTaskSnapshot {
    id: string;
    title: string;
    color: string;
    completed: boolean;
    completedAt?: string | null;
    subtasks: DailyArchiveSubtaskSnapshot[];
  }

  export interface DailyArchiveRecord {
    date: string; // Local YYYY-MM-DD
    archivedAt: string; // ISO timestamp
    completed: number;
    total: number;
    percentage: number;
    majorTasks: DailyArchiveMajorTaskSnapshot[];
  }

  export interface DailyWorkspaceState {
    activeDate: string; // Local YYYY-MM-DD
    records: DailyArchiveRecord[];
  }
  ```
- **Why**: Making the Daily Board a first-class `Board` inside `workspace.boards` means `activeBoardId` can point to it directly, so `TaskGraphCanvas`, `CircularProgressRing`, `MajorTaskList`, `MiniPinnedView`, `AiQuickAddDock`, layout operations, and CLI `task.*`/`sub.*` commands all work automatically. Normal board lists (`getActiveNormalBoards`, dropdown selector, active board count guard for `deleteBoard`/`archiveBoard`) explicitly filter `kind !== 'daily'` so the Daily Board never interferes with normal project boards or satisfies the "at least one active normal board" invariant.
- **Alternative Considered**: Storing the Daily Board completely outside `workspace.boards` as a separate structure. Rejected because it would force duplicating canvas wiring, store mutations, layout code, and CLI task CRUD paths.

### 2. Single-Track Template with Stable Task IDs & Deterministic Local-Midnight Rollover (`src/domain/daily.ts`)
- **Choice**:
  - Format local date keys via a dedicated helper `formatLocalDateKey(date: Date): string` (`YYYY-MM-DD` using local `getFullYear/getMonth/getDate`, never UTC `toISOString().slice(0, 10)` which breaks across timezones like `Asia/Shanghai`).
  - Provide a pure function `rolloverDailyBoardIfNeeded(workspace, nowDate)`:
    - If `workspace.daily.activeDate >= todayKey`, return `{ workspace, rolledOver: false }` (idempotent, safe on clock skew).
    - If `workspace.daily.activeDate < todayKey`:
      1. Compute progress of the Daily Board's `majorTasks` and append (or deduplicate by `date`) a `DailyArchiveRecord` for `workspace.daily.activeDate` containing a deep snapshot of all major tasks and subtasks (preserving `id`, `title`, `color`, `completed`, `completedAt`).
      2. Reset `completed = false` and `completedAt = null` on all Daily Board `majorTasks` and `subtasks` while preserving every task's `id`, `title`, `color`, `collapsed`, and `position`.
      3. Update `workspace.daily.activeDate = todayKey` and `dailyBoard.updatedAt = nowIso`.
      4. Do **not** synthesize records for skipped offline dates between `activeDate` and `todayKey` (Strategy 1).
  - Pre-seeded defaults on first initialization / legacy upgrade (`createDefaultDailyBoard`): creates `'daily-board'` (`name: '每日看板'`, `kind: 'daily'`) with auto-laid-out tasks:
    - `运动` -> `18.00-19.00走路`
    - `娱乐` -> `游戏1`, `游戏2`, `游戏3`
    - `喝水` -> `早上`, `下午`, `晚上`
    - `定时任务` -> `SVN更新`, `定时程序检查`
- **Triggering Paths**:
  1. **Desktop Startup**: `LocalStorageService.loadWorkspaceExclusive()` runs `rolloverDailyBoardIfNeeded` and atomically persists if `rolledOver === true` before returning `{ workspace, revision }`.
  2. **Desktop Runtime**: `electron/main.ts` schedules a lightweight rollover check timer (e.g., every 30s + exact next-midnight timeout, resilient to OS sleep/wake) inside `runHostExclusive` -> `runStorageExclusive`. When rollover occurs, it persists via `storageManager`, notifies renderer with `workspace:externalUpdated` (`source: 'daily-rollover'`), and updates tray tooltip.
  3. **Renderer Safety Net**: `useAppStore` also checks on window focus / visibility change or triggers via IPC if needed; because main process owns persistence, all saves pass through the single-writer lock cleanly.
  4. **CLI (Live & Offline)**: Live CLI routes to the desktop host (which runs rollover before executing commands); offline CLI executes inside `executeCommandWithPersistence` after acquiring `workspace.lock`, where loading runs rollover and persists before handling write or daily commands so desktop and CLI never disagree.
- **Alternative Considered**: Separate template entity synced manually with today's instance. Rejected per user decision (1A) to avoid dual-editing friction.

### 3. Isolated `board.archivedMajorTasks[]` Collection & Strict 100% Guard
- **Choice**: Add `archivedMajorTasks?: ArchivedMajorTask[]` to `Board` and optional `createdAt?: string`, `completedAt?: string | null` to `MajorTask` and `Subtask`:
  ```ts
  export interface ArchivedSubtask {
    id: string;
    title: string;
    completed: boolean;
    completedAt?: string | null;
  }

  export interface ArchivedMajorTask {
    id: string;
    title: string;
    color: string;
    createdAt?: string;
    completedAt?: string | null;
    archivedAt: string;
    subtasks: ArchivedSubtask[];
  }
  ```
- **Guard Rules in `src/domain/operations.ts`**:
  - `archiveMajorTask(workspace, { boardId?, majorTaskId })`:
    - Blocks if board is archived (`GUARD_BLOCKED`), if board is the Daily Board (`GUARD_BLOCKED`), or if `!computeMajorTaskProgress(task).isCompleted` (`GUARD_BLOCKED`: "Only 100% completed major tasks can be archived.").
    - Moves task out of `board.majorTasks` into `board.archivedMajorTasks` (prepended / sorted by `archivedAt` descending).
  - `unarchiveMajorTask(workspace, { boardId?, archivedTaskId })`:
    - Blocks if board is archived (`GUARD_BLOCKED`).
    - Reconstructs a `MajorTask` with its preserved subtasks (preserving `completed` & `completedAt`), assigns a non-overlapping canvas position via `layoutInsertedMajorTasks(board.majorTasks, [restored])`, and removes it from `board.archivedMajorTasks`.
  - `deleteArchivedMajorTask(workspace, { boardId?, archivedTaskId })`:
    - Removes the archived entry permanently (requires UI confirmation dialog / CLI `--confirm`).
- **Why**: Keeping `board.majorTasks` strictly active avoids touching or risking regressions across ~70 existing call sites (canvas nodes, edges, ring segments, auto-layout, copy board, mini view).
- **Alternative Considered**: Adding `archived?: boolean` directly on `MajorTask` inside `board.majorTasks`. Rejected because every consumer of `board.majorTasks` would require filtering and layout/reorder math would become error-prone.

### 4. Shared Pure Analytics Engine (`src/domain/analytics.ts`)
- **Choice**: Implement pure deterministic query functions over `WorkspaceData`:
  - `computeDailyStats(workspace, { range: '7d' | '30d' | 'all', todayDateKey })`:
    - Filters `daily.records` to the requested date window relative to `todayDateKey` (anchored on local calendar dates for `7d`/`30d`, or all records for `all`).
    - Computes KPIs: `recordedDays`, `averagePercentage`, `fullCompletionDays`, `currentStreak` (consecutive recorded days ending at the latest recorded date or yesterday/today if today is already 100% or has activity — specifically: count consecutive calendar days with a recorded archive entry or today having at least one completed item; document exact deterministic rule in tests so UI and CLI match 100%).
    - Computes `trend[]` (date, completed, total, percentage, record snapshot reference).
    - Computes `taskStats[]`: iterates archived records in range + maps each major task and subtask by stable `id`. Resolves display title from the current Daily Board if still present (else latest archived title + `removedFromTemplate: true`). Calculates `completedDays`, `totalDays`, `percentage`, and `recentDots[]` (latest up to 14 recorded days: `'done' | 'missed' | 'absent'`).
  - `computeArchivedTaskTimeline(workspace, { boardId?: string | 'all' })`:
    - Aggregates `archivedMajorTasks` from the target board (or all normal boards when `'all'`), sorts by `archivedAt` descending, annotates `boardId`/`boardName`, and groups by `YYYY-MM` month key.
- **Why**: Ensures desktop UI charts and CLI `daily stats` / `task archived` produce identical numbers and can be thoroughly unit-tested with injected dates.

### 5. Dual Daily UI Placement & Archive Center Upgrade
- **Left Sidebar (`BoardSwitcher.tsx`)**:
  - Render a dedicated pinned Daily Board button above the normal `.board-row` dropdown showing a calendar/daily icon, `每日看板`, today's `completed/total` badge, and active highlight when viewing the Daily Board.
  - When viewing the Daily Board, hide/disable board-level delete and archive icons on the switcher bar.
  - Below the switcher, show two compact entry strips (or one combined strip with badges):
    - On a normal board with archived major tasks (or always as a subtle button): `本看板时间线 (N)` -> opens Archive & Stats Center directly on the `timeline` tab for the active board.
    - Existing archive/stats trigger -> opens Archive & Stats Center (also accessible from the `MoreVertical` menu as `归档与统计中心`).
- **Top-Right Floating Daily HUD (`src/components/GraphCanvas/DailyFloatingHud.tsx`)**:
  - Mounted inside `TaskGraphCanvas.tsx` only when `!isDailyBoard(activeBoard)`.
  - Positioned in the top-right corner alongside `.canvas-idea-trigger` (e.g., top-right horizontal cluster: `[每日 4/9] [灵感池 3]` when collapsed; when expanded, a sleek frosted card below the trigger row with max-height scroll, grouped by major task, direct checkboxes calling store's `toggleDailySubtask` / `toggleDailyMajorTask` without switching `activeBoardId`, a `进入完整看板` jump button, and a collapse/hide button).
  - Persist collapsed/expanded preference in `localStorage` (UI view preference, does not pollute workspace revision/snapshots).
- **Archive & Statistics Center (`src/components/Modals/ArchivedBoardsModal.tsx` refactored/expanded)**:
  - Wider modal (`maxWidth: 820px`, responsive height `maxHeight: 86vh`) with 3 tabs: `daily` (`每日看板统计`), `timeline` (`看板归档时间线`), `boards` (`已归档看板`).
  - Store state upgrades `isArchivedBoardsOpen` with `archiveCenterTab: 'daily' | 'timeline' | 'boards'` and `archiveTimelineBoardId: string | 'all'` (retaining compatibility with existing `openArchivedBoards()` callers).
- **Mini Pinned View (`MiniPinnedView.tsx`)**:
  - Includes the Daily Board in the mini board selector (prefixed/highlighted e.g. `📅 每日看板`) so users can also pin the Daily Board in mini mode.

### 6. CLI Command Surface & Rollover Semantics
- **New Domain Ops in `src/domain/commands.ts`**:
  - Read ops: `daily.show`, `daily.history`, `daily.stats`, `task.archived`
  - Write ops: `task.archive`, `task.unarchive`, `task.archived.delete` (requires `--confirm`, returns preview when omitted)
- **Board Ref Alias**: `resolveBoardRef` recognizes `'daily'` (case-insensitive) as an alias for the built-in Daily Board (`kind === 'daily'`).
- **Rollover in `executeCommandWithPersistence`**: Before executing any command, `loadWorkspaceExclusive()` already runs `rolloverDailyBoardIfNeeded` and persists if a rollover occurred, ensuring even read-only CLI commands (`daily show`, `daily stats`) on a new morning observe the freshly rolled-over day and archived previous day.
- **CLI Subcommands in `cli/parser.ts`**:
  - `daily show`
  - `daily history [<YYYY-MM-DD>] [--limit <N>]`
  - `daily stats [--range 7d|30d|all]`
  - `task archive <taskRef> [--board <ref>] [--if-rev <rev>] [--dry-run]`
  - `task unarchive <taskRef> [--board <ref>] [--if-rev <rev>] [--dry-run]`
  - `task archived [--board <ref> | --all]`
  - `task archived-delete <taskRef> [--board <ref>] [--if-rev <rev>] [--dry-run] [--confirm]`

## Risks / Trade-offs

- **[Clock Jump / System Sleep Over Midnight]** → A single `setTimeout` calculated to `00:00` can drift or miss firing cleanly across OS hibernation. **Mitigation**: Combine a 60-second interval check with a midnight timeout, and also check on Electron `powerMonitor` `'resume'` and window `'focus'` events, all guarded by idempotent `activeDate < todayKey`.
- **[Workspace Revision Churn on Auto-Rollover]** → Automatic rollover in the main process updates `workspace.json` while the renderer may hold the previous revision. **Mitigation**: Execute rollover inside `runHostExclusive` + `runStorageExclusive` and immediately emit `workspace:externalUpdated` (`source: 'daily-rollover'`) so the renderer atomically updates both `workspace` and `revision`.
- **[Large Daily History Over Years]** → Storing full task snapshots per day for years could grow `workspace.json`. **Mitigation**: Each daily snapshot is ~1–2 KB (~365–730 KB/year), negligible for local desktop JSON; keep snapshot objects lean (no layout coordinates needed in `DailyArchiveRecord`).
- **[Backup Import Overwriting Daily History or Missing Daily Board]** → Importing an older JSON backup created before this feature would lack `daily` and `kind: 'daily'`. **Mitigation**: `validateAndConvertBackup` and `validateWorkspaceData` both normalize missing fields via the same migration helper, and `createWorkspaceBackup` includes `kind`, `archivedMajorTasks`, timestamps, and `daily`.
- **[UI Crowding in Top-Right Canvas Corner]** → Floating Daily HUD could overlap `.canvas-idea-trigger` or canvas nodes on smaller windows. **Mitigation**: Anchor both triggers in a single top-right flex bar so they never collide, cap expanded HUD width (~290px) and max-height with internal scrolling, and provide one-click collapse to a compact pill.

## Migration Plan

1. All new schema fields (`Board.kind`, `Board.archivedMajorTasks`, `MajorTask.createdAt`, `MajorTask.completedAt`, `Subtask.completedAt`, `WorkspaceData.daily`) are additive within `schemaVersion: 1`.
2. When `validateWorkspaceData` or `validateAndConvertBackup` encounters a legacy workspace without a `kind: 'daily'` board, it injects the pre-seeded built-in Daily Board (`id: 'daily-board'`) and initializes `daily: { activeDate: formatLocalDateKey(new Date()), records: [] }`, preserving the user's existing `activeBoardId` and normal boards untouched.
3. Rollback is straightforward: because existing core fields are unchanged, backups remain human-readable JSON and pre-mutation snapshots continue to work via `snapshot.restore` / `undo`.
