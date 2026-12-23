import { promises as fs } from 'fs';
import { dirname, join } from 'path';
import type {
  AiSettings,
  ThemeMode,
  WorkspaceData,
  WorkspaceLoadResult,
  WorkspaceSaveResult
} from '../src/domain/types';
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

  async loadWorkspace(): Promise<WorkspaceLoadResult> {
    return this.runExclusive(() => this.loadWorkspaceExclusive());
  }

  /**
   * Reads and validates workspace.json without taking the queue. Callers must
   * already hold `runExclusive` when combining this with a later write.
   */
  async loadWorkspaceExclusive(): Promise<WorkspaceLoadResult> {
    let rawText: string;
    try {
      rawText = await fs.readFile(this.workspacePath, 'utf-8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        const starter = createStarterWorkspace();
        await atomicWriteJson(this.workspacePath, starter);
        return { workspace: starter, revision: computeWorkspaceRevision(starter) };
      }
      throw error;
    }

    try {
      const parsed: unknown = JSON.parse(rawText);
      const validated = validateWorkspaceData(parsed);
      if (validated.ok) {
        return {
          workspace: validated.data,
          revision: computeWorkspaceRevision(validated.data)
        };
      }
    } catch {
      // Fall through to corrupt-file recovery
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const corruptBackupPath = join(this.dataDir, `workspace.corrupt.${timestamp}.json`);
    await fs.copyFile(this.workspacePath, corruptBackupPath);

    const fallback = createStarterWorkspace();
    await atomicWriteJson(this.workspacePath, fallback);
    return {
      workspace: fallback,
      revision: computeWorkspaceRevision(fallback),
      recoveredFromCorrupt: true,
      corruptBackupPath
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
    fallbackTheme: ThemeMode = 'dark'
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

      const validated = validateAndConvertBackup(parsed, fallbackTheme);
      if (!validated.ok) {
        return { ok: false, error: validated.error };
      }

      await atomicWriteJson(this.workspacePath, validated.data);
      return {
        ok: true,
        workspace: validated.data,
        revision: computeWorkspaceRevision(validated.data)
      };
    });
  }
}