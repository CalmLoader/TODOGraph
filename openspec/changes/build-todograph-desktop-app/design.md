# Design

## Context

`TODOGraph` is a greenfield desktop application repository (`C:\Users\admin\Desktop\EFToolSet\TODOGraph`) with OpenSpec initialized and no existing source code. The target development machine runs Windows with Node.js v24.14.0 and `pnpm` 11.7.0 available, and does not have Rust/Cargo installed.

See [proposal.md](proposal.md) for product motivation and the four capability specs under `specs/` for behavioral requirements.

## Goals / Non-Goals

**Goals:**
- Deliver a responsive, standalone Electron desktop application with strict renderer process isolation and a typed IPC bridge.
- Avoid native C++ Node addon compilation on Windows so installation and builds succeed reliably with Node.js v24 and `pnpm`.
- Provide a smooth, visually cohesive two-pane interface combining a custom segmented circular progress ring dashboard on the left with an interactive two-level graph canvas on the right.
- Keep domain logic (progress calculation, two-level auto-layout, AI JSON parsing, backup schema validation) in pure, framework-independent TypeScript modules covered by automated unit tests.

**Non-Goals:**
- Multi-user accounts, cloud synchronization, or real-time collaborative editing.
- Arbitrary N-level task hierarchies or cyclic/general dependency DAGs (strictly two levels: Major Task -> Subtask).
- Hosting or proxying LLM services; users supply their own OpenAI-compatible endpoint settings.
- Auto-update server infrastructure or mobile platform targets.

## Decisions

### 1. Desktop Runtime & Build Pipeline: Electron + React + TypeScript + `electron-vite`
- **Choice**: Build the desktop shell with Electron, React 18+, TypeScript, and `electron-vite` to compile and hot-reload `main`, `preload`, and `renderer` targets from a single Vite-based configuration.
- **Alternatives considered**:
  - *Tauri*: Smaller final binary, but requires installing Rust (`rustc`/`cargo`) and Visual Studio C++ Build Tools, which are not present on this machine.
  - *Electron Forge (Webpack)*: Heavier configuration and slower iteration compared to `electron-vite`.
- **Architecture**:

```text
+-----------------------------------------------------------------------+
|                    TODOGraph Desktop (Electron)                       |
+-----------------------------------+-----------------------------------+
|  Renderer (React + TS + Zustand)  |  Main Process (Node.js 24)        |
|                                   |                                   |
|  - LeftSidebar                    |  - StorageService                 |
|    * BoardSwitcher + TopActions   |    * workspace.json (atomic)      |
|    * CircularProgressRing (SVG)   |    * settings.json (atomic)       |
|    * MajorTaskList (hover/focus)  |    * Corrupt-file backup/recovery |
|    * AiQuickAddDock               |    * Native dialog export/import  |
|  - TaskGraphCanvas (@xyflow/react)|  - AiService                      |
|    * MajorTaskNode / SubtaskNode  |    * Native fetch() w/ timeout    |
|    * Deterministic 2-level layout |    * OpenAI-compatible endpoint   |
|    * Toolbar (Zoom/Fit/AutoLayout)|    * Fence-stripping JSON parser  |
|                                   |                                   |
|            <------- Preload Typed IPC (window.todographApi) ------>   |
+-----------------------------------+-----------------------------------+
```

### 2. Graph Canvas & Deterministic Two-Level Auto-Layout
- **Choice**: Render the right-hand task graph using `@xyflow/react` (React Flow) with custom React node components (`MajorTaskNode`, `SubtaskNode`) and smooth Bezier edges, paired with a custom pure TypeScript two-level tree layout engine (`src/domain/layout.ts`).
- **Rationale**: Because the data model is strictly two levels (`Major Task -> Subtasks`), a dedicated pure layout algorithm (placing major tasks vertically in a left column and centering each major task against its stacked child subtasks in a right column) guarantees zero overlap, predictable insertion placement for manual/AI additions, and trivial unit testing—without needing heavy general graph layout engines like `elkjs` or `dagre`.
- **Manual positioning**: Dragging any node updates its persisted `{ x, y }` position. Invoking Auto-Layout recomputes clean positions for all visible nodes and triggers `fitView`.

### 3. Segmented Circular Progress Ring (Custom Pure SVG)
- **Choice**: Implement the left sidebar hero progress ring directly as a custom SVG component rather than importing a heavy charting library (e.g., ECharts or Recharts).
- **Rationale**: Each major task occupies an arc proportional to its executable work item share (`max(subtasks.length, 1) / totalItems`), with a subtle track arc for remaining items and a colored filled arc for completed items. Pure SVG gives exact control over hover-highlight synchronization with the sidebar list and graph canvas, smooth CSS transitions on checkbox toggle, and dark/light theme styling with zero extra bundle weight.

### 4. Data Model & Split Atomic Local JSON Storage
- **Choice**: Persist data as two separate versioned JSON files under `app.getPath('userData')`:
  - `workspace.json`: boards, major tasks, subtasks, node positions, `activeBoardId`, and `theme`.
  - `settings.json`: OpenAI-compatible AI configuration (`baseUrl`, `apiKey`, `model`).
- **Alternatives considered**:
  - *SQLite (`better-sqlite3`)*: Requires native C++ addon compilation and Electron ABI rebuilds on Windows, adding unnecessary fragility for single-user workspace sizes.
  - *Single combined JSON file*: Risks leaking API keys when exporting workspace backups.
