import { isDailyBoard, getDailyBoard } from './daily';
import { domainError, type DomainError, type RefCandidate } from './errors';
import {
  autoLayoutMajorTasks,
  computeNewMajorTaskPosition,
  computeNewSubtaskPosition,
  layoutInsertedMajorTasks,
  restackBranchSubtasks,
  type LayoutOptions
} from './layout';
import { computeMajorTaskProgress } from './progress';
import { generateEntityId } from './copy';
import {
  clampSubtaskCardWidth,
  pickNextMajorTaskColor,
  type ArchivedMajorTask,
  type Board,
  type IdeaItem,
  type MajorTask,
  type Point,
  type Subtask,
  type ThemeMode,
  type WorkspaceData
} from './types';
import { validateWorkspaceData } from './validation';

export {
  copyBoard,
  copyMajorTaskSnapshotToBoard,
  copyMajorTasksToBoard,
  generateEntityId
} from './copy';

export interface OperationContext {
  /** ISO timestamp; injected by tests for deterministic updatedAt values. */
  now?: string;
  /** ID generator (defaults to the shared globally-unique generator). */
  generateId?: (prefix: string) => string;
}

export interface OperationSuccess<T> {
  ok: true;
  workspace: WorkspaceData;
  data: T;
}

export type OperationResult<T> = OperationSuccess<T> | DomainError;

function nowOf(ctx: OperationContext): string {
  return ctx.now ?? new Date().toISOString();
}

function nextId(ctx: OperationContext, prefix: string): string {
  return (ctx.generateId ?? generateEntityId)(prefix);
}

function finalize<T>(workspace: WorkspaceData, data: T): OperationResult<T> {
  const validated = validateWorkspaceData(workspace);
  if (!validated.ok) {
    return domainError('VALIDATION_ERROR', validated.error);
  }
  return { ok: true, workspace: validated.data, data };
}

export function getActiveBoards(workspace: WorkspaceData): Board[] {
  const active = workspace.boards.filter((board) => !board.archived);
  return active.length > 0 ? active : workspace.boards.slice(0, 1);
}

export function getActiveNormalBoards(workspace: WorkspaceData): Board[] {
  return workspace.boards.filter((board) => !board.archived && !isDailyBoard(board));
}

export function getArchivedBoards(workspace: WorkspaceData): Board[] {
  return workspace.boards
    .filter((board) => Boolean(board.archived) && !isDailyBoard(board))
    .sort((a, b) => (b.archivedAt ?? b.updatedAt).localeCompare(a.archivedAt ?? a.updatedAt));
}

export function getActiveBoard(workspace: WorkspaceData): Board {
  const activeBoards = getActiveBoards(workspace);
  const found = activeBoards.find((board) => board.id === workspace.activeBoardId);
  if (found) return found;
  const normalActive = getActiveNormalBoards(workspace);
  return normalActive[0] ?? activeBoards[0];
}

function updateBoard(
  workspace: WorkspaceData,
  boardId: string,
  updater: (board: Board) => Board
): WorkspaceData {
  return {
    ...workspace,
    boards: workspace.boards.map((board) => (board.id === boardId ? updater(board) : board))
  };
}

function resolveBoardForEdit(
  workspace: WorkspaceData,
  boardId?: string
): { ok: true; board: Board } | DomainError {
  const board = boardId
    ? workspace.boards.find((item) => item.id === boardId)
    : getActiveBoard(workspace);
  if (!board) {
    return domainError('BOARD_NOT_FOUND', `Board not found: ${boardId ?? workspace.activeBoardId}`);
  }
  if (board.archived) {
    return domainError(
      'GUARD_BLOCKED',
      `Board "${board.name}" is archived and read-only. Unarchive it first.`
    );
  }
  return { ok: true, board };
}

function findBoard(workspace: WorkspaceData, boardId: string): Board | undefined {
  return workspace.boards.find((board) => board.id === boardId);
}

function findMajorTask(board: Board, majorTaskId: string): MajorTask | undefined {
  return board.majorTasks.find((task) => task.id === majorTaskId);
}

function normalizePosition(position: unknown): Point | null {
  if (typeof position !== 'object' || position === null) return null;
  const point = position as { x?: unknown; y?: unknown };
  if (
    typeof point.x !== 'number' ||
    typeof point.y !== 'number' ||
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y)
  ) {
    return null;
  }
  return { x: Math.round(point.x), y: Math.round(point.y) };
}

function replaceMajorTask(
  board: Board,
  majorTaskId: string,
  updater: (task: MajorTask) => MajorTask
): Board {
  return {
    ...board,
    majorTasks: board.majorTasks.map((task) =>
      task.id === majorTaskId ? updater(task) : task
    )
  };
}

function findSubtask(task: MajorTask, subtaskId: string): Subtask | undefined {
  return task.subtasks.find((subtask) => subtask.id === subtaskId);
}

// ---------------------------------------------------------------------------
// Entity resolution (exact ID first, then exact title, then case-insensitive)
// ---------------------------------------------------------------------------

