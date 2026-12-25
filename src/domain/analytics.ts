import { formatLocalDateKey, getDailyBoard, isDailyBoard } from './daily';
import { computeBoardProgress } from './progress';
import type {
  ArchivedMajorTask,
  DailyArchiveRecord,
  WorkspaceData
} from './types';

export type DailyStatsRange = '7d' | '30d' | 'all';

export type DailyDotStatus = 'done' | 'partial' | 'missed' | 'absent';

export interface DailyDotEntry {
  date: string;
  status: DailyDotStatus;
}

export interface DailySubtaskStat {
  id: string;
  title: string;
  completedDays: number;
  totalDays: number;
  percentage: number;
  removedFromTemplate: boolean;
  recentDots: DailyDotEntry[];
}

export interface DailyMajorTaskStat {
  id: string;
  title: string;
  color: string;
  completedDays: number;
  totalDays: number;
  percentage: number;
  removedFromTemplate: boolean;
  recentDots: DailyDotEntry[];
  subtasks: DailySubtaskStat[];
}

export interface DailyTrendPoint {
  date: string;
  archivedAt: string;
  completed: number;
  total: number;
  percentage: number;
  record: DailyArchiveRecord;
}

export interface DailyStatsSummary {
  range: DailyStatsRange;
  today: {
    date: string;
    completed: number;
    total: number;
    percentage: number;
  };
  recordedDays: number;
  averagePercentage: number;
  fullCompletionDays: number;
  currentStreak: number;
  recentDates: string[];
  trend: DailyTrendPoint[];
  taskStats: DailyMajorTaskStat[];
}

export interface ArchivedTaskTimelineItem {
  boardId: string;
  boardName: string;
  boardArchived: boolean;
  monthKey: string;
  subtaskCompleted: number;
  subtaskTotal: number;
  percentage: number;
  task: ArchivedMajorTask;
}

export interface ArchivedTaskTimelineMonthGroup {
  monthKey: string;
  items: ArchivedTaskTimelineItem[];
}

export interface ArchivedTaskTimelineResult {
  scope: string | 'all';
  totalCount: number;
  items: ArchivedTaskTimelineItem[];
  months: ArchivedTaskTimelineMonthGroup[];
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const shifted = new Date(y, m - 1, d + deltaDays);
  return formatLocalDateKey(shifted);
}

function monthKeyOf(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso.slice(0, 7) || '未知月份';
  }
  const yyyy = parsed.getFullYear();
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

