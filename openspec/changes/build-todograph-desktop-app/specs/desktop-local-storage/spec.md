# Spec Delta

## Purpose

Defines the standalone desktop runtime shell, durable atomic local file persistence for workspace data and preferences, safe startup recovery, and portable JSON backup import and export.

## ADDED Requirements

### Requirement: Standalone desktop window and isolated host bridge
The system SHALL run as a standalone native desktop application window with renderer isolation, exposing local storage, file dialogs, and AI operations exclusively through an explicit typed host bridge.

#### Scenario: Launching the desktop application
- **WHEN** the user launches TODOGraph
- **THEN** a native desktop window opens displaying the left progress dashboard and right task graph canvas with the persisted workspace loaded

### Requirement: Automatic atomic local persistence
The system SHALL automatically persist workspace boards, major tasks, subtasks, completion states, collapsed states, node positions, active board selection, theme preference, and AI provider settings to the application's local user-data directory using atomic file replacement.

#### Scenario: Persisting changes across application restarts
- **WHEN** the user creates tasks, toggles subtask completion, moves nodes, changes theme, or saves AI settings, then closes and reopens the application
- **THEN** all boards, tasks, completion states, node coordinates, theme preference, and AI settings are restored accurately

#### Scenario: Crash-safe file writes
- **WHEN** the application writes updated workspace data to disk
- **THEN** it writes to a temporary file first and atomically replaces the target data file so interrupted writes do not truncate existing saved data

### Requirement: First-launch initialization and corrupt-file recovery
The system SHALL initialize a usable starter workspace on first launch and recover safely if an existing persisted data file is malformed.

#### Scenario: First-time launch with no saved workspace
- **WHEN** the application starts and no persisted workspace file exists
- **THEN** the system creates a default starter board containing example major tasks and subtasks so the user immediately sees the circular progress ring and task graph in action

#### Scenario: Recovering from corrupted local data
- **WHEN** the persisted workspace file exists on disk but fails JSON parsing or schema validation
- **THEN** the system preserves a timestamped backup copy of the unreadable file, initializes a clean fallback workspace, and notifies the user of the recovery

### Requirement: Portable JSON backup export and import
The system SHALL allow users to export their boards and tasks to a JSON file and import a valid backup JSON file via native desktop file dialogs.

#### Scenario: Exporting workspace data
- **WHEN** the user selects the export backup action and chooses a destination path
- **THEN** the system writes a versioned JSON file containing all boards, major tasks, subtasks, and layout coordinates (excluding sensitive AI API keys)

#### Scenario: Importing a valid backup file
- **WHEN** the user selects the import backup action and picks a valid TODOGraph backup JSON file
- **THEN** the system validates the schema, loads the imported boards into the workspace, persists the result, and updates the dashboard and canvas immediately

#### Scenario: Rejecting an invalid import file
- **WHEN** the user selects a file that is not valid JSON or fails backup schema validation
- **THEN** the system rejects the import, displays a clear error message, and leaves the current workspace untouched
