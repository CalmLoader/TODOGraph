import {
  createDefaultDailyBoard,
  formatLocalDateKey,
  isDailyBoard,
  isValidDateKey
} from './daily';
import { autoLayoutMajorTasks } from './layout';
import {
  clampSubtaskCardWidth,
  DEFAULT_SUBTASK_CARD_WIDTH,
  MAJOR_TASK_PALETTE,
  type AiSettings,
  type ArchivedMajorTask,
  type ArchivedSubtask,
  type Board,
  type BoardKind,
  type DailyArchiveMajorTaskSnapshot,
  type DailyArchiveRecord,
  type DailyArchiveSubtaskSnapshot,
  type DailyWorkspaceState,
  type IdeaItem,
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

function optionalIsoString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  return undefined;
}

function validateSubtask(raw: unknown): Subtask | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null;
  if (typeof raw.completed !== 'boolean') return null;
  if (!isValidPoint(raw.position)) return null;

  const completedAt = optionalIsoString(raw.completedAt);
  return {
    id: raw.id,
    title: raw.title,
    completed: raw.completed,
    position: { x: raw.position.x, y: raw.position.y },
    ...(completedAt ? { completedAt } : {})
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
    const validated = validateSubtask(raw.subtasks[i]);
    if (!validated) return null;
    subtasks.push(validated);
  }

  const createdAt = optionalIsoString(raw.createdAt);
  const completedAt = optionalIsoString(raw.completedAt);

  return {
    id: raw.id,
    title: raw.title,
    color: raw.color || MAJOR_TASK_PALETTE[index % MAJOR_TASK_PALETTE.length],
    completed: raw.completed,
    collapsed: raw.collapsed,
    position: { x: raw.position.x, y: raw.position.y },
    subtasks,
    ...(createdAt ? { createdAt } : {}),
    ...(completedAt ? { completedAt } : {})
  };
}

function validateArchivedSubtask(raw: unknown): ArchivedSubtask | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null;
  if (typeof raw.completed !== 'boolean') return null;
  const completedAt = optionalIsoString(raw.completedAt);
  return {
    id: raw.id,
    title: raw.title,
    completed: raw.completed,
    ...(completedAt ? { completedAt } : {})
  };
}

function validateArchivedMajorTask(raw: unknown, index: number): ArchivedMajorTask | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null;
  if (typeof raw.color !== 'string' || raw.color.trim().length === 0) return null;
  if (typeof raw.archivedAt !== 'string' || raw.archivedAt.trim().length === 0) return null;
  if (!Array.isArray(raw.subtasks)) return null;

  const subtasks: ArchivedSubtask[] = [];
  for (const item of raw.subtasks) {
    const validated = validateArchivedSubtask(item);
    if (!validated) return null;
    subtasks.push(validated);
  }

  const createdAt = optionalIsoString(raw.createdAt);
  const completedAt = optionalIsoString(raw.completedAt);

  return {
    id: raw.id,
    title: raw.title,
    color: raw.color || MAJOR_TASK_PALETTE[index % MAJOR_TASK_PALETTE.length],
    ...(createdAt ? { createdAt } : {}),
    ...(completedAt ? { completedAt } : {}),
    archivedAt: raw.archivedAt,
    subtasks
  };
}

function validateBoard(raw: unknown): Board | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0) return null;
  if (typeof raw.createdAt !== 'string' || typeof raw.updatedAt !== 'string') return null;
  if (!Array.isArray(raw.majorTasks)) return null;

  const kind: BoardKind = raw.kind === 'daily' ? 'daily' : 'normal';

  const majorTasks: MajorTask[] = [];
  for (let i = 0; i < raw.majorTasks.length; i++) {
    const validated = validateMajorTask(raw.majorTasks[i], i);
    if (!validated) return null;
    majorTasks.push(validated);
  }

  let archivedMajorTasks: ArchivedMajorTask[] = [];
  if (raw.archivedMajorTasks !== undefined) {
    if (!Array.isArray(raw.archivedMajorTasks)) return null;
    for (let i = 0; i < raw.archivedMajorTasks.length; i++) {
      const validated = validateArchivedMajorTask(raw.archivedMajorTasks[i], i);
      if (!validated) return null;
      archivedMajorTasks.push(validated);
    }
  }
  if (kind === 'daily') {
    archivedMajorTasks = [];
  }

  const archived = kind === 'daily' ? false : typeof raw.archived === 'boolean' ? raw.archived : false;
  const archivedAt =
    archived && typeof raw.archivedAt === 'string' && raw.archivedAt.trim().length > 0
      ? raw.archivedAt
      : null;

  return {
    id: raw.id,
    name: raw.name,
    kind,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    archived,
    archivedAt,
    majorTasks,
    archivedMajorTasks
  };
}

