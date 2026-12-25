# Spec Delta

## Purpose

Enables archiving completed major tasks individually inside long-lived normal boards so active canvases and progress rings stay focused while completed milestones remain preserved, timestamped, and restorable.

## ADDED Requirements

### Requirement: Strict 100%-Completion Gate for Major Task Archiving
The system SHALL allow archiving an individual major task on a normal board only when that major task is 100% completed, and SHALL reject archiving incomplete major tasks or any task on the Daily Board.

#### Scenario: Archiving a 100%-completed major task with subtasks
- **WHEN** a major task on a normal board has subtasks and every subtask is marked completed, and the user triggers archive on that major task
- **THEN** the major task is removed from the board's active canvas and active task list, excluded from the board's active progress ring, and stored in that board's archived major-task list with an archive timestamp and a snapshot of its subtasks

#### Scenario: Archiving a 100%-completed standalone major task
- **WHEN** a major task on a normal board has zero subtasks and is marked completed, and the user triggers archive
- **THEN** the major task is moved into that board's archived major-task list with an archive timestamp

#### Scenario: Attempting to archive an incomplete major task
- **WHEN** a major task on a normal board has at least one incomplete subtask, or has zero subtasks and is marked incomplete
- **THEN** the UI archive action is disabled with an explanatory tooltip, and any programmatic or CLI archive attempt fails with a guard error leaving the board unchanged

### Requirement: Task Lifecycle Timestamps
The system SHALL record creation and completion timestamps on major tasks and completion timestamps on subtasks as tasks are created and toggled, while remaining backward-compatible with legacy task records that omit those fields.

#### Scenario: Creating and completing tasks records timestamps
- **WHEN** a user creates a major task and later marks it or its subtasks completed
- **THEN** the created major task records `createdAt`, completed subtasks record `completedAt`, and a major task records `completedAt` when it reaches 100% completion (clearing `completedAt` if subsequently unchecked)

#### Scenario: Loading legacy tasks without timestamps
- **WHEN** the system loads a workspace or backup created before this change where tasks lack `createdAt` or `completedAt`
- **THEN** validation succeeds without error and treats missing timestamp fields as optional metadata

### Requirement: Restoring Archived Major Tasks to Active Canvas
The system SHALL allow restoring any archived major task back into its parent board's active canvas without losing its title, color, or subtasks, and without overlapping existing active task nodes.

#### Scenario: Restoring an archived major task
- **WHEN** the user triggers restore on an archived major task belonging to an active normal board
- **THEN** the task is removed from the board's archived major-task list, re-added to the board's active major-task list with a computed non-overlapping canvas position, and becomes visible on the canvas and in the sidebar again

#### Scenario: Restoring into an archived board is blocked
- **WHEN** a command attempts to restore an archived major task inside a board whose whole board is currently archived
- **THEN** the operation fails with a guard error instructing the user to unarchive the board first

### Requirement: Permanently Deleting Archived Major Tasks
The system SHALL allow permanently deleting an archived major task from a board's archive history only after explicit user confirmation.

#### Scenario: Permanent deletion with confirmation
- **WHEN** the user clicks delete on an archived major task in the timeline and confirms in the deletion dialog
- **THEN** the archived major task entry is permanently removed from the board's archive list and workspace storage

### Requirement: Isolation from Active Board Workflows
The system SHALL keep archived major tasks isolated from active board views, progress calculation, auto-layout, and copy-board defaults unless explicitly viewed in archive or timeline interfaces.

#### Scenario: Active progress ring and canvas ignore archived major tasks
- **WHEN** a board has 2 active incomplete major tasks and 3 archived completed major tasks
- **THEN** the active canvas renders only the 2 active major tasks, the left circular progress ring computes completion solely from those 2 active major tasks, and copying the board copies only active major tasks