function matchEntity<T extends { id: string }>(
  items: T[],
  ref: string,
  titleOf: (item: T) => string
): { exactId?: T; matches: T[] } {
  const byId = items.find((item) => item.id === ref);
  if (byId) return { exactId: byId, matches: [byId] };

  const exactName = items.filter((item) => titleOf(item).trim() === ref);
  if (exactName.length > 0) return { matches: exactName };

  const lower = ref.toLowerCase();
  const caseInsensitive = items.filter(
    (item) => titleOf(item).trim().toLowerCase() === lower
  );
  return { matches: caseInsensitive };
}

function ambiguousError(
  kind: string,
  ref: string,
  matches: Array<{ id: string; title: string }>,
  candidates: RefCandidate[]
): DomainError {
  return domainError(
    'AMBIGUOUS_TARGET',
    `${kind} reference "${ref}" matches ${matches.length} items (${matches
      .map((item) => `${item.title} [${item.id}]`)
      .join(', ')}). Use an exact ID.`,
    { candidates }
  );
}

export function resolveBoardRef(
  workspace: WorkspaceData,
  ref: string
): { ok: true; board: Board } | DomainError {
  const cleaned = typeof ref === 'string' ? ref.trim() : '';
  if (!cleaned) return domainError('INVALID_ARGUMENT', 'Board reference must not be empty.');
  const matched = matchEntity(workspace.boards, cleaned, (board) => board.name);
  if (matched.exactId) return { ok: true, board: matched.exactId };
  if (cleaned.toLowerCase() === 'daily' && matched.matches.length === 0) {
    const daily = getDailyBoard(workspace);
    if (daily) return { ok: true, board: daily };
  }
  if (matched.matches.length === 0) {
    return domainError('BOARD_NOT_FOUND', `Board not found: ${cleaned}`);
  }
  if (matched.matches.length > 1) {
    const candidates = matched.matches.map((board) => ({
      id: board.id,
      title: board.name,
      kind: 'board' as const
    }));
    return ambiguousError('Board', cleaned, candidates, candidates);
  }
  return { ok: true, board: matched.matches[0] };
}

export function resolveArchivedMajorTaskRef(
  board: Board,
  ref: string
): { ok: true; archivedTask: ArchivedMajorTask } | DomainError {
  const cleaned = typeof ref === 'string' ? ref.trim() : '';
  if (!cleaned) {
    return domainError('INVALID_ARGUMENT', 'Archived major task reference must not be empty.');
  }
  const archivedList = board.archivedMajorTasks ?? [];
  const matched = matchEntity(archivedList, cleaned, (task) => task.title);
  if (matched.exactId) return { ok: true, archivedTask: matched.exactId };
  if (matched.matches.length === 0) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Archived major task not found in board "${board.name}": ${cleaned}`
    );
  }
  if (matched.matches.length > 1) {
    const candidates = matched.matches.map((task) => ({
      id: task.id,
      title: task.title,
      kind: 'major' as const,
      boardId: board.id
    }));
    return ambiguousError('Archived major task', cleaned, candidates, candidates);
  }
  return { ok: true, archivedTask: matched.matches[0] };
}

export function resolveMajorTaskRef(
  board: Board,
  ref: string
): { ok: true; majorTask: MajorTask } | DomainError {
  const cleaned = typeof ref === 'string' ? ref.trim() : '';
  if (!cleaned) return domainError('INVALID_ARGUMENT', 'Major task reference must not be empty.');
  const matched = matchEntity(board.majorTasks, cleaned, (task) => task.title);
  if (matched.exactId) return { ok: true, majorTask: matched.exactId };
  if (matched.matches.length === 0) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${cleaned}`
    );
  }
  if (matched.matches.length > 1) {
    const candidates = matched.matches.map((task) => ({
      id: task.id,
      title: task.title,
      kind: 'major' as const,
      boardId: board.id
    }));
    return ambiguousError('Major task', cleaned, candidates, candidates);
  }
  return { ok: true, majorTask: matched.matches[0] };
}

export function resolveSubtaskRef(
  board: Board,
  majorTask: MajorTask,
  ref: string
): { ok: true; subtask: Subtask } | DomainError {
  const cleaned = typeof ref === 'string' ? ref.trim() : '';
  if (!cleaned) return domainError('INVALID_ARGUMENT', 'Subtask reference must not be empty.');
  const matched = matchEntity(majorTask.subtasks, cleaned, (subtask) => subtask.title);
  if (matched.exactId) return { ok: true, subtask: matched.exactId };
  if (matched.matches.length === 0) {
    return domainError(
      'SUBTASK_NOT_FOUND',
      `Subtask not found under "${majorTask.title}": ${cleaned}`
    );
  }
  if (matched.matches.length > 1) {
    const candidates = matched.matches.map((subtask) => ({
      id: subtask.id,
      title: subtask.title,
      kind: 'sub' as const,
      boardId: board.id
    }));
    return ambiguousError('Subtask', cleaned, candidates, candidates);
  }
  return { ok: true, subtask: matched.matches[0] };
}

