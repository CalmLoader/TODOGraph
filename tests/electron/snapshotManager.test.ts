import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  captureSnapshot,
  DEFAULT_SNAPSHOT_RETENTION,
  getSnapshotsDir,
  listSnapshots,
  loadSnapshot,
  planUndoSnapshot,
  restoreSnapshot
} from '../../electron/snapshotManager';
import { computeWorkspaceRevision } from '../../src/domain/revision';
import type { WorkspaceData } from '../../src/domain/types';
import { createStarterWorkspace } from '../../src/domain/validation';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), 'todograph-snapshot-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

function workspaceNamed(name: string): WorkspaceData {
  const base = createStarterWorkspace('2026-01-01T00:00:00.000Z');
  return { ...base, boards: [{ ...base.boards[0], name }] };
}

describe('snapshotManager', () => {
  it('captures validated snapshots with the documented naming and record shape', async () => {
    const dir = await makeTempDir();
    const workspace = workspaceNamed('Snapshot Source');
    const reveal = new Date('2026-05-06T07:08:09.123Z');

    const meta = await captureSnapshot({
      dataDir: dir,
      workspace,
      baseRevision: computeWorkspaceRevision(workspace),
      op: 'task.add',
      summary: 'add task Demo',
      now: reveal
    });

    expect(meta.id).toMatch(/^snap-\d{8}-\d{6}-\d{3}-[0-9a-f]{4}$/);
    expect(meta.fileName).toBe(`${meta.id}.json`);
    expect(meta.op).toBe('task.add');
    expect(meta.summary).toBe('add task Demo');
    expect(meta.createdAt).toBe(reveal.toISOString());

    const files = await fs.readdir(getSnapshotsDir(dir));
    expect(files).toContain(`${meta.id}.json`);
    const record = JSON.parse(
      await fs.readFile(join(getSnapshotsDir(dir), `${meta.id}.json`), 'utf-8')
    );
    expect(record).toMatchObject({
      id: meta.id,
      createdAt: reveal.toISOString(),
      op: 'task.add',
      summary: 'add task Demo',
      baseRevision: computeWorkspaceRevision(workspace)
    });
    expect(record.workspace.boards[0].name).toBe('Snapshot Source');
    expect(DEFAULT_SNAPSHOT_RETENTION).toBe(30);

    const listed = await listSnapshots(dir);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toEqual(meta);
    expect('workspace' in listed[0]).toBe(false);

    const loaded = await loadSnapshot(dir, meta.id);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.record.workspace.boards[0].name).toBe('Snapshot Source');
      expect(loaded.meta.id).toBe(meta.id);
    }
    const loadedByFile = await loadSnapshot(dir, `${meta.id}.json`);
    expect(loadedByFile.ok).toBe(true);
  });

  it('prunes snapshots beyond the retention limit and lists newest first', async () => {
    const dir = await makeTempDir();
    const workspace = workspaceNamed('Retention');
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const meta = await captureSnapshot({
        dataDir: dir,
        workspace,
        baseRevision: `rev-${i}`,
        op: `op-${i}`,
        now: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
        retention: 3
      });
      ids.push(meta.id);
    }

    const listed = await listSnapshots(dir);
    expect(listed).toHaveLength(3);
    expect(listed.map((item) => item.id)).toEqual([ids[4], ids[3], ids[2]]);
    expect(listed.map((item) => item.createdAt)).toEqual(
      [...listed.map((item) => item.createdAt)].sort((a, b) => b.localeCompare(a))
    );
    const files = await fs.readdir(getSnapshotsDir(dir));
    expect(files).toHaveLength(3);
    expect(files).not.toContain(`${ids[0]}.json`);
    expect(files).not.toContain(`${ids[1]}.json`);
  });

  it('reports missing, invalid and unsafe snapshot references', async () => {
    const dir = await makeTempDir();
    const workspace = workspaceNamed('Validation');

    const missing = await loadSnapshot(dir, 'snap-20000101-000000-000-ffff');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('SNAPSHOT_NOT_FOUND');

    const traversal = await loadSnapshot(dir, '../workspace');
    expect(traversal.ok).toBe(false);
    if (!traversal.ok) expect(traversal.code).toBe('INVALID_ARGUMENT');

    const invalidPath = join(getSnapshotsDir(dir), 'snap-20260101-000000-000-abcd.json');
    await fs.mkdir(getSnapshotsDir(dir), { recursive: true });
    await fs.writeFile(
      invalidPath,
      JSON.stringify({
        id: 'snap-20260101-000000-000-abcd',
        createdAt: new Date().toISOString(),
        op: 'broken',
        summary: '',
        baseRevision: 'x',
        workspace: { ...workspace, schemaVersion: 99 }
      }),
      'utf-8'
    );
    const invalid = await loadSnapshot(dir, 'snap-20260101-000000-000-abcd');
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.code).toBe('SNAPSHOT_INVALID');

    const malformedPath = join(getSnapshotsDir(dir), 'snap-20260101-000000-000-beef.json');
    await fs.writeFile(malformedPath, '{ nope', 'utf-8');
    // Invalid files are skipped by listing rather than breaking it.
    const listed = await listSnapshots(dir);
    expect(listed.some((item) => item.id === 'snap-20260101-000000-000-abcd')).toBe(true);
  });

  it('undo restores the newest differing non-undo snapshot and records a safety snapshot of the current state', async () => {
    const dir = await makeTempDir();
    const wsA = workspaceNamed('State A');
    const wsB = workspaceNamed('State B');
    const wsC = workspaceNamed('State C');
    const wsARevision = computeWorkspaceRevision(wsA);
    const wsBRevision = computeWorkspaceRevision(wsB);
    const wsCRevision = computeWorkspaceRevision(wsC);

    const snapA = await captureSnapshot({
      dataDir: dir,
      workspace: wsA,
      baseRevision: 'rev-a',
      op: 'task.add',
      now: new Date(Date.UTC(2026, 0, 2, 0, 0, 1))
    });
    const snapB = await captureSnapshot({
      dataDir: dir,
      workspace: wsB,
      baseRevision: 'rev-b',
      op: 'task.add',
      now: new Date(Date.UTC(2026, 0, 2, 0, 0, 2))
    });

    const firstUndo = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: wsC,
      currentRevision: wsCRevision,
      now: new Date(Date.UTC(2026, 0, 2, 0, 0, 3))
    });
    expect(firstUndo.ok).toBe(true);
    if (!firstUndo.ok) return;
    expect(firstUndo.data.restoredSnapshotId).toBe(snapB.id);
    expect(firstUndo.data.restoredSnapshot.id).toBe(snapB.id);
    expect(firstUndo.data.workspace.boards[0].name).toBe('State B');
    expect(firstUndo.data.revision).toBe(wsBRevision);
    expect(firstUndo.data.changed).toBe(true);
    expect(firstUndo.data.safetySnapshotId).toBeTruthy();

    const onDisk = JSON.parse(await fs.readFile(join(dir, 'workspace.json'), 'utf-8'));
    expect(onDisk.boards[0].name).toBe('State B');

    const afterFirst = await listSnapshots(dir);
    expect(afterFirst[0].id).toBe(firstUndo.data.safetySnapshotId);
    expect(afterFirst[0].op).toBe('undo');
    expect(afterFirst[1].id).toBe(snapB.id);
    expect(afterFirst[2].id).toBe(snapA.id);
    const safety = await loadSnapshot(dir, firstUndo.data.safetySnapshotId!);
    expect(safety.ok).toBe(true);
    if (safety.ok) expect(safety.record.workspace.boards[0].name).toBe('State C');

    // A second undo skips the safety snapshot (op undo) and the snapshot that
    // already equals the current state (B), walking back to A.
    const secondUndo = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: firstUndo.data.workspace,
      currentRevision: firstUndo.data.revision,
      now: new Date(Date.UTC(2026, 0, 2, 0, 0, 4))
    });
    expect(secondUndo.ok).toBe(true);
    if (!secondUndo.ok) return;
    expect(secondUndo.data.restoredSnapshotId).toBe(snapA.id);
    expect(secondUndo.data.workspace.boards[0].name).toBe('State A');
    expect(secondUndo.data.revision).toBe(wsARevision);
    const onDiskAgain = JSON.parse(await fs.readFile(join(dir, 'workspace.json'), 'utf-8'));
    expect(onDiskAgain.boards[0].name).toBe('State A');
  });

  it('explicit snapshot restore validates the target and captures a restore safety snapshot', async () => {
    const dir = await makeTempDir();
    const wsA = workspaceNamed('Restore Target A');
    const wsB = workspaceNamed('Restore Current B');

    const snapA = await captureSnapshot({
      dataDir: dir,
      workspace: wsA,
      baseRevision: 'rev-a',
      op: 'task.add',
      now: new Date(Date.UTC(2026, 1, 1, 0, 0, 1))
    });

    const restored = await restoreSnapshot({
      dataDir: dir,
      mode: 'restore',
      snapshotId: snapA.id,
      currentWorkspace: wsB,
      currentRevision: computeWorkspaceRevision(wsB),
      now: new Date(Date.UTC(2026, 1, 1, 0, 0, 2))
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.data.restoredSnapshotId).toBe(snapA.id);
    expect(restored.data.workspace.boards[0].name).toBe('Restore Target A');
    expect(restored.data.safetySnapshotId).toBeTruthy();
    const safety = await loadSnapshot(dir, restored.data.safetySnapshotId!);
    expect(safety.ok).toBe(true);
    if (safety.ok) {
      expect(safety.record.op).toBe('restore');
      expect(safety.record.workspace.boards[0].name).toBe('Restore Current B');
    }

    const sameState = await restoreSnapshot({
      dataDir: dir,
      mode: 'restore',
      snapshotId: snapA.id,
      currentWorkspace: wsA,
      currentRevision: computeWorkspaceRevision(wsA),
      now: new Date(Date.UTC(2026, 1, 1, 0, 0, 3))
    });
    expect(sameState.ok).toBe(true);
    if (sameState.ok) {
      expect(sameState.data.changed).toBe(false);
      expect(sameState.data.safetySnapshotId).toBeNull();
    }

    const missingId = await restoreSnapshot({
      dataDir: dir,
      mode: 'restore',
      currentWorkspace: wsB,
      currentRevision: computeWorkspaceRevision(wsB)
    });
    expect(missingId.ok).toBe(false);
    if (!missingId.ok) expect(missingId.code).toBe('INVALID_ARGUMENT');
  });

  it('reports SNAPSHOT_NOT_FOUND when there is nothing to undo', async () => {
    const dir = await makeTempDir();
    const ws = workspaceNamed('Nothing To Undo');
    const result = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: ws,
      currentRevision: computeWorkspaceRevision(ws)
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('SNAPSHOT_NOT_FOUND');
  });

  it('walks monotonically backward across 3+ consecutive undos without oscillating, and resets after a new write', async () => {
    const dir = await makeTempDir();
    const ws0 = workspaceNamed('State 0');
    const ws1 = workspaceNamed('State 1');
    const ws2 = workspaceNamed('State 2');
    const ws3 = workspaceNamed('State 3');
    const ws4 = workspaceNamed('State 4');

    const snap0 = await captureSnapshot({
      dataDir: dir,
      workspace: ws0,
      baseRevision: computeWorkspaceRevision(ws0),
      op: 'task.add',
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 1))
    });
    const snap1 = await captureSnapshot({
      dataDir: dir,
      workspace: ws1,
      baseRevision: computeWorkspaceRevision(ws1),
      op: 'task.add',
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 2))
    });
    const snap2 = await captureSnapshot({
      dataDir: dir,
      workspace: ws2,
      baseRevision: computeWorkspaceRevision(ws2),
      op: 'task.add',
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 3))
    });

    // Undo #1: S3 -> S2
    const u1 = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: ws3,
      currentRevision: computeWorkspaceRevision(ws3),
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 4))
    });
    expect(u1.ok).toBe(true);
    if (!u1.ok) return;
    expect(u1.data.restoredSnapshotId).toBe(snap2.id);
    expect(u1.data.workspace.boards[0].name).toBe('State 2');

    // Undo #2: S2 -> S1
    const u2 = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: u1.data.workspace,
      currentRevision: u1.data.revision,
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 5))
    });
    expect(u2.ok).toBe(true);
    if (!u2.ok) return;
    expect(u2.data.restoredSnapshotId).toBe(snap1.id);
    expect(u2.data.workspace.boards[0].name).toBe('State 1');

    // Undo #3: S1 -> S0 (must NOT oscillate back to S2!)
    const u3 = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: u2.data.workspace,
      currentRevision: u2.data.revision,
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 6))
    });
    expect(u3.ok).toBe(true);
    if (!u3.ok) return;
    expect(u3.data.restoredSnapshotId).toBe(snap0.id);
    expect(u3.data.workspace.boards[0].name).toBe('State 0');

    // Undo #4: reached the beginning of history -> SNAPSHOT_NOT_FOUND
    const u4 = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: u3.data.workspace,
      currentRevision: u3.data.revision,
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 7))
    });
    expect(u4.ok).toBe(false);
    if (!u4.ok) expect(u4.code).toBe('SNAPSHOT_NOT_FOUND');

    // A new write after undoing to S0 creates a fresh snapshot of S0; undoing now reverts S4 -> S0.
    const snapAfterWrite = await captureSnapshot({
      dataDir: dir,
      workspace: ws0,
      baseRevision: computeWorkspaceRevision(ws0),
      op: 'board.rename',
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 8))
    });
    const u5 = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: ws4,
      currentRevision: computeWorkspaceRevision(ws4),
      now: new Date(Date.UTC(2026, 2, 1, 0, 0, 9))
    });
    expect(u5.ok).toBe(true);
    if (!u5.ok) return;
    expect(u5.data.restoredSnapshotId).toBe(snapAfterWrite.id);
    expect(u5.data.workspace.boards[0].name).toBe('State 0');
  });

  it('prunes corrupt snapshot files once the directory exceeds retention', async () => {
    const dir = await makeTempDir();
    const ws = workspaceNamed('Corrupt Pruning');
    await fs.mkdir(getSnapshotsDir(dir), { recursive: true });
    const corruptPath = join(getSnapshotsDir(dir), 'snap-20260101-000000-000-dead.json');
    await fs.writeFile(corruptPath, '{ corrupt json', 'utf-8');

    for (let i = 0; i < 3; i++) {
      await captureSnapshot({
        dataDir: dir,
        workspace: ws,
        baseRevision: `rev-${i}`,
        op: 'task.add',
        now: new Date(Date.UTC(2026, 3, 1, 0, 0, i)),
        retention: 3
      });
    }

    const files = await fs.readdir(getSnapshotsDir(dir));
    expect(files).toHaveLength(3);
    expect(files).not.toContain('snap-20260101-000000-000-dead.json');
  });

  it('tracks post-mutation revisions and keeps undo chains advancing across newer saved changes', async () => {
    const dir = await makeTempDir();
    const ws0 = workspaceNamed('Undo State 0');
    const ws1 = workspaceNamed('Undo State 1');
    const ws2 = workspaceNamed('Undo State 2');
    const ws1Edited = workspaceNamed('Undo State 1 GUI EDIT');
    const rev = computeWorkspaceRevision;

    const snap0 = await captureSnapshot({
      dataDir: dir,
      workspace: ws0,
      baseRevision: rev(ws0),
      resultRevision: rev(ws1),
      op: 'board.rename',
      now: new Date(Date.UTC(2026, 4, 1, 0, 0, 1))
    });
    const snap1 = await captureSnapshot({
      dataDir: dir,
      workspace: ws1,
      baseRevision: rev(ws1),
      resultRevision: rev(ws2),
      op: 'board.rename',
      now: new Date(Date.UTC(2026, 4, 1, 0, 0, 2))
    });
    expect(snap1.resultRevision).toBe(rev(ws2));

    // At the tip of the latest CLI write, undo is safe and targets that write.
    const planAtTip = await planUndoSnapshot(dir, ws2);
    expect(planAtTip.ok).toBe(true);
    if (!planAtTip.ok) return;
    expect(planAtTip.plan.targetSnapshotId).toBe(snap1.id);
    expect(planAtTip.plan.expectedRevision).toBe(rev(ws2));
    expect(planAtTip.plan.canUndoWithoutDiscard).toBe(true);

    const undo1 = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      currentWorkspace: ws2,
      currentRevision: rev(ws2),
      now: new Date(Date.UTC(2026, 4, 1, 0, 0, 3))
    });
    expect(undo1.ok).toBe(true);
    if (!undo1.ok) return;
    expect(undo1.data.restoredSnapshotId).toBe(snap1.id);
    const safety = await loadSnapshot(dir, undo1.data.safetySnapshotId!);
    expect(safety.ok).toBe(true);
    if (safety.ok) {
      expect(safety.record.resultRevision).toBe(rev(ws1));
      expect(safety.record.restoredSnapshotId).toBe(snap1.id);
    }

    // A newer saved GUI edit happened after the undo. Undo must (a) require
    // confirmation because it discards that edit and (b) still walk past the
    // already-undone snapshot to the next older one.
    const planAfterEdit = await planUndoSnapshot(dir, ws1Edited);
    expect(planAfterEdit.ok).toBe(true);
    if (!planAfterEdit.ok) return;
    expect(planAfterEdit.plan.canUndoWithoutDiscard).toBe(false);
    expect(planAfterEdit.plan.expectedRevision).toBe(rev(ws1));
    expect(planAfterEdit.plan.targetSnapshotId).toBe(snap0.id);

    const undo2 = await restoreSnapshot({
      dataDir: dir,
      mode: 'undo',
      snapshotId: planAfterEdit.plan.targetSnapshotId,
      currentWorkspace: ws1Edited,
      currentRevision: rev(ws1Edited),
      now: new Date(Date.UTC(2026, 4, 1, 0, 0, 4))
    });
    expect(undo2.ok).toBe(true);
    if (!undo2.ok) return;
    expect(undo2.data.workspace.boards[0].name).toBe('Undo State 0');
  });
});