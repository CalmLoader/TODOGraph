# graph-quick-copy Specification

## Purpose

Enables fast duplication of major task branches and entire boards within the active board or across boards via UI menus, canvas keyboard shortcuts, and shared copy operations without ID collisions or node overlap.

## Requirements

### Requirement: Duplicate major task branch within or across boards
The system SHALL allow users to copy a major task together with all of its subtasks into the current board, another existing active board, or a newly created board from the major task node actions.

#### Scenario: Copying a major task branch into another existing board
- **WHEN** the user opens the copy action on a major task node, selects a target active board, and confirms
- **THEN** a deep copy of the major task and all of its subtasks is added to the target board with newly generated unique IDs and non-overlapping coordinates while the source board remains unchanged

#### Scenario: Copying a major task branch into the current board
- **WHEN** the user chooses to duplicate a major task branch into the current active board
- **THEN** a new major task branch with all copied subtasks appears below the existing graph without overlapping any existing nodes

#### Scenario: Copying a major task branch into a newly created board
- **WHEN** the user chooses to copy a major task branch into a new board and provides a non-empty board name
- **THEN** the system creates the new active board containing the copied major task branch and preserves the original board unchanged

### Requirement: Canvas keyboard copy and paste across boards
The system SHALL support copying selected major task nodes on the canvas via keyboard shortcut (`Ctrl+C` / `Cmd+C`) and pasting them (`Ctrl+V` / `Cmd+V`) into either the same board or another board after switching boards, while not intercepting standard text editing shortcuts inside focused inputs or textareas.

#### Scenario: Copying on one board and pasting on another board
- **WHEN** the user selects one or more major task nodes on Board A, presses `Ctrl+C`, switches to Board B, and presses `Ctrl+V`
- **THEN** the copied major task branches (including their subtasks) are inserted into Board B with fresh unique IDs and non-overlapping positions

#### Scenario: Preserving native copy-paste during inline text editing
- **WHEN** focus is inside an input or textarea element (such as editing a task title or board name) and the user presses `Ctrl+C` or `Ctrl+V`
- **THEN** the browser performs normal text copy-paste and does not trigger canvas node duplication

### Requirement: Duplicate or merge-copy an entire board
The system SHALL allow users to copy an entire board either as a newly created independent board or by copying all of its major task branches into another existing active board.

#### Scenario: Duplicating a board as a new board
- **WHEN** the user triggers the duplicate board action and chooses to create a new board
- **THEN** a new active board is created containing deep copies of all major tasks and subtasks from the source board with newly generated IDs and preserved visual ordering

#### Scenario: Merging a board's graph into another existing board
- **WHEN** the user triggers the copy board action, selects another existing active board as target, and confirms
- **THEN** all major task branches from the source board are appended into the target board with fresh unique IDs and laid out below existing target board nodes without overlap

### Requirement: Configurable completion state when copying
The system SHALL default copied major tasks and subtasks to incomplete (`completed: false`) while providing an explicit option to preserve the original completion states.

#### Scenario: Default copy resets completion state
- **WHEN** the user copies a major task branch or board containing completed tasks without enabling status preservation
- **THEN** all copied major tasks and subtasks are created with `completed: false`

#### Scenario: Optional copy preserves completion state
- **WHEN** the user enables the preserve-completion-status option before confirming a branch or board copy
- **THEN** each copied major task and subtask retains the exact `completed` value of its source item

### Requirement: Copied nodes preserve branch structure and visual identity
The system SHALL preserve task titles, subtask ordering, collapsed state, and accent color on copied major task branches while ensuring every copied board, major task, and subtask receives a globally unique ID distinct from its source.

#### Scenario: No ID collisions after repeated copies
- **WHEN** a user copies the same major task branch or board multiple times
- **THEN** every copied board, major task, and subtask has a unique ID that never collides with the source or any previous copy, and editing or checking off a copy never mutates the original
