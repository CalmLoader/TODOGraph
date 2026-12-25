# safe-workspace-concurrency Specification

## Purpose

Guarantees race-free workspace persistence, real-time synchronization between external CLI commands and the running desktop UI, offline file-lock safety, and pre-mutation snapshot rollback so concurrent or erroneous operations never silently overwrite or destroy user data.

## Requirements

### Requirement: Revision-checked single-writer persistence
The system SHALL associate every persisted workspace state with a verifiable revision identifier and require writers to supply the base revision they edited against so stale saves cannot overwrite newer mutations.

#### Scenario: Rejecting a stale debounced UI save after an external update
- **WHEN** the renderer holds an earlier workspace revision and attempts to save after the main process has already committed a newer revision
- **THEN** the main process rejects the stale overwrite, preserves the newer workspace on disk, and synchronizes the latest workspace and revision back to the renderer

#### Scenario: Serializing concurrent write requests
- **WHEN** multiple write operations arrive concurrently at the running desktop host
- **THEN** the host executes them strictly sequentially, validating each mutation against the latest committed state before atomic persistence

### Requirement: Live authenticated local control channel and instant UI refresh
The system SHALL expose a local-only authenticated control endpoint while the desktop application is running, advertise its connection metadata in the user-data runtime descriptor, and push committed external updates to the desktop UI immediately.

#### Scenario: External mutation refreshes the live desktop UI
- **WHEN** a CLI client executes a write command while the desktop application is running
- **THEN** the desktop host authenticates the request, commits the validated change atomically, updates the tray progress tooltip, and pushes the updated workspace and revision to the renderer so the canvas and dashboard reflect the change immediately without restart

#### Scenario: Rejecting unauthenticated control requests
- **WHEN** a local process connects to the control endpoint without the valid per-session authentication token
- **THEN** the desktop host rejects the request without reading or modifying workspace data

#### Scenario: Cleaning up stale runtime descriptors on exit or crash
- **WHEN** the desktop application exits normally or terminates unexpectedly leaving behind an old runtime descriptor
- **THEN** a subsequent CLI invocation detects that the advertised process or endpoint is no longer alive and falls back cleanly to offline locked mode instead of hanging

### Requirement: Exclusive file locking for offline writes and startup
The system SHALL acquire an exclusive lock file tied to the active workspace directory before performing offline writes or initial desktop startup loading, automatically reclaiming stale locks whose owner process is no longer alive.

#### Scenario: Preventing concurrent offline CLI writes from corrupting data
- **WHEN** two offline CLI processes attempt to mutate the workspace at the same time
- **THEN** the lock serializes access (or fails fast with a clear lock-conflict error after timeout) so neither write silently clobbers the other

#### Scenario: Reclaiming a stale lock after an abnormal crash
- **WHEN** a lock file remains on disk from a terminated process whose PID is no longer running
- **THEN** the next CLI or desktop startup detects the stale lock, reclaims it safely, and proceeds without requiring manual cleanup

#### Scenario: Avoiding race between offline CLI write and desktop startup
- **WHEN** the desktop application starts while an offline CLI write holds the workspace lock
- **THEN** desktop startup waits for the lock to release before reading `workspace.json` so it never reads a pre-write state or races with the CLI

### Requirement: Automatic pre-mutation snapshots and rollback recovery
The system SHALL automatically record a validated pre-mutation snapshot in the active data directory before executing any CLI write mutation and support listing and restoring prior snapshots to recover from accidental edits or deletions.

#### Scenario: Capturing a snapshot before a CLI mutation
- **WHEN** a CLI write command modifies or deletes workspace entities
- **THEN** the system saves a timestamped pre-mutation snapshot before updating `workspace.json`, prunes snapshots beyond the configured retention limit, and returns the created snapshot identifier

#### Scenario: Rolling back the latest CLI mutation
- **WHEN** a user or AI Agent invokes undo or restores a specific snapshot identifier
- **THEN** the system validates the snapshot, captures a safety snapshot of the current state before restoring, atomically replaces `workspace.json` with the restored workspace, and refreshes the live desktop UI if running
