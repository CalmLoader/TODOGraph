import { promises as fs } from 'fs';
import { dirname, join } from 'path';
import type {
  AiSettings,
  ThemeMode,
  WorkspaceData,
  WorkspaceLoadResult,
  WorkspaceSaveResult
} from '../src/domain/types';
import { formatLocalDateKey, rolloverDailyBoardIfNeeded } from '../src/domain/daily';
import { computeWorkspaceRevision } from '../src/domain/revision';
import {
  createStarterWorkspace,
  createWorkspaceBackup,
  validateAiSettings,
  validateAndConvertBackup,
  validateWorkspaceData
} from '../src/domain/validation';

export async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  const serialized = JSON.stringify(data, null, 2);

  try {
    await fs.writeFile(tempPath, serialized, 'utf-8');
    await fs.rename(tempPath, filePath);
  } catch (error) {
    try {
      await fs.unlink(tempPath);
    } catch {
      // Ignore temp cleanup failure
    }
    throw error;
  }
}

export interface SaveWorkspaceOptions {
  /**
   * Revision the writer edited against. When supplied and different from the
   * revision currently on disk, the save is rejected as a conflict instead of
   * overwriting newer data. Omit for trusted internal/unconditional writes.
   */
  baseRevision?: string;
}

export interface LoadWorkspaceOptions {
  /**
   * Whether load-time upgrades (starter creation, corrupt recovery, legacy daily
   * injection, and catch-up daily rollover) may be persisted to disk.
   * Defaults to `true`. Set `false` for lock-free read-only probes.
   */
  persistMutations?: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isRawLegacyWorkspaceMissingDaily(raw: unknown): boolean {
  if (!isPlainRecord(raw)) return false;
  if (!isPlainRecord(raw.daily) || typeof raw.daily.activeDate !== 'string') {
    return true;
  }
  if (!Array.isArray(raw.boards)) return false;
  return !raw.boards.some((b) => isPlainRecord(b) && b.kind === 'daily');
}

export class LocalStorageService {
  private readonly workspacePath: string;
  private readonly settingsPath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dataDir: string) {
    this.workspacePath = join(dataDir, 'workspace.json');
    this.settingsPath = join(dataDir, 'settings.json');
  }

  getWorkspaceFilePath(): string {
    return this.workspacePath;
  }

  getSettingsFilePath(): string {
    return this.settingsPath;
  }

  /**
   * Runs a task exclusively on the per-service write queue. All load/save and
   * read-modify-write operations of the desktop host share this queue.
   */
  runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async loadWorkspace(
    now: Date = new Date(),
    options: LoadWorkspaceOptions = {}
  ): Promise<WorkspaceLoadResult> {
    return this.runExclusive(() => this.loadWorkspaceExclusive(now, options));
  }

  /**
   * Pure read-only probe used by offline read-only CLI commands to check
   * whether loading `workspace.json` at `now` would need to write to disk
   * (initial starter file, corrupt recovery, legacy schema upgrade, or
   * local-midnight daily rollover). Never mutates disk state.
   */
  async needsPersistenceOnLoad(now: Date = new Date()): Promise<boolean> {
    let rawText: string;
    try {
      rawText = await fs.readFile(this.workspacePath, 'utf-8');
    } catch {
      return true;
    }

    try {
      const parsed: unknown = JSON.parse(rawText);
      if (isRawLegacyWorkspaceMissingDaily(parsed)) {
        return true;
      }
      const fallbackDateKey = formatLocalDateKey(now);
      const validated = validateWorkspaceData(parsed, { fallbackDateKey });
      if (!validated.ok) return true;
      const rollover = rolloverDailyBoardIfNeeded(validated.data, now);
      return rollover.rolledOver;
    } catch {
      return true;
    }
  }

  /**
   * Checks whether the built-in Daily Board needs local-midnight rollover,
   * persisting the rolled-over workspace if a new day has begun.
   */
  async rolloverDailyIfNeeded(
    now: Date = new Date()
  ): Promise<{ rolledOver: boolean; workspace: WorkspaceData; revision: string }> {
    return this.runExclusive(async () => {
      const loaded = await this.loadWorkspaceExclusive(now);
      return {
        rolledOver: Boolean(loaded.rolledOver),
        workspace: loaded.workspace,
        revision: loaded.revision
      };
    });
  }

