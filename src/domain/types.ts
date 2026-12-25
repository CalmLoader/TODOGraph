export interface Point {
  x: number;
  y: number;
}

export type ThemeMode = 'dark' | 'light';

export type PinMode = 'off' | 'normal' | 'mini';

export interface IdeaItem {
  id: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export type BoardKind = 'normal' | 'daily';

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
  position: Point;
  completedAt?: string | null;
}

export interface MajorTask {
  id: string;
  title: string;
  color: string;
  /** Used only when subtasks.length === 0 */
  completed: boolean;
  collapsed: boolean;
  position: Point;
  subtasks: Subtask[];
  createdAt?: string;
  completedAt?: string | null;
}

export interface ArchivedSubtask {
  id: string;
  title: string;
  completed: boolean;
  completedAt?: string | null;
}

export interface ArchivedMajorTask {
  id: string;
  title: string;
  color: string;
  createdAt?: string;
  completedAt?: string | null;
  archivedAt: string;
  subtasks: ArchivedSubtask[];
}

export interface DailyArchiveSubtaskSnapshot {
  id: string;
  title: string;
  completed: boolean;
  completedAt?: string | null;
}

export interface DailyArchiveMajorTaskSnapshot {
  id: string;
  title: string;
  color: string;
  completed: boolean;
  completedAt?: string | null;
  subtasks: DailyArchiveSubtaskSnapshot[];
}

export interface DailyArchiveRecord {
  /** Local calendar date YYYY-MM-DD */
  date: string;
  /** ISO timestamp when archived */
  archivedAt: string;
  completed: number;
  total: number;
  percentage: number;
  majorTasks: DailyArchiveMajorTaskSnapshot[];
}

export interface DailyWorkspaceState {
  /** Current active local calendar date YYYY-MM-DD */
  activeDate: string;
  records: DailyArchiveRecord[];
}

export interface Board {
  id: string;
  name: string;
  kind?: BoardKind;
  createdAt: string;
  updatedAt: string;
  archived?: boolean;
  archivedAt?: string | null;
  majorTasks: MajorTask[];
  archivedMajorTasks?: ArchivedMajorTask[];
}

export const DEFAULT_SUBTASK_CARD_WIDTH = 360;
export const MIN_SUBTASK_CARD_WIDTH = 240;
export const MAX_SUBTASK_CARD_WIDTH = 640;

export const DEFAULT_BACKUP_INTERVAL_MINUTES = 60;
export const MIN_BACKUP_INTERVAL_MINUTES = 1;
export const MAX_BACKUP_INTERVAL_MINUTES = 10080;

export const DEFAULT_MAX_BACKUPS = 20;
export const MIN_MAX_BACKUPS = 3;
export const MAX_MAX_BACKUPS = 100;

export function clampSubtaskCardWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SUBTASK_CARD_WIDTH;
  return Math.max(MIN_SUBTASK_CARD_WIDTH, Math.min(MAX_SUBTASK_CARD_WIDTH, Math.round(width)));
}

export function clampBackupIntervalMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return DEFAULT_BACKUP_INTERVAL_MINUTES;
  return Math.max(
    MIN_BACKUP_INTERVAL_MINUTES,
    Math.min(MAX_BACKUP_INTERVAL_MINUTES, Math.round(minutes))
  );
}

export function clampMaxBackups(count: number): number {
  if (!Number.isFinite(count)) return DEFAULT_MAX_BACKUPS;
  return Math.max(MIN_MAX_BACKUPS, Math.min(MAX_MAX_BACKUPS, Math.round(count)));
}

export interface BackupSettings {
  enabled: boolean;
  intervalMinutes: number;
  /** Empty string means default `<dataDir>/backups` */
  backupDir: string;
  maxBackups: number;
  lastBackupAt: string | null;
  lastBackupPath: string | null;
}

export interface StorageConfig {
  dataDir: string;
  defaultDataDir: string;
  resolvedBackupDir: string;
  backup: BackupSettings;
}

export interface UpdateStorageConfigRequest {
  dataDir: string;
  backup: {
    enabled: boolean;
    intervalMinutes: number;
    backupDir: string;
    maxBackups: number;
  };
}

export type UpdateStorageConfigResult =
  | {
      ok: true;
      config: StorageConfig;
      migrated: 'unchanged' | 'migrated' | 'loaded_existing';
      workspace?: WorkspaceData;
      /** Revision of `workspace` when one is returned (or of the active workspace). */
      revision?: string;
      aiSettings?: AiSettings;
    }
  | { ok: false; error: string };

export type RunBackupNowResult =
  | {
      ok: true;
      filePath: string;
      backedUpAt: string;
      config: StorageConfig;
    }
  | { ok: false; error: string };

export type PickDirectoryResult =
  | { canceled: true }
  | { canceled: false; path: string };

