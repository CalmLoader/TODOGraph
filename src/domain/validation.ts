import { autoLayoutMajorTasks } from './layout';
import {
  MAJOR_TASK_PALETTE,
  type AiSettings,
  type Board,
  type MajorTask,
  type Point,
  type Subtask,
  type ThemeMode,
  type WorkspaceBackup,
  type WorkspaceData
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidPoint(value: unknown): value is Point {
  return (
    isRecord(value) &&
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y)
  );
}

function validateSubtask(raw: unknown, index: number): Subtask | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null;
  if (typeof raw.completed !== 'boolean') return null;
  if (!isValidPoint(raw.position)) return null;

  return {
    id: raw.id,
    title: raw.title,
    completed: raw.completed,
    position: { x: raw.position.x, y: raw.position.y }
  };
}

function validateMajorTask(raw: unknown, index: number): MajorTask | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null;
  if (typeof raw.color !== 'string' || raw.color.trim().length === 0) return null;
  if (typeof raw.completed !== 'boolean') return null;
  if (typeof raw.collapsed !== 'boolean') return null;
  if (!isValidPoint(raw.position)) return null;
  if (!Array.isArray(raw.subtasks)) return null;

  const subtasks: Subtask[] = [];
  for (let i = 0; i < raw.subtasks.length; i++) {
    const validated = validateSubtask(raw.subtasks[i], i);
    if (!validated) return null;
    subtasks.push(validated);
  }

  return {
    id: raw.id,
    title: raw.title,
    color: raw.color || MAJOR_TASK_PALETTE[index % MAJOR_TASK_PALETTE.length],
    completed: raw.completed,
    collapsed: raw.collapsed,
    position: { x: raw.position.x, y: raw.position.y },
    subtasks
  };
}

function validateBoard(raw: unknown): Board | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0) return null;
  if (typeof raw.createdAt !== 'string' || typeof raw.updatedAt !== 'string') return null;
  if (!Array.isArray(raw.majorTasks)) return null;

  const majorTasks: MajorTask[] = [];
  for (let i = 0; i < raw.majorTasks.length; i++) {
    const validated = validateMajorTask(raw.majorTasks[i], i);
    if (!validated) return null;
    majorTasks.push(validated);
  }

  return {
    id: raw.id,
    name: raw.name,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    majorTasks
  };
}

export function validateWorkspaceData(
  raw: unknown
): { ok: true; data: WorkspaceData } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Workspace root must be a JSON object.' };
  }
  if (raw.schemaVersion !== 1) {
    return { ok: false, error: 'Unsupported or missing workspace schemaVersion.' };
  }
  if (raw.theme !== 'dark' && raw.theme !== 'light') {
    return { ok: false, error: 'Invalid theme mode in workspace.' };
  }
  if (!Array.isArray(raw.boards) || raw.boards.length === 0) {
    return { ok: false, error: 'Workspace must contain at least one board.' };
  }

  const boards: Board[] = [];
  for (const item of raw.boards) {
    const board = validateBoard(item);
    if (!board) {
      return { ok: false, error: 'Workspace contains an invalid board or task entry.' };
    }
    boards.push(board);
  }

  const activeBoardId =
    typeof raw.activeBoardId === 'string' && boards.some((b) => b.id === raw.activeBoardId)
      ? raw.activeBoardId
      : boards[0].id;

  return {
    ok: true,
    data: {
      schemaVersion: 1,
      activeBoardId,
      theme: raw.theme,
      boards
    }
  };
}

export function createWorkspaceBackup(
  workspace: WorkspaceData,
  exportedAt: string = new Date().toISOString()
): WorkspaceBackup {
  return {
    schemaVersion: 1,
    exportedAt,
    activeBoardId: workspace.activeBoardId,
    boards: workspace.boards.map((board) => ({
      id: board.id,
      name: board.name,
      createdAt: board.createdAt,
      updatedAt: board.updatedAt,
      majorTasks: board.majorTasks.map((mt) => ({
        id: mt.id,
        title: mt.title,
        color: mt.color,
        completed: mt.completed,
        collapsed: mt.collapsed,
        position: { x: mt.position.x, y: mt.position.y },
        subtasks: mt.subtasks.map((st) => ({
          id: st.id,
          title: st.title,
          completed: st.completed,
          position: { x: st.position.x, y: st.position.y }
        }))
      }))
    }))
  };
}