export function resolveIdeaRef(
  workspace: WorkspaceData,
  ref: string
): { ok: true; idea: IdeaItem } | DomainError {
  const cleaned = typeof ref === 'string' ? ref.trim() : '';
  if (!cleaned) return domainError('INVALID_ARGUMENT', 'Idea reference must not be empty.');
  const ideas = workspace.ideas ?? [];
  const matched = matchEntity(ideas, cleaned, (idea) => idea.content);
  if (matched.exactId) return { ok: true, idea: matched.exactId };
  if (matched.matches.length === 0) {
    return domainError('IDEA_NOT_FOUND', `Idea not found: ${cleaned}`);
  }
  if (matched.matches.length > 1) {
    const candidates = matched.matches.map((idea) => ({
      id: idea.id,
      title: idea.content,
      kind: 'idea' as const
    }));
    return ambiguousError('Idea', cleaned, candidates, candidates);
  }
  return { ok: true, idea: matched.matches[0] };
}

// ---------------------------------------------------------------------------
// Board operations
// ---------------------------------------------------------------------------

export function createBoard(
  workspace: WorkspaceData,
  params: { name: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string }> {
  const name = typeof params.name === 'string' ? params.name.trim() : '';
  if (!name) return domainError('INVALID_ARGUMENT', 'Board name must not be empty.');
  const now = nowOf(ctx);
  const board: Board = {
    id: nextId(ctx, 'board'),
    name,
    kind: 'normal',
    createdAt: now,
    updatedAt: now,
    archived: false,
    archivedAt: null,
    majorTasks: [],
    archivedMajorTasks: []
  };
  return finalize(
    { ...workspace, activeBoardId: board.id, boards: [...workspace.boards, board] },
    { boardId: board.id }
  );
}

export function switchBoard(
  workspace: WorkspaceData,
  params: { boardId: string },
  _ctx: OperationContext = {}
): OperationResult<{ boardId: string; changed: boolean }> {
  const board = findBoard(workspace, params.boardId);
  if (!board) {
    return domainError('BOARD_NOT_FOUND', `Board not found: ${params.boardId}`);
  }
  if (board.archived) {
    return domainError('GUARD_BLOCKED', `Board "${board.name}" is archived and cannot be activated.`);
  }
  if (workspace.activeBoardId === board.id) {
    return finalize(workspace, { boardId: board.id, changed: false });
  }
  return finalize({ ...workspace, activeBoardId: board.id }, { boardId: board.id, changed: true });
}

export function renameBoard(
  workspace: WorkspaceData,
  params: { boardId: string; name: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; name: string }> {
  const name = typeof params.name === 'string' ? params.name.trim() : '';
  if (!name) return domainError('INVALID_ARGUMENT', 'Board name must not be empty.');
  const board = findBoard(workspace, params.boardId);
  if (!board) return domainError('BOARD_NOT_FOUND', `Board not found: ${params.boardId}`);
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    name,
    updatedAt: now
  }));
  return finalize(next, { boardId: board.id, name });
}

export function deleteBoard(
  workspace: WorkspaceData,
  params: { boardId: string },
  _ctx: OperationContext = {}
): OperationResult<{ boardId: string; activeBoardId: string }> {
  const board = findBoard(workspace, params.boardId);
  if (!board) return domainError('BOARD_NOT_FOUND', `Board not found: ${params.boardId}`);
  if (isDailyBoard(board)) {
    return domainError('GUARD_BLOCKED', 'The built-in Daily Board cannot be deleted.');
  }

  const activeNormalBoards = getActiveNormalBoards(workspace);
  if (!board.archived && activeNormalBoards.length <= 1) {
    return domainError(
      'GUARD_BLOCKED',
      'Cannot delete the last active board; archive it or create another board first.'
    );
  }

  const remaining = workspace.boards.filter((item) => item.id !== board.id);
  const remainingNormalActive = remaining.filter((item) => !item.archived && !isDailyBoard(item));
  if (remainingNormalActive.length === 0) {
    return domainError('GUARD_BLOCKED', 'Workspace must keep at least one active board.');
  }

  const activeBoardId =
    workspace.activeBoardId === board.id ? remainingNormalActive[0].id : workspace.activeBoardId;
  return finalize(
    { ...workspace, activeBoardId, boards: remaining },
    { boardId: board.id, activeBoardId }
  );
}