function validateDailySubtaskSnapshot(raw: unknown): DailyArchiveSubtaskSnapshot | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null;
  if (typeof raw.completed !== 'boolean') return null;
  const completedAt = optionalIsoString(raw.completedAt);
  return {
    id: raw.id,
    title: raw.title,
    completed: raw.completed,
    ...(completedAt ? { completedAt } : {})
  };
}

function validateDailyMajorSnapshot(
  raw: unknown,
  index: number
): DailyArchiveMajorTaskSnapshot | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) return null;
  if (typeof raw.color !== 'string' || raw.color.trim().length === 0) return null;
  if (typeof raw.completed !== 'boolean') return null;
  if (!Array.isArray(raw.subtasks)) return null;

  const subtasks: DailyArchiveSubtaskSnapshot[] = [];
  for (const item of raw.subtasks) {
    const validated = validateDailySubtaskSnapshot(item);
    if (!validated) return null;
    subtasks.push(validated);
  }
  const completedAt = optionalIsoString(raw.completedAt);

  return {
    id: raw.id,
    title: raw.title,
    color: raw.color || MAJOR_TASK_PALETTE[index % MAJOR_TASK_PALETTE.length],
    completed: raw.completed,
    ...(completedAt ? { completedAt } : {}),
    subtasks
  };
}

function validateDailyRecord(raw: unknown): DailyArchiveRecord | null {
  if (!isRecord(raw)) return null;
  if (!isValidDateKey(raw.date)) return null;
  if (typeof raw.archivedAt !== 'string' || raw.archivedAt.trim().length === 0) return null;
  if (
    typeof raw.completed !== 'number' ||
    !Number.isFinite(raw.completed) ||
    raw.completed < 0
  ) {
    return null;
  }
  if (typeof raw.total !== 'number' || !Number.isFinite(raw.total) || raw.total < 0) {
    return null;
  }
  if (
    typeof raw.percentage !== 'number' ||
    !Number.isFinite(raw.percentage) ||
    raw.percentage < 0 ||
    raw.percentage > 100
  ) {
    return null;
  }
  if (!Array.isArray(raw.majorTasks)) return null;

  const majorTasks: DailyArchiveMajorTaskSnapshot[] = [];
  for (let i = 0; i < raw.majorTasks.length; i++) {
    const validated = validateDailyMajorSnapshot(raw.majorTasks[i], i);
    if (!validated) return null;
    majorTasks.push(validated);
  }

  return {
    date: raw.date,
    archivedAt: raw.archivedAt,
    completed: Math.round(raw.completed),
    total: Math.round(raw.total),
    percentage: Math.round(raw.percentage),
    majorTasks
  };
}

function validateDailyState(
  raw: unknown,
  fallbackDateKey: string
): DailyWorkspaceState | null {
  if (raw === undefined) {
    return {
      activeDate: fallbackDateKey,
      records: []
    };
  }
  if (!isRecord(raw)) return null;
  if (!isValidDateKey(raw.activeDate)) return null;
  if (!Array.isArray(raw.records)) return null;

  const byDate = new Map<string, DailyArchiveRecord>();
  for (const item of raw.records) {
    const record = validateDailyRecord(item);
    if (!record) return null;
    byDate.set(record.date, record);
  }

  const records = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  return {
    activeDate: raw.activeDate,
    records
  };
}

function validateIdeas(raw: unknown): IdeaItem[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const ideas: IdeaItem[] = [];
  for (const item of raw) {
    if (!isRecord(item)) return null;
    if (typeof item.id !== 'string' || item.id.trim().length === 0) return null;
    if (typeof item.content !== 'string' || item.content.trim().length === 0) return null;
    if (typeof item.createdAt !== 'string' || typeof item.updatedAt !== 'string') return null;
    ideas.push({
      id: item.id,
      content: item.content,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    });
  }
  return ideas;
}