- **Data structures**:
  - `WorkspaceData`: `{ schemaVersion: 1, activeBoardId: string, theme: 'dark' | 'light', boards: Board[] }`
  - `Board`: `{ id: string, name: string, createdAt: string, updatedAt: string, majorTasks: MajorTask[] }`
  - `MajorTask`: `{ id: string, title: string, color: string, completed: boolean, collapsed: boolean, position: Point, subtasks: Subtask[] }`
  - `Subtask`: `{ id: string, title: string, completed: boolean, position: Point }`
  - `AiSettings`: `{ baseUrl: string, apiKey: string, model: string }`
- **Atomicity & Recovery**: Every save writes to `<file>.tmp` and calls `fs.rename` to replace the target file atomically. On startup, if `workspace.json` is missing, a starter board with example major tasks and subtasks is generated. If parsing/validation fails, the malformed file is copied to `workspace.corrupt.<timestamp>.json`, a clean fallback workspace is loaded, and a recovery notice flag is returned to the renderer.

### 5. Deterministic Executable-Item Progress Engine (`src/domain/progress.ts`)
- **Rule**:
  - If a major task has `subtasks.length > 0`, it contributes `subtasks.length` total items and `subtasks.filter(s => s.completed).length` completed items.
  - If a major task has `subtasks.length === 0`, it contributes `1` total item and `majorTask.completed ? 1 : 0` completed items.
  - Overall board progress = `total === 0 ? 0 : Math.round((completed / total) * 100)`.
- **Transition behavior**: When the first subtask is added to a previously standalone major task, progress immediately derives from the subtasks list (standalone `completed` flag is ignored while subtasks exist).

### 6. Client State Management & Bidirectional UI Synchronization
- **Choice**: Use `zustand` for renderer state (`workspace`, `hoveredMajorTaskId`, `focusedMajorTaskId`, `aiPreview`, `toast/error` banners) with debounced IPC persistence (~300ms) plus an explicit flush on `beforeunload`.
- **Synchronization**:
  - Hovering a major task row in the sidebar or a ring segment sets `hoveredMajorTaskId`, highlighting the corresponding ring arc, sidebar row, and React Flow node/edges simultaneously.
  - Clicking a major task row emits a focus target handled by the React Flow instance to smoothly pan/center onto that major task and its visible subtasks.

### 7. Main-Process AI Service & Structured Preview Workflow
- **Choice**: Route AI calls over Electron IPC (`ai:generateTasks`, `ai:breakdownMajorTask`) to a main-process service using Node 24's built-in `fetch` with a 45-second `AbortController` timeout.
- **Prompt & Parsing**:
  - Endpoint: `${baseUrl.replace(/\/+$/, '')}/chat/completions` with `Authorization: Bearer <apiKey>` (omitted if `apiKey` is blank for local endpoints like Ollama).
  - Prompts request strict JSON (`{ "majorTasks": [{ "title": string, "subtasks": string[] }] }` for global generation; `{ "subtasks": string[] }` for single-task breakdown, passing existing subtask titles to avoid duplicates).
  - Parser extracts raw JSON even when wrapped in markdown fences (` ```json ... ``` `), normalizes and trims titles, removes blanks, enforces the two-level ceiling, and returns structured error categories (`missing_config`, `network_error`, `http_error`, `invalid_response`).
  - Renderer always displays an interactive preview modal (checkboxes to include/exclude generated items) before mutating the active board.

### 8. Visual Theme & Module Layout
- **Theme**: CSS custom properties controlled via `data-theme="dark" | "light"` (defaulting to refined dark mode so the segmented circular progress ring and colored task branches pop cleanly, with a 1-click toggle to crisp light mode).
- **Accent Palette**: 8 curated high-contrast accent colors assigned round-robin to newly created major tasks.
- **Project Structure**:

```text
TODOGraph/
  electron/
    main.ts              # Window lifecycle, IPC handlers
    preload.ts           # Context-isolated window.todographApi
    storage.ts           # Atomic JSON load/save, backup/import, recovery
    aiService.ts         # OpenAI-compatible HTTP client & prompt runner
  src/
    domain/
      types.ts           # Shared Workspace, Board, Task, AI, IPC types
      progress.ts        # Executable-item progress & ring arc math
      layout.ts          # Deterministic 2-level tree layout & placement
      aiParser.ts        # Resilient JSON extraction & schema validation
      validation.ts      # Workspace/backup JSON validation & starter seed
    store/
      useAppStore.ts     # Zustand store + debounced IPC persistence
    components/
      LeftSidebar/       # BoardSwitcher, CircularProgressRing, MajorTaskList, AiQuickAddDock
      GraphCanvas/       # TaskGraphCanvas, MajorTaskNode, SubtaskNode, CanvasControls
      Modals/            # AiSettingsModal, AiPreviewModal, CreateTaskModal
    styles/
      theme.css          # Dark/light tokens & base styling
  tests/
    domain/              # Vitest tests for progress, layout, aiParser, validation
    electron/            # Vitest tests for atomic storage & AI service HTTP handling
```

## Risks / Trade-offs

- **Electron distribution footprint** → Accepted trade-off for zero-friction local Windows builds with existing Node.js 24 + `pnpm` and full React Flow UI fidelity.
- **Local plaintext API key in `settings.json`** → Mitigated by keeping `settings.json` strictly separate from exported workspace backups, masking key input in the UI, and optionally wrapping key storage with Electron `safeStorage` when OS encryption is available.
- **Model format variance across OpenAI-compatible providers** → Mitigated by explicit JSON-only system instructions, resilient fence-stripping extraction in `aiParser.ts`, and mandatory preview confirmation before applying AI output to the board.
- **Unsaved edits on rapid window close** → Mitigated by flushing any pending debounced save on window close / `beforeunload` and using atomic temp-file replacement to prevent partial writes.
- **Visual crowding on boards with many tasks** → Mitigated by per-major-task collapse/expand toggles, sidebar click-to-focus panning, zoom/fit viewport controls, and one-click auto-layout.
