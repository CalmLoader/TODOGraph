import { describe, expect, it } from 'vitest';
import {
  computeArchivedTaskTimeline,
  computeDailyStats
} from '../../src/domain/analytics';
import { createDefaultDailyBoard } from '../../src/domain/daily';
import { DEFAULT_SUBTASK_CARD_WIDTH, type DailyArchiveRecord, type WorkspaceData } from '../../src/domain/types';

function makeAnalyticsWorkspace(records: DailyArchiveRecord[]): WorkspaceData {
  const dailyBoard = createDefaultDailyBoard('2026-12-01T00:00:00.000Z');
  // Rename walking subtask in current template to verify stable-ID rename tracking
  dailyBoard.majorTasks[0].subtasks[0].title = '18:00-19:00 散步';

  return {
    schemaVersion: 1,
    activeBoardId: 'main',
    theme: 'dark',
    subtaskCardWidth: DEFAULT_SUBTASK_CARD_WIDTH,
    boards: [
      {
        id: 'main',
        name: '主看板',
        kind: 'normal',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-12-25T00:00:00.000Z',
        archived: false,
        archivedAt: null,
        majorTasks: [],
        archivedMajorTasks: [
          {
            id: 'am-1',
            title: '阶段一交付',
            color: '#38BDF8',
            archivedAt: '2026-12-20T10:00:00.000Z',
            completedAt: '2026-12-20T09:50:00.000Z',
            subtasks: [
              { id: 'as-1', title: '设计评审', completed: true },
              { id: 'as-2', title: '功能联调', completed: true }
            ]
          },
          {
            id: 'am-2',
            title: '历史重构',
            color: '#A78BFA',
            archivedAt: '2026-11-15T18:30:00.000Z',
            completedAt: '2026-11-15T18:00:00.000Z',
            subtasks: []
          }
        ]
      },
      {
        id: 'side',
        name: '小看板A',
        kind: 'normal',
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-12-25T00:00:00.000Z',
        archived: false,
        archivedAt: null,
        majorTasks: [],
        archivedMajorTasks: [
          {
            id: 'am-3',
            title: '小看板里程碑',
            color: '#34D399',
            archivedAt: '2026-12-22T12:00:00.000Z',
            subtasks: [{ id: 'as-3', title: '收尾', completed: true }]
          }
        ]
      },
      dailyBoard
    ],
    ideas: [],
    daily: {
      activeDate: '2026-12-25',
      records
    }
  };
}

