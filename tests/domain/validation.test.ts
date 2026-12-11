import { describe, expect, it } from 'vitest';
import {
  createStarterWorkspace,
  createWorkspaceBackup,
  validateAiSettings,
  validateAndConvertBackup,
  validateWorkspaceData
} from '../../src/domain/validation';

describe('workspace and backup validation', () => {
  it('generates a valid starter workspace with example tasks', () => {
    const starter = createStarterWorkspace('2026-01-01T00:00:00.000Z');
    const validated = validateWorkspaceData(starter);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.data.boards).toHaveLength(1);
      expect(validated.data.boards[0].majorTasks.length).toBeGreaterThanOrEqual(2);
      expect(validated.data.activeBoardId).toBe(validated.data.boards[0].id);
    }
  });

  it('creates a portable backup without sensitive keys and validates round-trip import', () => {
    const starter = createStarterWorkspace('2026-01-01T00:00:00.000Z');
    const backup = createWorkspaceBackup(starter, '2026-01-02T00:00:00.000Z');
    expect('apiKey' in backup).toBe(false);
    expect('aiSettings' in backup).toBe(false);

    const restored = validateAndConvertBackup(backup, 'light');
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.data.theme).toBe('light');
      expect(restored.data.boards).toEqual(starter.boards);
      expect(restored.data.ideas).toEqual(starter.ideas);
    }

    // Legacy workspace/backup JSON without `ideas` field remains valid and defaults to []
    const legacyWorkspace = { ...starter } as Record<string, unknown>;
    delete legacyWorkspace.ideas;
    const legacyValidated = validateWorkspaceData(legacyWorkspace);
    expect(legacyValidated.ok).toBe(true);
    if (legacyValidated.ok) {
      expect(legacyValidated.data.ideas).toEqual([]);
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
