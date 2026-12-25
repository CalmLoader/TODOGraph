import { domainError, type DomainError } from './errors';
import { autoLayoutMajorTasks, layoutInsertedMajorTasks } from './layout';
import type { Board, MajorTask, WorkspaceData } from './types';
import { validateWorkspaceData } from './validation';

export interface CopyOperationContext {
  now?: string;
  generateId?: (prefix: string) => string;
}

export type CopySuccess<T> = { ok: true; workspace: WorkspaceData; data: T };
export type CopyResult<T> = CopySuccess<T> | DomainError;

export interface CopyMajorTasksData {
  targetBoardId: string;
  createdBoardId?: string;
  sourceBoardId?: string;
  copiedMajorTaskIds: string[];
  boardName: string;
}

export interface CopyMajorTasksToBoardParams {
  sourceBoardId: string;
  majorTaskIds: string[];
  targetBoardId?: string;
  newBoardName?: string;
  keepStatus?: boolean;
}

export interface CopyMajorTaskSnapshotToBoardParams {
  majorTasks: MajorTask[];
  targetBoardId?: string;
  newBoardName?: string;
  keepStatus?: boolean;
}

export interface CopyBoardParams {
  sourceBoardId: string;
  mode: 'new-board' | 'merge-into';
  newBoardName?: string;
  targetBoardId?: string;
  keepStatus?: boolean;
}

export interface CopyBoardData {
  boardId: string;
  createdBoardId?: string;
  sourceBoardId: string;
  copiedMajorTaskIds: string[];
  boardName: string;
}