describe('archive analytics engine', () => {
  it('computes daily KPIs, streaks, range filtering, rename continuity, and deleted task retention', () => {
    const records: DailyArchiveRecord[] = [
      {
        date: '2026-11-10',
        archivedAt: '2026-11-11T00:00:00.000Z',
        completed: 1,
        total: 2,
        percentage: 50,
        majorTasks: [
          {
            id: 'daily-m-sport',
            title: '运动',
            color: '#34D399',
            completed: true,
            subtasks: [{ id: 'daily-s-sport-walk', title: '18.00-19.00走路', completed: true }]
          },
          {
            id: 'daily-m-deleted',
            title: '已删除旧习惯',
            color: '#F472B6',
            completed: false,
            subtasks: [{ id: 'daily-s-deleted', title: '背单词', completed: false }]
          }
        ]
      },
      {
        date: '2026-12-23',
        archivedAt: '2026-12-24T00:00:00.000Z',
        completed: 1,
        total: 1,
        percentage: 100,
        majorTasks: [
          {
            id: 'daily-m-sport',
            title: '运动',
            color: '#34D399',
            completed: true,
            subtasks: [{ id: 'daily-s-sport-walk', title: '18.00-19.00走路', completed: true }]
          }
        ]
      },
      {
        date: '2026-12-24',
        archivedAt: '2026-12-25T00:00:00.000Z',
        completed: 1,
        total: 1,
        percentage: 100,
        majorTasks: [
          {
            id: 'daily-m-sport',
            title: '运动',
            color: '#34D399',
            completed: true,
            subtasks: [{ id: 'daily-s-sport-walk', title: '18:00-19:00 散步', completed: true }]
          }
        ]
      }
    ];

    const ws = makeAnalyticsWorkspace(records);

    // 7d range excludes 2026-11-10
    const stats7d = computeDailyStats(ws, { range: '7d', todayDateKey: '2026-12-25' });
    expect(stats7d.recordedDays).toBe(2);
    expect(stats7d.averagePercentage).toBe(100);
    expect(stats7d.fullCompletionDays).toBe(2);
    expect(stats7d.currentStreak).toBe(2); // 12-23 + 12-24 consecutive ending yesterday
    expect(stats7d.taskStats).toHaveLength(1);
    expect(stats7d.taskStats[0].subtasks[0].title).toBe('18:00-19:00 散步');
    expect(stats7d.taskStats[0].subtasks[0].completedDays).toBe(2);
    expect(stats7d.taskStats[0].subtasks[0].totalDays).toBe(2);

    // All range includes 2026-11-10, merges renamed walk task across 3 days, and preserves deleted task
    const statsAll = computeDailyStats(ws, { range: 'all', todayDateKey: '2026-12-25' });
    expect(statsAll.recordedDays).toBe(3);
    expect(statsAll.averagePercentage).toBe(83);
    expect(statsAll.fullCompletionDays).toBe(2);
    const sport = statsAll.taskStats.find((t) => t.id === 'daily-m-sport')!;
    expect(sport.removedFromTemplate).toBe(false);
    expect(sport.subtasks[0].title).toBe('18:00-19:00 散步');
    expect(sport.subtasks[0].completedDays).toBe(3);
    expect(sport.subtasks[0].totalDays).toBe(3);
    expect(sport.subtasks[0].percentage).toBe(100);

    const deletedTask = statsAll.taskStats.find((t) => t.id === 'daily-m-deleted')!;
    expect(deletedTask.removedFromTemplate).toBe(true);
    expect(deletedTask.totalDays).toBe(1);
    expect(deletedTask.completedDays).toBe(0);
    expect(deletedTask.subtasks[0].removedFromTemplate).toBe(true);
  });

  it('computes board-scoped and all-boards reverse-chronological month-grouped archived task timelines', () => {
    const ws = makeAnalyticsWorkspace([]);

    const mainTimeline = computeArchivedTaskTimeline(ws, { boardId: 'main' });
    expect(mainTimeline.totalCount).toBe(2);
    expect(mainTimeline.months.map((m) => m.monthKey)).toEqual(['2026-12', '2026-11']);
    expect(mainTimeline.items.map((i) => i.task.id)).toEqual(['am-1', 'am-2']);
    expect(mainTimeline.items[0].subtaskCompleted).toBe(2);
    expect(mainTimeline.items[0].subtaskTotal).toBe(2);

    const allTimeline = computeArchivedTaskTimeline(ws, { boardId: 'all' });
    expect(allTimeline.totalCount).toBe(3);
    expect(allTimeline.items.map((i) => i.task.id)).toEqual(['am-3', 'am-1', 'am-2']);
    expect(allTimeline.items[0].boardName).toBe('小看板A');
    expect(allTimeline.months[0].items).toHaveLength(2);
  });

  it('handles empty records, live today streak extension/break, and all four recentDots statuses', () => {
    const emptyWs = makeAnalyticsWorkspace([]);
    const emptyStats = computeDailyStats(emptyWs, { range: '30d', todayDateKey: '2026-12-25' });
    expect(emptyStats.recordedDays).toBe(0);
    expect(emptyStats.averagePercentage).toBe(0);
    expect(emptyStats.fullCompletionDays).toBe(0);
    expect(emptyStats.currentStreak).toBe(0);
    expect(emptyStats.taskStats).toEqual([]);

    // Four historical records covering done, partial, missed, and absent for daily-m-water
    const records: DailyArchiveRecord[] = [
      {
        date: '2026-12-21',
        archivedAt: '2026-12-22T00:00:00.000Z',
        completed: 1,
        total: 1,
        percentage: 100,
        majorTasks: [
          {
            id: 'daily-m-sport',
            title: '运动',
            color: '#34D399',
            completed: true,
            subtasks: [{ id: 'daily-s-sport-walk', title: '走路', completed: true }]
          }
        ]
      },
      {
        date: '2026-12-22',
        archivedAt: '2026-12-23T00:00:00.000Z',
        completed: 0,
        total: 2,
        percentage: 0,
        majorTasks: [
          {
            id: 'daily-m-water',
            title: '喝水',
            color: '#38BDF8',
            completed: false,
            subtasks: [
              { id: 'daily-s-water-am', title: '早上', completed: false },
              { id: 'daily-s-water-pm', title: '下午', completed: false }
            ]
          }
        ]
      },
      {
        date: '2026-12-23',
        archivedAt: '2026-12-24T00:00:00.000Z',
        completed: 1,
        total: 2,
        percentage: 50,
        majorTasks: [
          {
            id: 'daily-m-water',
            title: '喝水',
            color: '#38BDF8',
            completed: false,
            subtasks: [
              { id: 'daily-s-water-am', title: '早上', completed: true },
              { id: 'daily-s-water-pm', title: '下午', completed: false }
            ]
          }
        ]
      },
      {
        date: '2026-12-24',
        archivedAt: '2026-12-25T00:00:00.000Z',
        completed: 2,
        total: 2,
        percentage: 100,
        majorTasks: [
          {
            id: 'daily-m-water',
            title: '喝水',
            color: '#38BDF8',
            completed: true,
            subtasks: [
              { id: 'daily-s-water-am', title: '早上', completed: true },
              { id: 'daily-s-water-pm', title: '下午', completed: true }
            ]
          }
        ]
      }
    ];

    const ws = makeAnalyticsWorkspace(records);
    const statsBeforeToday = computeDailyStats(ws, { range: '7d', todayDateKey: '2026-12-25' });
    // 12-24 (100%) + 12-23 (50% > 0) = 2 consecutive checked-in days ending yesterday; 12-22 was 0%
    expect(statsBeforeToday.currentStreak).toBe(2);

    const water = statsBeforeToday.taskStats.find((t) => t.id === 'daily-m-water')!;
    expect(water.recentDots.map((d) => d.status)).toEqual([
      'absent',
      'missed',
      'partial',
      'done'
    ]);

    // Completing at least one task today extends streak to 3
    const wsWithTodayDone: WorkspaceData = {
      ...ws,
      boards: ws.boards.map((b) =>
        b.kind === 'daily'
          ? {
              ...b,
              majorTasks: b.majorTasks.map((mt, idx) =>
                idx === 0
                  ? { ...mt, subtasks: mt.subtasks.map((st) => ({ ...st, completed: true })) }
                  : mt
              )
            }
          : b
      )
    };
    const statsWithToday = computeDailyStats(wsWithTodayDone, {
      range: '7d',
      todayDateKey: '2026-12-25'
    });
    expect(statsWithToday.currentStreak).toBe(3);

    // Skipping a full day (today is 12-26 with no 12-25 record and nothing done today) breaks streak to 0
    const statsBroken = computeDailyStats(ws, { range: '7d', todayDateKey: '2026-12-26' });
    expect(statsBroken.currentStreak).toBe(0);
  });
});
