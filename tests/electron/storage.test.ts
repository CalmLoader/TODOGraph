import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalStorageService } from '../../electron/storage';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), 'todograph-storage-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('LocalStorageService', () => {
  it('initializes starter workspace on first launch and persists updates atomically', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);

    const initial = await service.loadWorkspace();
    expect(initial.recoveredFromCorrupt).toBeUndefined();
    expect(initial.workspace.boards).toHaveLength(2);

    const updated = {
      ...initial.workspace,
      theme: 'light' as const,
      boards: [
        {
          ...initial.workspace.boards[0],
          name: '自定义看板'
        },
        ...initial.workspace.boards.slice(1)
      ]
    };

    await service.saveWorkspace(updated);
    const reloaded = await service.loadWorkspace();
    expect(reloaded.workspace.theme).toBe('light');
    expect(reloaded.workspace.boards[0].name).toBe('自定义看板');

    // No stray .tmp files left behind
    const files = await fs.readdir(dir);
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('recovers from corrupted workspace JSON by saving a timestamped backup', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);

    await fs.writeFile(service.getWorkspaceFilePath(), '{ broken json', 'utf-8');

    const loaded = await service.loadWorkspace();
    expect(loaded.recoveredFromCorrupt).toBe(true);
    expect(loaded.corruptBackupPath).toBeTruthy();
    expect(loaded.workspace.boards).toHaveLength(2);

    const backupContent = await fs.readFile(loaded.corruptBackupPath!, 'utf-8');
    expect(backupContent).toBe('{ broken json');
  });

  it('stores AI settings separately and excludes API keys from workspace backup export', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);

    await service.saveAiSettings({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-super-secret',
      model: 'deepseek-chat'
    });

    const settings = await service.loadAiSettings();
    expect(settings.apiKey).toBe('sk-super-secret');

    const { workspace } = await service.loadWorkspace();
    const exportPath = join(dir, 'backup.json');
    await service.exportBackupToFile(exportPath, workspace);

    const rawBackup = await fs.readFile(exportPath, 'utf-8');
    expect(rawBackup).not.toContain('sk-super-secret');

    const imported = await service.importBackupFromFile(exportPath, 'light');
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.workspace.boards).toEqual(workspace.boards);
    }
  });

  it('rejects invalid backup imports without modifying existing workspace', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);

    const { workspace } = await service.loadWorkspace();
    const badPath = join(dir, 'invalid.json');
    await fs.writeFile(badPath, '{"schemaVersion": 999}', 'utf-8');

    const result = await service.importBackupFromFile(badPath);
    expect(result.ok).toBe(false);

    const after = await service.loadWorkspace();
    expect(after.workspace).toEqual(workspace);
  });

  it('returns deterministic revisions on load/save and rejects stale base revisions without overwriting newer data', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);

    const initial = await service.loadWorkspace();
    expect(initial.revision).toMatch(/^[0-9a-f]{16}$/);

    const changed = { ...initial.workspace, theme: 'light' as const };
    const saved = await service.saveWorkspace(changed, { baseRevision: initial.revision });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.revision).not.toBe(initial.revision);

    const reloaded = await service.loadWorkspace();
    expect(reloaded.revision).toBe(saved.revision);
    expect(reloaded.workspace.theme).toBe('light');

    const staleWorkspace = { ...initial.workspace, theme: 'dark' as const };
    const stale = await service.saveWorkspace(staleWorkspace, {
      baseRevision: initial.revision
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok && stale.conflict === true) {
      expect(stale.latestRevision).toBe(saved.revision);
      expect(stale.latestWorkspace.theme).toBe('light');
    } else {
      throw new Error('Expected a conflict for a stale base revision');
    }

    const after = await service.loadWorkspace();
    expect(after.workspace.theme).toBe('light');
    expect(after.revision).toBe(saved.revision);
  });

  it('serializes concurrent queued saves and lets only the first base revision commit', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);
    const initial = await service.loadWorkspace();

    const [first, second] = await Promise.all([
      service.saveWorkspace(
        { ...initial.workspace, theme: 'light' as const },
        { baseRevision: initial.revision }
      ),
      service.saveWorkspace(
        { ...initial.workspace, theme: 'dark' as const },
        { baseRevision: initial.revision }
      )
    ]);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.conflict).toBe(true);
      if (second.conflict === true) {
        expect(second.latestWorkspace.theme).toBe('light');
        expect(first.ok && second.latestRevision === first.revision).toBe(true);
      }
    }

    const after = await service.loadWorkspace();
    expect(after.workspace.theme).toBe('light');
    expect(after.revision).toBe(first.ok ? first.revision : '');
  });

  it('revision-checks unconditional internal saves only when a baseRevision is supplied', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);
    const initial = await service.loadWorkspace();

    const internal = await service.saveWorkspace({ ...initial.workspace, theme: 'light' });
    expect(internal.ok).toBe(true);
    if (!internal.ok) return;
    expect(internal.revision).not.toBe(initial.revision);

    const compatible = await service.saveWorkspace(
      { ...initial.workspace, theme: 'dark' },
      { baseRevision: internal.revision }
    );
    expect(compatible.ok).toBe(true);
  });

  it('returns the new revision after importing a backup', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);
    const { workspace } = await service.loadWorkspace();
    const exportPath = join(dir, 'backup-import.json');
    await service.exportBackupToFile(exportPath, {
      ...workspace,
      boards: [{ ...workspace.boards[0], name: 'Imported Board' }]
    });

    const imported = await service.importBackupFromFile(exportPath);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.revision).toMatch(/^[0-9a-f]{16}$/);
      const loaded = await service.loadWorkspace();
      expect(loaded.revision).toBe(imported.revision);
      expect(loaded.workspace.boards[0].name).toBe('Imported Board');
    }
  });

  it('performs automatic catch-up daily rollover on load and via rolloverDailyIfNeeded when local date advances', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);

    const day1 = new Date(2026, 11, 23, 18, 0, 0);
    const initial = await service.loadWorkspace(day1);
    expect(initial.workspace.daily?.activeDate).toBe('2026-12-23');

    // Check off two daily subtasks on Day 1
    const updatedBoards = initial.workspace.boards.map((board) =>
      board.kind === 'daily'
        ? {
            ...board,
            majorTasks: board.majorTasks.map((mt, idx) =>
              idx === 0
                ? {
                    ...mt,
                    subtasks: mt.subtasks.map((st) => ({ ...st, completed: true }))
                  }
                : mt
            )
          }
        : board
    );
    await service.saveWorkspace({ ...initial.workspace, boards: updatedBoards });

    // Reopen on Day 3 (skipping Day 2) -> catch-up rollover archives Day 1 only
    const day3 = new Date(2026, 11, 25, 9, 0, 0);
    const loadedDay3 = await service.loadWorkspace(day3);
    expect(loadedDay3.workspace.daily?.activeDate).toBe('2026-12-25');
    expect(loadedDay3.workspace.daily?.records).toHaveLength(1);
    expect(loadedDay3.workspace.daily?.records[0].date).toBe('2026-12-23');
    expect(loadedDay3.workspace.daily?.records[0].completed).toBe(1);

    const dailyOnDay3 = loadedDay3.workspace.boards.find((b) => b.kind === 'daily')!;
    expect(dailyOnDay3.majorTasks[0].subtasks[0].completed).toBe(false);

    // Same-day rolloverDailyIfNeeded is a no-op
    const sameDayCheck = await service.rolloverDailyIfNeeded(new Date(2026, 11, 25, 22, 0, 0));
    expect(sameDayCheck.rolledOver).toBe(false);

    // Next midnight triggers rolloverDailyIfNeeded and persists to disk
    const day4Check = await service.rolloverDailyIfNeeded(new Date(2026, 11, 26, 0, 0, 5));
    expect(day4Check.rolledOver).toBe(true);
    expect(day4Check.workspace.daily?.activeDate).toBe('2026-12-26');
    expect(day4Check.workspace.daily?.records).toHaveLength(2);
    expect(day4Check.workspace.daily?.records[1].date).toBe('2026-12-25');
  });

  it('rolls over older daily state on backup import, upgrades legacy files deterministically, and respects persistMutations: false', async () => {
    const dir = await makeTempDir();
    const service = new LocalStorageService(dir);

    // 1. Legacy workspace without daily field uses injected clock and persists upgraded payload
    const legacy = {
      schemaVersion: 1,
      activeBoardId: 'legacy-1',
      theme: 'dark',
      boards: [
        {
          id: 'legacy-1',
          name: 'Legacy Board',
          createdAt: '2025-10-01T00:00:00.000Z',
          updatedAt: '2025-10-01T00:00:00.000Z',
          majorTasks: []
        }
      ]
    };
    await fs.writeFile(service.getWorkspaceFilePath(), JSON.stringify(legacy), 'utf-8');
    const dayA = new Date(2026, 11, 20, 10, 0, 0);
    expect(await service.needsPersistenceOnLoad(dayA)).toBe(true);

    const loadedLegacy = await service.loadWorkspace(dayA);
    expect(loadedLegacy.workspace.daily?.activeDate).toBe('2026-12-20');
    // Persisted immediately, so next read on same day needs no persistence and baseRevision matches
    expect(await service.needsPersistenceOnLoad(dayA)).toBe(false);
    const saved = await service.saveWorkspace(
      { ...loadedLegacy.workspace, theme: 'light' },
      { baseRevision: loadedLegacy.revision }
    );
    expect(saved.ok).toBe(true);

    // 2. persistMutations: false computes rollover in memory without mutating disk
    const dayB = new Date(2026, 11, 21, 9, 0, 0);
    expect(await service.needsPersistenceOnLoad(dayB)).toBe(true);
    const dryLoad = await service.loadWorkspace(dayB, { persistMutations: false });
    expect(dryLoad.rolledOver).toBe(true);
    expect(dryLoad.workspace.daily?.activeDate).toBe('2026-12-21');
    const rawOnDisk = JSON.parse(await fs.readFile(service.getWorkspaceFilePath(), 'utf-8'));
    expect(rawOnDisk.daily.activeDate).toBe('2026-12-20');

    // 3. Importing an old-date backup automatically rolls over to the import date
    const exportPath = join(dir, 'old-date-backup.json');
    const oldDailyBoards = loadedLegacy.workspace.boards.map((board) =>
      board.kind === 'daily'
        ? {
            ...board,
            majorTasks: board.majorTasks.map((mt, idx) =>
              idx === 0
                ? { ...mt, subtasks: mt.subtasks.map((st) => ({ ...st, completed: true })) }
                : mt
            )
          }
        : board
    );
    await service.exportBackupToFile(exportPath, {
      ...loadedLegacy.workspace,
      boards: oldDailyBoards,
      daily: { activeDate: '2026-12-18', records: [] }
    });

    const importDay = new Date(2026, 11, 25, 14, 0, 0);
    const imported = await service.importBackupFromFile(exportPath, 'dark', importDay);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.workspace.daily?.activeDate).toBe('2026-12-25');
      expect(imported.workspace.daily?.records).toHaveLength(1);
      expect(imported.workspace.daily?.records[0].date).toBe('2026-12-18');
      expect(imported.workspace.daily?.records[0].completed).toBe(1);
      const dailyAfter = imported.workspace.boards.find((b) => b.kind === 'daily')!;
      expect(dailyAfter.majorTasks[0].subtasks[0].completed).toBe(false);
    }
  });
});