function computeCurrentStreak(
  allRecords: DailyArchiveRecord[],
  todayDateKey: string,
  todayCompleted: number
): number {
  const checkedInDates = new Set<string>();
  for (const record of allRecords) {
    if (record.completed > 0) {
      checkedInDates.add(record.date);
    }
  }
  if (todayCompleted > 0) {
    checkedInDates.add(todayDateKey);
  }

  let streak = 0;
  let cursor = checkedInDates.has(todayDateKey)
    ? todayDateKey
    : shiftDateKey(todayDateKey, -1);

  while (checkedInDates.has(cursor)) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

export function computeDailyStats(
  workspace: WorkspaceData,
  options: { range?: DailyStatsRange; todayDateKey?: string } = {}
): DailyStatsSummary {
  const range: DailyStatsRange = options.range ?? '30d';
  const todayDateKey =
    options.todayDateKey ?? workspace.daily?.activeDate ?? formatLocalDateKey(new Date());

  const dailyBoard = getDailyBoard(workspace);
  const todayProgress = computeBoardProgress(dailyBoard?.majorTasks ?? []);

  const allRecords = [...(workspace.daily?.records ?? [])].sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  const cutoffDate =
    range === '7d'
      ? shiftDateKey(todayDateKey, -7)
      : range === '30d'
        ? shiftDateKey(todayDateKey, -30)
        : null;

  const filteredRecords = cutoffDate
    ? allRecords.filter((rec) => rec.date >= cutoffDate && rec.date <= todayDateKey)
    : allRecords;

  const recordedDays = filteredRecords.length;
  const averagePercentage =
    recordedDays === 0
      ? 0
      : Math.round(
          filteredRecords.reduce((sum, rec) => sum + rec.percentage, 0) / recordedDays
        );
  const fullCompletionDays = filteredRecords.filter(
    (rec) => rec.total > 0 && rec.completed === rec.total
  ).length;
  const currentStreak = computeCurrentStreak(
    allRecords,
    todayDateKey,
    todayProgress.completed
  );

  const trend: DailyTrendPoint[] = filteredRecords.map((rec) => ({
    date: rec.date,
    archivedAt: rec.archivedAt,
    completed: rec.completed,
    total: rec.total,
    percentage: rec.percentage,
    record: rec
  }));

  const recentDates = filteredRecords.slice(-14).map((rec) => rec.date);

  // Build current template lookup for latest titles, colors, and ordering
  const currentMajorOrder = new Map<string, number>();
  const currentMajorMeta = new Map<
    string,
    { title: string; color: string; subtaskOrder: Map<string, number>; subtaskTitles: Map<string, string> }
  >();
  (dailyBoard?.majorTasks ?? []).forEach((mt, mIdx) => {
    currentMajorOrder.set(mt.id, mIdx);
    const subtaskOrder = new Map<string, number>();
    const subtaskTitles = new Map<string, string>();
    mt.subtasks.forEach((st, sIdx) => {
      subtaskOrder.set(st.id, sIdx);
      subtaskTitles.set(st.id, st.title);
    });
    currentMajorMeta.set(mt.id, {
      title: mt.title,
      color: mt.color,
      subtaskOrder,
      subtaskTitles
    });
  });

  interface MutableSubAcc {
    id: string;
    latestTitle: string;
    completedDays: number;
    totalDays: number;
    byDate: Map<string, DailyDotStatus>;
  }

  interface MutableMajorAcc {
    id: string;
    latestTitle: string;
    color: string;
    completedDays: number;
    totalDays: number;
    byDate: Map<string, DailyDotStatus>;
    subtasks: Map<string, MutableSubAcc>;
  }

  const majorMap = new Map<string, MutableMajorAcc>();

  for (const record of filteredRecords) {
    for (const mt of record.majorTasks) {
      let mAcc = majorMap.get(mt.id);
      if (!mAcc) {
        mAcc = {
          id: mt.id,
          latestTitle: mt.title,
          color: mt.color,
          completedDays: 0,
          totalDays: 0,
          byDate: new Map(),
          subtasks: new Map()
        };
        majorMap.set(mt.id, mAcc);
      }
      mAcc.latestTitle = mt.title;
      mAcc.color = mt.color;
      mAcc.totalDays += 1;

      const subTotal = mt.subtasks.length;
      const subDone = mt.subtasks.reduce((acc, s) => acc + (s.completed ? 1 : 0), 0);
      const isMajorDone = subTotal === 0 ? mt.completed : subDone === subTotal;
      if (isMajorDone) {
        mAcc.completedDays += 1;
        mAcc.byDate.set(record.date, 'done');
      } else if (subTotal > 0 && subDone > 0) {
        mAcc.byDate.set(record.date, 'partial');
      } else {
        mAcc.byDate.set(record.date, 'missed');
      }

      for (const st of mt.subtasks) {
        let sAcc = mAcc.subtasks.get(st.id);
        if (!sAcc) {
          sAcc = {
            id: st.id,
            latestTitle: st.title,
            completedDays: 0,
            totalDays: 0,
            byDate: new Map()
          };
          mAcc.subtasks.set(st.id, sAcc);
        }
        sAcc.latestTitle = st.title;
        sAcc.totalDays += 1;
        if (st.completed) {
          sAcc.completedDays += 1;
          sAcc.byDate.set(record.date, 'done');
        } else {
          sAcc.byDate.set(record.date, 'missed');
        }
      }
    }
  }

  const taskStats: DailyMajorTaskStat[] = Array.from(majorMap.values())
    .map((mAcc) => {
      const currentMeta = currentMajorMeta.get(mAcc.id);
      const removedFromTemplate = !currentMeta;
      const subtasks: DailySubtaskStat[] = Array.from(mAcc.subtasks.values())
        .map((sAcc) => {
          const currentSubTitle = currentMeta?.subtaskTitles.get(sAcc.id);
          return {
            id: sAcc.id,
            title: currentSubTitle ?? sAcc.latestTitle,
            completedDays: sAcc.completedDays,
            totalDays: sAcc.totalDays,
            percentage:
              sAcc.totalDays === 0 ? 0 : Math.round((sAcc.completedDays / sAcc.totalDays) * 100),
            removedFromTemplate: !currentSubTitle,
            recentDots: recentDates.map((date) => ({
              date,
              status: sAcc.byDate.get(date) ?? 'absent'
            }))
          };
        })
        .sort((a, b) => {
          const oa = currentMeta?.subtaskOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER;
          const ob = currentMeta?.subtaskOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER;
          if (oa !== ob) return oa - ob;
          return b.totalDays - a.totalDays || a.title.localeCompare(b.title);
        });

      return {
        id: mAcc.id,
        title: currentMeta?.title ?? mAcc.latestTitle,
        color: currentMeta?.color ?? mAcc.color,
        completedDays: mAcc.completedDays,
        totalDays: mAcc.totalDays,
        percentage:
          mAcc.totalDays === 0 ? 0 : Math.round((mAcc.completedDays / mAcc.totalDays) * 100),
        removedFromTemplate,
        recentDots: recentDates.map((date) => ({
          date,
          status: mAcc.byDate.get(date) ?? 'absent'
        })),
        subtasks
      };
    })
    .sort((a, b) => {
      const oa = currentMajorOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const ob = currentMajorOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      return b.totalDays - a.totalDays || a.title.localeCompare(b.title);
    });

  return {
    range,
    today: {
      date: todayDateKey,
      completed: todayProgress.completed,
      total: todayProgress.total,
      percentage: todayProgress.percentage
    },
    recordedDays,
    averagePercentage,
    fullCompletionDays,
    currentStreak,
    recentDates,
    trend,
    taskStats
  };
}

export function computeArchivedTaskTimeline(
  workspace: WorkspaceData,
  options: { boardId?: string | 'all' } = {}
): ArchivedTaskTimelineResult {
  const normalBoards = workspace.boards.filter((board) => !isDailyBoard(board));
  const requestedScope = options.boardId ?? 'all';
  const targetBoards =
    requestedScope === 'all'
      ? normalBoards
      : normalBoards.filter((board) => board.id === requestedScope);

  const items: ArchivedTaskTimelineItem[] = [];
  for (const board of targetBoards) {
    for (const task of board.archivedMajorTasks ?? []) {
      const subtaskTotal = task.subtasks.length;
      const subtaskCompleted = task.subtasks.reduce(
        (count, sub) => count + (sub.completed ? 1 : 0),
        0
      );
      const percentage =
        subtaskTotal === 0 ? 100 : Math.round((subtaskCompleted / subtaskTotal) * 100);
      items.push({
        boardId: board.id,
        boardName: board.name,
        boardArchived: Boolean(board.archived),
        monthKey: monthKeyOf(task.archivedAt),
        subtaskCompleted,
        subtaskTotal,
        percentage,
        task
      });
    }
  }

  items.sort((a, b) => b.task.archivedAt.localeCompare(a.task.archivedAt));

  const monthMap = new Map<string, ArchivedTaskTimelineItem[]>();
  for (const item of items) {
    const existing = monthMap.get(item.monthKey);
    if (existing) {
      existing.push(item);
    } else {
      monthMap.set(item.monthKey, [item]);
    }
  }

  const months: ArchivedTaskTimelineMonthGroup[] = Array.from(monthMap.entries()).map(
    ([monthKey, groupItems]) => ({
      monthKey,
      items: groupItems
    })
  );

  return {
    scope: requestedScope,
    totalCount: items.length,
    items,
    months
  };
}
