import { describe, expect, it } from 'vitest';
import { DAILY_BOARD_ID, isDailyBoard } from '../../src/domain/daily';
import {
  createStarterWorkspace,
  createWorkspaceBackup,
  validateAiSettings,
  validateAndConvertBackup,
  validateWorkspaceData
} from '../../src/domain/validation';

describe('workspace and backup validation', () => {
  it('generates a valid starter workspace with example tasks and built-in daily board', () => {
    const starter = createStarterWorkspace('2026-01-01T00:00:00.000Z');
    const validated = validateWorkspaceData(starter);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.data.boards).toHaveLength(2);
      const normalBoards = validated.data.boards.filter((b) => !isDailyBoard(b));
      const dailyBoards = validated.data.boards.filter((b) => isDailyBoard(b));
      expect(normalBoards).toHaveLength(1);
      expect(dailyBoards).toHaveLength(1);
      expect(dailyBoards[0].id).toBe(DAILY_BOARD_ID);
      expect(dailyBoards[0].majorTasks.map((t) => t.title)).toEqual([
        '运动',
        '娱乐',
        '喝水',
        '定时任务'
      ]);
      expect(normalBoards[0].majorTasks.length).toBeGreaterThanOrEqual(2);
      expect(validated.data.activeBoardId).toBe(normalBoards[0].id);
      expect(validated.data.daily?.records).toEqual([]);
    }
  });

  it('creates a portable backup without sensitive keys and validates round-trip import including daily & archived tasks', () => {
    const starter = createStarterWorkspace('2026-01-01T00:00:00.000Z');
    starter.boards[0].archivedMajorTasks = [
      {
        id: 'arch-m1',
        title: '已完成里程碑',
        color: '#34D399',
        createdAt: '2026-01-01T00:00:00.000Z',
        completedAt: '2026-01-02T00:00:00.000Z',
        archivedAt: '2026-01-02T01:00:00.000Z',
        subtasks: [{ id: 'arch-s1', title: '子项1', completed: true, completedAt: '2026-01-02T00:00:00.000Z' }]
      }
    ];
    starter.daily = {
      activeDate: '2026-01-03',
      records: [
        {
          date: '2026-01-02',
          archivedAt: '2026-01-03T00:00:01.000Z',
          completed: 2,
          total: 2,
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
        }
      ]
    };

    const backup = createWorkspaceBackup(starter, '2026-01-03T08:00:00.000Z');
    expect('apiKey' in backup).toBe(false);
    expect('aiSettings' in backup).toBe(false);

    const restored = validateAndConvertBackup(backup, 'light');
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.data.theme).toBe('light');
      expect(restored.data.boards).toEqual(starter.boards);
      expect(restored.data.ideas).toEqual(starter.ideas);
      expect(restored.data.daily).toEqual(starter.daily);
    }
  });

  it('upgrades legacy schemaVersion 1 workspaces without daily board, timestamps, or ideas seamlessly', () => {
    const legacyWorkspace = {
      schemaVersion: 1,
      activeBoardId: 'legacy-b1',
      theme: 'dark',
      boards: [
        {
          id: 'legacy-b1',
          name: '主看板',
          createdAt: '2025-11-01T00:00:00.000Z',
          updatedAt: '2025-11-01T00:00:00.000Z',
          majorTasks: [
            {
              id: 'm1',
              title: '老任务',
              color: '#38BDF8',
              completed: false,
              collapsed: false,
              position: { x: 10, y: 20 },
              subtasks: [{ id: 's1', title: '老子任务', completed: true, position: { x: 300, y: 20 } }]
            }
          ]
        }
      ]
    };

    const validated = validateWorkspaceData(legacyWorkspace);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.data.ideas).toEqual([]);
      expect(validated.data.activeBoardId).toBe('legacy-b1');
      expect(validated.data.boards).toHaveLength(2);
      expect(validated.data.boards[0].kind).toBe('normal');
      expect(validated.data.boards[0].archivedMajorTasks).toEqual([]);
      expect(isDailyBoard(validated.data.boards[1])).toBe(true);
      expect(validated.data.boards[1].majorTasks).toHaveLength(4);
      expect(validated.data.daily?.records).toEqual([]);
    }
  });

  it('rejects malformed workspace and backup payloads', () => {
    expect(validateWorkspaceData(null).ok).toBe(false);
    expect(validateWorkspaceData({ schemaVersion: 2, theme: 'dark', boards: [] }).ok).toBe(false);
    expect(validateWorkspaceData({ schemaVersion: 1, theme: 'dark', boards: [] }).ok).toBe(false);

    expect(validateAndConvertBackup({ schemaVersion: 1, boards: [{ id: '', name: '' }] }).ok).toBe(
      false
    );
    expect(
      validateAndConvertBackup({
        schemaVersion: 1,
        boards: [
          {
            id: 'b1',
            name: 'Board',
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
            majorTasks: [
              {
                id: 'm1',
                title: 'Major',
                color: '#fff',
                completed: false,
                collapsed: false,
                position: { x: Number.NaN, y: 0 },
                subtasks: []
              }
            ]
          }
        ]
      }).ok
    ).toBe(false);
  });

  it('normalizes AI settings safely', () => {
    expect(validateAiSettings(null)).toEqual({ baseUrl: '', apiKey: '', model: '' });
    expect(
      validateAiSettings({
        baseUrl: ' https://api.example.com/v1 ',
        apiKey: ' sk-test ',
        model: ' gpt-4o-mini '
      })
    ).toEqual({
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini'
    });
  });
});