export function archiveBoard(
  workspace: WorkspaceData,
  params: { boardId: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; activeBoardId: string; replacementBoardId: string | null }> {
  const board = findBoard(workspace, params.boardId);
  if (!board) return domainError('BOARD_NOT_FOUND', `Board not found: ${params.boardId}`);
  if (isDailyBoard(board)) {
    return domainError(
      'GUARD_BLOCKED',
      'The built-in Daily Board auto-archives daily and cannot be manually archived.'
    );
  }
  if (board.archived) {
    return domainError('GUARD_BLOCKED', `Board "${board.name}" is already archived.`);
  }

  const now = nowOf(ctx);
  const otherActive = workspace.boards.filter(
    (item) => item.id !== board.id && !item.archived && !isDailyBoard(item)
  );
  let replacement: Board | null = null;
  if (otherActive.length === 0) {
    replacement = {
      id: nextId(ctx, 'board'),
      name: '新看板',
      kind: 'normal',
      createdAt: now,
      updatedAt: now,
      archived: false,
      archivedAt: null,
      majorTasks: [],
      archivedMajorTasks: []
    };
  }

  const activeBoardId =
    workspace.activeBoardId === board.id
      ? (otherActive[0]?.id ?? replacement!.id)
      : workspace.activeBoardId;

  const updatedBoards = workspace.boards.map((item) =>
    item.id === board.id
      ? { ...item, archived: true, archivedAt: now, updatedAt: now }
      : item
  );

  const next: WorkspaceData = {
    ...workspace,
    activeBoardId,
    boards: replacement ? [...updatedBoards, replacement] : updatedBoards
  };
  return finalize(next, {
    boardId: board.id,
    activeBoardId,
    replacementBoardId: replacement ? replacement.id : null
  });
}

export function unarchiveBoard(
  workspace: WorkspaceData,
  params: { boardId: string; switchTo?: boolean },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; activeBoardId: string }> {
  const board = findBoard(workspace, params.boardId);
  if (!board) return domainError('BOARD_NOT_FOUND', `Board not found: ${params.boardId}`);
  if (!board.archived) {
    return domainError('GUARD_BLOCKED', `Board "${board.name}" is not archived.`);
  }
  const now = nowOf(ctx);
  const next: WorkspaceData = {
    ...workspace,
    activeBoardId: params.switchTo ? board.id : workspace.activeBoardId,
    boards: workspace.boards.map((item) =>
      item.id === board.id
        ? { ...item, archived: false, archivedAt: null, updatedAt: now }
        : item
    )
  };
  return finalize(next, {
    boardId: board.id,
    activeBoardId: next.activeBoardId
  });
}

// ---------------------------------------------------------------------------
// Major task operations
// ---------------------------------------------------------------------------

export function addMajorTask(
  workspace: WorkspaceData,
  params: { boardId?: string; title: string; position?: Point },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const title = typeof params.title === 'string' ? params.title.trim() : '';
  if (!title) return domainError('INVALID_ARGUMENT', 'Major task title must not be empty.');

  let position: Point;
  if (params.position !== undefined) {
    const normalized = normalizePosition(params.position);
    if (!normalized) {
      return domainError('INVALID_ARGUMENT', 'Position must have finite numeric x and y.');
    }
    position = normalized;
  } else {
    position = computeNewMajorTaskPosition(board.majorTasks, {
      subtaskCardWidth: workspace.subtaskCardWidth
    });
  }

  const now = nowOf(ctx);
  const task: MajorTask = {
    id: nextId(ctx, 'major'),
    title,
    color: pickNextMajorTaskColor(board.majorTasks.length),
    completed: false,
    collapsed: false,
    position,
    createdAt: now,
    subtasks: []
  };
  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    updatedAt: now,
    majorTasks: [...current.majorTasks, task]
  }));
  return finalize(next, { boardId: board.id, majorTaskId: task.id });
}

export function renameMajorTask(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; title: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const task = findMajorTask(board, params.majorTaskId);
  if (!task) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const title = typeof params.title === 'string' ? params.title.trim() : '';
  if (!title) return domainError('INVALID_ARGUMENT', 'Major task title must not be empty.');
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, task.id, (item) => ({ ...item, title })),
    updatedAt: now
  }));
  return finalize(next, { boardId: board.id, majorTaskId: task.id });
}

export function deleteMajorTask(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; removedSubtaskCount: number }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const task = findMajorTask(board, params.majorTaskId);
  if (!task) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    updatedAt: now,
    majorTasks: current.majorTasks.filter((item) => item.id !== task.id)
  }));
  return finalize(next, {
    boardId: board.id,
    majorTaskId: task.id,
    removedSubtaskCount: task.subtasks.length
  });
}

export function toggleMajorTaskCompleted(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; completed: boolean }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const task = findMajorTask(board, params.majorTaskId);
  if (!task) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  if (task.subtasks.length > 0) {
    return domainError(
      'GUARD_BLOCKED',
      `Major task "${task.title}" has subtasks; toggle its subtasks instead.`
    );
  }
  const now = nowOf(ctx);
  const completed = !task.completed;
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, task.id, (item) => ({
      ...item,
      completed,
      completedAt: completed ? now : undefined
    })),
    updatedAt: now
  }));
  return finalize(next, { boardId: board.id, majorTaskId: task.id, completed });
}

export function setMajorTaskCompleted(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; completed: boolean },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; completed: boolean }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const task = findMajorTask(board, params.majorTaskId);
  if (!task) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  if (task.subtasks.length > 0) {
    return domainError(
      'GUARD_BLOCKED',
      `Major task "${task.title}" has subtasks; update its subtasks instead.`
    );
  }
  if (task.completed === params.completed) {
    return finalize(workspace, {
      boardId: board.id,
      majorTaskId: task.id,
      completed: task.completed
    });
  }
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, task.id, (item) => ({
      ...item,
      completed: params.completed,
      completedAt: params.completed ? now : undefined
    })),
    updatedAt: now
  }));
  return finalize(next, {
    boardId: board.id,
    majorTaskId: task.id,
    completed: params.completed
  });
}

export function toggleMajorTaskCollapsed(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; collapsed: boolean }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const task = findMajorTask(board, params.majorTaskId);
  if (!task) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const collapsed = !task.collapsed;
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, task.id, (item) => ({ ...item, collapsed })),
    updatedAt: now
  }));
  return finalize(next, { boardId: board.id, majorTaskId: task.id, collapsed });
}

