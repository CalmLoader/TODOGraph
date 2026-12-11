import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { StorageManager } from '../../electron/storageManager';

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'todograph-sm-'): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix));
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

describe('StorageManager', () => {
  it('migrates workspace and AI settings cleanly when switching to a new data directory and persists across restarts', async () => {
    const configRoot = await makeTempDir('todograph-root-');
    const customDir = await makeTempDir('todograph-custom-');

    const mgr = new StorageManager(configRoot);
    await mgr.init();
    const initial = await mgr.getService().loadWorkspace();
    await mgr.getService().saveWorkspace({
      ...initial.workspace,
      boards: [{ ...initial.workspace.boards[0], name: '迁移前看板' }]
    });
    await mgr.getService().saveAiSettings({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-keep-me',
      model: 'deepseek-chat'
    });

    const updated = await mgr.updateConfig({
      dataDir: customDir,
      backup: {
        enabled: true,
        intervalMinutes: 30,
        backupDir: '',
        maxBackups: 10
      }
    });

    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.migrated).toBe('migrated');
      expect(updated.config.dataDir).toBe(customDir);
      expect(updated.config.backup.enabled).toBe(true);
      expect(updated.config.backup.intervalMinutes).toBe(30);
    }

    // Reload a fresh StorageManager instance from same configRoot -> should remember customDir
    const mgr2 = new StorageManager(configRoot);
    await mgr2.init();
    expect(mgr2.getActiveDataDir()).toBe(customDir);
    const reloaded = await mgr2.getService().loadWorkspace();
    expect(reloaded.workspace.boards[0].name).toBe('迁移前看板');
    const reloadedAi = await mgr2.getService().loadAiSettings();
    expect(reloadedAi.apiKey).toBe('sk-keep-me');
  });

  it('loads existing workspace without overwriting when pointing to a directory that already has valid data', async () => {
    const configRoot = await makeTempDir('todograph-root-');
    const existingDir = await makeTempDir('todograph-existing-');

    const seedMgr = new StorageManager(existingDir);
    await seedMgr.init();
    const seeded = await seedMgr.getService().loadWorkspace();
    await seedMgr.getService().saveWorkspace({
      ...seeded.workspace,
      boards: [{ ...seeded.workspace.boards[0], name: '已有目录看板' }]
    });

    const mgr = new StorageManager(configRoot);
    await mgr.init();
    await mgr.getService().loadWorkspace();

    const switched = await mgr.updateConfig({
      dataDir: existingDir,
      backup: { enabled: false, intervalMinutes: 60, backupDir: '', maxBackups: 20 }
    });

    expect(switched.ok).toBe(true);
    if (switched.ok) {
      expect(switched.migrated).toBe('loaded_existing');
      expect(switched.workspace?.boards[0].name).toBe('已有目录看板');
    }
  });

  it('creates timestamped auto-backups without API keys, checks due interval, and prunes beyond maxBackups', async () => {
    const configRoot = await makeTempDir('todograph-root-');
    const backupDir = await makeTempDir('todograph-backups-');

    const mgr = new StorageManager(configRoot);
    await mgr.init();
    await mgr.getService().loadWorkspace();
    await mgr.getService().saveAiSettings({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-do-not-leak',
      model: 'm'
    });

    await mgr.updateConfig({
      dataDir: configRoot,
      backup: {
        enabled: true,
        intervalMinutes: 15,
        backupDir,
        maxBackups: 3
      }
    });

    expect(mgr.isBackupDue(new Date('2026-12-11T10:00:00.000Z'))).toBe(true);

    // Run 4 backups spaced 1 second apart -> oldest should be pruned to keep maxBackups=3
    const times = [
      new Date('2026-12-11T10:00:01.000Z'),
      new Date('2026-12-11T10:00:02.000Z'),
      new Date('2026-12-11T10:00:03.000Z'),
      new Date('2026-12-11T10:00:04.000Z')
    ];

    let lastFile = '';
    for (const t of times) {
      const res = await mgr.runAutoBackup(t);
      expect(res.ok).toBe(true);
      if (res.ok) lastFile = res.filePath;
    }

    const files = (await fs.readdir(backupDir)).filter((f) => f.endsWith('.json'));
    expect(files).toHaveLength(3);

    const content = await fs.readFile(lastFile, 'utf-8');
    expect(content).not.toContain('sk-do-not-leak');

    // Not due 5 minutes later, due 16 minutes later
    expect(mgr.isBackupDue(new Date('2026-12-11T10:05:04.000Z'))).toBe(false);
    expect(mgr.isBackupDue(new Date('2026-12-11T10:16:04.000Z'))).toBe(true);
  });
});
