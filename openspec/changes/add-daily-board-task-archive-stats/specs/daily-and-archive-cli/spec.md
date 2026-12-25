# Spec Delta

## Purpose

Exposes daily board inspection, history, statistics, automatic rollover, and board-level major-task archiving and timeline queries through the shared domain command router and agent CLI with full concurrency and safety guarantees.

## ADDED Requirements

### Requirement: Daily Board CLI Inspection, History, and Statistics
The CLI SHALL provide `daily show`, `daily history`, and `daily stats` commands that operate across both live desktop-connected mode and offline file-locked mode, supporting human-readable and `--json` output.

#### Scenario: Viewing today's daily board via CLI
- **WHEN** a caller runs `todograph daily show --json`
- **THEN** the CLI returns the current active daily date, completion summary (`completed`, `total`, `percentage`), and the full list of daily major tasks and subtasks

#### Scenario: Viewing daily history list or a specific day snapshot
- **WHEN** a caller runs `todograph daily history --limit 7 --json` or `todograph daily history 2026-12-24 --json`
- **THEN** the list form returns up to 7 most recent archived daily records with summary metrics, and the date form returns the full task snapshot for `2026-12-24` (or a not-found error if no record exists for that date)

#### Scenario: Viewing daily statistics via CLI
- **WHEN** a caller runs `todograph daily stats --range 30d --json`
- **THEN** the CLI returns summary KPIs (average completion rate, recorded days, full-completion days, current streak), day-by-day trend entries, and per-task completion rates grouped by stable task ID

### Requirement: Daily Board Addressing and Automatic Rollover on CLI Access
The CLI SHALL allow existing task and subtask commands to target the Daily Board via `--board daily` (or the Daily Board's ID/name) and SHALL perform automatic catch-up daily rollover when loading a workspace whose active daily date is earlier than the current local date.

#### Scenario: Checking off a daily subtask via CLI
- **WHEN** a caller runs `todograph sub toggle "喝水" "早上" --board daily --json`
- **THEN** the system resolves `--board daily` to the built-in Daily Board, toggles the `早上` subtask under `喝水`, captures a pre-mutation snapshot, persists with revision protection, and notifies the running desktop app when in live mode

#### Scenario: Offline CLI triggers catch-up rollover on a new day
- **WHEN** the desktop app was closed yesterday (`D1`) and a caller invokes a CLI write or daily read command today (`D2`)
- **THEN** the system rolls over `D1` into a daily archive record and resets daily completion states for `D2` before executing the requested command so CLI and desktop always observe consistent daily state

### Requirement: CLI Major Task Archive Lifecycle Commands
The CLI SHALL provide `task archive`, `task unarchive`, `task archived`, and `task archived-delete` commands obeying the same 100%-completion guard, dry-run, optimistic revision (`--if-rev`), snapshot, and delete confirmation (`--confirm`) contracts as existing CLI commands.

#### Scenario: Archiving a completed major task via CLI
- **WHEN** a caller runs `todograph task archive <taskRef> --board <boardRef> --json` on a 100%-completed major task in a normal board
- **THEN** the task is moved into `archivedMajorTasks`, a snapshot is saved, the new revision is returned, and the archived entry metadata is included in `data`

#### Scenario: Rejecting CLI archive of an incomplete major task
- **WHEN** a caller runs `todograph task archive <taskRef>` on a major task that is not 100% completed
- **THEN** the CLI fails with error code `GUARD_BLOCKED` and exit code `4` without mutating the workspace

#### Scenario: Listing archived task timeline via CLI
- **WHEN** a caller runs `todograph task archived --board <boardRef> --json` or `todograph task archived --all --json`
- **THEN** the CLI returns archived major tasks sorted in reverse chronological order by `archivedAt` with board metadata, timestamps, and subtask summaries

#### Scenario: Unarchiving and deleting archived major tasks via CLI
- **WHEN** a caller runs `todograph task unarchive <taskRef> --board <boardRef> --json`
- **THEN** the archived task is restored to the board's active `majorTasks` with a non-overlapping layout position
- **AND WHEN** a caller runs `todograph task archived-delete <taskRef> --board <boardRef> --json` without `--confirm`
- **THEN** the CLI rejects with `CONFIRM_REQUIRED` and a deletion preview, and succeeds only when `--confirm` is provided