  /**
   * Reads and validates workspace.json without taking the queue. Callers must
   * already hold `runExclusive` when combining this with a later write.
   * Automatically performs catch-up daily rollover when the local calendar date
   * has advanced past `workspace.daily.activeDate`.
   */
  async loadWorkspaceExclusive(
    now: Date = new Date(),
    options: LoadWorkspaceOptions = {}
  ): Promise<WorkspaceLoadResult> {
    const persistMutations = options.persistMutations ?? true;
    let rawText: string;
    try {
      rawText = await fs.readFile(this.workspacePath, 'utf-8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        const starter = createStarterWorkspace(now.toISOString());
        if (persistMutations) {
          await atomicWriteJson(this.workspacePath, starter);
        }
        return { workspace: starter, revision: computeWorkspaceRevision(starter) };
      }
      throw error;
    }

    try {
      const parsed: unknown = JSON.parse(rawText);
      const needsLegacyUpgrade = isRawLegacyWorkspaceMissingDaily(parsed);
      const validated = validateWorkspaceData(parsed, {
        fallbackDateKey: formatLocalDateKey(now)
      });
      if (validated.ok) {
        const rollover = rolloverDailyBoardIfNeeded(validated.data, now);
        if ((rollover.rolledOver || needsLegacyUpgrade) && persistMutations) {
          await atomicWriteJson(this.workspacePath, rollover.workspace);
        }
        return {
          workspace: rollover.workspace,
          revision: computeWorkspaceRevision(rollover.workspace),
          ...(rollover.rolledOver ? { rolledOver: true } : {})
        };
      }
    } catch {
      // Fall through to corrupt-file recovery
    }

    const fallback = createStarterWorkspace(now.toISOString());
    let corruptBackupPath: string | undefined;
    if (persistMutations) {
      const timestamp = now.toISOString().replace(/[:.]/g, '-');
      corruptBackupPath = join(this.dataDir, `workspace.corrupt.${timestamp}.json`);
      await fs.copyFile(this.workspacePath, corruptBackupPath);
      await atomicWriteJson(this.workspacePath, fallback);
    }
    return {
      workspace: fallback,
      revision: computeWorkspaceRevision(fallback),
      recoveredFromCorrupt: true,
      ...(corruptBackupPath ? { corruptBackupPath } : {})
    };
  }

  async saveWorkspace(
    workspace: WorkspaceData,
    options: SaveWorkspaceOptions = {}
  ): Promise<WorkspaceSaveResult> {
    return this.runExclusive(() => this.saveWorkspaceExclusive(workspace, options));
  }

  /**
   * Validates, revision-checks and atomically writes workspace.json without
   * taking the queue. Callers must already hold `runExclusive`.
   */
  async saveWorkspaceExclusive(
    workspace: WorkspaceData,
    options: SaveWorkspaceOptions = {}
  ): Promise<WorkspaceSaveResult> {
    const validated = validateWorkspaceData(workspace);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }

    if (options.baseRevision !== undefined) {
      const current = await this.readValidWorkspaceFromDisk();
      if (current && current.revision !== options.baseRevision) {
        return {
          ok: false,
          conflict: true,
          error:
            'Workspace was modified by another writer; the stale save was rejected and newer data must be reloaded.',
          latestWorkspace: current.workspace,
          latestRevision: current.revision
        };
      }
    }

    await atomicWriteJson(this.workspacePath, validated.data);
    return { ok: true, revision: computeWorkspaceRevision(validated.data) };
  }

  /** Reads the current valid workspace revision without creating a starter file. */
  private async readValidWorkspaceFromDisk(): Promise<{
    workspace: WorkspaceData;
    revision: string;
  } | null> {
    try {
      const rawText = await fs.readFile(this.workspacePath, 'utf-8');
      const validated = validateWorkspaceData(JSON.parse(rawText));
      if (!validated.ok) return null;
      return {
        workspace: validated.data,
        revision: computeWorkspaceRevision(validated.data)
      };
    } catch {
      return null;
    }
  }

  async loadAiSettings(): Promise<AiSettings> {
    try {
      const rawText = await fs.readFile(this.settingsPath, 'utf-8');
      return validateAiSettings(JSON.parse(rawText));
    } catch {
      return { baseUrl: '', apiKey: '', model: '' };
    }
  }

  async saveAiSettings(settings: AiSettings): Promise<void> {
    const normalized = validateAiSettings(settings);
    await atomicWriteJson(this.settingsPath, normalized);
  }

  async exportBackupToFile(filePath: string, workspace: WorkspaceData): Promise<void> {
    const backup = createWorkspaceBackup(workspace);
    await atomicWriteJson(filePath, backup);
  }

  async importBackupFromFile(
    filePath: string,
    fallbackTheme: ThemeMode = 'dark',
    now: Date = new Date()
  ): Promise<
    { ok: true; workspace: WorkspaceData; revision: string } | { ok: false; error: string }
  > {
    return this.runExclusive(async () => {
      let rawText: string;
      try {
        rawText = await fs.readFile(filePath, 'utf-8');
      } catch (error) {
        return {
          ok: false,
          error: `无法读取备份文件：${error instanceof Error ? error.message : String(error)}`
        };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return { ok: false, error: '所选文件不是有效的 JSON 文件。' };
      }

      const validated = validateAndConvertBackup(parsed, fallbackTheme, {
        fallbackDateKey: formatLocalDateKey(now)
      });
      if (!validated.ok) {
        return { ok: false, error: validated.error };
      }

      const rollover = rolloverDailyBoardIfNeeded(validated.data, now);
      await atomicWriteJson(this.workspacePath, rollover.workspace);
      return {
        ok: true,
        workspace: rollover.workspace,
        revision: computeWorkspaceRevision(rollover.workspace)
      };
    });
  }
}