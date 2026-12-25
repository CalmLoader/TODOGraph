# Spec Delta

## Purpose

Provides a built-in recurring Daily Board that manages everyday routines with single-track template editing, automatic local-midnight archiving and fresh daily resets, a permanent sidebar entry, and a collapsible top-right floating check-off HUD over normal boards.

## ADDED Requirements

### Requirement: Built-in Daily Board with Pre-Seeded Initial Tasks
The system SHALL maintain exactly one built-in Daily Board in every workspace, automatically initialized with the user's four default daily task groups whenever a workspace is created or migrated from legacy data without a Daily Board.

#### Scenario: First launch or legacy workspace upgrade
- **WHEN** the system initializes a new workspace or loads an existing workspace that has no Daily Board
- **THEN** the workspace includes a built-in Daily Board pre-seeded with four major tasks: `运动` (`18.00-19.00走路`), `娱乐` (`游戏1`, `游戏2`, `游戏3`), `喝水` (`早上`, `下午`, `晚上`), and `定时任务` (`SVN更新`, `定时程序检查`), with all completion states set to incomplete and the active daily date set to the current local calendar date (`YYYY-MM-DD`)

#### Scenario: Existing Daily Board is preserved on load
- **WHEN** the system loads a workspace that already contains a Daily Board
- **THEN** the existing Daily Board tasks, titles, colors, layout positions, and archive history are preserved without re-seeding defaults

### Requirement: Built-in Daily Board Lifecycle Protection
The system SHALL protect the built-in Daily Board from deletion, manual whole-board archiving, and individual major-task archiving, while allowing all normal task editing, layout, and completion operations.

#### Scenario: Attempt to delete or manually archive the Daily Board
- **WHEN** a user or command attempts to delete or manually archive the Daily Board
- **THEN** the operation is rejected with a guard error and the Daily Board remains active

#### Scenario: Attempt to archive an individual major task on the Daily Board
- **WHEN** a user or command attempts to archive an individual major task belonging to the Daily Board
- **THEN** the operation is rejected with a guard error because Daily Board tasks are archived only as part of daily rollover

### Requirement: Single-Track Daily Template Editing
The system SHALL treat the Daily Board's current task structure as the recurring daily template so that adding, renaming, reordering, or deleting major tasks or subtasks directly updates future days while keeping existing task identifiers stable across renames and daily resets.

#### Scenario: Editing a Daily Board task carries forward to the next day
- **WHEN** the user adds a new subtask, renames an existing task, or deletes a task on the Daily Board and a new local day begins
- **THEN** the archived record for the previous day reflects the structure present at rollover, and the new day starts with the updated task structure and all completion states reset to incomplete

#### Scenario: Stable identity across renames and resets
- **WHEN** the user renames an existing Daily Board major task or subtask and completes it across multiple days
- **THEN** the task retains its stable identifier across the rename and across daily resets so historical records can be attributed to the same recurring item

### Requirement: Automatic Local-Midnight Daily Archive and Reset
The system SHALL automatically archive the previous active day's Daily Board snapshot and reset all Daily Board task completion states to incomplete when the local calendar date advances past the Daily Board's active date, both while the desktop application is running and upon startup or CLI invocation after offline time.

#### Scenario: Midnight rollover while desktop application is running
- **WHEN** the desktop application remains open across local `00:00` and the local date advances from `D1` to `D2`
- **THEN** the system persists a daily archive record for `D1` containing a snapshot of that day's tasks and completion states, resets every Daily Board major task and subtask completion state to incomplete, updates the active daily date to `D2`, and refreshes the UI immediately

#### Scenario: Catch-up rollover after multiple offline days
- **WHEN** the application was last active on Friday (`D1`), remains closed over Saturday and Sunday, and is reopened on Monday (`D4`)
- **THEN** the system archives exactly one daily record for `D1` reflecting Friday's actual state, resets the Daily Board to incomplete with active date `D4`, and does NOT synthesize empty `0%` archive records for Saturday or Sunday

#### Scenario: Same-day reload does not duplicate archive records
- **WHEN** the application or CLI loads the workspace multiple times on the same local calendar date
- **THEN** no rollover occurs and no duplicate daily archive record is created

### Requirement: Permanent Sidebar Entry to Full Daily Board
The system SHALL display a permanent, pinned Daily Board entry in the left sidebar above the normal board selector so users can enter the full Daily Board view with one click and reuse the full two-level task graph canvas, circular progress ring, sidebar task list, AI breakdown, and mini pinned mode.

#### Scenario: Navigating into the full Daily Board
- **WHEN** the user clicks the pinned Daily Board entry in the left sidebar
- **THEN** the Daily Board becomes the active board, its full two-level task graph renders on the canvas, the left circular progress ring reflects today's daily completion ratio, and the pinned entry displays an active state

#### Scenario: Daily Board excluded from normal board dropdown clutter
- **WHEN** the user opens the normal project board selector dropdown in the left sidebar
- **THEN** normal active boards are listed without duplicating the Daily Board, while the pinned Daily Board entry remains immediately accessible above the selector

### Requirement: Collapsible Top-Right Floating Daily HUD on Normal Boards
The system SHALL render a floating Daily HUD card in the top-right area of the canvas when viewing a normal board so users can check off today's daily tasks without leaving their current board, toggle the HUD between expanded and hidden/collapsed states, and jump directly to the full Daily Board.

#### Scenario: Checking off a daily task from a normal project board
- **WHEN** the user is viewing a normal board with the top-right Daily HUD expanded and clicks a daily subtask checkbox inside the HUD
- **THEN** the Daily Board's completion state and today's progress counter update immediately and persist to workspace storage without changing the active project board

#### Scenario: Collapsing or hiding the floating Daily HUD
- **WHEN** the user clicks the hide/collapse toggle on the floating Daily HUD
- **THEN** the HUD collapses into a compact top-right pill showing today's daily progress count, freeing the canvas area, and clicking the pill restores the expanded HUD

#### Scenario: Automatic hiding when viewing the full Daily Board
- **WHEN** the user switches to the full Daily Board view
- **THEN** the top-right floating Daily HUD is hidden automatically so daily tasks are not shown twice on screen
