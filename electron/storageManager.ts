import { promises as fs } from 'fs';
import { join, resolve } from 'path';
import {
  clampBackupIntervalMinutes,
  clampMaxBackups,
  DEFAULT_BACKUP_INTERVAL_MINUTES,
  DEFAULT_MAX_BACKUPS,
  type BackupSettings,
  type RunBackupNowResult,
  type StorageConfig,
  type UpdateStorageConfigRequest,
  type UpdateStorageConfigResult
} from '../src/domain/types';
import { validateWorkspaceData } from '../src/domain/validation';
import { atomicWriteJson, LocalStorageService } from './storage';
import { withWorkspaceLock, WorkspaceLockTimeoutError } from './workspaceLock';

interface PersistedAppConfig {
  schemaVersion: 1;
  /** Empty string means default configRoot */
  dataDir: string;
  backup: BackupSettings;
}

const AUTO_BACKUP_PREFIX = 'todograph-auto-';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function defaultBackupSettings(): BackupSettings {
  return {
    enabled: false,
    intervalMinutes: DEFAULT_BACKUP_INTERVAL_MINUTES,
    backupDir: '',
    maxBackups: DEFAULT_MAX_BACKUPS,
    lastBackupAt: null,
    lastBackupPath: null
  };
}

function normalizeBackupSettings(raw: unknown): BackupSettings {
  if (!isRecord(raw)) return defaultBackupSettings();
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : false,
    intervalMinutes:
      typeof raw.intervalMinutes === 'number'
        ? clampBackupIntervalMinutes(raw.intervalMinutes)
        : DEFAULT_BACKUP_INTERVAL_MINUTES,
    backupDir: typeof raw.backupDir === 'string' ? raw.backupDir.trim() : '',
    maxBackups:
      typeof raw.maxBackups === 'number'
        ? clampMaxBackups(raw.maxBackups)
        : DEFAULT_MAX_BACKUPS,
    lastBackupAt: typeof raw.lastBackupAt === 'string' && raw.lastBackupAt ? raw.lastBackupAt : null,
    lastBackupPath:
      typeof raw.lastBackupPath === 'string' && raw.lastBackupPath ? raw.lastBackupPath : null
  };
}

