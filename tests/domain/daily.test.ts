import { describe, expect, it } from 'vitest';
import {
  createDefaultDailyBoard,
  DAILY_BOARD_ID,
  formatLocalDateKey,
  getDailyBoard,
  isDailyBoard,
  isValidDateKey,
  rolloverDailyBoardIfNeeded
} from '../../src/domain/daily';
import { DEFAULT_SUBTASK_CARD_WIDTH, type WorkspaceData } from '../../src/domain/types';

function makeWorkspace(activeDate: string): WorkspaceData {
  const dailyBoard = createDefaultDailyBoard('2026-12-23T08:00:00.000Z');
  return {
    schemaVersion: 1,
    activeBoardId: 'main-board',
    theme: 'dark',
    subtaskCardWidth: DEFAULT_SUBTASK_CARD_WIDTH,
    boards: [
      {
        id: 'main-board',
        name: '主看板',
        kind: 'normal',
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-23T08:00:00.000Z',
        archived: false,
        archivedAt: null,
        majorTasks: [],
        archivedMajorTasks: []
      },
      dailyBoard
    ],
    ideas: [],
    daily: {
      activeDate,
      records: []
    }
  };
}

describe('daily board domain engine', () => {
  it('formats local date keys and validates calendar dates accurately', () => {
    expect(formatLocalDateKey(new Date(2026, 0, 5, 23, 59, 59))).toBe('2026-01-05');
    expect(isValidDateKey('2026-12-25')).toBe(true);
    expect(isValidDateKey('2026-02-30')).toBe(false);
    expect(isValidDateKey('2026-12-5')).toBe(false);
  });

  it('pre-seeds the default Daily Board with the 4 planned task groups', () => {
    const board = createDefaultDailyBoard('2026-12-25T00:00:00.000Z');
    expect(board.id).toBe(DAILY_BOARD_ID);
    expect(isDailyBoard(board)).toBe(true);
    expect(board.majorTasks.map((t) => t.title)).toEqual(['运动', '娱乐', '喝水', '定时任务']);
    expect(board.majorTasks[0].subtasks.map((s) => s.title)).toEqual(['18.00-19.00走路']);
    expect(board.majorTasks[1].subtasks.map((s) => s.title)).toEqual(['游戏1', '游戏2', '游戏3']);
    expect(board.majorTasks[2].subtasks.map((s) => s.title)).toEqual(['早上', '下午', '晚上']);
    expect(board.majorTasks[3].subtasks.map((s) => s.title)).toEqual(['SVN更新', '定时程序检查']);
    expect(board.majorTasks.every((m) => !m.completed && m.subtasks.every((s) => !s.completed))).toBe(
      true
    );
  });

  it('does not roll over on the same local calendar date', () => {
    const ws = makeWorkspace('2026-12-25');
    const result = rolloverDailyBoardIfNeeded(ws, new Date(2026, 11, 25, 23, 55, 0));
    expect(result.rolledOver).toBe(false);
    expect(result.workspace.daily?.records).toHaveLength(0);
    expect(result.workspace.daily?.activeDate).toBe('2026-12-25');
  });

  it('archives previous day snapshot and resets completion states while preserving stable IDs and edits', () => {
    const ws = makeWorkspace('2026-12-24');
    const daily = getDailyBoard(ws)!;
    // Mark some subtasks done and rename one to verify single-track template + stable ID preservation
    daily.majorTasks[0].subtasks[0].completed = true;
    daily.majorTasks[0].subtasks[0].completedAt = '2026-12-24T11:00:00.000Z';
    daily.majorTasks[0].subtasks[0].title = '18:00-19:00 散步';
    daily.majorTasks[2].subtasks[0].completed = true;
    daily.majorTasks[3].subtasks[0].completed = true;

    const result = rolloverDailyBoardIfNeeded(ws, new Date(2026, 11, 25, 0, 0, 5));
    expect(result.rolledOver).toBe(true);
    expect(result.archivedRecord?.date).toBe('2026-12-24');
    expect(result.archivedRecord?.completed).toBe(3);
    expect(result.archivedRecord?.total).toBe(9);
    expect(result.archivedRecord?.percentage).toBe(33);
    expect(result.workspace.daily?.activeDate).toBe('2026-12-25');
    expect(result.workspace.daily?.records).toHaveLength(1);

    const nextDaily = getDailyBoard(result.workspace)!;
    expect(nextDaily.majorTasks[0].subtasks[0].id).toBe('daily-s-sport-walk');
    expect(nextDaily.majorTasks[0].subtasks[0].title).toBe('18:00-19:00 散步');
    expect(nextDaily.majorTasks[0].subtasks[0].completed).toBe(false);
    expect(nextDaily.majorTasks[0].subtasks[0].completedAt).toBeUndefined();
    expect(nextDaily.majorTasks[2].subtasks[0].completed).toBe(false);
  });

  it('handles multi-day offline gaps with Strategy 1 (only archives last active day, no 0% gap records)', () => {
    const ws = makeWorkspace('2026-12-18'); // Friday
    const daily = getDailyBoard(ws)!;
    daily.majorTasks[2].subtasks.forEach((s) => {
      s.completed = true;
    });

    // Reopened Monday 2026-12-21
    const result = rolloverDailyBoardIfNeeded(ws, new Date(2026, 11, 21, 9, 30, 0));
    expect(result.rolledOver).toBe(true);
    expect(result.workspace.daily?.activeDate).toBe('2026-12-21');
    expect(result.workspace.daily?.records).toHaveLength(1);
    expect(result.workspace.daily?.records[0].date).toBe('2026-12-18');
    expect(result.workspace.daily?.records[0].completed).toBe(3);

    // Calling again on the same day is strictly idempotent
    const second = rolloverDailyBoardIfNeeded(result.workspace, new Date(2026, 11, 21, 10, 0, 0));
    expect(second.rolledOver).toBe(false);
    expect(second.workspace.daily?.records).toHaveLength(1);
  });
});
