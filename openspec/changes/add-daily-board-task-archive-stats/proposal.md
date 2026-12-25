# Proposal

## Why

TODOGraph currently only supports archiving entire boards and has no built-in mechanism for recurring daily routines or historical analytics. Users who maintain a long-lived main project board alongside recurring daily habits (exercise, entertainment, hydration, scheduled checks) cannot automatically reset daily tasks each day, cannot archive completed major tasks out of a long-lived board without deleting them, and have no way to review completion statistics or archived task timelines.

## What Changes

- **Built-in Daily Board & Automatic Rollover**:
  - Introduce a dedicated built-in Daily Board (`kind: 'daily'`) pre-seeded with the user's four recurring task groups (`运动 -> 18.00-19.00走路`; `娱乐 -> 游戏1 / 游戏2 / 游戏3`; `喝水 -> 早上 / 下午 / 晚上`; `定时任务 -> SVN更新 / 定时程序检查`) and freely editable thereafter.
  - Adopt a single-track template model: adding, renaming, reordering, or deleting tasks on the Daily Board updates the recurring daily structure directly while preserving stable task IDs across days.
  - Automatically archive the last active day's snapshot into daily archive records and reset completion checkboxes to `false` at local `00:00` (both via an in-app timer while running and via startup/CLI catch-up when reopening after offline days, without synthesizing empty `0%` records for inactive skipped days).
  - Add a fixed permanent entry in the left sidebar above the normal board switcher to enter the full Daily Board (reusing the full React Flow canvas, circular progress ring, AI breakdown, and mini pinned view), plus a collapsible/hideable floating Daily HUD card in the top-right corner of normal board canvases for one-click check-offs without switching boards.
- **Board-Level Major Task Archiving**:
  - Add an independent `archivedMajorTasks[]` array on each normal `Board` (keeping `board.majorTasks[]` strictly active so existing canvas, progress ring, layout, and copy flows stay clean) and optional `createdAt` / `completedAt` timestamps on `MajorTask` and `Subtask`.
  - Allow archiving an individual major task **only when it is 100% completed** (blocked with `GUARD_BLOCKED` for incomplete tasks and on the Daily Board).
  - Support one-click restoration back to the board's active canvas (with non-overlapping auto-placement) and permanent deletion with confirmation.
- **Archive & Statistics Center**:
  - Upgrade the existing archived boards modal into a three-tab Archive & Statistics Center (`每日看板统计`, `看板归档时间线`, `已归档看板`), with a direct shortcut from the active board's sidebar to its task archive timeline.
  - Provide `7d / 30d / all` daily completion KPIs, daily completion trend bars with expandable day snapshots, and per-task completion rates & recent check-in dots tracked by stable ID across renames.
  - Provide a chronological month-grouped timeline of archived major tasks per board (with board selector and all-boards view), expandable subtask details, restore, and permanent delete.
- **CLI Synchronization**:
  - Extend the shared domain command router (`src/domain/commands.ts`), CLI parser (`cli/parser.ts`), and persistence host (`electron/workspaceHost.ts`) with daily board inspection/history/statistics commands, automatic daily rollover before CLI execution, `--board daily` support, and major-task archive/unarchive/timeline/delete commands.

## Capabilities

### New Capabilities
- `daily-board`: Built-in recurring Daily Board with single-track template editing, pre-seeded initial tasks, local-midnight automatic archiving and fresh daily reset (in-app and catch-up), fixed sidebar entry, and collapsible top-right floating canvas HUD.
- `major-task-archiving`: Strict 100%-completion board-level archiving of individual major tasks into an isolated `archivedMajorTasks` collection with timestamps, canvas restoration, permanent deletion, and Daily Board guards.
- `archive-analytics`: Unified Archive & Statistics Center covering daily completion trends, per-task completion metrics tracked by stable ID, expandable historical day snapshots, board-level archived major-task timelines, and archived board management.
- `daily-and-archive-cli`: Agent CLI commands and domain command operations for daily board inspection, daily history and statistics, automatic rollover consistency, and major-task archive lifecycle operations.

### Modified Capabilities
<!-- No existing main specs under openspec/specs/ yet -->

## Impact

- **Domain & Validation**: `src/domain/types.ts`, `src/domain/validation.ts`, `src/domain/operations.ts`, `src/domain/commands.ts`, `src/domain/copy.ts`, plus new domain modules for daily board rollover (`src/domain/daily.ts`) and archive analytics (`src/domain/analytics.ts`). Backward-compatible with existing `schemaVersion: 1` workspace files and JSON backups.
- **State & Desktop Host**: `src/store/useAppStore.ts`, `electron/storage.ts`, `electron/workspaceHost.ts`, `electron/main.ts` (startup catch-up and local-midnight rollover timer pushing external workspace updates to the renderer).
- **Renderer UI**: `src/components/LeftSidebar/BoardSwitcher.tsx`, `src/components/LeftSidebar/MajorTaskList.tsx`, `src/components/GraphCanvas/TaskGraphCanvas.tsx`, `src/components/GraphCanvas/MajorTaskNode.tsx`, `src/components/Modals/ArchivedBoardsModal.tsx` (upgraded to Archive & Stats Center), `src/components/Modals/ConfirmDeleteModal.tsx`, `src/components/MiniView/MiniPinnedView.tsx`, new floating Daily HUD component, and `src/styles/theme.css`.
- **CLI**: `cli/parser.ts`, `cli/index.ts`, and `tests/cli/cli.test.ts` plus unit tests across `tests/domain/` and `tests/electron/`.
