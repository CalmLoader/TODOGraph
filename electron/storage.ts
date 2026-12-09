import { promises as fs } from 'fs';
import { dirname, join } from 'path';
import type {
  AiSettings,
  ThemeMode,
  WorkspaceData,
  WorkspaceLoadResult
} from '../src/domain/types';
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

export class LocalStorageService {
  private readonly workspacePath: string;
  private readonly settingsPath: string;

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

  async loadWorkspace(): Promise<WorkspaceLoadResult> {
    let rawText: string;
    try {
      rawText = await fs.readFile(this.workspacePath, 'utf-8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        const starter = createStarterWorkspace();
        await atomicWriteJson(this.workspacePath, starter);
        return { workspace: starter };
      }
      throw error;
    }

    try {
      const parsed: unknown = JSON.parse(rawText);
      const validated = validateWorkspaceData(parsed);
      if (validated.ok) {
        return { workspace: validated.data };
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
      recoveredFromCorrupt: true,
      corruptBackupPath
    };
  }

  async saveWorkspace(workspace: WorkspaceData): Promise<void> {
    const validated = validateWorkspaceData(workspace);
    if (!validated.ok) {
      throw new Error(validated.error);
    }
    await atomicWriteJson(this.workspacePath, validated.data);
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
  ): Promise<{ ok: true; workspace: WorkspaceData } | { ok: false; error: string }> {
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
    return { ok: true, workspace: validated.data };
  }
}
