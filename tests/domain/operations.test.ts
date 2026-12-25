import { describe, expect, it } from 'vitest';
import * as ops from '../../src/domain/operations';
import { autoLayoutMajorTasks } from '../../src/domain/layout';
import type { Board, WorkspaceData } from '../../src/domain/types';
import { validateWorkspaceData } from '../../src/domain/validation';

const NOW = '2026-01-01T00:00:00.000Z';

function makeBoard(id: string, name: string, extra?: Partial<Board>): Board {
  return {
    id,
    name,
    createdAt: NOW,
    updatedAt: NOW,
    archived: false,
    archivedAt: null,
    majorTasks: [],
    ...extra
  };
}

function makeWorkspace(): WorkspaceData {
  const board1: Board = makeBoard('b1', 'Board One', {
    majorTasks: autoLayoutMajorTasks([
      {
        id: 'm1',
        title: 'Alpha',
        color: '#38BDF8',
        completed: false,
        collapsed: false,
        position: { x: 0, y: 0 },
        subtasks: [
          { id: 's1', title: 'Step one', completed: true, position: { x: 0, y: 0 } },
          { id: 's2', title: 'Step two', completed: false, position: { x: 0, y: 0 } }
        ]
      },
      {
        id: 'm2',
        title: 'Beta',
        color: '#A78BFA',
        completed: false,
        collapsed: false,
        position: { x: 0, y: 0 },
        subtasks: []
      }
    ])
  });
  const board2 = makeBoard('b2', 'Board Two');
  const result = validateWorkspaceData({
    schemaVersion: 1,
    activeBoardId: 'b1',
    theme: 'dark',
    subtaskCardWidth: 360,
    boards: [board1, board2],
    ideas: [
      { id: 'i1', content: 'Idea one', createdAt: NOW, updatedAt: NOW },
      { id: 'i2', content: 'Second idea', createdAt: NOW, updatedAt: NOW }
    ]
  });
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

function seqIdFactory(): (prefix: string) => string {
  let n = 0;
  return (prefix) => `${prefix}-op-${++n}`;
}

function singleBoardWorkspace(): WorkspaceData {
  const ws = makeWorkspace();
  const result = validateWorkspaceData({
    ...ws,
    activeBoardId: 'b1',
    boards: ws.boards.filter((b) => b.id === 'b1')
  });
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

describe('board operations', () => {
  it('creates boards with trimmed names, activates them and rejects empty names', () => {
    const original = makeWorkspace();
    const before = JSON.stringify(original);
    const res = ops.createBoard(
      original,
      { name: '  New Board  ' },
      { now: '2026-02-01T00:00:00.000Z', generateId: seqIdFactory() }
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(JSON.stringify(original)).toBe(before);
    expect(res.data.boardId).toBe('board-op-1');
    expect(res.workspace.activeBoardId).toBe('board-op-1');
    const created = res.workspace.boards.find((b) => b.id === 'board-op-1')!;
    expect(created.name).toBe('New Board');
    expect(created.createdAt).toBe('2026-02-01T00:00:00.000Z');

    const empty = ops.createBoard(original, { name: '   ' });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe('INVALID_ARGUMENT');
  });

  it('switches, renames, deletes and protects the last active board', () => {
    const ws = makeWorkspace();
    const switched = ops.switchBoard(ws, { boardId: 'b2' });
    expect(switched.ok).toBe(true);
    if (switched.ok) {
      expect(switched.workspace.activeBoardId).toBe('b2');
      expect(switched.data.changed).toBe(true);
    }
    const same = ops.switchBoard(ws, { boardId: 'b1' });
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.data.changed).toBe(false);

    const renamed = ops.renameBoard(ws, { boardId: 'b2', name: '  Renamed  ' });
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.workspace.boards.find((b) => b.id === 'b2')!.name).toBe('Renamed');
    }
    const emptyRename = ops.renameBoard(ws, { boardId: 'b2', name: ' ' });
    expect(emptyRename.ok).toBe(false);
    if (!emptyRename.ok) expect(emptyRename.code).toBe('INVALID_ARGUMENT');

    const single = singleBoardWorkspace();
    const guard = ops.deleteBoard(single, { boardId: 'b1' });
    expect(guard.ok).toBe(false);
    if (!guard.ok) expect(guard.code).toBe('GUARD_BLOCKED');

    const deleted = ops.deleteBoard(ws, { boardId: 'b1' });
    expect(deleted.ok).toBe(true);
    if (deleted.ok) {
      expect(deleted.workspace.activeBoardId).toBe('b2');
      expect(ops.getActiveNormalBoards(deleted.workspace).map((b) => b.id)).toEqual(['b2']);
    }
  });

  it('archives boards, auto-creates a replacement for the last active board, and unarchives', () => {
    const ws = makeWorkspace();
    const archived = ops.archiveBoard(
      ws,
      { boardId: 'b1' },
      { now: '2026-02-02T00:00:00.000Z', generateId: seqIdFactory() }
    );
    expect(archived.ok).toBe(true);
    if (!archived.ok) return;
    expect(archived.workspace.activeBoardId).toBe('b2');
    expect(archived.data.replacementBoardId).toBeNull();
    expect(archived.workspace.boards[0].archived).toBe(true);
    expect(archived.workspace.boards[0].archivedAt).toBe('2026-02-02T00:00:00.000Z');

    const single = singleBoardWorkspace();
    const lastArchived = ops.archiveBoard(
      single,
      { boardId: 'b1' },
      { now: '2026-02-03T00:00:00.000Z', generateId: seqIdFactory() }
    );
    expect(lastArchived.ok).toBe(true);
    if (!lastArchived.ok) return;
    expect(lastArchived.data.replacementBoardId).toBe('board-op-1');
    expect(lastArchived.workspace.activeBoardId).toBe('board-op-1');
    expect(lastArchived.workspace.boards.filter((b) => b.kind !== 'daily')).toHaveLength(2);
    const replacement = lastArchived.workspace.boards.find((b) => b.id === 'board-op-1')!;
    expect(replacement.name).toBe('新看板');
    expect(replacement.archived).toBe(false);

    const already = ops.archiveBoard(lastArchived.workspace, { boardId: 'b1' });
    expect(already.ok).toBe(false);
    if (!already.ok) expect(already.code).toBe('GUARD_BLOCKED');

    const restored = ops.unarchiveBoard(lastArchived.workspace, {
      boardId: 'b1',
      switchTo: true
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.workspace.activeBoardId).toBe('b1');
    expect(restored.workspace.boards.find((b) => b.id === 'b1')!.archived).toBe(false);
    expect(restored.workspace.boards.find((b) => b.id === 'b1')!.archivedAt).toBeNull();

    const notArchived = ops.unarchiveBoard(ws, { boardId: 'b1' });
    expect(notArchived.ok).toBe(false);
    if (!notArchived.ok) expect(notArchived.code).toBe('GUARD_BLOCKED');
  });
});

describe('major task and subtask operations', () => {
  it('performs major task CRUD, completion/collapse toggles, reorder and position updates', () => {
    const ws = makeWorkspace();
    const before = JSON.stringify(ws);

    const added = ops.addMajorTask(
      ws,
      { title: '  Gamma  ' },
      { now: '2026-03-01T00:00:00.000Z', generateId: seqIdFactory() }
    );
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(JSON.stringify(ws)).toBe(before);
    const board = added.workspace.boards[0];
    const gamma = board.majorTasks.find((t) => t.id === 'major-op-1')!;
    expect(gamma.title).toBe('Gamma');
    expect(gamma.color).toBe('#34D399');
    expect(gamma.position.y).toBeGreaterThan(0);

    const custom = ops.addMajorTask(
      ws,
      { title: 'Custom', position: { x: 520.6, y: 240.2 } },
      { generateId: seqIdFactory() }
    );
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.workspace.boards[0].majorTasks.find((t) => t.id === 'major-op-1')!.position).toEqual({
        x: 521,
        y: 240
      });
    }
    const badPosition = ops.addMajorTask(ws, {
      title: 'Bad',
      position: { x: Number.NaN, y: 0 }
    });
    expect(badPosition.ok).toBe(false);
    if (!badPosition.ok) expect(badPosition.code).toBe('INVALID_ARGUMENT');

    const renamed = ops.renameMajorTask(ws, { majorTaskId: 'm2', title: 'Beta Renamed' });
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.workspace.boards[0].majorTasks[1].title).toBe('Beta Renamed');
    }
    const emptyRename = ops.renameMajorTask(ws, { majorTaskId: 'm2', title: ' ' });
    expect(emptyRename.ok).toBe(false);
    if (!emptyRename.ok) expect(emptyRename.code).toBe('INVALID_ARGUMENT');

    const toggled = ops.toggleMajorTaskCompleted(ws, { majorTaskId: 'm2' });
    expect(toggled.ok).toBe(true);
    if (toggled.ok) {
      expect(toggled.workspace.boards[0].majorTasks[1].completed).toBe(true);
      expect(toggled.data.completed).toBe(true);
    }
    const guard = ops.toggleMajorTaskCompleted(ws, { majorTaskId: 'm1' });
    expect(guard.ok).toBe(false);
    if (!guard.ok) expect(guard.code).toBe('GUARD_BLOCKED');
    const setGuard = ops.setMajorTaskCompleted(ws, { majorTaskId: 'm1', completed: true });
    expect(setGuard.ok).toBe(false);
    if (!setGuard.ok) expect(setGuard.code).toBe('GUARD_BLOCKED');

    const collapsed = ops.toggleMajorTaskCollapsed(ws, { majorTaskId: 'm1' });
    expect(collapsed.ok).toBe(true);
    if (collapsed.ok) {
      expect(collapsed.workspace.boards[0].majorTasks[0].collapsed).toBe(true);
      expect(collapsed.data.collapsed).toBe(true);
    }

    const reordered = ops.reorderMajorTasks(ws, {
      sourceId: 'm2',
      targetId: 'm1',
      placement: 'before'
    });
    expect(reordered.ok).toBe(true);
    if (reordered.ok) {
      const tasks = reordered.workspace.boards[0].majorTasks;
      expect(tasks.map((t) => t.id)).toEqual(['m2', 'm1']);
      expect(tasks[0].position.y).toBeLessThan(tasks[1].position.y);
    }
    const noopReorder = ops.reorderMajorTasks(ws, {
      sourceId: 'm1',
      targetId: 'm2',
      placement: 'before'
    });
    expect(noopReorder.ok).toBe(true);
    if (noopReorder.ok) {
      expect(noopReorder.workspace.boards[0].majorTasks.map((t) => t.id)).toEqual(['m1', 'm2']);
    }
    const sameReorder = ops.reorderMajorTasks(ws, {
      sourceId: 'm1',
      targetId: 'm1',
      placement: 'after'
    });
    expect(sameReorder.ok).toBe(false);
    if (!sameReorder.ok) expect(sameReorder.code).toBe('INVALID_ARGUMENT');

    const moved = ops.updateMajorTaskPosition(ws, {
      majorTaskId: 'm1',
      position: { x: 10.4, y: 20.6 }
    });
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.workspace.boards[0].majorTasks[0].position).toEqual({ x: 10, y: 21 });
    }

    const deleted = ops.deleteMajorTask(ws, { majorTaskId: 'm1' });
    expect(deleted.ok).toBe(true);
    if (deleted.ok) {
      expect(deleted.workspace.boards[0].majorTasks.map((t) => t.id)).toEqual(['m2']);
      expect(deleted.data.removedSubtaskCount).toBe(2);
    }

    const archivedBoard = {
      ...ws,
      boards: ws.boards.map((b, index) => (index === 0 ? { ...b, archived: true } : b))
    };
    const archivedAdd = ops.addMajorTask(archivedBoard, { title: 'Nope', boardId: 'b1' });
    expect(archivedAdd.ok).toBe(false);
    if (!archivedAdd.ok) expect(archivedAdd.code).toBe('GUARD_BLOCKED');
  });

  it('performs subtask add/update/toggle/reorder/delete with stacked layout', () => {
    const ws = makeWorkspace();
    const added = ops.addSubtask(
      ws,
      { majorTaskId: 'm2', title: '  New step  ' },
      { now: '2026-03-02T00:00:00.000Z', generateId: seqIdFactory() }
    );
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.data.subtaskId).toBe('sub-op-1');
    const m2 = added.workspace.boards[0].majorTasks[1];
    expect(m2.subtasks[0].title).toBe('New step');
    expect(m2.subtasks[0].completed).toBe(false);
    expect(added.workspace.boards[0].updatedAt).toBe('2026-03-02T00:00:00.000Z');

    // Adding a subtask expands a collapsed parent
    const collapsedWs = ops.setMajorTaskCollapsed(ws, { majorTaskId: 'm2', collapsed: true });
    expect(collapsedWs.ok).toBe(true);
    if (collapsedWs.ok) {
      const expanded = ops.addSubtask(collapsedWs.workspace, { majorTaskId: 'm2', title: 'Expand' });
      expect(expanded.ok).toBe(true);
      if (expanded.ok) {
        expect(expanded.workspace.boards[0].majorTasks[1].collapsed).toBe(false);
      }
    }

    const badAdd = ops.addSubtask(ws, { majorTaskId: 'm2', title: ' ' });
    expect(badAdd.ok).toBe(false);
    if (!badAdd.ok) expect(badAdd.code).toBe('INVALID_ARGUMENT');
    const missingParent = ops.addSubtask(ws, { majorTaskId: 'nope', title: 'x' });
    expect(missingParent.ok).toBe(false);
    if (!missingParent.ok) expect(missingParent.code).toBe('MAJOR_TASK_NOT_FOUND');

    const renamed = ops.renameSubtask(ws, { majorTaskId: 'm2', subtaskId: 's1', title: 'Renamed step' });
    expect(renamed.ok).toBe(false); // s1 belongs to m1, not m2
    if (!renamed.ok) expect(renamed.code).toBe('SUBTASK_NOT_FOUND');
    const renamedOk = ops.renameSubtask(ws, {
      majorTaskId: 'm1',
      subtaskId: 's1',
      title: 'Renamed step'
    });
    expect(renamedOk.ok).toBe(true);
    if (renamedOk.ok) {
      expect(renamedOk.workspace.boards[0].majorTasks[0].subtasks[0].title).toBe('Renamed step');
    }

    const toggled = ops.toggleSubtaskCompleted(ws, { majorTaskId: 'm1', subtaskId: 's1' });
    expect(toggled.ok).toBe(true);
    if (toggled.ok) {
      expect(toggled.workspace.boards[0].majorTasks[0].subtasks[0].completed).toBe(false);
      expect(toggled.data.completed).toBe(false);
    }

    const reordered = ops.reorderSubtasks(ws, {
      majorTaskId: 'm1',
      sourceSubtaskId: 's2',
      targetSubtaskId: 's1',
      placement: 'before'
    });
    expect(reordered.ok).toBe(true);
    if (reordered.ok) {
      const subs = reordered.workspace.boards[0].majorTasks[0].subtasks;
      expect(subs.map((s) => s.id)).toEqual(['s2', 's1']);
      expect(subs[0].position.y).toBeLessThan(subs[1].position.y);
    }
    const sameSub = ops.reorderSubtasks(ws, {
      majorTaskId: 'm1',
      sourceSubtaskId: 's1',
      targetSubtaskId: 's1',
      placement: 'after'
    });
    expect(sameSub.ok).toBe(false);
    if (!sameSub.ok) expect(sameSub.code).toBe('INVALID_ARGUMENT');

    const moved = ops.updateSubtaskPosition(ws, {
      majorTaskId: 'm1',
      subtaskId: 's1',
      position: { x: 100.4, y: 200.5 }
    });
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.workspace.boards[0].majorTasks[0].subtasks[0].position).toEqual({
        x: 100,
        y: 201
      });
    }

    const deleted = ops.deleteSubtask(ws, { majorTaskId: 'm1', subtaskId: 's1' });
    expect(deleted.ok).toBe(true);
    if (deleted.ok) {
      expect(deleted.workspace.boards[0].majorTasks[0].subtasks.map((s) => s.id)).toEqual(['s2']);
    }
  });
});