export function setMajorTaskCollapsed(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; collapsed: boolean },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; collapsed: boolean }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const task = findMajorTask(board, params.majorTaskId);
  if (!task) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  if (task.collapsed === params.collapsed) {
    return finalize(workspace, {
      boardId: board.id,
      majorTaskId: task.id,
      collapsed: task.collapsed
    });
  }
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, task.id, (item) => ({ ...item, collapsed: params.collapsed })),
    updatedAt: now
  }));
  return finalize(next, {
    boardId: board.id,
    majorTaskId: task.id,
    collapsed: params.collapsed
  });
}

export function reorderMajorTasks(
  workspace: WorkspaceData,
  params: {
    boardId?: string;
    sourceId: string;
    targetId: string;
    placement: 'before' | 'after';
  },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  if (!params.sourceId || !params.targetId || params.sourceId === params.targetId) {
    return domainError('INVALID_ARGUMENT', 'Source and target major tasks must be different.');
  }
  const sourceIndex = board.majorTasks.findIndex((task) => task.id === params.sourceId);
  if (sourceIndex === -1) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.sourceId}`
    );
  }
  if (!board.majorTasks.some((task) => task.id === params.targetId)) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.targetId}`
    );
  }

  const nextTasks = [...board.majorTasks];
  const [moved] = nextTasks.splice(sourceIndex, 1);
  const targetIndex = nextTasks.findIndex((task) => task.id === params.targetId);
  if (targetIndex === -1) {
    return domainError('MAJOR_TASK_NOT_FOUND', `Major task not found: ${params.targetId}`);
  }
  const insertIndex = params.placement === 'before' ? targetIndex : targetIndex + 1;
  nextTasks.splice(insertIndex, 0, moved);

  const unchanged = nextTasks.every((task, index) => task.id === board.majorTasks[index]?.id);
  if (unchanged) return finalize(workspace, { boardId: board.id });

  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    updatedAt: now,
    majorTasks: autoLayoutMajorTasks(nextTasks, {
      subtaskCardWidth: workspace.subtaskCardWidth
    })
  }));
  return finalize(next, { boardId: board.id });
}

export function updateMajorTaskPosition(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; position: Point },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const task = findMajorTask(board, params.majorTaskId);
  if (!task) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const position = normalizePosition(params.position);
  if (!position) {
    return domainError('INVALID_ARGUMENT', 'Position must have finite numeric x and y.');
  }
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, task.id, (item) => ({ ...item, position })),
    updatedAt: now
  }));
  return finalize(next, { boardId: board.id, majorTaskId: task.id });
}

export function archiveMajorTask(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; archivedTask: ArchivedMajorTask }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  if (isDailyBoard(board)) {
    return domainError(
      'GUARD_BLOCKED',
      'Daily Board tasks auto-archive daily and cannot be archived individually.'
    );
  }
  const task = findMajorTask(board, params.majorTaskId);
  if (!task) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const progress = computeMajorTaskProgress(task);
  if (!progress.isCompleted) {
    return domainError(
      'GUARD_BLOCKED',
      `Major task "${task.title}" must be 100% completed before archiving (${progress.completed}/${progress.total}).`
    );
  }

  const now = nowOf(ctx);
  const existingArchived = board.archivedMajorTasks ?? [];
  const archivedId = existingArchived.some((item) => item.id === task.id)
    ? nextId(ctx, 'major')
    : task.id;
  const archivedTask: ArchivedMajorTask = {
    id: archivedId,
    title: task.title,
    color: task.color,
    ...(task.createdAt ? { createdAt: task.createdAt } : {}),
    completedAt: task.completedAt ?? now,
    archivedAt: now,
    subtasks: task.subtasks.map((sub) => ({
      id: sub.id,
      title: sub.title,
      completed: sub.completed,
      ...(sub.completedAt ? { completedAt: sub.completedAt } : {})
    }))
  };

  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    updatedAt: now,
    majorTasks: current.majorTasks.filter((item) => item.id !== task.id),
    archivedMajorTasks: [archivedTask, ...(current.archivedMajorTasks ?? [])].sort((a, b) =>
      b.archivedAt.localeCompare(a.archivedAt)
    )
  }));
  return finalize(next, { boardId: board.id, archivedTask });
}

