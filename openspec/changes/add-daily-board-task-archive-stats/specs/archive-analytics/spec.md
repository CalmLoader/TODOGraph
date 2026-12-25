# Spec Delta

## Purpose

Provides a unified Archive & Statistics Center for inspecting daily habit completion metrics and history snapshots, browsing chronological board-level archived major-task timelines, and managing archived boards.

## ADDED Requirements

### Requirement: Unified Three-Tab Archive and Statistics Center
The system SHALL provide a unified Archive & Statistics Center modal with three tabs—Daily Statistics (`每日看板统计`), Board Archive Timeline (`看板归档时间线`), and Archived Boards (`已归档看板`)—and SHALL expose a direct shortcut from the active board's sidebar to open its Board Archive Timeline tab.

#### Scenario: Opening the Archive and Statistics Center from sidebar
- **WHEN** the user opens the archive center from the board header menu or sidebar archive strip
- **THEN** the Archive & Statistics Center displays all three tabs and lets the user switch between Daily Statistics, Board Archive Timeline, and Archived Boards

#### Scenario: Direct jump to active board's archived task timeline
- **WHEN** the user clicks the current board's archived-task timeline entry in the left sidebar while on a normal board
- **THEN** the Archive & Statistics Center opens directly on the `看板归档时间线` tab scoped to the currently active board

### Requirement: Daily Completion Summary and Trend Inspection
The system SHALL compute and display daily completion KPIs and day-by-day completion trends across selectable time ranges (`近7天`, `近30天`, `全部`), and SHALL allow expanding any recorded day to inspect its exact archived task snapshot.

#### Scenario: Reviewing daily KPIs across time ranges
- **WHEN** the user opens the `每日看板统计` tab and switches between `近7天`, `近30天`, and `全部`
- **THEN** the view displays the average completion percentage, recorded day count, full-completion (`100%`) day count, and current consecutive check-in streak computed from recorded active days in that range, along with day-by-day completion bars

#### Scenario: Inspecting a specific historical day snapshot
- **WHEN** the user selects a recorded date in the daily trend list
- **THEN** the view expands that day's archived snapshot showing each major task and subtask title and whether it was completed on that date

#### Scenario: Empty daily archive history
- **WHEN** no daily rollover has occurred yet and there are zero archived daily records
- **THEN** the `每日看板统计` tab displays today's live progress summary alongside a clear empty-state message explaining that historical daily statistics populate after the first daily rollover

### Requirement: Per-Task Daily Completion Statistics by Stable Identifier
The system SHALL aggregate daily completion counts, completion percentages, and recent check-in indicators for every daily major task and subtask across recorded days using stable task identifiers so renamed tasks maintain continuous statistics.

#### Scenario: Per-task completion rate persists across task renames
- **WHEN** a daily subtask with a stable ID was completed on 4 days as `18.00-19.00走路` and later renamed to `18:00-19:00 散步` and completed on 2 more days
- **THEN** the per-task statistics list merges all 6 days under one entry showing the latest title `18:00-19:00 散步` with combined completion count, total recorded days where that item existed, completion percentage, and recent check-in dot history

#### Scenario: Deleted historical task remains visible in historical range
- **WHEN** a daily task existed in past archived days within the selected range and was later removed from the current Daily Board template
- **THEN** the per-task breakdown still reports its historical completion ratio (clearly marked as removed from current template) so historical stats remain accurate

### Requirement: Chronological Board Archived Major-Task Timeline
The system SHALL display archived major tasks in reverse chronological order grouped by month (`YYYY-MM`), defaulting to the currently active normal board while allowing the user to switch to any other board or view all boards combined.

#### Scenario: Viewing a long-lived board's archived task timeline
- **WHEN** the user views the `看板归档时间线` tab for a board containing archived major tasks across multiple months
- **THEN** archived major tasks are grouped under month headers in reverse chronological order by `archivedAt`, each showing its color accent, title, archive timestamp, completion ratio, expandable subtask list, and actions to restore or permanently delete

#### Scenario: Switching board scope in the timeline
- **WHEN** the user selects another board or `全部看板` from the timeline scope selector
- **THEN** the timeline updates to show archived major tasks for the selected scope, displaying the parent board badge on each entry when viewing `全部看板`

### Requirement: Preserved Archived Boards Management
The system SHALL preserve full viewing, restoration, and permanent deletion of whole archived boards inside the `已归档看板` tab of the Archive & Statistics Center.

#### Scenario: Restoring an archived board from the center
- **WHEN** the user clicks restore on an archived board in the `已归档看板` tab
- **THEN** the board is unarchived, switched to as the active board, and the modal closes cleanly
