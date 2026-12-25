import { autoLayoutMajorTasks } from './layout';
import { computeBoardProgress } from './progress';
import {
  DEFAULT_SUBTASK_CARD_WIDTH,
  MAJOR_TASK_PALETTE,
  type Board,
  type DailyArchiveMajorTaskSnapshot,
  type DailyArchiveRecord,
  type DailyWorkspaceState,
  type MajorTask,
  type WorkspaceData
} from './types';

export const DAILY_BOARD_ID = 'daily-board';
export const DAILY_BOARD_DEFAULT_NAME = '每日看板';

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_KEY_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(y, m - 1, d);
  return (
    probe.getFullYear() === y &&
    probe.getMonth() === m - 1 &&
    probe.getDate() === d
  );
}

/**
 * Formats a Date into a local calendar date key `YYYY-MM-DD`.
 * Always uses local timezone components so midnight rollover matches local 00:00.
 */
export function formatLocalDateKey(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function isDailyBoard(board: Board | null | undefined): boolean {
  return board?.kind === 'daily';
}

export function getDailyBoard(workspace: WorkspaceData): Board | undefined {
  return workspace.boards.find((board) => isDailyBoard(board));
}

export function createDefaultDailyBoard(
  now: string = new Date().toISOString(),
  subtaskCardWidth: number = DEFAULT_SUBTASK_CARD_WIDTH
): Board {
  const initialTasks: MajorTask[] = autoLayoutMajorTasks(
    [
      {
        id: 'daily-m-sport',
        title: '运动',
        color: MAJOR_TASK_PALETTE[2], // Emerald
        completed: false,
        collapsed: false,
        position: { x: 0, y: 0 },
        createdAt: now,
        subtasks: [
          {
            id: 'daily-s-sport-walk',
            title: '18.00-19.00走路',
            completed: false,
            position: { x: 0, y: 0 }
          }
        ]
      },
      {
        id: 'daily-m-fun',
        title: '娱乐',
        color: MAJOR_TASK_PALETTE[1], // Violet
        completed: false,
        collapsed: false,
        position: { x: 0, y: 0 },
        createdAt: now,
        subtasks: [
          {
            id: 'daily-s-fun-1',
            title: '游戏1',
            completed: false,
            position: { x: 0, y: 0 }
          },
          {
            id: 'daily-s-fun-2',
            title: '游戏2',
            completed: false,
            position: { x: 0, y: 0 }
          },
          {
            id: 'daily-s-fun-3',
            title: '游戏3',
            completed: false,
            position: { x: 0, y: 0 }
          }
        ]
      },
      {
        id: 'daily-m-water',
        title: '喝水',
        color: MAJOR_TASK_PALETTE[0], // Sky
        completed: false,
        collapsed: false,
        position: { x: 0, y: 0 },
        createdAt: now,
        subtasks: [
          {
            id: 'daily-s-water-morning',
            title: '早上',
            completed: false,
            position: { x: 0, y: 0 }
          },
          {
            id: 'daily-s-water-afternoon',
            title: '下午',
            completed: false,
            position: { x: 0, y: 0 }
          },
          {
            id: 'daily-s-water-evening',
            title: '晚上',
            completed: false,
            position: { x: 0, y: 0 }
          }
        ]
      },
      {
        id: 'daily-m-schedule',
        title: '定时任务',
        color: MAJOR_TASK_PALETTE[3], // Orange
        completed: false,
        collapsed: false,
        position: { x: 0, y: 0 },
        createdAt: now,
        subtasks: [
          {
            id: 'daily-s-schedule-svn',
            title: 'SVN更新',
            completed: false,
            position: { x: 0, y: 0 }
          },
          {
            id: 'daily-s-schedule-check',
            title: '定时程序检查',
            completed: false,
            position: { x: 0, y: 0 }
          }
        ]
      }
    ],
    { subtaskCardWidth }
  );

  return {
    id: DAILY_BOARD_ID,
    name: DAILY_BOARD_DEFAULT_NAME,
    kind: 'daily',
    createdAt: now,
    updatedAt: now,
    archived: false,
    archivedAt: null,
    majorTasks: initialTasks,
    archivedMajorTasks: []
  };
}

export function createDailyArchiveSnapshot(
  dailyBoard: Board,
  dateKey: string,
  archivedAt: string
): DailyArchiveRecord {
  const progress = computeBoardProgress(dailyBoard.majorTasks);
  const majorTasks: DailyArchiveMajorTaskSnapshot[] = dailyBoard.majorTasks.map((mt) => ({
    id: mt.id,
    title: mt.title,
    color: mt.color,
    completed: mt.subtasks.length === 0 ? mt.completed : mt.subtasks.every((s) => s.completed),
    completedAt: mt.completedAt ?? null,
    subtasks: mt.subtasks.map((st) => ({
      id: st.id,
      title: st.title,
      completed: st.completed,
      completedAt: st.completedAt ?? null
    }))
  }));

  return {
    date: dateKey,
    archivedAt,
    completed: progress.completed,
    total: progress.total,
    percentage: progress.percentage,
    majorTasks
  };
}

export interface DailyRolloverResult {
  workspace: WorkspaceData;
  rolledOver: boolean;
  archivedRecord?: DailyArchiveRecord;
}

/**
 * Performs idempotent local-midnight rollover for the built-in Daily Board:
 * - Same day (or activeDate >= todayKey): no rollover.
 * - New day (activeDate < todayKey): archives the last active day's actual
 *   snapshot into `daily.records` (Strategy 1: never synthesizes 0% records
 *   for skipped offline days), resets all completion checkboxes to false while
 *   keeping task IDs/titles/layout intact, and advances `daily.activeDate` to todayKey.
 */
export function rolloverDailyBoardIfNeeded(
  workspace: WorkspaceData,
  nowDate: Date = new Date()
): DailyRolloverResult {
  const dailyBoard = getDailyBoard(workspace);
  const todayKey = formatLocalDateKey(nowDate);
  if (!dailyBoard) {
    return { workspace, rolledOver: false };
  }

  const currentDaily: DailyWorkspaceState = workspace.daily ?? {
    activeDate: todayKey,
    records: []
  };

  if (currentDaily.activeDate >= todayKey) {
    if (!workspace.daily) {
      return {
        workspace: { ...workspace, daily: currentDaily },
        rolledOver: false
      };
    }
    return { workspace, rolledOver: false };
  }

  const nowIso = nowDate.toISOString();
  const archivedRecord = createDailyArchiveSnapshot(dailyBoard, currentDaily.activeDate, nowIso);

  const filteredRecords = currentDaily.records.filter(
    (record) => record.date !== archivedRecord.date
  );
  const nextRecords = [...filteredRecords, archivedRecord].sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  const resetMajorTasks: MajorTask[] = dailyBoard.majorTasks.map((mt) => ({
    ...mt,
    completed: false,
    completedAt: undefined,
    subtasks: mt.subtasks.map((st) => ({
      ...st,
      completed: false,
      completedAt: undefined
    }))
  }));

  const nextBoards = workspace.boards.map((board) =>
    board.id === dailyBoard.id
      ? {
          ...board,
          updatedAt: nowIso,
          majorTasks: resetMajorTasks
        }
      : board
  );

  return {
    workspace: {
      ...workspace,
      boards: nextBoards,
      daily: {
        activeDate: todayKey,
        records: nextRecords
      }
    },
    rolledOver: true,
    archivedRecord
  };
}
