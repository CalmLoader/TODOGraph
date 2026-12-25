import { describe, expect, it } from 'vitest';
import { createHash } from 'crypto';
import {
  REVISION_HEX_LENGTH,
  canonicalStringify,
  computeWorkspaceRevision,
  sha256Hex
} from '../../src/domain/revision';
import { createStarterWorkspace, validateWorkspaceData } from '../../src/domain/validation';
import type { WorkspaceData } from '../../src/domain/types';

describe('workspace revision hashing', () => {
  it('implements SHA-256 compatible hashing for known vectors', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    const long = 'a'.repeat(1000);
    expect(sha256Hex(long)).toBe(createHash('sha256').update(long, 'utf8').digest('hex'));
    const chinese = '复制看板与任务分支 TODOGraph 🚀';
    expect(sha256Hex(chinese)).toBe(
      createHash('sha256').update(chinese, 'utf8').digest('hex')
    );
  });

  it('produces a deterministic 16-char hex revision for equivalent data', () => {
    const base = createStarterWorkspace('2026-01-01T00:00:00.000Z');
    const first = computeWorkspaceRevision(base);
    expect(first).toMatch(new RegExp(`^[0-9a-f]{${REVISION_HEX_LENGTH}}$`));
    expect(computeWorkspaceRevision(base)).toBe(first);

    // Rebuild the same data with reordered object keys at every level.
    const reordered: WorkspaceData = {
      daily: base.daily
        ? {
            records: base.daily.records,
            activeDate: base.daily.activeDate
          }
        : undefined,
      ideas: base.ideas.map((idea) => ({
        updatedAt: idea.updatedAt,
        createdAt: idea.createdAt,
        content: idea.content,
        id: idea.id
      })),
      boards: base.boards.map((board) => ({
        archivedMajorTasks: board.archivedMajorTasks,
        majorTasks: board.majorTasks.map((task) => ({
          subtasks: task.subtasks.map((sub) => ({
            ...(sub.completedAt ? { completedAt: sub.completedAt } : {}),
            position: { y: sub.position.y, x: sub.position.x },
            completed: sub.completed,
            title: sub.title,
            id: sub.id
          })),
          ...(task.completedAt ? { completedAt: task.completedAt } : {}),
          ...(task.createdAt ? { createdAt: task.createdAt } : {}),
          position: { y: task.position.y, x: task.position.x },
          collapsed: task.collapsed,
          completed: task.completed,
          color: task.color,
          title: task.title,
          id: task.id
        })),
        kind: board.kind,
        updatedAt: board.updatedAt,
        createdAt: board.createdAt,
        name: board.name,
        id: board.id,
        archivedAt: board.archivedAt,
        archived: board.archived
      })),
      subtaskCardWidth: base.subtaskCardWidth,
      theme: base.theme,
      activeBoardId: base.activeBoardId,
      schemaVersion: base.schemaVersion
    };

    expect(computeWorkspaceRevision(reordered)).toBe(first);
    // Canonical serialization is independent of key insertion order.
    expect(canonicalStringify({ b: 1, a: 2 })).toBe(canonicalStringify({ a: 2, b: 1 }));
    expect(canonicalStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('normalizes through workspace validation before hashing', () => {
    const base = createStarterWorkspace('2026-01-01T00:00:00.000Z');
    const withMissingOptionalIdeaField = {
      ...base,
      ideas: undefined
    } as unknown as WorkspaceData;
    const normalized = validateWorkspaceData(withMissingOptionalIdeaField);
    expect(normalized.ok).toBe(true);
    const trimmed: WorkspaceData = { ...base, ideas: [] };
    expect(computeWorkspaceRevision(withMissingOptionalIdeaField)).toBe(
      computeWorkspaceRevision(trimmed)
    );
  });

  it('changes when workspace content changes and rejects invalid payloads', () => {
    const base = createStarterWorkspace('2026-01-01T00:00:00.000Z');
    const original = computeWorkspaceRevision(base);
    const changed: WorkspaceData = {
      ...base,
      boards: [{ ...base.boards[0], name: 'Another Board' }, ...base.boards.slice(1)]
    };
    expect(computeWorkspaceRevision(changed)).not.toBe(original);

    expect(() =>
      computeWorkspaceRevision({ ...base, schemaVersion: 99 } as unknown as WorkspaceData)
    ).toThrow(/Cannot compute workspace revision/);
  });
});