export function unarchiveMajorTask(
  workspace: WorkspaceData,
  params: { boardId?: string; archivedTaskId: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const archivedList = board.archivedMajorTasks ?? [];
  const archived = archivedList.find((item) => item.id === params.archivedTaskId);
  if (!archived) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Archived major task not found in board "${board.name}": ${params.archivedTaskId}`
    );
  }

  const now = nowOf(ctx);
  const usedMajorIds = new Set(board.majorTasks.map((t) => t.id));
  const usedSubIds = new Set(board.majorTasks.flatMap((t) => t.subtasks.map((s) => s.id)));
  const restoredId = usedMajorIds.has(archived.id) ? nextId(ctx, 'major') : archived.id;

  const restoredDraft: MajorTask = {
    id: restoredId,
    title: archived.title,
    color: archived.color,
    completed: archived.subtasks.length === 0 ? true : false,
    collapsed: false,
    position: { x: 0, y: 0 },
    ...(archived.createdAt ? { createdAt: archived.createdAt } : {}),
    ...(archived.completedAt ? { completedAt: archived.completedAt } : {}),
    subtasks: archived.subtasks.map((sub) => {
      const subId = usedSubIds.has(sub.id) ? nextId(ctx, 'sub') : sub.id;
      usedSubIds.add(subId);
      return {
        id: subId,
        title: sub.title,
        completed: sub.completed,
        position: { x: 0, y: 0 },
        ...(sub.completedAt ? { completedAt: sub.completedAt } : {})
      };
    })
  };

  const [positioned] = layoutInsertedMajorTasks(board.majorTasks, [restoredDraft], {
    subtaskCardWidth: workspace.subtaskCardWidth
  });

  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    updatedAt: now,
    majorTasks: [...current.majorTasks, positioned],
    archivedMajorTasks: (current.archivedMajorTasks ?? []).filter(
      (item) => item.id !== archived.id
    )
  }));
  return finalize(next, { boardId: board.id, majorTaskId: positioned.id });
}

export function deleteArchivedMajorTask(
  workspace: WorkspaceData,
  params: { boardId?: string; archivedTaskId: string },
  ctx: OperationContext = {}
): OperationResult<{
  boardId: string;
  archivedTaskId: string;
  title: string;
  removedSubtaskCount: number;
}> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const archivedList = board.archivedMajorTasks ?? [];
  const target = archivedList.find((item) => item.id === params.archivedTaskId);
  if (!target) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Archived major task not found in board "${board.name}": ${params.archivedTaskId}`
    );
  }

  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    updatedAt: now,
    archivedMajorTasks: (current.archivedMajorTasks ?? []).filter(
      (item) => item.id !== target.id
    )
  }));
  return finalize(next, {
    boardId: board.id,
    archivedTaskId: target.id,
    title: target.title,
    removedSubtaskCount: target.subtasks.length
  });
}

// ---------------------------------------------------------------------------
// Subtask operations
// ---------------------------------------------------------------------------

export function addSubtask(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; title: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; subtaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const parent = findMajorTask(board, params.majorTaskId);
  if (!parent) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const title = typeof params.title === 'string' ? params.title.trim() : '';
  if (!title) return domainError('INVALID_ARGUMENT', 'Subtask title must not be empty.');
  const position = computeNewSubtaskPosition(parent, {
    subtaskCardWidth: workspace.subtaskCardWidth
  });
  const subtask: Subtask = {
    id: nextId(ctx, 'sub'),
    title,
    completed: false,
    position
  };
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, parent.id, (item) => ({
      ...item,
      collapsed: false,
      completedAt: undefined,
      subtasks: [...item.subtasks, subtask]
    })),
    updatedAt: now
  }));
  return finalize(next, {
    boardId: board.id,
    majorTaskId: parent.id,
    subtaskId: subtask.id
  });
}

export function renameSubtask(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; subtaskId: string; title: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; subtaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const parent = findMajorTask(board, params.majorTaskId);
  if (!parent) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const subtask = findSubtask(parent, params.subtaskId);
  if (!subtask) {
    return domainError(
      'SUBTASK_NOT_FOUND',
      `Subtask not found under "${parent.title}": ${params.subtaskId}`
    );
  }
  const title = typeof params.title === 'string' ? params.title.trim() : '';
  if (!title) return domainError('INVALID_ARGUMENT', 'Subtask title must not be empty.');
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, parent.id, (item) => ({
      ...item,
      subtasks: item.subtasks.map((sub) =>
        sub.id === subtask.id ? { ...sub, title } : sub
      )
    })),
    updatedAt: now
  }));
  return finalize(next, {
    boardId: board.id,
    majorTaskId: parent.id,
    subtaskId: subtask.id
  });
}

export function setSubtaskCompleted(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; subtaskId: string; completed: boolean },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; subtaskId: string; completed: boolean }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const parent = findMajorTask(board, params.majorTaskId);
  if (!parent) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const subtask = findSubtask(parent, params.subtaskId);
  if (!subtask) {
    return domainError(
      'SUBTASK_NOT_FOUND',
      `Subtask not found under "${parent.title}": ${params.subtaskId}`
    );
  }
  const completed = Boolean(params.completed);
  if (subtask.completed === completed) {
    return finalize(workspace, {
      boardId: board.id,
      majorTaskId: parent.id,
      subtaskId: subtask.id,
      completed
    });
  }
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, parent.id, (item) => {
      const nextSubtasks = item.subtasks.map((sub) =>
        sub.id === subtask.id
          ? { ...sub, completed, completedAt: completed ? now : undefined }
          : sub
      );
      const allCompleted = nextSubtasks.length > 0 && nextSubtasks.every((sub) => sub.completed);
      return {
        ...item,
        completedAt: allCompleted ? (item.completedAt ?? now) : undefined,
        subtasks: nextSubtasks
      };
    }),
    updatedAt: now
  }));
  return finalize(next, {
    boardId: board.id,
    majorTaskId: parent.id,
    subtaskId: subtask.id,
    completed
  });
}