function normalizeBoardsWithDaily(
  boards: Board[],
  subtaskCardWidth: number
): Board[] {
  let seenDaily = false;
  const normalized = boards.map((board) => {
    if (isDailyBoard(board)) {
      if (!seenDaily) {
        seenDaily = true;
        return {
          ...board,
          kind: 'daily' as const,
          archived: false,
          archivedAt: null,
          archivedMajorTasks: []
        };
      }
      return {
        ...board,
        kind: 'normal' as const
      };
    }
    return board;
  });

  // Ensure at least one normal board is unarchived
  const normalBoards = normalized.filter((b) => !isDailyBoard(b));
  if (normalBoards.length > 0 && normalBoards.every((b) => b.archived)) {
    const firstNormalIndex = normalized.findIndex((b) => !isDailyBoard(b));
    if (firstNormalIndex >= 0) {
      normalized[firstNormalIndex] = {
        ...normalized[firstNormalIndex],
        archived: false,
        archivedAt: null
      };
    }
  }

  if (!seenDaily) {
    // Anchor timestamp deterministically to existing board data so revision hashing
    // stays pure and deterministic on legacy workspace payloads.
    const anchorNow = normalized[0]?.createdAt ?? new Date().toISOString();
    normalized.push(createDefaultDailyBoard(anchorNow, subtaskCardWidth));
  }

  return normalized;
}

function resolveValidatedActiveBoardId(boards: Board[], rawActiveBoardId: unknown): string {
  const activeBoards = boards.filter((b) => !b.archived);
  if (
    typeof rawActiveBoardId === 'string' &&
    activeBoards.some((b) => b.id === rawActiveBoardId)
  ) {
    return rawActiveBoardId;
  }
  const firstNormalActive = activeBoards.find((b) => !isDailyBoard(b));
  return (firstNormalActive ?? activeBoards[0]).id;
}

export interface WorkspaceValidationOptions {
  /**
   * Local calendar date key (`YYYY-MM-DD`) used when upgrading a legacy payload
   * that has no `daily` field. Callers with an injected clock should pass
   * `formatLocalDateKey(now)` for deterministic behavior.
   */
  fallbackDateKey?: string;
}

export function validateWorkspaceData(
  raw: unknown,
  options: WorkspaceValidationOptions = {}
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

  const parsedBoards: Board[] = [];
  for (const item of raw.boards) {
    const board = validateBoard(item);
    if (!board) {
      return { ok: false, error: 'Workspace contains an invalid board or task entry.' };
    }
    parsedBoards.push(board);
  }

  const ideas = validateIdeas(raw.ideas);
  if (!ideas) {
    return { ok: false, error: 'Workspace contains invalid idea pool entries.' };
  }

  const subtaskCardWidth =
    typeof raw.subtaskCardWidth === 'number'
      ? clampSubtaskCardWidth(raw.subtaskCardWidth)
      : DEFAULT_SUBTASK_CARD_WIDTH;

  const boards = normalizeBoardsWithDaily(parsedBoards, subtaskCardWidth);
  const daily = validateDailyState(
    raw.daily,
    options.fallbackDateKey ?? formatLocalDateKey(new Date())
  );
  if (!daily) {
    return { ok: false, error: 'Workspace contains invalid daily board archive state.' };
  }

  const activeBoardId = resolveValidatedActiveBoardId(boards, raw.activeBoardId);

  return {
    ok: true,
    data: {
      schemaVersion: 1,
      activeBoardId,
      theme: raw.theme,
      subtaskCardWidth,
      boards,
      ideas,
      daily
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
      kind: isDailyBoard(board) ? 'daily' : 'normal',
      createdAt: board.createdAt,
      updatedAt: board.updatedAt,
      archived: isDailyBoard(board) ? false : Boolean(board.archived),
      archivedAt: !isDailyBoard(board) && board.archived ? (board.archivedAt ?? null) : null,
      majorTasks: board.majorTasks.map((mt) => ({
        id: mt.id,
        title: mt.title,
        color: mt.color,
        completed: mt.completed,
        collapsed: mt.collapsed,
        position: { x: mt.position.x, y: mt.position.y },
        ...(mt.createdAt ? { createdAt: mt.createdAt } : {}),
        ...(mt.completedAt ? { completedAt: mt.completedAt } : {}),
        subtasks: mt.subtasks.map((st) => ({
          id: st.id,
          title: st.title,
          completed: st.completed,
          position: { x: st.position.x, y: st.position.y },
          ...(st.completedAt ? { completedAt: st.completedAt } : {})
        }))
      })),
      archivedMajorTasks: isDailyBoard(board)
        ? []
        : (board.archivedMajorTasks ?? []).map((amt) => ({
            id: amt.id,
            title: amt.title,
            color: amt.color,
            ...(amt.createdAt ? { createdAt: amt.createdAt } : {}),
            ...(amt.completedAt ? { completedAt: amt.completedAt } : {}),
            archivedAt: amt.archivedAt,
            subtasks: amt.subtasks.map((st) => ({
              id: st.id,
              title: st.title,
              completed: st.completed,
              ...(st.completedAt ? { completedAt: st.completedAt } : {})
            }))
          }))
    })),
    ideas: (workspace.ideas ?? []).map((idea) => ({
      id: idea.id,
      content: idea.content,
      createdAt: idea.createdAt,
      updatedAt: idea.updatedAt
    })),
    ...(workspace.daily
      ? {
          daily: {
            activeDate: workspace.daily.activeDate,
            records: workspace.daily.records.map((rec) => ({
              date: rec.date,
              archivedAt: rec.archivedAt,
              completed: rec.completed,
              total: rec.total,
              percentage: rec.percentage,
              majorTasks: rec.majorTasks.map((mt) => ({
                id: mt.id,
                title: mt.title,
                color: mt.color,
                completed: mt.completed,
                ...(mt.completedAt ? { completedAt: mt.completedAt } : {}),
                subtasks: mt.subtasks.map((st) => ({
                  id: st.id,
                  title: st.title,
                  completed: st.completed,
                  ...(st.completedAt ? { completedAt: st.completedAt } : {})
                }))
              }))
            }))
          }
        }
      : {})
  };
}

