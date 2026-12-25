import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { ControlServer } from '../../electron/controlServer';
import { LocalStorageService } from '../../electron/storage';
import { acquireWorkspaceLock } from '../../electron/workspaceLock';
import { runCli } from '../../cli/index';

const tempDirs: string[] = [];
const servers: ControlServer[] = [];

async function makeTempDir(prefix = 'todograph-cli-'): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) await server.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
  json: any;
}

async function runCliCapture(
  configRoot: string,
  argv: string[],
  options: { json?: boolean; extraEnv?: NodeJS.ProcessEnv; lockTimeoutMs?: number } = {}
): Promise<CliResult> {
  let stdout = '';
  let stderr = '';
  const args = options.json === false ? argv : ['--json', ...argv];
  const code = await runCli(args, {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    env: { ...process.env, TODOGRAPH_USER_DATA_DIR: configRoot, ...options.extraEnv },
    cwd: process.cwd(),
    connectTimeoutMs: 400,
    responseTimeoutMs: 10_000,
    lockTimeoutMs: options.lockTimeoutMs ?? 3000
  });
  let json: any = null;
  try {
    json = JSON.parse(stdout);
  } catch {
    json = null;
  }
  return { code, stdout, stderr, json };
}

async function startLiveServer(configRoot: string): Promise<{
  server: ControlServer;
  service: LocalStorageService;
  committed: Array<{ revision: string; snapshotId?: string; op: string }>;
  dataDir: string;
}> {
  const dataDir = configRoot;
  const service = new LocalStorageService(dataDir);
  const committed: Array<{ revision: string; snapshotId?: string; op: string }> = [];
  const server = new ControlServer({
    configRoot,
    appVersion: '1.0.0-test',
    getStorageService: () => service,
    getDataDir: () => dataDir,
    onWorkspaceCommitted: (update) => {
      committed.push({
        revision: update.revision,
        snapshotId: update.snapshotId,
        op: update.op
      });
    }
  });
  servers.push(server);
  await server.start();
  return { server, service, committed, dataDir };
}

