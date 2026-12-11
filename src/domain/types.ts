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

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
  position: Point;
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
}

export interface Board {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  majorTasks: MajorTask[];
}

export const DEFAULT_SUBTASK_CARD_WIDTH = 360;
export const MIN_SUBTASK_CARD_WIDTH = 240;
export const MAX_SUBTASK_CARD_WIDTH = 640;

export function clampSubtaskCardWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SUBTASK_CARD_WIDTH;
  return Math.max(MIN_SUBTASK_CARD_WIDTH, Math.min(MAX_SUBTASK_CARD_WIDTH, Math.round(width)));
}

export interface WorkspaceData {
  schemaVersion: 1;
  activeBoardId: string;
  theme: ThemeMode;
  subtaskCardWidth: number;
  boards: Board[];
  ideas: IdeaItem[];
}

export interface WorkspaceBackup {
  schemaVersion: 1;
  exportedAt: string;
  activeBoardId: string;
  boards: Board[];
  ideas: IdeaItem[];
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
  recoveredFromCorrupt?: boolean;
  corruptBackupPath?: string;
}

export type ExportBackupResult =
  | { canceled: true }
  | { canceled: false; ok: true; filePath: string }
  | { canceled: false; ok: false; error: string };

export type ImportBackupResult =
  | { canceled: true }
  | { canceled: false; ok: true; filePath: string; workspace: WorkspaceData }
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
    save: (data: WorkspaceData) => Promise<{ ok: true } | { ok: false; error: string }>;
    exportBackup: (data: WorkspaceData) => Promise<ExportBackupResult>;
    importBackup: () => Promise<ImportBackupResult>;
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