export function validateAndConvertBackup(
  raw: unknown,
  fallbackTheme: ThemeMode = 'dark'
): { ok: true; data: WorkspaceData } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: '备份文件格式无效：根节点必须是 JSON 对象。' };
  }
  if (raw.schemaVersion !== 1) {
    return { ok: false, error: '不支持的备份版本号（需要 schemaVersion: 1）。' };
  }
  if (!Array.isArray(raw.boards) || raw.boards.length === 0) {
    return { ok: false, error: '备份文件必须至少包含一个有效看板。' };
  }

  const boards: Board[] = [];
  for (const item of raw.boards) {
    const board = validateBoard(item);
    if (!board) {
      return { ok: false, error: '备份文件包含结构不完整的看板或任务节点。' };
    }
    boards.push(board);
  }

  const activeBoardId =
    typeof raw.activeBoardId === 'string' && boards.some((b) => b.id === raw.activeBoardId)
      ? raw.activeBoardId
      : boards[0].id;

  const theme: ThemeMode =
    raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : fallbackTheme;

  return {
    ok: true,
    data: {
      schemaVersion: 1,
      activeBoardId,
      theme,
      boards
    }
  };
}

export function validateAiSettings(raw: unknown): AiSettings {
  if (!isRecord(raw)) {
    return { baseUrl: '', apiKey: '', model: '' };
  }
  return {
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '',
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    model: typeof raw.model === 'string' ? raw.model.trim() : ''
  };
}

export function createStarterWorkspace(now: string = new Date().toISOString()): WorkspaceData {
  const starterTasks: MajorTask[] = autoLayoutMajorTasks([
    {
      id: 'starter-m1',
      title: '熟悉 TODOGraph 核心操作',
      color: MAJOR_TASK_PALETTE[0],
      completed: false,
      collapsed: false,
      position: { x: 0, y: 0 },
      subtasks: [
        {
          id: 'starter-s1',
          title: '点击左侧复选框勾选完成此小任务',
          completed: true,
          position: { x: 0, y: 0 }
        },
        {
          id: 'starter-s2',
          title: '观察左侧圆形总进度条实时变化',
          completed: true,
          position: { x: 0, y: 0 }
        },
        {
          id: 'starter-s3',
          title: '拖动节点或点击右下角自动整理布局',
          completed: false,
          position: { x: 0, y: 0 }
        }
      ]
    },
    {
      id: 'starter-m2',
      title: '尝试 AI 生成与任务拆解',
      color: MAJOR_TASK_PALETTE[1],
      completed: false,
      collapsed: false,
      position: { x: 0, y: 0 },
      subtasks: [
        {
          id: 'starter-s4',
          title: '在左上角设置 OpenAI 兼容接口与模型',
          completed: false,
          position: { x: 0, y: 0 }
        },
        {
          id: 'starter-s5',
          title: '在左下角输入目标一键生成任务图',
          completed: false,
          position: { x: 0, y: 0 }
        }
      ]
    },
    {
      id: 'starter-m3',
      title: '规划本周核心交付',
      color: MAJOR_TASK_PALETTE[2],
      completed: false,
      collapsed: false,
      position: { x: 0, y: 0 },
      subtasks: [
        {
          id: 'starter-s6',
          title: '梳理优先级最高的三件事',
          completed: true,
          position: { x: 0, y: 0 }
        },
        {
          id: 'starter-s7',
          title: '为复杂大任务点击 AI 拆解补充子项',
          completed: false,
          position: { x: 0, y: 0 }
        }
      ]
    }
  ]);

  return {
    schemaVersion: 1,
    activeBoardId: 'starter-board',
    theme: 'dark',
    boards: [
      {
        id: 'starter-board',
        name: '欢迎使用 TODOGraph',
        createdAt: now,
        updatedAt: now,
        majorTasks: starterTasks
      }
    ]
  };
}
