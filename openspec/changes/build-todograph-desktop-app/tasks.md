# Tasks

## 1. Project Scaffolding & Build Pipeline

- [x] 1.1 Initialize `package.json`, TypeScript configs (`tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`), `electron.vite.config.ts`, `vitest.config.ts`, and project folder skeleton (`electron/`, `src/`, `tests/`) and verify `pnpm install` succeeds cleanly without native C++ build errors
- [x] 1.2 Add baseline npm scripts (`dev`, `build`, `typecheck`, `test`) and minimal Electron/React entry files (`electron/main.ts`, `electron/preload.ts`, `index.html`, `src/main.tsx`, `src/App.tsx`) and verify `pnpm typecheck` passes with zero errors

## 2. Core Domain Modules & Unit Tests

- [x] 2.1 Implement shared domain types and curated 8-color accent palette in `src/domain/types.ts` (boards, two-level major/subtask models, AI settings/proposals, typed IPC contract) and verify `pnpm typecheck` passes
- [x] 2.2 Implement executable-item progress and segmented ring arc calculations in `src/domain/progress.ts` and verify unit tests in `tests/domain/progress.test.ts` pass (covering subtasks, standalone major tasks, empty boards, and 0-subtask-to-subtask transition)
- [x] 2.3 Implement deterministic two-level left-to-right auto-layout and non-overlapping node placement helpers in `src/domain/layout.ts` and verify unit tests in `tests/domain/layout.test.ts` pass (covering expanded/collapsed branches and new node insertion)
- [x] 2.4 Implement workspace/backup schema validation and first-launch starter board generator in `src/domain/validation.ts` and verify unit tests in `tests/domain/validation.test.ts` pass (covering valid backups, invalid payloads, and starter data integrity)
- [x] 2.5 Implement resilient AI output extraction and two-level normalization in `src/domain/aiParser.ts` and verify unit tests in `tests/domain/aiParser.test.ts` pass (covering plain JSON, markdown code-fenced JSON, blank-item filtering, and malformed output errors)

## 3. Electron Host Services & Isolated IPC Bridge

- [x] 3.1 Implement atomic local JSON persistence, corrupt-file timestamped backup recovery, separate `settings.json` storage, and backup JSON serialization in `electron/storage.ts` and verify unit tests in `tests/electron/storage.test.ts` pass using temporary directories
- [x] 3.2 Implement OpenAI-compatible host-side AI client (`generateTasks` and `breakdownMajorTask` with timeout, optional Bearer auth for local endpoints, and typed error mapping) in `electron/aiService.ts` and verify unit tests in `tests/electron/aiService.test.ts` pass with mocked `fetch`
- [x] 3.3 Wire Electron `BrowserWindow` lifecycle, `contextIsolation`/`sandbox` security settings, native export/import file dialogs, and IPC handlers in `electron/main.ts` and expose `window.todographApi` in `electron/preload.ts`; verify `pnpm typecheck` and `pnpm build` compile main and preload bundles cleanly

## 4. Client Store & Theme Foundation

- [x] 4.1 Implement the Zustand workspace store in `src/store/useAppStore.ts` (board CRUD with last-board guard, two-level task CRUD, completion toggling, collapse toggling, node position updates, auto-layout trigger, hover/focus sync, theme toggle, debounced IPC save with unload flush) and verify unit tests in `tests/domain/store.test.ts` pass
- [x] 4.2 Create dark and light theme CSS tokens and base layout styles in `src/styles/theme.css` and `src/App.tsx` (two-pane shell with `data-theme` binding) and verify `pnpm typecheck` passes

## 5. Left Progress Dashboard UI

- [x] 5.1 Build `src/components/LeftSidebar/BoardSwitcher.tsx` with board switching, create/rename/delete actions (disabling deletion of the last board), theme toggle, backup menu triggers, and AI settings button; verify interactions update store state cleanly
- [x] 5.2 Build the custom SVG `src/components/LeftSidebar/CircularProgressRing.tsx` rendering proportional color-coded major-task arc segments, center percentage and `completed / total` readout, compact status counters, empty-board state, and hover highlight sync; verify rendering and dynamic updates in the UI
- [x] 5.3 Build `src/components/LeftSidebar/MajorTaskList.tsx` displaying each major task's color dot, title, mini progress bar, and completion ratio with bidirectional hover highlight and click-to-focus selection; verify clicking and hovering update store sync signals
- [x] 5.4 Build `src/components/LeftSidebar/AiQuickAddDock.tsx` anchored at the bottom of the left sidebar with manual major-task creation trigger and natural-language AI goal prompt submission; verify empty prompts are guarded and valid submissions trigger store/AI flows

## 6. Right Task Graph Canvas UI

- [x] 6.1 Build `src/components/GraphCanvas/MajorTaskNode.tsx` displaying title (with inline edit), accent indicator, progress bar and `completed/total` badge, standalone checkbox when subtask count is 0, collapse/expand toggle, `+ Subtask` action, `AI Breakdown` trigger, and delete action; verify no nested third-level controls exist
- [x] 6.2 Build `src/components/GraphCanvas/SubtaskNode.tsx` displaying direct completion checkbox, inline title editing, completed visual state, and delete button (with no child-creation affordance); verify toggling updates parent major task and left ring immediately
- [x] 6.3 Build `src/components/GraphCanvas/TaskGraphCanvas.tsx` and `CanvasControls.tsx` integrating `@xyflow/react`, smooth status-styled edges, hover branch highlighting, drag-end coordinate persistence, zoom/pan/fit-view controls, one-click auto-layout, and smooth viewport focus when a major task is clicked in the sidebar; verify all canvas interactions work smoothly without console errors

## 7. AI Modals, Backup Flows & User Feedback

- [x] 7.1 Build `src/components/Modals/AiSettingsModal.tsx` for configuring and persisting Base URL, masked API Key, and Model Name with validation and missing-config prompt routing; verify settings save and reload across IPC
- [x] 7.2 Build `src/components/Modals/AiPreviewModal.tsx` supporting both global major+subtask generation and single-major-task subtask breakdown previews with per-item selection toggles, confirm insertion (with clean non-overlapping placement), and cancel dismissal; verify canceling leaves board unchanged and confirming updates graph and ring immediately
- [x] 7.3 Wire export/import JSON backup controls (ensuring API keys are excluded from exports and invalid imports display clear errors without mutating state) and global toast/banner notifications for AI errors and corrupt-file recovery; verify `pnpm typecheck` passes

## 8. Integration Verification & Final Build

- [x] 8.1 Run the full automated check suite (`pnpm typecheck`, `pnpm test`, and `pnpm build`) and verify all tests and production builds succeed with zero errors
- [x] 8.2 Launch the built Electron desktop app locally and verify end-to-end flows: starter board rendering, manual task/subtask CRUD, direct checkbox toggling syncing with the left circular ring, hover/click sidebar-to-canvas sync, collapse/expand, drag + auto-layout, light/dark theme switching, restart persistence, JSON export/import, and AI unconfigured/error/preview flows
