# Proposal

## Why

Traditional linear TODO lists make it difficult to perceive overall completion progress and how concrete subtasks contribute to larger goals. Building TODOGraph as a standalone desktop application combines an interactive two-level task graph on the right with a cohesive circular progress dashboard on the left, allowing users to break down and track work visually through both manual editing and AI assistance.

## What Changes

- Introduce the **TODOGraph** standalone Electron desktop application built with React, TypeScript, and React Flow (`@xyflow/react`).
- Implement a two-pane interface:
  - **Left Sidebar (Progress Dashboard)**: Board switcher, hero segmented circular total progress ring with completion counters, major-task progress summary list synced with both the ring and graph canvas, light/dark theme toggle, and a bottom AI prompt & manual quick-add dock.
  - **Right Workspace (Task Graph Canvas)**: Interactive two-level graph (`Major Task -> Subtask`) with smooth visual connections, direct subtask completion checkboxes, manual CRUD, collapse/expand, drag positioning, zoom/pan controls, and one-click auto-layout.
- Implement deterministic real-time progress calculation based on executable work items (each subtask counts as 1 item; a major task with zero subtasks counts as 1 directly checkable item).
- Add an **AI Task Assistant** powered by user-configured OpenAI-compatible endpoints (Base URL, API Key, Model) invoked from the Electron main process (avoiding browser CORS restrictions), supporting global natural-language generation with preview-before-insert and per-major-task AI subtask breakdown.
- Add durable local persistence storing boards, tasks, node layout positions, theme preference, and AI settings in atomic JSON files under Electron's `userData` directory, along with manual JSON export/import backup.

## Capabilities

### New Capabilities

- `task-graph-canvas`: Interactive two-level task graph workspace for creating, editing, deleting, checking off, collapsing, positioning, and auto-laying out major tasks and subtasks.
- `progress-dashboard`: Left-hand progress overview panel with board management, segmented circular total progress ring, major-task summary navigation synchronized with the graph canvas, and light/dark theme switching.
- `ai-task-assistant`: OpenAI-compatible AI provider configuration and task generation workflows (global prompt generation with confirmation preview and single-major-task subtask breakdown) routed through the Electron main process.
- `desktop-local-storage`: Electron desktop application shell, typed IPC bridge, atomic local JSON storage under `userData`, and workspace JSON import/export backup.

### Modified Capabilities

<!-- None: greenfield project with no existing specs. -->

## Impact

- **Repository**: Greenfield Electron + React + TypeScript application scaffold (`package.json`, Electron main/preload/renderer source files, Vite/Electron build configuration, and automated tests).
- **Dependencies**: Electron, React, TypeScript, Vite, `@xyflow/react`, layout utility (`dagre` or deterministic two-level tree layout), Lucide icons, and Vitest for unit/integration testing.
- **Runtime Environment**: Runs natively on Windows desktop using the locally installed Node.js v24 and `pnpm` toolchain without requiring Rust or native C++ addon compilation.
- **External Integrations**: Optional outbound HTTPS calls from the Electron main process to a user-configured OpenAI-compatible `/chat/completions` endpoint.
