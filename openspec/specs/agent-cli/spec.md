# agent-cli Specification

## Purpose

Provides a standalone, zero-Node-dependency Windows console CLI (`todograph.exe`) designed for AI Agents and scripts to safely inspect and manipulate TODOGraph boards, major tasks, subtasks, ideas, layouts, and rollback snapshots whether the desktop app is running or closed.

## Requirements

### Requirement: Zero-Node standalone console executable distribution
The build pipeline SHALL produce a self-contained Win64 console executable (`todograph.exe`) alongside the portable desktop executable (`TODOGraph-<version>-portable.exe`) in the distribution directory, operating cleanly with standard console `stdout`, `stderr`, and exit codes without requiring Node.js to be installed on the target machine.

#### Scenario: Running CLI on a machine without Node.js
- **WHEN** a user or AI Agent runs `todograph.exe status --json` on a Windows machine where Node.js is not installed
- **THEN** the command executes directly as a console process, writes valid JSON to `stdout`, and exits with code `0`

### Requirement: Automatic data directory discovery matching the desktop application
The CLI SHALL resolve the same active workspace directory as the desktop application by reading the persisted desktop configuration (including custom `dataDir` overrides), while supporting explicit overrides via environment variable or command-line flag.

#### Scenario: Discovering a custom configured data directory
- **WHEN** the user has configured a custom `dataDir` in TODOGraph desktop settings and invokes `todograph.exe board list --json` with no path flags
- **THEN** the CLI reads `app-config.json` from the standard TODOGraph user-data directory, resolves the configured custom `dataDir`, and operates on that exact workspace

#### Scenario: Overriding data directory for isolated testing or scripts
- **WHEN** the caller specifies `--data-dir <path>` or sets `TODOGRAPH_USER_DATA_DIR`
- **THEN** the CLI targets the specified directory without touching the user's default production workspace

### Requirement: Structured AI-Agent output and deterministic exit codes
The CLI SHALL support a `--json` flag on every command returning a uniform JSON envelope containing operation status, execution mode (`live` or `offline`), workspace revision, payload data or structured error code, and snapshot identifier for mutations, paired with deterministic non-zero exit codes for failures.

#### Scenario: Successful structured JSON response
- **WHEN** an AI Agent executes any read or write command with `--json`
- **THEN** `stdout` contains a single parseable JSON object with `ok: true`, `mode`, `revision`, `data`, and (for writes) `snapshotId`, with exit code `0`

#### Scenario: Structured error response with non-zero exit code
- **WHEN** a command fails due to missing target, ambiguous name match, revision mismatch, safety confirmation guard, or lock timeout
- **THEN** the CLI emits a JSON error envelope (`ok: false`, `error.code`, `error.message`, and optional candidates/preview) and exits with a deterministic non-zero status code

### Requirement: Full semantic CRUD, copy, idea pool, and layout command coverage
The CLI SHALL provide fine-grained semantic commands to inspect runtime status and manage boards, major tasks, subtasks, copy operations, idea pool items, automatic layout, and snapshot rollback, and MUST NOT expose any raw full-workspace JSON overwrite command.

#### Scenario: Creating and checking off tasks via CLI
- **WHEN** an AI Agent creates a board, adds a major task, adds subtasks, and toggles a subtask's completion state via CLI commands
- **THEN** each mutation validates the workspace schema, automatically computes non-overlapping canvas positions, persists atomically, and updates progress counts consistently with the desktop UI

#### Scenario: Copying a major task branch or board via CLI
- **WHEN** an AI Agent runs `task copy` or `board copy` targeting another board (or a new board)
- **THEN** the target receives deep copies with fresh IDs and non-overlapping layout, resetting `completed` to `false` by default or preserving completion states when `--keep-status` is supplied

#### Scenario: Managing idea pool and layout via CLI
- **WHEN** an AI Agent lists, adds, updates, deletes, or promotes idea pool items, or runs `layout auto` on a board
- **THEN** the workspace ideas and node coordinates update deterministically using the same domain rules as the desktop UI

### Requirement: Strict deletion guard, ambiguity rejection, and optimistic revision check
The CLI SHALL guard destructive deletions with a preview-first `--confirm` requirement, reject ambiguous name matches without guessing, and honor `--if-rev` optimistic concurrency checks on write commands.

#### Scenario: Delete command defaults to dry-run preview without confirmation
- **WHEN** an AI Agent runs a `delete` command (for a board, major task, subtask, or idea) without `--confirm`
- **THEN** no data is modified, the CLI returns a preview detailing the target and affected child count, and exits with a non-zero confirmation-required code

#### Scenario: Delete command executes with explicit confirmation and snapshot
- **WHEN** an AI Agent runs a `delete` command with `--confirm`
- **THEN** the CLI records a pre-mutation snapshot, removes the target (while still preventing deletion of the last active board), and returns the `snapshotId` for optional rollback

#### Scenario: Rejecting ambiguous name resolution
- **WHEN** a command identifies a board, major task, or subtask by name/title and more than one item matches
- **THEN** the CLI aborts without mutating data and returns an ambiguity error listing all matching candidate IDs and titles

#### Scenario: Enforcing optimistic concurrency with `--if-rev`
- **WHEN** a write command specifies `--if-rev <rev>` and the current workspace revision differs from `<rev>`
- **THEN** the CLI rejects the write with a revision-conflict error so the AI Agent can re-read fresh state before retrying

### Requirement: Desktop settings visibility for CLI integration
The desktop application Settings modal SHALL display the active CLI live-channel status, resolved workspace data path, and quick-copy usage guidance for connecting AI Agents to `todograph.exe`.

#### Scenario: Inspecting CLI status in desktop settings
- **WHEN** the user opens the Settings modal and views the CLI integration section
- **THEN** the UI shows whether the local control channel is active, displays the resolved workspace data directory, and provides one-click copy for example AI Agent commands
