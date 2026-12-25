# Tasks

## 1. Domain Schema, Validation & Daily Board Engine

- [x] 1.1 Extend `src/domain/types.ts` with `BoardKind` (`'normal' | 'daily'`), `ArchivedSubtask`, `ArchivedMajorTask`, `DailyArchiveSubtaskSnapshot`, `DailyArchiveMajorTaskSnapshot`, `DailyArchiveRecord`, `DailyWorkspaceState`, optional `createdAt`/`completedAt` on `MajorTask` and `Subtask`, and `daily` on `WorkspaceData` / `WorkspaceBackup`; verify with `pnpm run typecheck`
- [x] 1.2 Create `src/domain/daily.ts` implementing `formatLocalDateKey`, `isDailyBoard`, `getDailyBoard`, `createDefaultDailyBoard` (pre-seeded with `运动`/`娱乐`/`喝水`/`定时任务`), and idempotent `rolloverDailyBoardIfNeeded` (local `00:00` rollover, Strategy 1 archiving last active day without synthesizing empty offline days); add unit tests in `tests/domain/daily.test.ts` covering initialization, single-day rollover, multi-day offline gap, same-day idempotency, and stable ID preservation across renames and resets, and verify with `pnpm test -- tests/domain/daily.test.ts`
- [x] 1.3 Update `src/domain/validation.ts` (`validateWorkspaceData`, `createWorkspaceBackup`, `validateAndConvertBackup`, `createStarterWorkspace`) to validate new fields and seamlessly upgrade legacy `schemaVersion: 1` workspaces/backups by injecting the pre-seeded built-in Daily Board and `daily` state without clobbering existing normal boards; extend `tests/domain/validation.test.ts` and verify with `pnpm test -- tests/domain/validation.test.ts`

## 2. Board-Level Major Task Archiving & Domain Operations

- [x] 2.1 Update `src/domain/operations.ts` (and `src/domain/copy.ts` as needed) to add `getActiveNormalBoards`, protect the Daily Board in `deleteBoard`/`archiveBoard`, recognize `'daily'` in `resolveBoardRef`, record `createdAt`/`completedAt` on task creation and completion toggles, and implement `archiveMajorTask` (enforcing strict 100%-completion gate and blocking Daily Board), `unarchiveMajorTask` (restoring with non-overlapping layout), and `deleteArchivedMajorTask`; add unit tests in `tests/domain/operations.test.ts` covering all guards and lifecycle flows and verify with `pnpm test -- tests/domain/operations.test.ts`
- [x] 2.2 Create `src/domain/analytics.ts` implementing `computeDailyStats` (`7d` / `30d` / `all` KPIs, streak, trend, per-task completion rates & recent check-in dots tracked by stable ID across renames and deleted historical items) and `computeArchivedTaskTimeline` (single-board and all-boards reverse-chronological month-grouped timeline); add unit tests in `tests/domain/analytics.test.ts` and verify with `pnpm test -- tests/domain/analytics.test.ts`

## 3. Desktop Persistence, Midnight Rollover & CLI Sync

- [x] 3.1 Integrate automatic catch-up daily rollover into `electron/storage.ts` (`loadWorkspaceExclusive`) and add runtime local-midnight rollover scheduling (interval + midnight timer + OS resume/window focus catch-up) in `electron/main.ts` that persists under `runHostExclusive`/`runStorageExclusive` and broadcasts `workspace:externalUpdated`; add persistence and rollover tests in `tests/electron/storage.test.ts` and verify with `pnpm test -- tests/electron/storage.test.ts`
- [x] 3.2 Extend `src/domain/commands.ts`, `cli/parser.ts`, and `cli/index.ts` with `daily show`, `daily history [<YYYY-MM-DD>] [--limit N]`, `daily stats [--range 7d|30d|all]`, `task archive`, `task unarchive`, `task archived [--board|--all]`, and `task archived-delete --confirm`, plus `--board daily` routing and rollover-on-load in `electron/workspaceHost.ts`; add CLI tests in `tests/cli/cli.test.ts` covering live/offline execution, 100%-completion guard (`GUARD_BLOCKED`), `--dry-run`, `--confirm`, and rollover catch-up, and verify with `pnpm test -- tests/cli/cli.test.ts`

## 4. Renderer Store & Daily Board UI

- [x] 4.1 Extend `src/store/useAppStore.ts` with Daily Board actions (`switchToDailyBoard`, `toggleDailyMajorTaskCompleted`, `toggleDailySubtaskCompleted`), Major Task archive actions (`archiveMajorTask`, `unarchiveMajorTask`, `requestDeleteArchivedMajorTask`, `deleteArchivedMajorTask`), and Archive & Stats Center modal state (`archiveCenterTab`, `archiveTimelineBoardId`, `openArchiveCenter`); update `tests/domain/store.test.ts` and verify with `pnpm test -- tests/domain/store.test.ts`
- [x] 4.2 Update `src/components/LeftSidebar/BoardSwitcher.tsx`, `src/components/LeftSidebar/MajorTaskList.tsx`, `src/components/MiniView/MiniPinnedView.tsx`, and `src/styles/theme.css` to add the permanent pinned Daily Board entry above the normal board selector (showing today's progress and hiding delete/archive buttons when on Daily Board), add the direct shortcut to the active board's archived-task timeline, and surface Daily Board in Mini Pinned View; verify with `pnpm run typecheck`
- [x] 4.3 Create `src/components/GraphCanvas/DailyFloatingHud.tsx` and integrate it with `src/components/GraphCanvas/TaskGraphCanvas.tsx` in the top-right corner alongside `.canvas-idea-trigger`, supporting direct check-off without switching boards, jumping to the full Daily Board, collapsing/hiding to a compact pill (persisted in `localStorage`), and auto-hiding when viewing the Daily Board; verify with `pnpm run typecheck`

## 5. Major Task Archive UI & Archive Statistics Center

- [x] 5.1 Update `src/components/GraphCanvas/MajorTaskNode.tsx` and `src/components/Modals/ConfirmDeleteModal.tsx` to add the one-click archive button on normal-board major tasks (enabled only when 100% completed with explanatory disabled tooltip, omitted on Daily Board) and confirmation dialog support for permanently deleting archived major tasks; verify with `pnpm run typecheck`
- [x] 5.2 Upgrade `src/components/Modals/ArchivedBoardsModal.tsx` (and styles in `src/styles/theme.css`) into the three-tab Archive & Statistics Center (`每日看板统计` with `7d/30d/all` switcher, KPI cards, clickable daily trend bars with expandable snapshots, and per-task completion breakdown with recent check-in dots; `看板归档时间线` with board/`全部看板` selector, month-grouped chronological cards, expandable subtasks, restore & delete; `已归档看板` preserving existing board restore/delete); verify with `pnpm run typecheck`

## 6. End-to-End Integration Verification

- [x] 6.1 Run the full test suite, typecheck, and desktop/CLI build (`pnpm run typecheck && pnpm test && pnpm run build`) and verify all tests and builds pass cleanly