export function validateAndConvertBackup(
  raw: unknown,
  fallbackTheme: ThemeMode = 'dark',
  options: WorkspaceValidationOptions = {}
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

  const parsedBoards: Board[] = [];
  for (const item of raw.boards) {
    const board = validateBoard(item);
    if (!board) {
      return { ok: false, error: '备份文件包含结构不完整的看板或任务节点。' };
    }
    parsedBoards.push(board);
  }

  const ideas = validateIdeas(raw.ideas);
  if (!ideas) {
    return { ok: false, error: '备份文件包含结构不完整的灵感池条目。' };
  }

  const theme: ThemeMode =
    raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : fallbackTheme;

  const subtaskCardWidth =
    typeof raw.subtaskCardWidth === 'number'
      ? clampSubtaskCardWidth(raw.subtaskCardWidth)
      : DEFAULT_SUBTASK_CARD_WIDTH;

  const boards = normalizeBoardsWithDaily(parsedBoards, subtaskCardWidth);
  const daily = validateDailyState(
    raw.daily,
    options.fallbackDateKey ?? formatLocalDateKey(new Date())
  );
  if (!daily) {
    return { ok: false, error: '备份文件包含无效的每日看板归档数据。' };
  }

  const activeBoardId = resolveValidatedActiveBoardId(boards, raw.activeBoardId);

  return {
    ok: true,
    data: {
      schemaVersion: 1,
      activeBoardId,
      theme,
      subtaskCardWidth,
      boards,
      ideas,
      daily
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
      createdAt: now,
      subtasks: [
        {
          id: 'starter-s1',
          title: '点击左侧复选框勾选完成此小任务',
          completed: true,
          position: { x: 0, y: 0 },
          completedAt: now
        },
        {
          id: 'starter-s2',
          title: '观察左侧圆形总进度条实时变化',
          completed: true,
          position: { x: 0, y: 0 },
          completedAt: now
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
      createdAt: now,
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
      createdAt: now,
      subtasks: [
        {
          id: 'starter-s6',
          title: '梳理优先级最高的三件事',
          completed: true,
          position: { x: 0, y: 0 },
          completedAt: now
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

  const parsedNow = new Date(now);
  const activeDate = Number.isNaN(parsedNow.getTime())
    ? formatLocalDateKey(new Date())
    : formatLocalDateKey(parsedNow);

  return {
    schemaVersion: 1,
    activeBoardId: 'starter-board',
    theme: 'dark',
    subtaskCardWidth: DEFAULT_SUBTASK_CARD_WIDTH,
    boards: [
      {
        id: 'starter-board',
        name: '欢迎使用 TODOGraph',
        kind: 'normal',
        createdAt: now,
        updatedAt: now,
        archived: false,
        archivedAt: null,
        majorTasks: starterTasks,
        archivedMajorTasks: []
      },
      createDefaultDailyBoard(now, DEFAULT_SUBTASK_CARD_WIDTH)
    ],
    ideas: [
      {
        id: 'starter-idea-1',
        content: '随时把闪现的想法记在灵感池里，整理好后再一键转为画布大任务或交给 AI 拆解。',
        createdAt: now,
        updatedAt: now
      }
    ],
    daily: {
      activeDate,
      records: []
    }
  };
}