export function toggleSubtaskCompleted(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; subtaskId: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; subtaskId: string; completed: boolean }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const parent = findMajorTask(board, params.majorTaskId);
  if (!parent) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  const subtask = findSubtask(parent, params.subtaskId);
  if (!subtask) {
    return domainError(
      'SUBTASK_NOT_FOUND',
      `Subtask not found under "${parent.title}": ${params.subtaskId}`
    );
  }
  return setSubtaskCompleted(
    workspace,
    {
      boardId: board.id,
      majorTaskId: parent.id,
      subtaskId: subtask.id,
      completed: !subtask.completed
    },
    ctx
  );
}

export function deleteSubtask(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; subtaskId: string },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; subtaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const parent = findMajorTask(board, params.majorTaskId);
  if (!parent) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  if (!findSubtask(parent, params.subtaskId)) {
    return domainError(
      'SUBTASK_NOT_FOUND',
      `Subtask not found under "${parent.title}": ${params.subtaskId}`
    );
  }
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, parent.id, (item) => {
      const remainingSubtasks = item.subtasks.filter((sub) => sub.id !== params.subtaskId);
      const allCompleted =
        remainingSubtasks.length > 0
          ? remainingSubtasks.every((sub) => sub.completed)
          : item.completed;
      return {
        ...item,
        completedAt: allCompleted ? (item.completedAt ?? now) : undefined,
        subtasks: remainingSubtasks
      };
    }),
    updatedAt: now
  }));
  return finalize(next, {
    boardId: board.id,
    majorTaskId: parent.id,
    subtaskId: params.subtaskId
  });
}

export function reorderSubtasks(
  workspace: WorkspaceData,
  params: {
    boardId?: string;
    majorTaskId: string;
    sourceSubtaskId: string;
    targetSubtaskId: string;
    placement: 'before' | 'after';
  },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const parent = findMajorTask(board, params.majorTaskId);
  if (!parent) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  if (
    !params.sourceSubtaskId ||
    !params.targetSubtaskId ||
    params.sourceSubtaskId === params.targetSubtaskId
  ) {
    return domainError('INVALID_ARGUMENT', 'Source and target subtasks must be different.');
  }
  const sourceIndex = parent.subtasks.findIndex((sub) => sub.id === params.sourceSubtaskId);
  if (sourceIndex === -1) {
    return domainError(
      'SUBTASK_NOT_FOUND',
      `Subtask not found under "${parent.title}": ${params.sourceSubtaskId}`
    );
  }
  if (!parent.subtasks.some((sub) => sub.id === params.targetSubtaskId)) {
    return domainError(
      'SUBTASK_NOT_FOUND',
      `Subtask not found under "${parent.title}": ${params.targetSubtaskId}`
    );
  }

  const nextSubs = [...parent.subtasks];
  const [moved] = nextSubs.splice(sourceIndex, 1);
  const targetIndex = nextSubs.findIndex((sub) => sub.id === params.targetSubtaskId);
  if (targetIndex === -1) {
    return domainError('SUBTASK_NOT_FOUND', `Subtask not found: ${params.targetSubtaskId}`);
  }
  const insertIndex = params.placement === 'before' ? targetIndex : targetIndex + 1;
  nextSubs.splice(insertIndex, 0, moved);

  if (nextSubs.every((sub, index) => sub.id === parent.subtasks[index]?.id)) {
    return finalize(workspace, { boardId: board.id, majorTaskId: parent.id });
  }

  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, parent.id, (item) => ({
      ...item,
      subtasks: restackBranchSubtasks(nextSubs, {
        subtaskCardWidth: workspace.subtaskCardWidth
      })
    })),
    updatedAt: now
  }));
  return finalize(next, { boardId: board.id, majorTaskId: parent.id });
}

export function updateSubtaskPosition(
  workspace: WorkspaceData,
  params: { boardId?: string; majorTaskId: string; subtaskId: string; position: Point },
  ctx: OperationContext = {}
): OperationResult<{ boardId: string; majorTaskId: string; subtaskId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const parent = findMajorTask(board, params.majorTaskId);
  if (!parent) {
    return domainError(
      'MAJOR_TASK_NOT_FOUND',
      `Major task not found in board "${board.name}": ${params.majorTaskId}`
    );
  }
  if (!findSubtask(parent, params.subtaskId)) {
    return domainError(
      'SUBTASK_NOT_FOUND',
      `Subtask not found under "${parent.title}": ${params.subtaskId}`
    );
  }
  const position = normalizePosition(params.position);
  if (!position) {
    return domainError('INVALID_ARGUMENT', 'Position must have finite numeric x and y.');
  }
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...replaceMajorTask(current, parent.id, (item) => ({
      ...item,
      subtasks: item.subtasks.map((sub) =>
        sub.id === params.subtaskId ? { ...sub, position } : sub
      )
    })),
    updatedAt: now
  }));
  return finalize(next, {
    boardId: board.id,
    majorTaskId: parent.id,
    subtaskId: params.subtaskId
  });
}

// ---------------------------------------------------------------------------
// Idea pool operations
// ---------------------------------------------------------------------------