describe('idea, layout and theme operations', () => {
  it('manages ideas and promotes the first line into a major task', () => {
    const ws = makeWorkspace();
    const added = ops.addIdea(
      ws,
      { content: '  New idea  ' },
      { now: '2026-04-01T00:00:00.000Z', generateId: seqIdFactory() }
    );
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.data.ideaId).toBe('idea-op-1');
    expect(added.workspace.ideas[0].content).toBe('New idea');
    expect(added.workspace.ideas).toHaveLength(3);

    const updated = ops.updateIdea(ws, { ideaId: 'i1', content: 'Updated idea' });
    expect(updated.ok).toBe(true);
    if (updated.ok) expect(updated.workspace.ideas[0].content).toBe('Updated idea');
    const missing = ops.updateIdea(ws, { ideaId: 'nope', content: 'x' });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('IDEA_NOT_FOUND');

    const longIdea = ops.addIdea(ws, {
      content: `${'A'.repeat(70)}\nsecond line`,
      }, { generateId: seqIdFactory() });
    expect(longIdea.ok).toBe(true);
    if (!longIdea.ok) return;
    const promoted = ops.promoteIdeaToMajorTask(longIdea.workspace, {
      ideaId: longIdea.data.ideaId
    });
    expect(promoted.ok).toBe(true);
    if (promoted.ok) {
      expect(promoted.data.title).toBe(`${'A'.repeat(60)}...`);
      const task = promoted.workspace.boards[0].majorTasks.find(
        (t) => t.id === promoted.data.majorTaskId
      )!;
      expect(task.title).toBe(promoted.data.title);
      // promoting keeps the original idea
      expect(promoted.workspace.ideas.some((i) => i.id === longIdea.data.ideaId)).toBe(true);
    }

    const deleted = ops.deleteIdea(ws, { ideaId: 'i2' });
    expect(deleted.ok).toBe(true);
    if (deleted.ok) expect(deleted.workspace.ideas.map((i) => i.id)).toEqual(['i1']);
  });

  it('auto-layouts active boards, clamps card width with layout refresh, and sets theme', () => {
    const ws = makeWorkspace();
    // Disturb positions first
    const disturbed = {
      ...ws,
      boards: ws.boards.map((b, i) =>
        i === 0
          ? {
              ...b,
              majorTasks: b.majorTasks.map((t) => ({ ...t, position: { x: 999, y: 999 } }))
            }
          : b
      )
    };
    const laidOut = ops.autoLayoutActiveBoard(disturbed, {});
    expect(laidOut.ok).toBe(true);
    if (laidOut.ok) {
      const tasks = laidOut.workspace.boards[0].majorTasks;
      expect(tasks[0].position.x).toBe(80);
      expect(tasks[1].position.y).toBeGreaterThan(tasks[0].position.y);
    }
    const archived = {
      ...ws,
      boards: ws.boards.map((b, i) => (i === 0 ? { ...b, archived: true } : b))
    };
    const archivedLayout = ops.autoLayoutActiveBoard(archived, { boardId: 'b1' });
    expect(archivedLayout.ok).toBe(false);
    if (!archivedLayout.ok) expect(archivedLayout.code).toBe('GUARD_BLOCKED');

    const width = ops.setSubtaskCardWidth(ws, { width: 9999 });
    expect(width.ok).toBe(true);
    if (width.ok) expect(width.workspace.subtaskCardWidth).toBe(640);
    const narrow = ops.setSubtaskCardWidth(ws, { width: 100 });
    expect(narrow.ok).toBe(true);
    if (narrow.ok) expect(narrow.workspace.subtaskCardWidth).toBe(240);
    const sameWidth = ops.setSubtaskCardWidth(ws, { width: ws.subtaskCardWidth });
    expect(sameWidth.ok).toBe(true);
    if (sameWidth.ok) expect(sameWidth.workspace.boards).toEqual(ws.boards);

    const theme = ops.setTheme(ws, { theme: 'light' });
    expect(theme.ok).toBe(true);
    if (theme.ok) expect(theme.workspace.theme).toBe('light');
    const badTheme = ops.setTheme(ws, { theme: 'neon' as unknown as 'light' });
    expect(badTheme.ok).toBe(false);
    if (!badTheme.ok) expect(badTheme.code).toBe('INVALID_ARGUMENT');
  });
});

