import { describe, expect, it } from 'vitest';
import {
  copyBoard,
  copyMajorTaskSnapshotToBoard,
  copyMajorTasksToBoard
} from '../../src/domain/copy';
import { getGraphBottomY, autoLayoutMajorTasks } from '../../src/domain/layout';
import type { Board, MajorTask, WorkspaceData } from '../../src/domain/types';
import { validateWorkspaceData } from '../../src/domain/validation';

const NOW = '2026-06-01T00:00:00.000Z';

function major(id: string, title: string, completed = false): MajorTask {
  return {
    id,
    title,
    color: '#38BDF8',
    completed,
    collapsed: false,
    position: { x: 0, y: 0 },
    subtasks: []
  };
}

function makeWorkspace(): WorkspaceData {
  const boardA: Board = {
    id: 'board-a',
    name: 'Board A',
    createdAt: NOW,
    updatedAt: NOW,
    archived: false,
    archivedAt: null,
    majorTasks: autoLayoutMajorTasks([
      {
        ...major('m1', 'Major One'),
        subtasks: [
          { id: 's1', title: 'Sub one', completed: true, position: { x: 0, y: 0 } },
          { id: 's2', title: 'Sub two', completed: false, position: { x: 0, y: 0 } },
          { id: 's3', title: 'Sub three', completed: true, position: { x: 0, y: 0 } }
        ],
        collapsed: true
      },
      major('m2', 'Standalone', true)
    ])
  };
  const boardB: Board = {
    id: 'board-b',
    name: 'Board B',
    createdAt: NOW,
    updatedAt: NOW,
    archived: false,
    archivedAt: null,
    majorTasks: autoLayoutMajorTasks([
      {
        ...major('bm1', 'Target Existing'),
        subtasks: [{ id: 'bs1', title: 'Target Sub', completed: true, position: { x: 0, y: 0 } }]
      }
    ])
  };
  const result = validateWorkspaceData({
    schemaVersion: 1,
    activeBoardId: 'board-a',
    theme: 'dark',
    subtaskCardWidth: 360,
    boards: [boardA, boardB],
    ideas: []
  });
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

function seqIdFactory(): (prefix: string) => string {
  let counter = 0;
  return (prefix: string) => `${prefix}-copy-${++counter}`;
}

function allIds(workspace: WorkspaceData): string[] {
  const ids: string[] = [];
  for (const board of workspace.boards) {
    ids.push(board.id);
    for (const task of board.majorTasks) {
      ids.push(task.id);
      for (const sub of task.subtasks) ids.push(sub.id);
    }
  }
  return ids;
}

function assertUnique(ids: string[]): void {
  expect(new Set(ids).size).toBe(ids.length);
}

describe('copyMajorTasksToBoard', () => {
  it('deep-copies a branch into the same board with fresh IDs, reset completion, preserved structure and non-overlapping layout', () => {
    const original = makeWorkspace();
    const originalSnapshot = JSON.stringify(original);
    const sourceBoard = original.boards[0];
    const previousBottom = getGraphBottomY(sourceBoard.majorTasks)!;

    const result = copyMajorTasksToBoard(
      original,
      {
        sourceBoardId: 'board-a',
        majorTaskIds: ['m1'],
        targetBoardId: 'board-a'
      },
      { now: '2026-06-02T00:00:00.000Z', generateId: seqIdFactory() }
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(JSON.stringify(original)).toBe(originalSnapshot);

    const board = result.workspace.boards.find((b) => b.id === 'board-a')!;
    expect(board.majorTasks).toHaveLength(sourceBoard.majorTasks.length + 1);
    const copy = board.majorTasks[board.majorTasks.length - 1];
    const source = sourceBoard.majorTasks[0];

    expect(copy.id).not.toBe(source.id);
    expect(copy.title).toBe(source.title);
    expect(copy.color).toBe(source.color);
    expect(copy.collapsed).toBe(true);
    expect(copy.completed).toBe(false);
    expect(copy.subtasks.map((s) => s.title)).toEqual(['Sub one', 'Sub two', 'Sub three']);
    expect(copy.subtasks.map((s) => s.id)).not.toEqual(source.subtasks.map((s) => s.id));
    expect(copy.subtasks.every((s) => s.completed === false)).toBe(true);
    expect(copy.subtasks[0].position.y).toBeGreaterThan(previousBottom);

    assertUnique(allIds(result.workspace));
    expect(result.data.copiedMajorTaskIds).toEqual([copy.id]);
    expect(result.data.targetBoardId).toBe('board-a');
    expect(board.updatedAt).toBe('2026-06-02T00:00:00.000Z');
  });

  it('copies a standalone branch into another existing board without touching the source', () => {
    const original = makeWorkspace();
    const result = copyMajorTasksToBoard(
      original,
      {
        sourceBoardId: 'board-a',
        majorTaskIds: ['m2'],
        targetBoardId: 'board-b'
      },
      { generateId: seqIdFactory() }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const source = original.boards[0];
    expect(result.workspace.boards[0].majorTasks).toEqual(source.majorTasks);
    const target = result.workspace.boards.find((b) => b.id === 'board-b')!;
    expect(target.majorTasks).toHaveLength(2);
    expect(target.majorTasks[1].title).toBe('Standalone');
    expect(target.majorTasks[1].completed).toBe(false);
    expect(target.majorTasks[1].id).not.toBe('m2');
    expect(target.majorTasks[0]).toEqual(original.boards[1].majorTasks[0]);
    assertUnique(allIds(result.workspace));
  });

  it('preserves completion state when keepStatus is true', () => {
    const original = makeWorkspace();
    const result = copyMajorTasksToBoard(
      original,
      {
        sourceBoardId: 'board-a',
        majorTaskIds: ['m1', 'm2'],
        targetBoardId: 'board-a',
        keepStatus: true
      },
      { generateId: seqIdFactory() }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const board = result.workspace.boards[0];
    const copied = board.majorTasks.slice(-2);
    expect(copied[0].subtasks.map((s) => s.completed)).toEqual([true, false, true]);
    expect(copied[1].completed).toBe(true);
  });

  it('creates a new active board when newBoardName is provided', () => {
    const original = makeWorkspace();
    const result = copyMajorTasksToBoard(
      original,
      {
        sourceBoardId: 'board-a',
        majorTaskIds: ['m1'],
        newBoardName: 'Copy Destination'
      },
      { now: NOW, generateId: seqIdFactory() }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.workspace.boards).toHaveLength(original.boards.length + 1);
    expect(result.workspace.activeBoardId).toBe(result.data.createdBoardId);
    const created = result.workspace.boards.find((b) => b.id === result.data.createdBoardId)!;
    expect(created.name).toBe('Copy Destination');
    expect(created.majorTasks).toHaveLength(1);
    expect(created.majorTasks[0].title).toBe('Major One');
    expect(created.majorTasks[0].id).not.toBe('m1');
    expect(created.majorTasks[0].subtasks).toHaveLength(3);
    // Original board remains unchanged
    expect(result.workspace.boards[0].majorTasks).toEqual(original.boards[0].majorTasks);
    assertUnique(allIds(result.workspace));
  });

  it('keeps IDs globally unique across repeated copies', () => {
    let workspace = makeWorkspace();
    const seen = new Set(allIds(workspace));
    const originalIds = allIds(workspace);
    const generateId = seqIdFactory();
    for (let i = 0; i < 3; i++) {
      const result = copyMajorTasksToBoard(
        workspace,
        { sourceBoardId: 'board-a', majorTaskIds: ['m1'], targetBoardId: 'board-a' },
        { generateId }
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      workspace = result.workspace;
      const ids = allIds(workspace);
      for (const id of ids) {
        // Every ID is unique among all current entities
        expect(ids.filter((x) => x === id)).toHaveLength(1);
      }
      const newIds = ids.filter((id) => !seen.has(id));
      expect(newIds.length).toBeGreaterThan(0);
      newIds.forEach((id) => seen.add(id));
    }
    expect(originalIds.every((id) => seen.has(id))).toBe(true);
  });

  it('rejects invalid parameters and missing targets', () => {
    const original = makeWorkspace();
    const missingBoard = copyMajorTasksToBoard(original, {
      sourceBoardId: 'nope',
      majorTaskIds: ['m1'],
      targetBoardId: 'board-a'
    });
    expect(missingBoard.ok).toBe(false);
    if (!missingBoard.ok) expect(missingBoard.code).toBe('BOARD_NOT_FOUND');

    const missingTask = copyMajorTasksToBoard(original, {
      sourceBoardId: 'board-a',
      majorTaskIds: ['missing'],
      targetBoardId: 'board-a'
    });
    expect(missingTask.ok).toBe(false);
    if (!missingTask.ok) expect(missingTask.code).toBe('MAJOR_TASK_NOT_FOUND');

    const noTarget = copyMajorTasksToBoard(original, {
      sourceBoardId: 'board-a',
      majorTaskIds: ['m1']
    });
    expect(noTarget.ok).toBe(false);
    if (!noTarget.ok) expect(noTarget.code).toBe('INVALID_ARGUMENT');

    const bothTargets = copyMajorTasksToBoard(original, {
      sourceBoardId: 'board-a',
      majorTaskIds: ['m1'],
      targetBoardId: 'board-b',
      newBoardName: 'X'
    });
    expect(bothTargets.ok).toBe(false);
    if (!bothTargets.ok) expect(bothTargets.code).toBe('INVALID_ARGUMENT');

    const blankName = copyMajorTasksToBoard(original, {
      sourceBoardId: 'board-a',
      majorTaskIds: ['m1'],
      newBoardName: '   '
    });
    expect(blankName.ok).toBe(false);
    if (!blankName.ok) expect(blankName.code).toBe('INVALID_ARGUMENT');

    const archivedTarget = {
      ...original,
      boards: original.boards.map((b) =>
        b.id === 'board-b' ? { ...b, archived: true, archivedAt: NOW } : b
      )
    };
    const targetGuard = copyMajorTasksToBoard(archivedTarget, {
      sourceBoardId: 'board-a',
      majorTaskIds: ['m1'],
      targetBoardId: 'board-b'
    });
    expect(targetGuard.ok).toBe(false);
    if (!targetGuard.ok) expect(targetGuard.code).toBe('GUARD_BLOCKED');
  });
});

describe('copyMajorTaskSnapshotToBoard', () => {
  it('pastes a captured branch snapshot into the active board with fresh IDs', () => {
    const original = makeWorkspace();
    const snapshotBranch = JSON.parse(JSON.stringify(original.boards[0].majorTasks[0])) as MajorTask;
    const result = copyMajorTaskSnapshotToBoard(
      original,
      { majorTasks: [snapshotBranch], targetBoardId: 'board-b', keepStatus: false },
      { generateId: seqIdFactory() }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const target = result.workspace.boards[1];
    expect(target.majorTasks).toHaveLength(2);
    const pasted = target.majorTasks[1];
    expect(pasted.title).toBe('Major One');
    expect(pasted.id).not.toBe(snapshotBranch.id);
    expect(pasted.subtasks.every((s) => s.completed === false)).toBe(true);
    // Writes into the target board while its array object is replaced cleanly
    expect(result.workspace.boards[1].majorTasks).toEqual(target.majorTasks);
  });
});

describe('copyBoard', () => {
  it('duplicates an entire board as a new active board preserving task order and resetting status', () => {
    const original = makeWorkspace();
    const sourceBoard = original.boards[0];
    const result = copyBoard(
      original,
      { sourceBoardId: 'board-a', mode: 'new-board', newBoardName: 'Board A Copy' },
      { now: NOW, generateId: seqIdFactory() }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.workspace.boards).toHaveLength(original.boards.length + 1);
    const created = result.workspace.boards.find((b) => b.id === result.data.createdBoardId)!;
    expect(created.name).toBe('Board A Copy');
    expect(created.archived).toBe(false);
    expect(result.workspace.activeBoardId).toBe(created.id);
    expect(created.majorTasks.map((t) => t.title)).toEqual(
      sourceBoard.majorTasks.map((t) => t.title)
    );
    expect(created.majorTasks.map((t) => t.id)).not.toEqual(
      sourceBoard.majorTasks.map((t) => t.id)
    );
    for (const task of created.majorTasks) {
      expect(task.completed).toBe(false);
      expect(task.subtasks.every((s) => s.completed === false)).toBe(true);
    }
    expect(result.workspace.boards[0].majorTasks).toEqual(sourceBoard.majorTasks);
    assertUnique(allIds(result.workspace));
  });

  it('uses a default name when newBoardName is omitted', () => {
    const original = makeWorkspace();
    const result = copyBoard(original, { sourceBoardId: 'board-a', mode: 'new-board' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.boardName).toBe('Board A 副本');
  });

  it('merge-copies all major task branches into another other active board without overlap', () => {
    const original = makeWorkspace();
    const targetBefore = original.boards[1];
    const previousBottom = getGraphBottomY(targetBefore.majorTasks)!;
    const result = copyBoard(
      original,
      {
        sourceBoardId: 'board-a',
        mode: 'merge-into',
        targetBoardId: 'board-b',
        keepStatus: true
      },
      { generateId: seqIdFactory() }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const target = result.workspace.boards[1];
    expect(result.data.boardId).toBe('board-b');
    expect(target.majorTasks).toHaveLength(targetBefore.majorTasks.length + 2);
    const appended = target.majorTasks.slice(targetBefore.majorTasks.length);
    expect(appended.map((t) => t.title)).toEqual(['Major One', 'Standalone']);
    for (const task of appended) {
      expect(task.position.y).toBeGreaterThan(previousBottom);
    }
    expect(appended[0].subtasks.map((s) => s.completed)).toEqual([true, false, true]);
    expect(appended[1].completed).toBe(true);
    expect(target.majorTasks[0]).toEqual(targetBefore.majorTasks[0]);
    expect(result.workspace.activeBoardId).toBe('board-a');
    assertUnique(allIds(result.workspace));
  });

  it('rejects merging into itself and copying from a missing source', () => {
    const original = makeWorkspace();
    const selfMerge = copyBoard(original, {
      sourceBoardId: 'board-a',
      mode: 'merge-into',
      targetBoardId: 'board-a'
    });
    expect(selfMerge.ok).toBe(false);
    if (!selfMerge.ok) expect(selfMerge.code).toBe('INVALID_ARGUMENT');

    const missing = copyBoard(original, { sourceBoardId: 'nope', mode: 'new-board' });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('BOARD_NOT_FOUND');
  });
});