export function addIdea(
  workspace: WorkspaceData,
  params: { content: string },
  ctx: OperationContext = {}
): OperationResult<{ ideaId: string }> {
  const content = typeof params.content === 'string' ? params.content.trim() : '';
  if (!content) return domainError('INVALID_ARGUMENT', 'Idea content must not be empty.');
  const now = nowOf(ctx);
  const idea: IdeaItem = {
    id: nextId(ctx, 'idea'),
    content,
    createdAt: now,
    updatedAt: now
  };
  return finalize(
    { ...workspace, ideas: [idea, ...(workspace.ideas ?? [])] },
    { ideaId: idea.id }
  );
}

export function updateIdea(
  workspace: WorkspaceData,
  params: { ideaId: string; content: string },
  ctx: OperationContext = {}
): OperationResult<{ ideaId: string }> {
  const content = typeof params.content === 'string' ? params.content.trim() : '';
  if (!content) return domainError('INVALID_ARGUMENT', 'Idea content must not be empty.');
  const ideas = workspace.ideas ?? [];
  if (!ideas.some((idea) => idea.id === params.ideaId)) {
    return domainError('IDEA_NOT_FOUND', `Idea not found: ${params.ideaId}`);
  }
  const now = nowOf(ctx);
  const nextIdeas = ideas.map((idea) =>
    idea.id === params.ideaId ? { ...idea, content, updatedAt: now } : idea
  );
  return finalize({ ...workspace, ideas: nextIdeas }, { ideaId: params.ideaId });
}

export function deleteIdea(
  workspace: WorkspaceData,
  params: { ideaId: string },
  _ctx: OperationContext = {}
): OperationResult<{ ideaId: string }> {
  const ideas = workspace.ideas ?? [];
  if (!ideas.some((idea) => idea.id === params.ideaId)) {
    return domainError('IDEA_NOT_FOUND', `Idea not found: ${params.ideaId}`);
  }
  return finalize(
    { ...workspace, ideas: ideas.filter((idea) => idea.id !== params.ideaId) },
    { ideaId: params.ideaId }
  );
}

export function promoteIdeaToMajorTask(
  workspace: WorkspaceData,
  params: { ideaId: string; boardId?: string },
  ctx: OperationContext = {}
): OperationResult<{ ideaId: string; boardId: string; majorTaskId: string; title: string }> {
  const ideas = workspace.ideas ?? [];
  const idea = ideas.find((item) => item.id === params.ideaId);
  if (!idea) return domainError('IDEA_NOT_FOUND', `Idea not found: ${params.ideaId}`);

  const firstLine = idea.content.split(/\r?\n/)[0]?.trim() || idea.content.trim();
  const title = firstLine.length > 60 ? `${firstLine.slice(0, 60)}...` : firstLine;
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;

  const created = addMajorTask(workspace, { boardId: boardRes.board.id, title }, ctx);
  if (!created.ok) return created;
  return {
    ok: true,
    workspace: created.workspace,
    data: {
      ideaId: idea.id,
      boardId: boardRes.board.id,
      majorTaskId: created.data.majorTaskId,
      title
    }
  };
}

// ---------------------------------------------------------------------------
// Layout / theme operations
// ---------------------------------------------------------------------------

export function autoLayoutActiveBoard(
  workspace: WorkspaceData,
  params: { boardId?: string; measuredHeights?: Record<string, number> } = {},
  ctx: OperationContext = {}
): OperationResult<{ boardId: string }> {
  const boardRes = resolveBoardForEdit(workspace, params.boardId);
  if (!boardRes.ok) return boardRes;
  const board = boardRes.board;
  const options: LayoutOptions = {
    subtaskCardWidth: workspace.subtaskCardWidth,
    ...(params.measuredHeights ? { measuredHeights: params.measuredHeights } : {})
  };
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    updatedAt: now,
    majorTasks: autoLayoutMajorTasks(current.majorTasks, options)
  }));
  return finalize(next, { boardId: board.id });
}

export function setSubtaskCardWidth(
  workspace: WorkspaceData,
  params: { width: number },
  ctx: OperationContext = {}
): OperationResult<{ width: number }> {
  const width = clampSubtaskCardWidth(params.width);
  if (width === workspace.subtaskCardWidth) {
    return finalize(workspace, { width });
  }
  const board = getActiveBoard(workspace);
  if (!board) return domainError('BOARD_NOT_FOUND', 'No active board available.');
  const now = nowOf(ctx);
  const next = updateBoard(workspace, board.id, (current) => ({
    ...current,
    updatedAt: now,
    majorTasks: autoLayoutMajorTasks(current.majorTasks, {
      subtaskCardWidth: width
    })
  }));
  return finalize({ ...next, subtaskCardWidth: width }, { width });
}

export function setTheme(
  workspace: WorkspaceData,
  params: { theme: ThemeMode },
  _ctx: OperationContext = {}
): OperationResult<{ theme: ThemeMode }> {
  if (params.theme !== 'dark' && params.theme !== 'light') {
    return domainError('INVALID_ARGUMENT', 'Theme must be "dark" or "light".');
  }
  if (workspace.theme === params.theme) {
    return finalize(workspace, { theme: params.theme });
  }
  return finalize({ ...workspace, theme: params.theme }, { theme: params.theme });
}