function formatBackupTimestamp(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}-${hh}${mi}${ss}`;
}

async function ensureDirectoryWritable(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
  const probePath = join(
    dirPath,
    `.todograph-write-test-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`
  );
  await fs.writeFile(probePath, 'ok', 'utf-8');
  await fs.unlink(probePath);
}

function normalizePathForCompare(p: string): string {
  const resolved = resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export class StorageManager {
  private readonly configFilePath: string;
  private appConfig: PersistedAppConfig;
  private activeService: LocalStorageService;

  constructor(private readonly configRoot: string) {
    this.configFilePath = join(configRoot, 'app-config.json');
    this.appConfig = {
      schemaVersion: 1,
      dataDir: '',
      backup: defaultBackupSettings()
    };
    this.activeService = new LocalStorageService(configRoot);
  }

  async init(): Promise<void> {
    try {
      const raw = await fs.readFile(this.configFilePath, 'utf-8');
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed)) {
        const customDir = typeof parsed.dataDir === 'string' ? parsed.dataDir.trim() : '';
        this.appConfig = {
          schemaVersion: 1,
          dataDir: customDir,
          backup: normalizeBackupSettings(parsed.backup)
        };
      }
    } catch {
      // Missing or unreadable app-config.json -> use defaults
    }

    const activeDir = this.getActiveDataDir();
    this.activeService = new LocalStorageService(activeDir);
  }

  getActiveDataDir(): string {
    return this.appConfig.dataDir ? resolve(this.appConfig.dataDir) : resolve(this.configRoot);
  }

  getResolvedBackupDir(): string {
    return this.appConfig.backup.backupDir
      ? resolve(this.appConfig.backup.backupDir)
      : join(this.getActiveDataDir(), 'backups');
  }

  getService(): LocalStorageService {
    return this.activeService;
  }

  getConfig(): StorageConfig {
    return {
      dataDir: this.getActiveDataDir(),
      defaultDataDir: resolve(this.configRoot),
      resolvedBackupDir: this.getResolvedBackupDir(),
      backup: { ...this.appConfig.backup }
    };
  }

  isBackupDue(now: Date = new Date()): boolean {
    if (!this.appConfig.backup.enabled) return false;
    if (!this.appConfig.backup.lastBackupAt) return true;
    const lastTime = Date.parse(this.appConfig.backup.lastBackupAt);
    if (Number.isNaN(lastTime)) return true;
    const elapsedMs = now.getTime() - lastTime;
    return elapsedMs >= this.appConfig.backup.intervalMinutes * 60_000;
  }

  async updateConfig(
    request: UpdateStorageConfigRequest,
    options: {
      onRuntimeDataDirChanged?: () => void | Promise<void>;
      /**
       * When false, the caller already holds the target workspace lock (for
       * example the desktop session lock during a data-directory switch).
       * Defaults to true so standalone callers remain protected.
       */
      lockTarget?: boolean;
    } = {}
  ): Promise<UpdateStorageConfigResult> {
    const rawDir = request.dataDir.trim();
    const targetDataDir = rawDir ? resolve(rawDir) : resolve(this.configRoot);
    const rawBackupDir = request.backup.backupDir.trim();
    const targetBackupDir = rawBackupDir ? resolve(rawBackupDir) : '';

    try {
      await ensureDirectoryWritable(targetDataDir);
    } catch (error) {
      return {
        ok: false,
        error: `数据存储路径不可写或无效：${error instanceof Error ? error.message : String(error)}`
      };
    }

    if (targetBackupDir) {
      try {
        await ensureDirectoryWritable(targetBackupDir);
      } catch (error) {
        return {
          ok: false,
          error: `定时备份路径不可写或无效：${error instanceof Error ? error.message : String(error)}`
        };
      }
    }

    const currentDataDir = this.getActiveDataDir();
    const pathChanged =
      normalizePathForCompare(targetDataDir) !== normalizePathForCompare(currentDataDir);

    const applyUpdate = async (): Promise<UpdateStorageConfigResult> => {
      let migrated: 'unchanged' | 'migrated' | 'loaded_existing' = 'unchanged';
      let loadedWorkspace;
      let loadedRevision: string | undefined;
      let loadedAiSettings;
      let nextService: LocalStorageService | null = null;

      if (pathChanged) {
        const targetService = new LocalStorageService(targetDataDir);
        let hasValidTargetWorkspace = false;

        try {
          const targetRaw = await fs.readFile(targetService.getWorkspaceFilePath(), 'utf-8');
          const validated = validateWorkspaceData(JSON.parse(targetRaw));
          if (validated.ok) {
            hasValidTargetWorkspace = true;
          }
        } catch {
          // Target does not yet have a valid workspace.json
        }

        const currentAi = await this.activeService.loadAiSettings();

        if (hasValidTargetWorkspace) {
          migrated = 'loaded_existing';
          const targetLoaded = await targetService.loadWorkspace();
          loadedWorkspace = targetLoaded.workspace;
          loadedRevision = targetLoaded.revision;
          const targetAi = await targetService.loadAiSettings();
          if (!targetAi.baseUrl && !targetAi.model && (currentAi.baseUrl || currentAi.model)) {
            await targetService.saveAiSettings(currentAi);
            loadedAiSettings = currentAi;
          } else {
            loadedAiSettings = targetAi;
          }
        } else {
          const currentLoaded = await this.activeService.loadWorkspace();
          const saved = await targetService.saveWorkspace(currentLoaded.workspace);
          migrated = 'migrated';
          loadedWorkspace = currentLoaded.workspace;
          loadedRevision = saved.ok ? saved.revision : currentLoaded.revision;
          if (currentAi.baseUrl || currentAi.apiKey || currentAi.model) {
            await targetService.saveAiSettings(currentAi);
          }
          loadedAiSettings = currentAi;
        }

        nextService = targetService;
      }

      const isDefaultDir =
        normalizePathForCompare(targetDataDir) === normalizePathForCompare(this.configRoot);

      const nextAppConfig: PersistedAppConfig = {
        schemaVersion: 1,
        dataDir: isDefaultDir ? '' : targetDataDir,
        backup: {
          ...this.appConfig.backup,
          enabled: Boolean(request.backup.enabled),
          intervalMinutes: clampBackupIntervalMinutes(request.backup.intervalMinutes),
          backupDir: targetBackupDir,
          maxBackups: clampMaxBackups(request.backup.maxBackups)
        }
      };

      // Persist the config before adopting the new service/config in memory so
      // a failed write leaves the running session consistent with disk.
      await atomicWriteJson(this.configFilePath, nextAppConfig);
      this.appConfig = nextAppConfig;
      if (nextService) {
        this.activeService = nextService;
      }

      if (pathChanged && options.onRuntimeDataDirChanged) {
        try {
          await options.onRuntimeDataDirChanged();
        } catch (error) {
          console.error('Failed to update control runtime descriptor:', error);
        }
      }

      return {
        ok: true,
        config: this.getConfig(),
        migrated,
        workspace: loadedWorkspace,
        revision: loadedRevision,
        aiSettings: loadedAiSettings
      };
    };

    if (!pathChanged || options.lockTarget === false) {
      return applyUpdate();
    }

    try {
      return await withWorkspaceLock(
        join(targetDataDir, 'workspace.lock'),
        { operation: 'desktop-storage-switch' },
        applyUpdate
      );
    } catch (error) {
      if (error instanceof WorkspaceLockTimeoutError) {
        return {
          ok: false,
          error: '目标数据目录正在被其他进程（如 CLI）写入，请稍后重试。'
        };
      }
      throw error;
    }
  }

  async runAutoBackup(now: Date = new Date()): Promise<RunBackupNowResult> {
    try {
      const backupDir = this.getResolvedBackupDir();
      await fs.mkdir(backupDir, { recursive: true });

      const { workspace } = await this.activeService.loadWorkspace();
      const stamp = formatBackupTimestamp(now);
      let filePath = join(backupDir, `${AUTO_BACKUP_PREFIX}${stamp}.json`);

      try {
        await fs.access(filePath);
        const ms = String(now.getMilliseconds()).padStart(3, '0');
        filePath = join(backupDir, `${AUTO_BACKUP_PREFIX}${stamp}-${ms}.json`);
      } catch {
        // File does not exist yet
      }

      await this.activeService.exportBackupToFile(filePath, workspace);
      await this.pruneOldBackups(backupDir, this.appConfig.backup.maxBackups);

      const backedUpAt = now.toISOString();
      this.appConfig = {
        ...this.appConfig,
        backup: {
          ...this.appConfig.backup,
          lastBackupAt: backedUpAt,
          lastBackupPath: filePath
        }
      };
      await atomicWriteJson(this.configFilePath, this.appConfig);

      return {
        ok: true,
        filePath,
        backedUpAt,
        config: this.getConfig()
      };
    } catch (error) {
      return {
        ok: false,
        error: `自动备份失败：${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  private async pruneOldBackups(backupDir: string, maxBackups: number): Promise<void> {
    try {
      const entries = await fs.readdir(backupDir);
      const autoFiles = entries
        .filter((name) => name.startsWith(AUTO_BACKUP_PREFIX) && name.endsWith('.json'))
        .sort((a, b) => b.localeCompare(a));

      if (autoFiles.length <= maxBackups) return;
      const toDelete = autoFiles.slice(maxBackups);
      await Promise.all(
        toDelete.map((name) => fs.unlink(join(backupDir, name)).catch(() => undefined))
      );
    } catch {
      // Best-effort cleanup
    }
  }
}