describe('TODOGraph CLI (offline)', () => {
  it('supports CRUD, copy, delete guards, dry-run, undo and JSON envelopes offline', async () => {
    const configRoot = await makeTempDir('todograph-cli-offline-');

    const status = await runCliCapture(configRoot, ['status']);
    expect(status.code).toBe(0);
    expect(status.json.ok).toBe(true);
    expect(status.json.mode).toBe('offline');
    expect(status.json.revision).toMatch(/^[0-9a-f]{16}$/);
    expect(status.json.data.mode).toBe('offline');
    expect(status.json.data.configRoot).toBe(resolve(configRoot));
    expect(status.json.data.dataDir).toBe(resolve(configRoot));
    expect(status.json.data.boardCount).toBe(2);
    expect(status.json.snapshotId).toBeUndefined();

    const createdBoard = await runCliCapture(configRoot, ['board', 'create', 'CLI Board']);
    expect(createdBoard.code).toBe(0);
    expect(createdBoard.json.ok).toBe(true);
    expect(createdBoard.json.mode).toBe('offline');
    expect(createdBoard.json.snapshotId).toBeTruthy();
    const boardId = createdBoard.json.data.boardId as string;
    expect(boardId).toBeTruthy();
    expect(createdBoard.json.revision).not.toBe(status.json.revision);

    const boardList = await runCliCapture(configRoot, ['board', 'list']);
    expect(boardList.code).toBe(0);
    expect(boardList.json.data.boards).toHaveLength(3);
    expect(boardList.json.data.boards.find((b: any) => b.id === boardId)).toMatchObject({
      name: 'CLI Board',
      active: true,
      archived: false
    });

    const addedTask = await runCliCapture(configRoot, [
      'task',
      'add',
      'CLI Task',
      '--board',
      'CLI Board'
    ]);
    expect(addedTask.code).toBe(0);
    expect(addedTask.json.snapshotId).toBeTruthy();
    const taskId = addedTask.json.data.majorTaskId as string;

    const addedSub = await runCliCapture(configRoot, [
      'sub',
      'add',
      'CLI Task',
      'Sub A',
      '--board',
      'CLI Board'
    ]);
    expect(addedSub.code).toBe(0);
    expect(addedSub.json.data.subtaskId).toBeTruthy();

    const toggled = await runCliCapture(configRoot, [
      'sub',
      'toggle',
      'CLI Task',
      'Sub A',
      '--board',
      'CLI Board'
    ]);
    expect(toggled.code).toBe(0);
    expect(toggled.json.data.completed).toBe(true);

    const shown = await runCliCapture(configRoot, [
      'task',
      'show',
      'CLI Task',
      '--board',
      'CLI Board'
    ]);
    expect(shown.code).toBe(0);
    expect(shown.json.data.majorTask.id).toBe(taskId);
    expect(shown.json.data.majorTask.subtasks[0].completed).toBe(true);

    // Copy the branch into a new board: fresh IDs and reset completion by default.
    const copied = await runCliCapture(configRoot, [
      'task',
      'copy',
      'CLI Task',
      '--new-board',
      'Copied Board',
      '--board',
      'CLI Board'
    ]);
    expect(copied.code).toBe(0);
    expect(copied.json.data.boardName).toBe('Copied Board');
    expect(copied.json.data.createdBoardId).toBeTruthy();
    expect(copied.json.data.copiedMajorTaskIds).toHaveLength(1);
    const copiedBoardId = copied.json.data.createdBoardId as string;
    expect(copiedBoardId).not.toBe(boardId);
    const copiedTasks = await runCliCapture(configRoot, [
      'task',
      'list',
      '--board',
      'Copied Board'
    ]);
    expect(copiedTasks.code).toBe(0);
    const copiedBranch = copiedTasks.json.data.majorTasks[0];
    expect(copiedBranch.title).toBe('CLI Task');
    expect(copiedBranch.id).not.toBe(taskId);
    expect(copiedBranch.subtasks[0].completed).toBe(false);

    // Whole-board copy creates a new active board.
    const boardCopy = await runCliCapture(configRoot, [
      'board',
      'copy',
      'CLI Board',
      '--new-board',
      'Full Copy'
    ]);
    expect(boardCopy.code).toBe(0);
    expect(boardCopy.json.data.boardName).toBe('Full Copy');
    expect(boardCopy.json.data.copiedMajorTaskIds).toHaveLength(1);

    // Missing target -> exit 3 with a structured error envelope.
    const missing = await runCliCapture(configRoot, [
      'task',
      'show',
      'No Such Task',
      '--board',
      'CLI Board'
    ]);
    expect(missing.code).toBe(3);
    expect(missing.json.ok).toBe(false);
    expect(missing.json.error.code).toBe('MAJOR_TASK_NOT_FOUND');

    // Ambiguous name resolution -> exit 2 with all candidates.
    await runCliCapture(configRoot, ['board', 'create', 'Same Name']);
    await runCliCapture(configRoot, ['board', 'create', 'Same Name']);
    const ambiguous = await runCliCapture(configRoot, ['board', 'show', 'Same Name']);
    expect(ambiguous.code).toBe(2);
    expect(ambiguous.json.ok).toBe(false);
    expect(ambiguous.json.error.code).toBe('AMBIGUOUS_TARGET');
    expect(ambiguous.json.error.candidates).toHaveLength(2);
    expect(ambiguous.json.error.candidates.every((c: any) => c.title === 'Same Name')).toBe(true);

    // Delete without --confirm: exit 4, preview only, no mutation.
    const deletePreview = await runCliCapture(configRoot, [
      'task',
      'delete',
      'CLI Task',
      '--board',
      'CLI Board'
    ]);
    expect(deletePreview.code).toBe(4);
    expect(deletePreview.json.ok).toBe(false);
    expect(deletePreview.json.error.code).toBe('CONFIRM_REQUIRED');
    expect(deletePreview.json.error.preview).toMatchObject({
      kind: 'major',
      id: taskId,
      title: 'CLI Task',
      subtaskCount: 1
    });
    const stillThere = await runCliCapture(configRoot, [
      'task',
      'show',
      'CLI Task',
      '--board',
      'CLI Board'
    ]);
    expect(stillThere.code).toBe(0);

    // Delete with --confirm: executes and returns a snapshot id.
    const deleted = await runCliCapture(configRoot, [
      'task',
      'delete',
      'CLI Task',
      '--board',
      'CLI Board',
      '--confirm'
    ]);
    expect(deleted.code).toBe(0);
    expect(deleted.json.ok).toBe(true);
    expect(deleted.json.snapshotId).toBeTruthy();
    const gone = await runCliCapture(configRoot, [
      'task',
      'show',
      'CLI Task',
      '--board',
      'CLI Board'
    ]);
    expect(gone.code).toBe(3);

    // Undo restores the pre-delete state and records a safety snapshot.
    const undone = await runCliCapture(configRoot, ['undo']);
    expect(undone.code).toBe(0);
    expect(undone.json.ok).toBe(true);
    expect(undone.json.mode).toBe('offline');
    expect(undone.json.data.changed).toBe(true);
    expect(undone.json.data.restoredSnapshotId).toBeTruthy();
    expect(undone.json.snapshotId).toBeTruthy();
    const restored = await runCliCapture(configRoot, [
      'task',
      'show',
      'CLI Task',
      '--board',
      'CLI Board'
    ]);
    expect(restored.code).toBe(0);

    // --dry-run reports the would-be mutation without persisting it.
    const dryRun = await runCliCapture(configRoot, [
      'task',
      'add',
      'Dry Task',
      '--board',
      'CLI Board',
      '--dry-run'
    ]);
    expect(dryRun.code).toBe(0);
    expect(dryRun.json.ok).toBe(true);
    expect(dryRun.json.dryRun).toBe(true);
    expect(dryRun.json.snapshotId).toBeUndefined();
    const dryMissing = await runCliCapture(configRoot, [
      'task',
      'show',
      'Dry Task',
      '--board',
      'CLI Board'
    ]);
    expect(dryMissing.code).toBe(3);

    // --if-rev optimistic concurrency: first write succeeds, stale write exits 5.
    const currentStatus = await runCliCapture(configRoot, ['status']);
    const baseRevision = currentStatus.json.revision as string;
    const ifRevOk = await runCliCapture(configRoot, [
      'board',
      'create',
      'IfRev OK',
      '--if-rev',
      baseRevision
    ]);
    expect(ifRevOk.code).toBe(0);
    const ifRevStale = await runCliCapture(configRoot, [
      'board',
      'create',
      'IfRev Stale',
      '--if-rev',
      baseRevision
    ]);
    expect(ifRevStale.code).toBe(5);
    expect(ifRevStale.json.ok).toBe(false);
    expect(ifRevStale.json.error.code).toBe('REVISION_CONFLICT');
    const afterStale = await runCliCapture(configRoot, ['board', 'list']);
    expect(afterStale.json.data.boards.some((b: any) => b.name === 'IfRev Stale')).toBe(false);

    // Snapshot listing returns structured metadata (never the full workspace).
    const snapshots = await runCliCapture(configRoot, ['snapshot', 'list']);
    expect(snapshots.code).toBe(0);
    expect(snapshots.json.data.snapshots.length).toBeGreaterThan(0);
    expect('workspace' in snapshots.json.data.snapshots[0]).toBe(false);
    expect(snapshots.json.data.snapshots[0].id).toBeTruthy();

    // Unknown commands fail with exit 2 and a JSON error envelope.
    const invalid = await runCliCapture(configRoot, ['board', 'nonsense']);
    expect(invalid.code).toBe(2);
    expect(invalid.json.error.code).toBe('INVALID_ARGUMENT');

    // Help is human readable and exits 0.
    const help = await runCliCapture(configRoot, ['--help'], { json: false });
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('TODOGraph CLI');
    expect(help.stdout).toContain('Exit codes:');
  });

  it('protects the last active board from deletion (exit 4) even with --confirm', async () => {
    const configRoot = await makeTempDir('todograph-cli-guard-');
    const listed = await runCliCapture(configRoot, ['board', 'list']);
    expect(listed.code).toBe(0);
    const boards = listed.json.data.boards as Array<{ id: string; active: boolean }>;
    expect(boards).toHaveLength(2);
    const activeBoard = boards.find((board) => board.active)!;
    const deleted = await runCliCapture(configRoot, [
      'board',
      'delete',
      activeBoard.id,
      '--confirm'
    ]);
    expect(deleted.code).toBe(4);
    expect(deleted.json.ok).toBe(false);
    expect(deleted.json.error.code).toBe('GUARD_BLOCKED');
    const after = await runCliCapture(configRoot, ['board', 'list']);
    expect(after.json.data.boards).toHaveLength(2);
  });

  it('discovers custom dataDir from app-config.json and honors --data-dir / TODOGRAPH_USER_DATA_DIR overrides', async () => {
    const configRoot = await makeTempDir('todograph-cli-config-');
    const customDataDir = await makeTempDir('todograph-cli-custom-');
    await fs.writeFile(
      join(configRoot, 'app-config.json'),
      JSON.stringify({ schemaVersion: 1, dataDir: customDataDir }),
      'utf-8'
    );

    const status = await runCliCapture(configRoot, ['status']);
    expect(status.code).toBe(0);
    expect(status.json.mode).toBe('offline');
    expect(status.json.data.dataDir).toBe(resolve(customDataDir));
    expect(status.json.data.dataDirSource).toBe('app-config');
    // Workspace was initialized in the configured custom directory, not the config root.
    await expect(fs.access(join(customDataDir, 'workspace.json'))).resolves.toBeUndefined();
    await expect(fs.access(join(configRoot, 'workspace.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    });

    const overrideDir = await makeTempDir('todograph-cli-override-');
    const overridden = await runCliCapture(configRoot, ['status', '--data-dir', overrideDir]);
    expect(overridden.code).toBe(0);
    expect(overridden.json.mode).toBe('offline');
    expect(overridden.json.data.dataDir).toBe(resolve(overrideDir));
    expect(overridden.json.data.dataDirSource).toBe('flag');
    // The custom workspace must not have been touched by the override run.
    const customFiles = await fs.readdir(customDataDir);
    expect(customFiles.some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('covers board/task/sub/idea/layout/snapshot commands and rejects inapplicable flags', async () => {
    const configRoot = await makeTempDir('todograph-cli-full-');

    // Board lifecycle: create -> rename -> switch -> archive -> unarchive
    const b1 = await runCliCapture(configRoot, ['board', 'create', 'Alpha']);
    expect(b1.code).toBe(0);
    const b2 = await runCliCapture(configRoot, ['board', 'create', 'Beta']);
    expect(b2.code).toBe(0);

    const renamed = await runCliCapture(configRoot, [
      'board',
      'rename',
      '--board',
      'Beta',
      'Beta',
      'Renamed'
    ]);
    expect(renamed.code).toBe(0);
    expect(renamed.json.data.name).toBe('Beta Renamed');

    const switched = await runCliCapture(configRoot, ['board', 'switch', 'Alpha']);
    expect(switched.code).toBe(0);

    const archived = await runCliCapture(configRoot, ['board', 'archive', 'Beta Renamed']);
    expect(archived.code).toBe(0);

    const unarchived = await runCliCapture(configRoot, [
      'board',
      'unarchive',
      'Beta Renamed',
      '--switch'
    ]);
    expect(unarchived.code).toBe(0);
    expect((await runCliCapture(configRoot, ['status'])).json.data.activeBoardName).toBe(
      'Beta Renamed'
    );

    // Task lifecycle: add -> update -> toggle -> collapse -> reorder
    const t1 = await runCliCapture(configRoot, ['task', 'add', 'First Task']);
    const t2 = await runCliCapture(configRoot, ['task', 'add', 'Second Task']);
    expect(t1.code).toBe(0);
    expect(t2.code).toBe(0);

    const tUpdated = await runCliCapture(configRoot, [
      'task',
      'update',
      'First Task',
      '--title',
      'Task One',
      '--completed',
      'true',
      '--collapsed',
      'true'
    ]);
    expect(tUpdated.code).toBe(0);
    expect(tUpdated.json.data.majorTask).toMatchObject({
      title: 'Task One',
      completed: true,
      collapsed: true
    });

    // No-op dry-run still reports dryRun: true
    const dryNoop = await runCliCapture(configRoot, [
      'task',
      'update',
      'Task One',
      '--completed',
      'true',
      '--dry-run'
    ]);
    expect(dryNoop.code).toBe(0);
    expect(dryNoop.json.dryRun).toBe(true);

    const tToggled = await runCliCapture(configRoot, ['task', 'toggle', 'Task One']);
    expect(tToggled.code).toBe(0);
    expect(tToggled.json.data.completed).toBe(false);

    const tCollapsed = await runCliCapture(configRoot, [
      'task',
      'collapse',
      'Task One',
      '--collapsed',
      'false'
    ]);
    expect(tCollapsed.code).toBe(0);
    expect(tCollapsed.json.data.collapsed).toBe(false);

    const tReordered = await runCliCapture(configRoot, [
      'task',
      'reorder',
      'Second Task',
      '--before',
      'Task One'
    ]);
    expect(tReordered.code).toBe(0);

    // Subtask lifecycle: add (with --title) -> update (--title & --completed) -> reorder -> delete
    const s1 = await runCliCapture(configRoot, ['sub', 'add', 'Task One', '--title', 'Sub One']);
    const s2 = await runCliCapture(configRoot, ['sub', 'add', 'Task One', 'Sub Two']);
    expect(s1.code).toBe(0);
    expect(s2.code).toBe(0);

    const sUpdated = await runCliCapture(configRoot, [
      'sub',
      'update',
      'Task One',
      'Sub One',
      '--title',
      'Sub 1',
      '--completed',
      'true'
    ]);
    expect(sUpdated.code).toBe(0);
    expect(sUpdated.json.data).toMatchObject({ title: 'Sub 1', completed: true });

    const sReordered = await runCliCapture(configRoot, [
      'sub',
      'reorder',
      'Task One',
      'Sub Two',
      '--before',
      'Sub 1'
    ]);
    expect(sReordered.code).toBe(0);

    const sDeleteNoConfirm = await runCliCapture(configRoot, [
      'sub',
      'delete',
      'Task One',
      'Sub Two'
    ]);
    expect(sDeleteNoConfirm.code).toBe(4);
    const sDeleted = await runCliCapture(configRoot, [
      'sub',
      'delete',
      'Task One',
      'Sub Two',
      '--confirm'
    ]);
    expect(sDeleted.code).toBe(0);

    // Idea lifecycle: add (--content) -> list -> update -> promote -> delete
    const i1 = await runCliCapture(configRoot, ['idea', 'add', '--content', 'Initial Idea']);
    const i2 = await runCliCapture(configRoot, ['idea', 'add', 'Disposable Idea']);
    expect(i1.code).toBe(0);
    expect(i2.code).toBe(0);
    const iList = await runCliCapture(configRoot, ['idea', 'list']);
    expect(iList.code).toBe(0);
    expect(
      iList.json.data.ideas.some((idea: { id: string }) => idea.id === i1.json.data.ideaId)
    ).toBe(true);
    expect(
      iList.json.data.ideas.some((idea: { id: string }) => idea.id === i2.json.data.ideaId)
    ).toBe(true);

    const iUpdated = await runCliCapture(configRoot, [
      'idea',
      'update',
      i1.json.data.ideaId,
      'Refined Idea'
    ]);
    expect(iUpdated.code).toBe(0);

    const iPromoted = await runCliCapture(configRoot, [
      'idea',
      'promote',
      i1.json.data.ideaId
    ]);
    expect(iPromoted.code).toBe(0);

    const iDeleted = await runCliCapture(configRoot, [
      'idea',
      'delete',
      i2.json.data.ideaId,
      '--confirm'
    ]);
    expect(iDeleted.code).toBe(0);

    // Layout auto + snapshot restore
    const laidOut = await runCliCapture(configRoot, ['layout', 'auto']);
    expect(laidOut.code).toBe(0);

    const snaps = await runCliCapture(configRoot, ['snapshot', 'list']);
    expect(snaps.code).toBe(0);
    const oldestSnapId = snaps.json.data.snapshots[snaps.json.data.snapshots.length - 1].id as string;
    const restored = await runCliCapture(configRoot, ['snapshot', 'restore', oldestSnapId]);
    expect(restored.code).toBe(0);
    expect(restored.json.data.restoredSnapshotId).toBe(oldestSnapId);

    // Strict flag validation rejects inapplicable flags with exit code 2
    const badTaskFlag = await runCliCapture(configRoot, [
      'task',
      'add',
      'Bad Flag Task',
      '--completed',
      'true'
    ]);
    expect(badTaskFlag.code).toBe(2);
    expect(badTaskFlag.json.error.code).toBe('INVALID_ARGUMENT');

    const badReadFlag = await runCliCapture(configRoot, ['status', '--dry-run']);
    expect(badReadFlag.code).toBe(2);
    expect(badReadFlag.json.error.code).toBe('INVALID_ARGUMENT');

    const badBoardFlag = await runCliCapture(configRoot, [
      'board',
      'create',
      'Bad Board',
      '--keep-status'
    ]);
    expect(badBoardFlag.code).toBe(2);
    expect(badBoardFlag.json.error.code).toBe('INVALID_ARGUMENT');
  });

  it('requires --confirm for undo when saved changes happened after the latest CLI write', async () => {
    const configRoot = await makeTempDir('todograph-cli-undo-guard-');
    const created = await runCliCapture(configRoot, ['board', 'create', 'Guard Board']);
    expect(created.code).toBe(0);
    const added = await runCliCapture(configRoot, [
      'task',
      'add',
      'Guard Task',
      '--board',
      'Guard Board'
    ]);
    expect(added.code).toBe(0);
    const preTaskSnapshotId = added.json.snapshotId as string;
    expect(preTaskSnapshotId).toBeTruthy();

    // Simulate a saved GUI edit made after the latest CLI write (no snapshot).
    const workspacePath = join(configRoot, 'workspace.json');
    const workspace = JSON.parse(await fs.readFile(workspacePath, 'utf-8'));
    workspace.theme = workspace.theme === 'dark' ? 'light' : 'dark';
    await fs.writeFile(workspacePath, JSON.stringify(workspace, null, 2), 'utf-8');

    const guarded = await runCliCapture(configRoot, ['undo']);
    expect(guarded.code).toBe(4);
    expect(guarded.json.ok).toBe(false);
    expect(guarded.json.error.code).toBe('CONFIRM_REQUIRED');
    expect(guarded.json.error.preview.kind).toBe('undo');
    expect(guarded.json.error.preview.expectedRevision).not.toBe(
      guarded.json.error.preview.currentRevision
    );

    // The guard did not modify the workspace.
    const stillThere = await runCliCapture(configRoot, [
      'task',
      'show',
      'Guard Task',
      '--board',
      'Guard Board'
    ]);
    expect(stillThere.code).toBe(0);

    const confirmed = await runCliCapture(configRoot, ['undo', '--confirm']);
    expect(confirmed.code).toBe(0);
    expect(confirmed.json.ok).toBe(true);
    expect(confirmed.json.data.restoredSnapshotId).toBe(preTaskSnapshotId);
    const removed = await runCliCapture(configRoot, [
      'task',
      'show',
      'Guard Task',
      '--board',
      'Guard Board'
    ]);
    expect(removed.code).toBe(3);
  });

  it('refuses offline fallback when a live runtime descriptor cannot be reached', async () => {
    const configRoot = await makeTempDir('todograph-cli-control-down-');
    const runtimePath = join(configRoot, 'runtime.json');
    await fs.writeFile(
      runtimePath,
      JSON.stringify({
        pid: process.pid,
        pipePath:
          process.platform === 'win32'
            ? '\\\\.\\pipe\\todograph-ctl-nonexistent-test'
            : join(configRoot, 'nonexistent.sock'),
        token: 'live-token',
        configRoot,
        dataDir: configRoot,
        startedAt: new Date().toISOString(),
        appVersion: '1.0.0'
      }),
      'utf-8'
    );

    const result = await runCliCapture(configRoot, ['board', 'create', 'Should Not Write']);
    expect(result.code).toBe(1);
    expect(result.json.ok).toBe(false);
    expect(result.json.error.code).toBe('CONTROL_UNAVAILABLE');
    // No offline write or workspace initialization happened.
    await expect(fs.access(join(configRoot, 'workspace.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    });
  });

  it('exits with code 5 (LOCK_TIMEOUT) when workspace.lock is held by another live owner', async () => {
    const configRoot = await makeTempDir('todograph-cli-lock-');
    const lock = await acquireWorkspaceLock(join(configRoot, 'workspace.lock'), {
      operation: 'external-holder'
    });
    try {
      let stdout = '';
      const code = await runCli(['--json', 'board', 'create', 'Blocked'], {
        stdout: (text) => {
          stdout += text;
        },
        stderr: () => undefined,
        env: { ...process.env, TODOGRAPH_USER_DATA_DIR: configRoot },
        cwd: process.cwd(),
        connectTimeoutMs: 200,
        responseTimeoutMs: 2000,
        lockTimeoutMs: 120
      });
      expect(code).toBe(5);
      const parsed = JSON.parse(stdout);
      expect(parsed.ok).toBe(false);
      expect(parsed.error.code).toBe('LOCK_TIMEOUT');
    } finally {
      await lock.release();
    }
  });
  it('supports offline daily show/history/stats, --board daily check-offs, locked rollover catch-up, and major task archive lifecycle', async () => {
    const configRoot = await makeTempDir('todograph-cli-daily-archive-');

    // 1. Daily board inspection and check-off via --board daily
    const dailyShow = await runCliCapture(configRoot, ['daily', 'show']);
    expect(dailyShow.code).toBe(0);
    expect(dailyShow.json.mode).toBe('offline');
    expect(dailyShow.json.data.majorTasks).toHaveLength(4);
    expect(dailyShow.json.data.progress.total).toBe(9);
    expect(dailyShow.json.data.progress.completed).toBe(0);

    // Deleting built-in daily board returns GUARD_BLOCKED immediately even without --confirm
    const delDailyNoConfirm = await runCliCapture(configRoot, ['board', 'delete', 'daily']);
    expect(delDailyNoConfirm.code).toBe(4);
    expect(delDailyNoConfirm.json.error.code).toBe('GUARD_BLOCKED');

    const toggledDaily = await runCliCapture(configRoot, [
      'sub',
      'toggle',
      '喝水',
      '早上',
      '--board',
      'daily'
    ]);
    expect(toggledDaily.code).toBe(0);
    expect(toggledDaily.json.data.completed).toBe(true);

    // 2. Simulate an older activeDate on disk to test automatic rollover catch-up on CLI read
    const service = new LocalStorageService(configRoot);
    const current = await service.loadWorkspace();
    await service.saveWorkspace({
      ...current.workspace,
      daily: {
        activeDate: '2025-12-01',
        records: []
      }
    });

    // Offline read-only command that needs rollover MUST honor workspace.lock
    const heldLock = await acquireWorkspaceLock(join(configRoot, 'workspace.lock'), {
      operation: 'test-holder',
      timeoutMs: 1000
    });
    try {
      const blockedByLock = await runCliCapture(configRoot, ['daily', 'show'], {
        lockTimeoutMs: 150
      });
      expect(blockedByLock.code).toBe(5);
      expect(blockedByLock.json.error.code).toBe('LOCK_TIMEOUT');
    } finally {
      await heldLock.release();
    }

    const afterRollover = await runCliCapture(configRoot, ['daily', 'show']);
    expect(afterRollover.code).toBe(0);
    expect(afterRollover.json.data.date).not.toBe('2025-12-01');
    expect(afterRollover.json.data.progress.completed).toBe(0);

    const historyList = await runCliCapture(configRoot, ['daily', 'history', '--limit', '7']);
    expect(historyList.code).toBe(0);
    expect(historyList.json.data.totalRecords).toBe(1);
    expect(historyList.json.data.records[0].date).toBe('2025-12-01');
    expect(historyList.json.data.records[0].completed).toBe(1);

    const historyDay = await runCliCapture(configRoot, ['daily', 'history', '2025-12-01']);
    expect(historyDay.code).toBe(0);
    expect(historyDay.json.data.record.date).toBe('2025-12-01');

    const missingDay = await runCliCapture(configRoot, ['daily', 'history', '2025-01-01']);
    expect(missingDay.code).toBe(3);
    expect(missingDay.json.error.code).toBe('SNAPSHOT_NOT_FOUND');

    const dailyStats = await runCliCapture(configRoot, ['daily', 'stats', '--range', 'all']);
    expect(dailyStats.code).toBe(0);
    expect(dailyStats.json.data.stats.recordedDays).toBe(1);
    expect(dailyStats.json.data.stats.taskStats.length).toBeGreaterThanOrEqual(4);

    // 3. Major task archiving on a normal board (100% completion gate, unarchive, timeline, delete --confirm)
    const createdBoard = await runCliCapture(configRoot, ['board', 'create', 'Main Board']);
    expect(createdBoard.code).toBe(0);
    const addedMajor = await runCliCapture(configRoot, [
      'task',
      'add',
      'Milestone A',
      '--board',
      'Main Board'
    ]);
    expect(addedMajor.code).toBe(0);

    // Incomplete task archive is rejected with GUARD_BLOCKED (exit 4)
    const blockedArchive = await runCliCapture(configRoot, [
      'task',
      'archive',
      'Milestone A',
      '--board',
      'Main Board'
    ]);
    expect(blockedArchive.code).toBe(4);
    expect(blockedArchive.json.error.code).toBe('GUARD_BLOCKED');

    // Complete task, dry-run archive, then real archive
    const completed = await runCliCapture(configRoot, [
      'task',
      'toggle',
      'Milestone A',
      '--board',
      'Main Board'
    ]);
    expect(completed.code).toBe(0);

    const dryArchive = await runCliCapture(configRoot, [
      'task',
      'archive',
      'Milestone A',
      '--board',
      'Main Board',
      '--dry-run'
    ]);
    expect(dryArchive.code).toBe(0);
    expect(dryArchive.json.dryRun).toBe(true);

    const archived = await runCliCapture(configRoot, [
      'task',
      'archive',
      'Milestone A',
      '--board',
      'Main Board'
    ]);
    expect(archived.code).toBe(0);
    expect(archived.json.data.archivedTask.title).toBe('Milestone A');

    const timeline = await runCliCapture(configRoot, [
      'task',
      'archived',
      '--board',
      'Main Board'
    ]);
    expect(timeline.code).toBe(0);
    expect(timeline.json.data.timeline.totalCount).toBe(1);

    const allTimeline = await runCliCapture(configRoot, ['task', 'archived', '--all']);
    expect(allTimeline.code).toBe(0);
    expect(allTimeline.json.data.timeline.totalCount).toBe(1);

    // Unarchive then re-archive, then test delete confirmation guard
    const unarchived = await runCliCapture(configRoot, [
      'task',
      'unarchive',
      'Milestone A',
      '--board',
      'Main Board'
    ]);
    expect(unarchived.code).toBe(0);

    const rearchived = await runCliCapture(configRoot, [
      'task',
      'archive',
      'Milestone A',
      '--board',
      'Main Board'
    ]);
    expect(rearchived.code).toBe(0);

    const deleteNoConfirm = await runCliCapture(configRoot, [
      'task',
      'archived-delete',
      'Milestone A',
      '--board',
      'Main Board'
    ]);
    expect(deleteNoConfirm.code).toBe(4);
    expect(deleteNoConfirm.json.error.code).toBe('CONFIRM_REQUIRED');
    expect(deleteNoConfirm.json.error.preview.kind).toBe('archived_major_task');

    const deleteConfirmed = await runCliCapture(configRoot, [
      'task',
      'archived-delete',
      'Milestone A',
      '--board',
      'Main Board',
      '--confirm'
    ]);
    expect(deleteConfirmed.code).toBe(0);

    const timelineEmpty = await runCliCapture(configRoot, [
      'task',
      'archived',
      '--board',
      'Main Board'
    ]);
    expect(timelineEmpty.code).toBe(0);
    expect(timelineEmpty.json.data.timeline.totalCount).toBe(0);
  });
});

describe('TODOGraph CLI (live)', () => {
  it('executes commands through the running control server, enforces guards and keeps overrides isolated', async () => {
    const configRoot = await makeTempDir('todograph-cli-live-');
    const { service, committed } = await startLiveServer(configRoot);

    const status = await runCliCapture(configRoot, ['status']);
    expect(status.code).toBe(0);
    expect(status.json.ok).toBe(true);
    expect(status.json.mode).toBe('live');
    expect(status.json.data.mode).toBe('live');
    expect(status.json.data.dataDir).toBe(resolve(configRoot));
    expect(committed).toHaveLength(0);

    const created = await runCliCapture(configRoot, ['board', 'create', 'Live Board']);
    expect(created.code).toBe(0);
    expect(created.json.mode).toBe('live');
    expect(created.json.ok).toBe(true);
    expect(created.json.snapshotId).toBeTruthy();
    expect(committed).toHaveLength(1);
    expect(committed[0].op).toBe('board.create');
    const boardId = created.json.data.boardId as string;

    const added = await runCliCapture(configRoot, [
      'task',
      'add',
      'Live Task',
      '--board',
      'Live Board'
    ]);
    expect(added.code).toBe(0);
    expect(added.json.mode).toBe('live');
    expect(added.json.snapshotId).toBeTruthy();
    expect(committed).toHaveLength(2);
    const taskId = added.json.data.majorTaskId as string;

    // The live desktop state was updated on disk and the commit hook fired.
    const onDisk = await service.loadWorkspace();
    expect(onDisk.revision).toBe(added.json.revision);
    expect(
      onDisk.workspace.boards.find((board) => board.id === boardId)!.majorTasks[0].id
    ).toBe(taskId);

    // Live delete preview guard prevents mutation and does not fire commit hooks.
    const preview = await runCliCapture(configRoot, [
      'task',
      'delete',
      'Live Task',
      '--board',
      'Live Board'
    ]);
    expect(preview.code).toBe(4);
    expect(preview.json.error.code).toBe('CONFIRM_REQUIRED');
    expect(committed).toHaveLength(2);
    const afterPreview = await service.loadWorkspace();
    expect(
      afterPreview.workspace.boards.find((board) => board.id === boardId)!.majorTasks
    ).toHaveLength(1);

    const confirmed = await runCliCapture(configRoot, [
      'task',
      'delete',
      'Live Task',
      '--board',
      'Live Board',
      '--confirm'
    ]);
    expect(confirmed.code).toBe(0);
    expect(confirmed.json.mode).toBe('live');
    expect(confirmed.json.snapshotId).toBeTruthy();
    expect(committed).toHaveLength(3);

    // --if-rev works live as well.
    const beforeRev = (await runCliCapture(configRoot, ['status'])).json.revision as string;
    const ifRevOk = await runCliCapture(configRoot, [
      'task',
      'add',
      'Live With Rev',
      '--board',
      'Live Board',
      '--if-rev',
      beforeRev
    ]);
    expect(ifRevOk.code).toBe(0);
    const ifRevStale = await runCliCapture(configRoot, [
      'task',
      'add',
      'Live Stale',
      '--board',
      'Live Board',
      '--if-rev',
      beforeRev
    ]);
    expect(ifRevStale.code).toBe(5);
    expect(ifRevStale.json.error.code).toBe('REVISION_CONFLICT');

    // --data-dir override must NOT talk to the live app's different workspace.
    const isolatedDir = await makeTempDir('todograph-cli-isolated-');
    const isolated = await runCliCapture(configRoot, ['status', '--data-dir', isolatedDir]);
    expect(isolated.code).toBe(0);
    expect(isolated.json.mode).toBe('offline');
    expect(isolated.json.data.dataDir).toBe(resolve(isolatedDir));
    const liveAfterIsolated = await service.loadWorkspace();
    expect(
      liveAfterIsolated.workspace.boards.find((board) => board.id === boardId)!.majorTasks.some(
        (task) => task.title === 'Live Stale'
      )
    ).toBe(false);

    // After the server closes, the CLI falls back to offline locked mode.
    for (const server of servers.splice(0)) {
      await server.close();
    }
    const offline = await runCliCapture(configRoot, ['status']);
    expect(offline.code).toBe(0);
    expect(offline.json.mode).toBe('offline');
    expect(offline.json.data.dataDir).toBe(resolve(configRoot));
  });

  it('ignores and cleans stale runtime descriptors with dead PIDs', async () => {
    const configRoot = await makeTempDir('todograph-cli-stale-');
    const runtimePath = join(configRoot, 'runtime.json');
    await fs.writeFile(
      runtimePath,
      JSON.stringify({
        pid: 999999,
        pipePath: '\\\\.\\pipe\\todograph-ctl-does-not-exist',
        token: 'stale',
        configRoot,
        dataDir: configRoot,
        startedAt: new Date().toISOString(),
        appVersion: '1.0.0'
      }),
      'utf-8'
    );

    const status = await runCliCapture(configRoot, ['status']);
    expect(status.code).toBe(0);
    expect(status.json.mode).toBe('offline');
    await expect(fs.access(runtimePath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('notifies live host commit listeners when a read-only CLI command triggers daily rollover and supports live task archiving', async () => {
    const configRoot = await makeTempDir('todograph-cli-live-daily-');
    const { service, committed } = await startLiveServer(configRoot);

    // Check off a daily subtask in live mode
    const toggled = await runCliCapture(configRoot, [
      'sub',
      'toggle',
      '喝水',
      '早上',
      '--board',
      'daily'
    ]);
    expect(toggled.code).toBe(0);
    expect(toggled.json.mode).toBe('live');
    expect(committed).toHaveLength(1);

    // Simulate previous activeDate on disk so the next live read-only command triggers catch-up rollover
    const loaded = await service.loadWorkspace();
    await service.saveWorkspace({
      ...loaded.workspace,
      daily: {
        activeDate: '2025-12-01',
        records: []
      }
    });

    const beforeCount = committed.length;
    const liveShow = await runCliCapture(configRoot, ['daily', 'show']);
    expect(liveShow.code).toBe(0);
    expect(liveShow.json.mode).toBe('live');
    expect(liveShow.json.data.date).not.toBe('2025-12-01');
    expect(liveShow.json.data.progress.completed).toBe(0);

    // Crucial: even though `daily show` is read-only, the live host MUST notify
    // desktop listeners so the renderer & tray stay synced with the rolled-over revision.
    expect(committed).toHaveLength(beforeCount + 1);
    expect(committed[committed.length - 1].op).toBe('daily.rollover');
    expect(committed[committed.length - 1].revision).toBe(liveShow.json.revision);

    // Live major task archive & unarchive lifecycle
    const createdBoard = await runCliCapture(configRoot, ['board', 'create', 'Live Archive Board']);
    expect(createdBoard.code).toBe(0);
    expect(createdBoard.json.mode).toBe('live');

    const added = await runCliCapture(configRoot, [
      'task',
      'add',
      'Ship Release',
      '--board',
      'Live Archive Board'
    ]);
    expect(added.code).toBe(0);

    const done = await runCliCapture(configRoot, [
      'task',
      'toggle',
      'Ship Release',
      '--board',
      'Live Archive Board'
    ]);
    expect(done.code).toBe(0);

    const archived = await runCliCapture(configRoot, [
      'task',
      'archive',
      'Ship Release',
      '--board',
      'Live Archive Board'
    ]);
    expect(archived.code).toBe(0);
    expect(archived.json.mode).toBe('live');
    expect(committed[committed.length - 1].op).toBe('task.archive');

    const unarchived = await runCliCapture(configRoot, [
      'task',
      'unarchive',
      'Ship Release',
      '--board',
      'Live Archive Board'
    ]);
    expect(unarchived.code).toBe(0);
    expect(unarchived.json.mode).toBe('live');
    expect(committed[committed.length - 1].op).toBe('task.unarchive');
  });
});