export interface WorkspaceData {
  schemaVersion: 1;
  activeBoardId: string;
  theme: ThemeMode;
  subtaskCardWidth: number;
  boards: Board[];
  ideas: IdeaItem[];
  daily?: DailyWorkspaceState;
}

export interface WorkspaceBackup {
  schemaVersion: 1;
  exportedAt: string;
  activeBoardId: string;
  boards: Board[];
  ideas: IdeaItem[];
  daily?: DailyWorkspaceState;
}

export interface AiSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface GeneratedMajorTaskProposal {
  title: string;
  subtasks: string[];
}

export type AiErrorCode =
  | 'missing_config'
  | 'network_error'
  | 'http_error'
  | 'invalid_response';

export type AiResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: AiErrorCode; message: string; status?: number };

export interface WorkspaceLoadResult {
  workspace: WorkspaceData;
  /** Deterministic content-derived revision of the loaded workspace. */
  revision: string;
  /** True when loading performed a local-midnight Daily Board catch-up rollover. */
  rolledOver?: boolean;
  recoveredFromCorrupt?: boolean;
  corruptBackupPath?: string;
}

export interface WorkspaceSaveRequest {
  workspace: WorkspaceData;
  /** Revision the renderer edited against; used to reject stale overwrites. */
  baseRevision: string;
}

export type WorkspaceSaveResult =
  | { ok: true; revision: string }
  | {
      ok: false;
      conflict: true;
      error: string;
      latestWorkspace: WorkspaceData;
      latestRevision: string;
    }
  | { ok: false; conflict?: false; error: string };

export interface WorkspaceExternalUpdate {
  workspace: WorkspaceData;
  revision: string;
  source: string;
  /** Optional semantic op that produced the update (e.g. "undo", "snapshot.restore"). */
  op?: string;
}

export interface CliIntegrationInfo {
  channelActive: boolean;
  dataDir: string;
  configRoot: string;
  appVersion: string;
  runtimeFile: string;
  commands: string[];
}

export type ExportBackupResult =
  | { canceled: true }
  | { canceled: false; ok: true; filePath: string }
  | { canceled: false; ok: false; error: string };

export type ImportBackupResult =
  | { canceled: true }
  | {
      canceled: false;
      ok: true;
      filePath: string;
      workspace: WorkspaceData;
      revision: string;
    }
  | { canceled: false; ok: false; error: string };

export interface GenerateTasksRequest {
  prompt: string;
  boardName?: string;
  existingMajorTasks?: string[];
}

export interface BreakdownMajorTaskRequest {
  majorTaskTitle: string;
  existingSubtasks: string[];
}

export interface TodographApi {
  workspace: {
    load: () => Promise<WorkspaceLoadResult>;
    save: (request: WorkspaceSaveRequest) => Promise<WorkspaceSaveResult>;
    exportBackup: (data: WorkspaceData) => Promise<ExportBackupResult>;
    importBackup: () => Promise<ImportBackupResult>;
    onExternalUpdated: (listener: (update: WorkspaceExternalUpdate) => void) => () => void;
  };
  ai: {
    getSettings: () => Promise<AiSettings>;
    saveSettings: (settings: AiSettings) => Promise<{ ok: true } | { ok: false; error: string }>;
    generateTasks: (
      request: GenerateTasksRequest
    ) => Promise<AiResult<GeneratedMajorTaskProposal[]>>;
    breakdownMajorTask: (
      request: BreakdownMajorTaskRequest
    ) => Promise<AiResult<string[]>>;
  };
  window: {
    getPinMode: () => Promise<PinMode>;
    setPinMode: (mode: PinMode) => Promise<PinMode>;
    onPinModeChanged: (listener: (mode: PinMode) => void) => () => void;
  };
  storage: {
    getConfig: () => Promise<StorageConfig>;
    updateConfig: (request: UpdateStorageConfigRequest) => Promise<UpdateStorageConfigResult>;
    pickDirectory: (defaultPath?: string) => Promise<PickDirectoryResult>;
    openDirectory: (dirPath: string) => Promise<{ ok: true } | { ok: false; error: string }>;
    runBackupNow: () => Promise<RunBackupNowResult>;
    onBackupCompleted: (listener: (config: StorageConfig) => void) => () => void;
  };
  cli: {
    getInfo: () => Promise<CliIntegrationInfo>;
  };
}

export const MAJOR_TASK_PALETTE = [
  '#38BDF8', // Sky
  '#A78BFA', // Violet
  '#34D399', // Emerald
  '#FB923C', // Orange
  '#F472B6', // Pink
  '#FBBF24', // Amber
  '#2DD4BF', // Teal
  '#60A5FA'  // Blue
] as const;

export function pickNextMajorTaskColor(existingCount: number): string {
  const index = Math.abs(existingCount) % MAJOR_TASK_PALETTE.length;
  return MAJOR_TASK_PALETTE[index];
}