describe('entity resolution', () => {
  it('resolves boards by exact ID, exact name and unique case-insensitive name', () => {
    const ws = makeWorkspace();
    const byId = ops.resolveBoardRef(ws, 'b2');
    expect(byId.ok).toBe(true);
    if (byId.ok) expect(byId.board.name).toBe('Board Two');
    const byName = ops.resolveBoardRef(ws, 'Board One');
    expect(byName.ok).toBe(true);
    if (byName.ok) expect(byName.board.id).toBe('b1');
    const caseInsensitive = ops.resolveBoardRef(ws, 'board two');
    expect(caseInsensitive.ok).toBe(true);
    if (caseInsensitive.ok) expect(caseInsensitive.board.id).toBe('b2');
    const trimmed = ops.resolveBoardRef(ws, '  Board One  ');
    expect(trimmed.ok).toBe(true);
    if (trimmed.ok) expect(trimmed.board.id).toBe('b1');
    const missing = ops.resolveBoardRef(ws, 'Missing');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('BOARD_NOT_FOUND');
    const empty = ops.resolveBoardRef(ws, '  ');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe('INVALID_ARGUMENT');
  });

  it('rejects duplicate names with candidate lists (exact and case-insensitive)', () => {
    const ws = makeWorkspace();
    const duplicated = {
      ...ws,
      boards: [
        { ...ws.boards[0], name: 'Work' },
        { ...ws.boards[1], name: 'Work' }
      ]
    };
    const exactDup = ops.resolveBoardRef(duplicated, 'Work');
    expect(exactDup.ok).toBe(false);
    if (!exactDup.ok) {
      expect(exactDup.code).toBe('AMBIGUOUS_TARGET');
      expect(exactDup.candidates?.map((c) => c.id).sort()).toEqual(['b1', 'b2']);
      expect(exactDup.candidates?.every((c) => c.title === 'Work' && c.kind === 'board')).toBe(true);
    }

    const caseDup = {
      ...ws,
      boards: [
        { ...ws.boards[0], name: 'Work' },
        { ...ws.boards[1], name: 'work' }
      ]
    };
    // Exact-case name resolves uniquely even if another differs only by case
    const exactCase = ops.resolveBoardRef(caseDup, 'Work');
    expect(exactCase.ok).toBe(true);
    if (exactCase.ok) expect(exactCase.board.id).toBe('b1');
    // A case-insensitive-only reference matching both is ambiguous
    const ambiguous = ops.resolveBoardRef(caseDup, 'WORK');
    expect(ambiguous.ok).toBe(false);
    if (!ambiguous.ok) {
      expect(ambiguous.code).toBe('AMBIGUOUS_TARGET');
      expect(ambiguous.candidates).toHaveLength(2);
      expect(ambiguous.message).toContain('matches 2 items');
    }
  });

  it('resolves major tasks, subtasks and ideas with scoped lookups and ambiguity errors', () => {
    const ws = makeWorkspace();
    const board = ws.boards[0];
    const major = ops.resolveMajorTaskRef(board, 'Beta');
    expect(major.ok).toBe(true);
    if (major.ok) expect(major.majorTask.id).toBe('m2');
    const majorById = ops.resolveMajorTaskRef(board, 'm1');
    expect(majorById.ok).toBe(true);
    if (majorById.ok) expect(majorById.majorTask.title).toBe('Alpha');
    const majorMissing = ops.resolveMajorTaskRef(board, 'Nope');
    expect(majorMissing.ok).toBe(false);
    if (!majorMissing.ok) expect(majorMissing.code).toBe('MAJOR_TASK_NOT_FOUND');

    const duplicatedBoard: Board = {
      ...board,
      majorTasks: [
        { ...board.majorTasks[0], title: 'Same' },
        { ...board.majorTasks[1], title: 'same' }
      ]
    };
    const ambiguous = ops.resolveMajorTaskRef(duplicatedBoard, 'SAME');
    expect(ambiguous.ok).toBe(false);
    if (!ambiguous.ok) {
      expect(ambiguous.code).toBe('AMBIGUOUS_TARGET');
      expect(ambiguous.candidates?.map((c) => c.kind)).toEqual(['major', 'major']);
      expect(ambiguous.candidates?.every((c) => c.boardId === 'b1')).toBe(true);
    }

    const alpha = board.majorTasks[0];
    const sub = ops.resolveSubtaskRef(board, alpha, 'step two');
    expect(sub.ok).toBe(true);
    if (sub.ok) expect(sub.subtask.id).toBe('s2');
    const subById = ops.resolveSubtaskRef(board, alpha, 's1');
    expect(subById.ok).toBe(true);
    if (subById.ok) expect(subById.subtask.title).toBe('Step one');
    const subMissing = ops.resolveSubtaskRef(board, alpha, 'Nope');
    expect(subMissing.ok).toBe(false);
    if (!subMissing.ok) expect(subMissing.code).toBe('SUBTASK_NOT_FOUND');
    const dupSub = {
      ...alpha,
      subtasks: [
        { ...alpha.subtasks[0], title: 'Repeat' },
        { ...alpha.subtasks[1], title: 'Repeat' }
      ]
    };
    const ambiguousSub = ops.resolveSubtaskRef(board, dupSub, 'repeat');
    expect(ambiguousSub.ok).toBe(false);
    if (!ambiguousSub.ok) {
      expect(ambiguousSub.code).toBe('AMBIGUOUS_TARGET');
      expect(ambiguousSub.candidates).toHaveLength(2);
    }

    const idea = ops.resolveIdeaRef(ws, 'Idea one');
    expect(idea.ok).toBe(true);
    if (idea.ok) expect(idea.idea.id).toBe('i1');
    const ideaById = ops.resolveIdeaRef(ws, 'i2');
    expect(ideaById.ok).toBe(true);
    if (ideaById.ok) expect(ideaById.idea.content).toBe('Second idea');
    const ideaMissing = ops.resolveIdeaRef(ws, 'Missing');
    expect(ideaMissing.ok).toBe(false);
    if (!ideaMissing.ok) expect(ideaMissing.code).toBe('IDEA_NOT_FOUND');
  });
});