/** Shared entity ID generator (globally unique random suffix + timestamp). */
export function generateEntityId(prefix: string): string {
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function collectUsedIds(workspace: WorkspaceData): Set<string> {
  const used = new Set<string>();
  for (const board of workspace.boards) {
    used.add(board.id);
    for (const major of board.majorTasks) {
      used.add(major.id);
      for (const sub of major.subtasks) {
        used.add(sub.id);
      }
    }
    for (const archived of board.archivedMajorTasks ?? []) {
      used.add(archived.id);
      for (const sub of archived.subtasks) {
        used.add(sub.id);
      }
    }
  }
  for (const idea of workspace.ideas ?? []) {
    used.add(idea.id);
  }
  return used;
}

function createIdFactory(
  workspace: WorkspaceData,
  ctx: CopyOperationContext
): (prefix: string) => string {
  const used = collectUsedIds(workspace);
  const generator = ctx.generateId ?? generateEntityId;
  return (prefix: string) => {
    for (let attempt = 0; attempt < 1000; attempt++) {
      const id = generator(prefix);
      if (typeof id === 'string' && id.length > 0 && !used.has(id)) {
        used.add(id);
        return id;
      }
    }
    throw new Error('Unable to generate a globally unique ID for copied entity');
  };
}

function cloneMajorTask(
  task: MajorTask,
  nextId: (prefix: string) => string,
  keepStatus: boolean,
  now: string
): MajorTask {
  return {
    id: nextId('major'),
    title: task.title,
    color: task.color,
    completed: keepStatus ? task.completed : false,
    collapsed: task.collapsed,
    position: { x: task.position.x, y: task.position.y },
    createdAt: now,
    ...(keepStatus && task.completedAt ? { completedAt: task.completedAt } : {}),
    subtasks: task.subtasks.map((subtask) => ({
      id: nextId('sub'),
      title: subtask.title,
      completed: keepStatus ? subtask.completed : false,
      position: { x: subtask.position.x, y: subtask.position.y },
      ...(keepStatus && subtask.completedAt ? { completedAt: subtask.completedAt } : {})
    }))
  };
}

function finalizeWorkspace(
  rawWorkspace: WorkspaceData
): { ok: true; workspace: WorkspaceData } | DomainError {
  const validated = validateWorkspaceData(rawWorkspace);
  if (!validated.ok) {
    return domainError('VALIDATION_ERROR', validated.error);
  }
  return { ok: true, workspace: validated.data };
}

function insertClonedMajorTasks(
  workspace: WorkspaceData,
  cloned: MajorTask[],
  target: { targetBoardId?: string; newBoardName?: string; sourceBoardId?: string },
  now: string,
  nextId: (prefix: string) => string,
  newBoardFallbackName?: string
): CopyResult<CopyMajorTasksData> {
  const hasTarget = typeof target.targetBoardId === 'string' && target.targetBoardId.length > 0;
  const hasNewName = typeof target.newBoardName === 'string';
  if (hasTarget && hasNewName) {
    return domainError(
      'INVALID_ARGUMENT',
      'Specify either an existing target board or a new board name, not both.'
    );
  }
  if (!hasTarget && !hasNewName) {
    return domainError(
      'INVALID_ARGUMENT',
      'A target board (targetBoardId) or a new board name (newBoardName) is required.'
    );
  }

  if (hasTarget) {
    const targetBoard = workspace.boards.find((board) => board.id === target.targetBoardId);
    if (!targetBoard) {
      return domainError('BOARD_NOT_FOUND', `Target board not found: ${target.targetBoardId}`);
    }
    if (targetBoard.archived) {
      return domainError(
        'GUARD_BLOCKED',
        `Board "${targetBoard.name}" is archived and cannot receive copied tasks.`
      );
    }

    const positioned = layoutInsertedMajorTasks(targetBoard.majorTasks, cloned, {
      subtaskCardWidth: workspace.subtaskCardWidth
    });
    const updatedBoard: Board = {
      ...targetBoard,
      updatedAt: now,
      majorTasks: [...targetBoard.majorTasks, ...positioned]
    };
    const next: WorkspaceData = {
      ...workspace,
      boards: workspace.boards.map((board) =>
        board.id === updatedBoard.id ? updatedBoard : board
      )
    };
    const finalized = finalizeWorkspace(next);
    if (!finalized.ok) return finalized;
    return {
      ok: true,
      workspace: finalized.workspace,
      data: {
        targetBoardId: updatedBoard.id,
        ...(target.sourceBoardId ? { sourceBoardId: target.sourceBoardId } : {}),
        copiedMajorTaskIds: cloned.map((task) => task.id),
        boardName: updatedBoard.name
      }
    };
  }

  const boardName = (target.newBoardName ?? newBoardFallbackName ?? '').trim();
  if (!boardName) {
    return domainError('INVALID_ARGUMENT', 'New board name must not be empty.');
  }
  const positioned = autoLayoutMajorTasks(cloned, { subtaskCardWidth: workspace.subtaskCardWidth });
  const newBoard: Board = {
    id: nextId('board'),
    name: boardName,
    createdAt: now,
    updatedAt: now,
    archived: false,
    archivedAt: null,
    majorTasks: positioned
  };
  const next: WorkspaceData = {
    ...workspace,
    activeBoardId: newBoard.id,
    boards: [...workspace.boards, newBoard]
  };
  const finalized = finalizeWorkspace(next);
  if (!finalized.ok) return finalized;
  return {
    ok: true,
    workspace: finalized.workspace,
    data: {
      targetBoardId: newBoard.id,
      createdBoardId: newBoard.id,
      ...(target.sourceBoardId ? { sourceBoardId: target.sourceBoardId } : {}),
      copiedMajorTaskIds: cloned.map((task) => task.id),
      boardName: newBoard.name
    }
  };
}

/**
 * Deep-copies the selected major task branches (major task + all subtasks)
 * into an existing board, or into a newly-created active board.
 * IDs are always regenerated; completion state is reset unless keepStatus.
 */
export function copyMajorTasksToBoard(
  workspace: WorkspaceData,
  params: CopyMajorTasksToBoardParams,
  ctx: CopyOperationContext = {}
): CopyResult<CopyMajorTasksData> {
  const now = ctx.now ?? new Date().toISOString();
  const sourceBoard = workspace.boards.find((board) => board.id === params.sourceBoardId);
  if (!sourceBoard) {
    return domainError('BOARD_NOT_FOUND', `Source board not found: ${params.sourceBoardId}`);
  }
  if (!Array.isArray(params.majorTaskIds) || params.majorTaskIds.length === 0) {
    return domainError('INVALID_ARGUMENT', 'At least one major task must be selected for copy.');
  }

  const selectedIds = Array.from(new Set(params.majorTaskIds));
  const selectedTasks: MajorTask[] = [];
  for (const id of selectedIds) {
    const task = sourceBoard.majorTasks.find((major) => major.id === id);
    if (!task) {
      return domainError(
        'MAJOR_TASK_NOT_FOUND',
        `Major task not found in board "${sourceBoard.name}": ${id}`
      );
    }
    selectedTasks.push(task);
  }

  let nextId: (prefix: string) => string;
  let cloned: MajorTask[];
  try {
    nextId = createIdFactory(workspace, ctx);
    cloned = selectedTasks.map((task) =>
      cloneMajorTask(task, nextId, Boolean(params.keepStatus), now)
    );
  } catch (error) {
    return domainError(
      'INTERNAL_ERROR',
      error instanceof Error ? error.message : String(error)
    );
  }

  return insertClonedMajorTasks(
    workspace,
    cloned,
    {
      targetBoardId: params.targetBoardId,
      newBoardName: params.newBoardName,
      sourceBoardId: sourceBoard.id
    },
    now,
    nextId,
    `${sourceBoard.name} 副本`
  );
}

/**
 * Same copy semantics as copyMajorTasksToBoard, but clones an explicit snapshot
 * of major task branches (used by the in-store clipboard so pasting still works
 * after switching boards or editing the source).
 */
export function copyMajorTaskSnapshotToBoard(
  workspace: WorkspaceData,
  params: CopyMajorTaskSnapshotToBoardParams,
  ctx: CopyOperationContext = {}
): CopyResult<CopyMajorTasksData> {
  const now = ctx.now ?? new Date().toISOString();
  if (!Array.isArray(params.majorTasks) || params.majorTasks.length === 0) {
    return domainError('INVALID_ARGUMENT', 'Nothing to paste: the clipboard is empty.');
  }

  let nextId: (prefix: string) => string;
  let cloned: MajorTask[];
  try {
    nextId = createIdFactory(workspace, ctx);
    cloned = params.majorTasks.map((task) =>
      cloneMajorTask(task, nextId, Boolean(params.keepStatus), now)
    );
  } catch (error) {
    return domainError('INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
  }

  return insertClonedMajorTasks(
    workspace,
    cloned,
    { targetBoardId: params.targetBoardId, newBoardName: params.newBoardName },
    now,
    nextId
  );
}

/**
 * Duplicates an entire board either as a new active board or by merging all of
 * its major task branches into another existing active board.
 */
export function copyBoard(
  workspace: WorkspaceData,
  params: CopyBoardParams,
  ctx: CopyOperationContext = {}
): CopyResult<CopyBoardData> {
  const now = ctx.now ?? new Date().toISOString();
  const sourceBoard = workspace.boards.find((board) => board.id === params.sourceBoardId);
  if (!sourceBoard) {
    return domainError('BOARD_NOT_FOUND', `Source board not found: ${params.sourceBoardId}`);
  }

  let nextId: (prefix: string) => string;
  let cloned: MajorTask[];
  try {
    nextId = createIdFactory(workspace, ctx);
    cloned = sourceBoard.majorTasks.map((task) =>
      cloneMajorTask(task, nextId, Boolean(params.keepStatus), now)
    );
  } catch (error) {
    return domainError('INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
  }

  if (params.mode === 'new-board') {
    const boardName = (params.newBoardName ?? '').trim() || `${sourceBoard.name} 副本`;
    const positioned = autoLayoutMajorTasks(cloned, {
      subtaskCardWidth: workspace.subtaskCardWidth
    });
    const newBoard: Board = {
      id: nextId('board'),
      name: boardName,
      createdAt: now,
      updatedAt: now,
      archived: false,
      archivedAt: null,
      majorTasks: positioned
    };
    const next: WorkspaceData = {
      ...workspace,
      activeBoardId: newBoard.id,
      boards: [...workspace.boards, newBoard]
    };
    const finalized = finalizeWorkspace(next);
    if (!finalized.ok) return finalized;
    return {
      ok: true,
      workspace: finalized.workspace,
      data: {
        boardId: newBoard.id,
        createdBoardId: newBoard.id,
        sourceBoardId: sourceBoard.id,
        copiedMajorTaskIds: cloned.map((task) => task.id),
        boardName: newBoard.name
      }
    };
  }

  if (params.mode === 'merge-into') {
    if (!params.targetBoardId) {
      return domainError('INVALID_ARGUMENT', 'targetBoardId is required for merge-into copy.');
    }
    const targetBoard = workspace.boards.find((board) => board.id === params.targetBoardId);
    if (!targetBoard) {
      return domainError('BOARD_NOT_FOUND', `Target board not found: ${params.targetBoardId}`);
    }
    if (targetBoard.id === sourceBoard.id) {
      return domainError(
        'INVALID_ARGUMENT',
        'Cannot merge-copy a board into itself; choose another target board.'
      );
    }
    if (targetBoard.archived) {
      return domainError(
        'GUARD_BLOCKED',
        `Board "${targetBoard.name}" is archived and cannot receive copied tasks.`
      );
    }

    const positioned = layoutInsertedMajorTasks(targetBoard.majorTasks, cloned, {
      subtaskCardWidth: workspace.subtaskCardWidth
    });
    const updatedBoard: Board = {
      ...targetBoard,
      updatedAt: now,
      majorTasks: [...targetBoard.majorTasks, ...positioned]
    };
    const next: WorkspaceData = {
      ...workspace,
      boards: workspace.boards.map((board) =>
        board.id === updatedBoard.id ? updatedBoard : board
      )
    };
    const finalized = finalizeWorkspace(next);
    if (!finalized.ok) return finalized;
    return {
      ok: true,
      workspace: finalized.workspace,
      data: {
        boardId: updatedBoard.id,
        sourceBoardId: sourceBoard.id,
        copiedMajorTaskIds: cloned.map((task) => task.id),
        boardName: updatedBoard.name
      }
    };
  }

  return domainError('INVALID_ARGUMENT', `Unknown board copy mode: ${String(params.mode)}`);
}