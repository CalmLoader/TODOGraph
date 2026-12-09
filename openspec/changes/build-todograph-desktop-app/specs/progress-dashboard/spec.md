# Spec Delta

## Purpose

Defines the left-hand progress dashboard that visualizes overall completion through a segmented circular progress ring, provides synchronized major-task navigation, manages task boards, and anchors quick creation controls.

## ADDED Requirements

### Requirement: Segmented circular total progress ring
The system SHALL display a circular overall progress indicator in the left sidebar showing the active board's completion percentage, completed-to-total item count, compact status counters, and color-coded arc segments corresponding to each major task.

#### Scenario: Active board with partial progress
- **WHEN** the active board has completed and incomplete work items across multiple major tasks
- **THEN** the circular ring renders proportional colored segments for each major task reflecting its completed share, displays the overall completion percentage and `completed / total` count at the center, and shows counts of completed items, remaining items, and major tasks below the ring

#### Scenario: Empty board progress display
- **WHEN** the active board has zero major tasks
- **THEN** the circular ring renders an empty track displaying `0%` and `0 / 0` with an empty-state prompt guiding the user to add tasks manually or via AI

#### Scenario: Real-time progress update
- **WHEN** the user checks or unchecks any subtask or standalone major task on the canvas
- **THEN** the circular progress ring arcs, center percentage, and status counters update immediately without reloading

### Requirement: Executable-item progress calculation
The system SHALL compute overall board progress from executable work items, counting each subtask as one item and each major task with zero subtasks as one standalone item.

#### Scenario: Mixed major tasks with and without subtasks
- **WHEN** a board has Major Task A with 2 of 3 subtasks completed and Major Task B with 0 subtasks marked completed
- **THEN** the system calculates 3 completed items out of 4 total items, yielding 75% overall progress

#### Scenario: Major task progress derivation
- **WHEN** a major task has one or more subtasks
- **THEN** its individual completion percentage equals its completed subtask count divided by its total subtask count

### Requirement: Major-task summary list synchronized with ring and canvas
The system SHALL display a scrollable summary list of all major tasks in the left sidebar below the circular ring, showing each task's accent color, title, mini progress bar, and completion ratio, synchronized with both the progress ring and the graph canvas.

#### Scenario: Hovering a major task in the sidebar
- **WHEN** the user hovers over a major task entry in the left sidebar list
- **THEN** the corresponding arc segment in the circular progress ring and the corresponding major task branch on the graph canvas are visually highlighted

#### Scenario: Clicking a major task in the sidebar
- **WHEN** the user clicks a major task entry in the left sidebar list
- **THEN** the graph canvas smoothly centers and focuses the viewport on that major task and its visible subtasks

### Requirement: Multi-board management
The system SHALL allow users to manage multiple independent task boards from the top of the left sidebar, including switching, creating, renaming, and deleting boards.

#### Scenario: Creating and switching boards
- **WHEN** the user creates a new board with a non-empty name
- **THEN** the new board becomes active with an empty canvas and `0%` progress, and selecting a previously created board from the switcher restores its tasks and progress

#### Scenario: Renaming a board
- **WHEN** the user renames the active board to a non-empty name
- **THEN** the board switcher displays the updated name immediately

#### Scenario: Preventing deletion of the only board
- **WHEN** only one board exists in the workspace
- **THEN** the system prevents deleting that board or automatically retains at least one active board so the workspace is never left without a board

### Requirement: Sidebar quick-add and AI action dock
The system SHALL anchor a dedicated bottom dock in the left sidebar providing direct access to manual major-task creation and natural-language AI task generation.

#### Scenario: Triggering manual major task creation from sidebar
- **WHEN** the user activates the manual add-task button in the left sidebar dock
- **THEN** the user can enter a major task title and add it immediately to both the sidebar list and the right-hand graph canvas

### Requirement: Light and dark theme switching
The system SHALL support switching between dark and light UI themes from the application interface, immediately updating the sidebar, progress ring, and graph canvas styling.

#### Scenario: Toggling the visual theme
- **WHEN** the user activates the theme toggle control
- **THEN** the application switches between light and dark themes immediately across the sidebar, circular progress ring, task cards, edges, and canvas background