describe('daily board guards and major task archiving', () => {
  it('protects the built-in daily board from delete/archive and resolves "daily" alias', () => {
    const ws = makeWorkspace();
    const dailyRef = ops.resolveBoardRef(ws, 'daily');
    expect(dailyRef.ok).toBe(true);
    if (!dailyRef.ok) return;
    expect(dailyRef.board.kind).toBe('daily');

    const delDaily = ops.deleteBoard(ws, { boardId: dailyRef.board.id });
    expect(delDaily.ok).toBe(false);
    if (!delDaily.ok) expect(delDaily.code).toBe('GUARD_BLOCKED');

    const archDaily = ops.archiveBoard(ws, { boardId: dailyRef.board.id });
    expect(archDaily.ok).toBe(false);
    if (!archDaily.ok) expect(archDaily.code).toBe('GUARD_BLOCKED');

    // Complete a daily task and confirm individual task archive is still blocked on Daily Board
    const dailyTask = dailyRef.board.majorTasks[0];
    const doneSub = ops.setSubtaskCompleted(ws, {
      boardId: dailyRef.board.id,
      majorTaskId: dailyTask.id,
      subtaskId: dailyTask.subtasks[0].id,
      completed: true
    });
    expect(doneSub.ok).toBe(true);
    if (!doneSub.ok) return;

    const archTaskOnDaily = ops.archiveMajorTask(doneSub.workspace, {
      boardId: dailyRef.board.id,
      majorTaskId: dailyTask.id
    });
    expect(archTaskOnDaily.ok).toBe(false);
    if (!archTaskOnDaily.ok) expect(archTaskOnDaily.code).toBe('GUARD_BLOCKED');
  });

  it('enforces 100% completion gate for major task archiving, records timestamps, restores and deletes', () => {
    const ws = makeWorkspace();

    // Incomplete task with subtasks -> blocked
    const blockedSub = ops.archiveMajorTask(ws, { boardId: 'b1', majorTaskId: 'm1' });
    expect(blockedSub.ok).toBe(false);
    if (!blockedSub.ok) expect(blockedSub.code).toBe('GUARD_BLOCKED');

    // Incomplete standalone task -> blocked
    const blockedStandalone = ops.archiveMajorTask(ws, { boardId: 'b1', majorTaskId: 'm2' });
    expect(blockedStandalone.ok).toBe(false);
    if (!blockedStandalone.ok) expect(blockedStandalone.code).toBe('GUARD_BLOCKED');

    // Complete remaining subtask of m1 -> records completedAt on subtask & major task
    const completedSub = ops.setSubtaskCompleted(
      ws,
      { boardId: 'b1', majorTaskId: 'm1', subtaskId: 's2', completed: true },
      { now: '2026-05-01T10:00:00.000Z' }
    );
    expect(completedSub.ok).toBe(true);
    if (!completedSub.ok) return;
    const m1AfterDone = completedSub.workspace.boards[0].majorTasks[0];
    expect(m1AfterDone.completedAt).toBe('2026-05-01T10:00:00.000Z');
    expect(m1AfterDone.subtasks[1].completedAt).toBe('2026-05-01T10:00:00.000Z');

    // Archive m1 -> succeeds and moves to archivedMajorTasks
    const archived = ops.archiveMajorTask(
      completedSub.workspace,
      { boardId: 'b1', majorTaskId: 'm1' },
      { now: '2026-05-01T12:00:00.000Z' }
    );
    expect(archived.ok).toBe(true);
    if (!archived.ok) return;
    expect(archived.workspace.boards[0].majorTasks.map((t) => t.id)).toEqual(['m2']);
    expect(archived.workspace.boards[0].archivedMajorTasks).toHaveLength(1);
    expect(archived.data.archivedTask.archivedAt).toBe('2026-05-01T12:00:00.000Z');
    expect(archived.data.archivedTask.subtasks).toHaveLength(2);

    // Resolve archived ref by title
    const resolvedArchived = ops.resolveArchivedMajorTaskRef(archived.workspace.boards[0], 'Alpha');
    expect(resolvedArchived.ok).toBe(true);

    // Unarchive restores task onto canvas with non-overlapping position
    const restored = ops.unarchiveMajorTask(
      archived.workspace,
      { boardId: 'b1', archivedTaskId: 'm1' },
      { now: '2026-05-02T09:00:00.000Z' }
    );
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.workspace.boards[0].archivedMajorTasks).toHaveLength(0);
    expect(restored.workspace.boards[0].majorTasks.map((t) => t.id)).toEqual(['m2', 'm1']);
    const restoredM1 = restored.workspace.boards[0].majorTasks[1];
    expect(restoredM1.subtasks.every((s) => s.completed)).toBe(true);

    // Archive again then permanently delete
    const archivedAgain = ops.archiveMajorTask(
      restored.workspace,
      { boardId: 'b1', majorTaskId: 'm1' },
      { now: '2026-05-03T09:00:00.000Z' }
    );
    expect(archivedAgain.ok).toBe(true);
    if (!archivedAgain.ok) return;

    const deletedArchived = ops.deleteArchivedMajorTask(archivedAgain.workspace, {
      boardId: 'b1',
      archivedTaskId: 'm1'
    });
    expect(deletedArchived.ok).toBe(true);
    if (deletedArchived.ok) {
      expect(deletedArchived.workspace.boards[0].archivedMajorTasks).toHaveLength(0);
      expect(deletedArchived.data.removedSubtaskCount).toBe(2);
    }

    // Complete and archive standalone major task m2
    const doneStandalone = ops.toggleMajorTaskCompleted(
      ws,
      { boardId: 'b1', majorTaskId: 'm2' },
      { now: '2026-05-04T08:00:00.000Z' }
    );
    expect(doneStandalone.ok).toBe(true);
    if (!doneStandalone.ok) return;
    expect(doneStandalone.workspace.boards[0].majorTasks[1].completedAt).toBe(
      '2026-05-04T08:00:00.000Z'
    );
    const archivedStandalone = ops.archiveMajorTask(
      doneStandalone.workspace,
      { boardId: 'b1', majorTaskId: 'm2' },
      { now: '2026-05-04T09:00:00.000Z' }
    );
    expect(archivedStandalone.ok).toBe(true);
    if (archivedStandalone.ok) {
      expect(archivedStandalone.workspace.boards[0].archivedMajorTasks?.[0].id).toBe('m2');
    }
  });

  it('clears parent completedAt when unchecking a subtask and blocks unarchiving into an archived board', () => {
    const ws = makeWorkspace();
    const doneSub = ops.setSubtaskCompleted(
      ws,
      { boardId: 'b1', majorTaskId: 'm1', subtaskId: 's2', completed: true },
      { now: '2026-05-01T10:00:00.000Z' }
    );
    expect(doneSub.ok).toBe(true);
    if (!doneSub.ok) return;
    expect(doneSub.workspace.boards[0].majorTasks[0].completedAt).toBe('2026-05-01T10:00:00.000Z');

    // Unchecking a subtask clears both subtask and parent completedAt
    const undoneSub = ops.setSubtaskCompleted(
      doneSub.workspace,
      { boardId: 'b1', majorTaskId: 'm1', subtaskId: 's2', completed: false },
      { now: '2026-05-01T10:05:00.000Z' }
    );
    expect(undoneSub.ok).toBe(true);
    if (!undoneSub.ok) return;
    expect(undoneSub.workspace.boards[0].majorTasks[0].completed).toBe(false);
    expect(undoneSub.workspace.boards[0].majorTasks[0].completedAt).toBeUndefined();
    expect(undoneSub.workspace.boards[0].majorTasks[0].subtasks[1].completedAt).toBeUndefined();

    // Archive m1, add a second normal board so b1 can be archived, then verify unarchiveMajorTask is blocked
    const archivedTask = ops.archiveMajorTask(
      doneSub.workspace,
      { boardId: 'b1', majorTaskId: 'm1' },
      { now: '2026-05-01T11:00:00.000Z' }
    );
    expect(archivedTask.ok).toBe(true);
    if (!archivedTask.ok) return;

    const withSecondBoard = ops.createBoard(archivedTask.workspace, { name: 'Board 2' });
    expect(withSecondBoard.ok).toBe(true);
    if (!withSecondBoard.ok) return;

    const archivedBoard = ops.archiveBoard(withSecondBoard.workspace, { boardId: 'b1' });
    expect(archivedBoard.ok).toBe(true);
    if (!archivedBoard.ok) return;

    const blockedRestore = ops.unarchiveMajorTask(archivedBoard.workspace, {
      boardId: 'b1',
      archivedTaskId: 'm1'
    });
    expect(blockedRestore.ok).toBe(false);
    if (!blockedRestore.ok) expect(blockedRestore.code).toBe('GUARD_BLOCKED');
  });
});