import {
  computeArchivedTaskTimeline,
  computeDailyStats,
  type DailyStatsRange
} from './analytics';
import { copyBoard, copyMajorTasksToBoard } from './copy';
import { formatLocalDateKey, getDailyBoard, isDailyBoard, isValidDateKey } from './daily';
import { domainError, type DomainError, type RefCandidate } from './errors';
import {
  getActiveBoard,
  resolveArchivedMajorTaskRef,
  resolveBoardRef,
  resolveIdeaRef,
  resolveMajorTaskRef,
  resolveSubtaskRef,
  type OperationResult
} from './operations';
import * as ops from './operations';
import { computeBoardProgress } from './progress';
import type { Board, MajorTask, Subtask, WorkspaceData } from './types';

export interface CommandRequest {
  /** Semantic operation name, e.g. "board.list", "task.add", "layout.auto". */
  op: string;
  params?: Record<string, unknown>;
  /** Optimistic concurrency check against the persisted workspace revision. */
  ifRev?: string;
  /** Compute the mutation outcome without persisting it. */
  dryRun?: boolean;
  /** Explicit confirmation for destructive delete operations. */
  confirm?: boolean;
}

export interface CommandContext {
  /** ISO timestamp used for updatedAt/createdAt values (tests may inject). */
  now?: string;
  generateId?: (prefix: string) => string;
}

export interface CommandSuccess {
  ok: true;
  workspace: WorkspaceData;
  data: unknown;
  /** True for write commands (including snapshot restore/undo). */
  write: boolean;
  summary: string;
}

export type CommandOutcome = CommandSuccess | DomainError;

const WRITE_OPS = new Set<string>([
  'board.create',
  'board.rename',
  'board.switch',
  'board.archive',
  'board.unarchive',
  'board.copy',
  'board.delete',
  'task.add',
  'task.update',
  'task.toggle',
  'task.collapse',
  'task.reorder',
  'task.copy',
  'task.archive',
  'task.unarchive',
  'task.archived.delete',
  'task.delete',
  'sub.add',
  'sub.update',
  'sub.toggle',
  'sub.reorder',
  'sub.delete',
  'idea.add',
  'idea.update',
  'idea.promote',
  'idea.delete',
  'layout.auto',
  'snapshot.restore',
  'undo'
]);

export function isWriteCommand(op: string): boolean {
  return WRITE_OPS.has(op);
}

function paramsOf(request: CommandRequest): Record<string, unknown> {
  const raw = request.params;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function requireStringParam(
  params: Record<string, unknown>,
  key: string,
  message: string
): { ok: true; value: string } | DomainError {
  const value = params[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    return domainError('INVALID_ARGUMENT', message);
  }
  return { ok: true, value: value.trim() };
}

function optionalBoolean(
  params: Record<string, unknown>,
  key: string
): { ok: true; present: boolean; value: boolean } | DomainError {
  if (!(key in params) || params[key] === undefined) {
    return { ok: true, present: false, value: false };
  }
  const value = params[key];
  if (typeof value !== 'boolean') {
    return domainError('INVALID_ARGUMENT', `Parameter "${key}" must be a boolean.`);
  }
  return { ok: true, present: true, value };
}

function requireBoard(
  workspace: WorkspaceData,
  params: Record<string, unknown>,
  options: { requireEditable?: boolean; defaultActive?: boolean } = {}
): { ok: true; board: Board } | DomainError {
  const requireEditable = options.requireEditable ?? false;
  const defaultActive = options.defaultActive ?? true;
  const raw = params.board;
  let board: Board | undefined;

  if (raw === undefined || raw === null) {
    if (!defaultActive) {
      return domainError('INVALID_ARGUMENT', 'A board reference is required.');
    }
    board = getActiveBoard(workspace);
  } else if (typeof raw === 'string') {
    const resolved = resolveBoardRef(workspace, raw);
    if (!resolved.ok) return resolved;
    board = resolved.board;
  } else {
    return domainError('INVALID_ARGUMENT', 'The board parameter must be a string reference.');
  }

  if (!board) return domainError('BOARD_NOT_FOUND', 'Board not found.');
  if (requireEditable && board.archived) {
    return domainError(
      'GUARD_BLOCKED',
      `Board "${board.name}" is archived and read-only. Unarchive it first.`
    );
  }
  return { ok: true, board };
}

function resolveTaskFromParams(
  board: Board,
  params: Record<string, unknown>
): { ok: true; majorTask: MajorTask } | DomainError {
  const raw = params.task;
  if (typeof raw !== 'string') {
    return domainError('INVALID_ARGUMENT', 'A task reference is required.');
  }
  return resolveMajorTaskRef(board, raw);
}

function resolveSubFromParams(
  board: Board,
  majorTask: MajorTask,
  params: Record<string, unknown>
): { ok: true; subtask: Subtask } | DomainError {
  const raw = params.sub;
  if (typeof raw !== 'string') {
    return domainError('INVALID_ARGUMENT', 'A subtask reference is required.');
  }
  return resolveSubtaskRef(board, majorTask, raw);
}

function fromOperation<T>(
  result: OperationResult<T>,
  write: boolean,
  summary: string
): CommandOutcome {
  if (!result.ok) return result;
  return {
    ok: true,
    workspace: result.workspace,
    data: result.data,
    write,
    summary
  };
}

function requireConfirm(
  request: CommandRequest,
  preview: unknown,
  description: string
): DomainError | null {
  if (request.confirm === true) return null;
  return domainError(
    'CONFIRM_REQUIRED',
    `${description} requires explicit confirmation: re-run with --confirm after reviewing the preview.`,
    { preview }
  );
}

/**
 * Pure semantic command dispatcher shared by the live control server and the
 * offline CLI. It never persists anything; callers handle revision checks,
 * snapshot capture and atomic writes.
 */
export function executeDomainCommand(
  workspace: WorkspaceData,
  request: CommandRequest,
  ctx: CommandContext = {}
): CommandOutcome {
  const params = paramsOf(request);
  const op = request.op === 'info' ? 'status' : request.op;
  const opCtx: ops.OperationContext = {
    ...(ctx.now !== undefined ? { now: ctx.now } : {}),
    ...(ctx.generateId ? { generateId: ctx.generateId } : {})
  };

  switch (op) {
    case 'status': {
      const active = getActiveBoard(workspace);
      const activeBoardCount = workspace.boards.filter((board) => !board.archived).length;
      return {
        ok: true,
        workspace,
        write: false,
        summary: 'workspace status',
        data: {
          activeBoardId: workspace.activeBoardId,
          activeBoardName: active?.name ?? '',
          boardCount: workspace.boards.length,
          activeBoardCount,
          archivedBoardCount: workspace.boards.length - activeBoardCount,
          majorTaskCount: active?.majorTasks.length ?? 0,
          subtaskCount:
            active?.majorTasks.reduce((sum, task) => sum + task.subtasks.length, 0) ?? 0,
          ideaCount: (workspace.ideas ?? []).length,
          theme: workspace.theme,
          subtaskCardWidth: workspace.subtaskCardWidth
        }
      };
    }

    case 'board.list': {
      const activeId = workspace.activeBoardId;
      return {
        ok: true,
        workspace,
        write: false,
        summary: 'list boards',
        data: {
          boards: workspace.boards.map((board) => ({
            id: board.id,
            name: board.name,
            kind: board.kind ?? 'normal',
            archived: Boolean(board.archived),
            active: board.id === activeId,
            majorTaskCount: board.majorTasks.length,
            archivedMajorTaskCount: (board.archivedMajorTasks ?? []).length,
            subtaskCount: board.majorTasks.reduce(
              (sum, task) => sum + task.subtasks.length,
              0
            ),
            createdAt: board.createdAt,
            updatedAt: board.updatedAt
          }))
        }
      };
    }

    case 'board.show': {
      const boardRes = requireBoard(workspace, params);
      if (!boardRes.ok) return boardRes;
      return {
        ok: true,
        workspace,
        write: false,
        summary: `show board "${boardRes.board.name}"`,
        data: { board: boardRes.board }
      };
    }

    case 'board.create': {
      const nameRes = requireStringParam(params, 'name', 'Board name is required.');
      if (!nameRes.ok) return nameRes;
      const res = ops.createBoard(workspace, { name: nameRes.value }, opCtx);
      return fromOperation(res, true, `create board "${nameRes.value}"`);
    }

    case 'board.rename': {
      const boardRes = requireBoard(workspace, params);
      if (!boardRes.ok) return boardRes;
      const nameRes = requireStringParam(params, 'name', 'New board name is required.');
      if (!nameRes.ok) return nameRes;
      const res = ops.renameBoard(
        workspace,
        { boardId: boardRes.board.id, name: nameRes.value },
        opCtx
      );
      return fromOperation(res, true, `rename board to "${nameRes.value}"`);
    }

    case 'board.switch': {
      const boardRes = requireBoard(workspace, params, { defaultActive: false });
      if (!boardRes.ok) return boardRes;
      const res = ops.switchBoard(workspace, { boardId: boardRes.board.id }, opCtx);
      return fromOperation(res, true, `activate board "${boardRes.board.name}"`);
    }

    case 'board.archive': {
      const boardRes = requireBoard(workspace, params);
      if (!boardRes.ok) return boardRes;
      const res = ops.archiveBoard(workspace, { boardId: boardRes.board.id }, opCtx);
      return fromOperation(res, true, `archive board "${boardRes.board.name}"`);
    }

    case 'board.unarchive': {
      const boardRes = requireBoard(workspace, params, { defaultActive: false });
      if (!boardRes.ok) return boardRes;
      const switchRes = optionalBoolean(params, 'switch');
      if (!switchRes.ok) return switchRes;
      const switchTo = switchRes.value;
      const res = ops.unarchiveBoard(
        workspace,
        { boardId: boardRes.board.id, switchTo },
        opCtx
      );
      return fromOperation(res, true, `unarchive board "${boardRes.board.name}"`);
    }

    case 'board.copy': {
      const sourceRes = requireBoard(workspace, params);
      if (!sourceRes.ok) return sourceRes;
      const rawTarget = params.targetBoard;
      const rawNewName = params.newBoardName;
      if (rawTarget !== undefined && rawNewName !== undefined) {
        return domainError(
          'INVALID_ARGUMENT',
          'Specify either targetBoard or newBoardName for board copy, not both.'
        );
      }
      let targetBoardId: string | undefined;
      if (rawTarget !== undefined) {
        if (typeof rawTarget !== 'string') {
          return domainError('INVALID_ARGUMENT', 'targetBoard must be a string reference.');
        }
        const targetRes = resolveBoardRef(workspace, rawTarget);
        if (!targetRes.ok) return targetRes;
        targetBoardId = targetRes.board.id;
      }
      let newBoardName: string | undefined;
      if (rawNewName !== undefined) {
        if (typeof rawNewName !== 'string') {
          return domainError('INVALID_ARGUMENT', 'newBoardName must be a string.');
        }
        newBoardName = rawNewName;
      }
      const keepStatusRes = optionalBoolean(params, 'keepStatus');
      if (!keepStatusRes.ok) return keepStatusRes;
      const result = copyBoard(
        workspace,
        {
          sourceBoardId: sourceRes.board.id,
          mode: targetBoardId ? 'merge-into' : 'new-board',
          targetBoardId,
          newBoardName,
          keepStatus: keepStatusRes.value
        },
        opCtx
      );
      if (!result.ok) return result;
      return {
        ok: true,
        workspace: result.workspace,
        write: true,
        summary: targetBoardId
          ? `merge board "${sourceRes.board.name}" into "${result.data.boardName}"`
          : `copy board "${sourceRes.board.name}" as "${result.data.boardName}"`,
        data: result.data
      };
    }

    case 'board.delete': {
      const boardRes = requireBoard(workspace, params, { defaultActive: false });
      if (!boardRes.ok) return boardRes;
      const board = boardRes.board;
      if (isDailyBoard(board)) {
        return domainError('GUARD_BLOCKED', 'Cannot delete the built-in Daily Board.');
      }
      const preview = {
        kind: 'board',
        id: board.id,
        name: board.name,
        archived: Boolean(board.archived),
        majorTaskCount: board.majorTasks.length,
        subtaskCount: board.majorTasks.reduce((sum, task) => sum + task.subtasks.length, 0)
      };
      const confirmError = requireConfirm(
        request,
        preview,
        `Deleting board "${board.name}"`
      );
      if (confirmError) return confirmError;
      const res = ops.deleteBoard(workspace, { boardId: board.id }, opCtx);
      return fromOperation(res, true, `delete board "${board.name}"`);
    }

    case 'task.list': {
      const boardRes = requireBoard(workspace, params);
      if (!boardRes.ok) return boardRes;
      return {
        ok: true,
        workspace,
        write: false,
        summary: `list tasks in "${boardRes.board.name}"`,
        data: {
          boardId: boardRes.board.id,
          boardName: boardRes.board.name,
          archived: Boolean(boardRes.board.archived),
          majorTasks: boardRes.board.majorTasks
        }
      };
    }

    case 'task.show': {
      const boardRes = requireBoard(workspace, params);
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      return {
        ok: true,
        workspace,
        write: false,
        summary: `show task "${taskRes.majorTask.title}"`,
        data: {
          boardId: boardRes.board.id,
          boardName: boardRes.board.name,
          majorTask: taskRes.majorTask
        }
      };
    }

    case 'task.add': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const titleRes = requireStringParam(params, 'title', 'Task title is required.');
      if (!titleRes.ok) return titleRes;
      const position =
        params.position && typeof params.position === 'object'
          ? (params.position as { x: number; y: number })
          : undefined;
      const res = ops.addMajorTask(
        workspace,
        { boardId: boardRes.board.id, title: titleRes.value, position },
        opCtx
      );
      return fromOperation(res, true, `add task "${titleRes.value}"`);
    }

    case 'task.update': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;

      const hasTitle = 'title' in params && params.title !== undefined;
      let nextTitle: string | null = null;
      if (hasTitle) {
        if (typeof params.title !== 'string' || params.title.trim().length === 0) {
          return domainError('INVALID_ARGUMENT', 'Task title must not be empty.');
        }
        nextTitle = params.title.trim();
      }
      const completedRes = optionalBoolean(params, 'completed');
      if (!completedRes.ok) return completedRes;
      const collapsedRes = optionalBoolean(params, 'collapsed');
      if (!collapsedRes.ok) return collapsedRes;

      if (!hasTitle && !completedRes.present && !collapsedRes.present) {
        return domainError(
          'INVALID_ARGUMENT',
          'Nothing to update: specify title, completed and/or collapsed.'
        );
      }

      let current = workspace;
      if (hasTitle && nextTitle !== null) {
        const renamed = ops.renameMajorTask(
          current,
          { boardId: boardRes.board.id, majorTaskId: taskRes.majorTask.id, title: nextTitle },
          opCtx
        );
        if (!renamed.ok) return renamed;
        current = renamed.workspace;
      }
      if (completedRes.present) {
        const updated = ops.setMajorTaskCompleted(
          current,
          {
            boardId: boardRes.board.id,
            majorTaskId: taskRes.majorTask.id,
            completed: completedRes.value
          },
          opCtx
        );
        if (!updated.ok) return updated;
        current = updated.workspace;
      }
      if (collapsedRes.present) {
        const updated = ops.setMajorTaskCollapsed(
          current,
          {
            boardId: boardRes.board.id,
            majorTaskId: taskRes.majorTask.id,
            collapsed: collapsedRes.value
          },
          opCtx
        );
        if (!updated.ok) return updated;
        current = updated.workspace;
      }

      const finalBoard = current.boards.find((board) => board.id === boardRes.board.id);
      const finalTask = finalBoard?.majorTasks.find(
        (task) => task.id === taskRes.majorTask.id
      );
      return {
        ok: true,
        workspace: current,
        write: true,
        summary: `update task "${taskRes.majorTask.title}"`,
        data: {
          boardId: boardRes.board.id,
          majorTaskId: taskRes.majorTask.id,
          majorTask: finalTask ?? taskRes.majorTask
        }
      };
    }

    case 'task.toggle': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const res = ops.toggleMajorTaskCompleted(
        workspace,
        { boardId: boardRes.board.id, majorTaskId: taskRes.majorTask.id },
        opCtx
      );
      return fromOperation(res, true, `toggle task "${taskRes.majorTask.title}"`);
    }

    case 'task.collapse': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const collapsedRes = optionalBoolean(params, 'collapsed');
      if (!collapsedRes.ok) return collapsedRes;
      const res = collapsedRes.present
        ? ops.setMajorTaskCollapsed(
            workspace,
            {
              boardId: boardRes.board.id,
              majorTaskId: taskRes.majorTask.id,
              collapsed: collapsedRes.value
            },
            opCtx
          )
        : ops.toggleMajorTaskCollapsed(
            workspace,
            { boardId: boardRes.board.id, majorTaskId: taskRes.majorTask.id },
            opCtx
          );
      return fromOperation(res, true, `collapse task "${taskRes.majorTask.title}"`);
    }

    case 'task.reorder': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const hasBefore = typeof params.before === 'string' && params.before.trim().length > 0;
      const hasAfter = typeof params.after === 'string' && params.after.trim().length > 0;
      if (hasBefore === hasAfter) {
        return domainError(
          'INVALID_ARGUMENT',
          'task reorder requires exactly one of --before <task> or --after <task>.'
        );
      }
      const targetRef = hasBefore ? (params.before as string) : (params.after as string);
      const targetRes = resolveMajorTaskRef(boardRes.board, targetRef);
      if (!targetRes.ok) return targetRes;
      const res = ops.reorderMajorTasks(
        workspace,
        {
          boardId: boardRes.board.id,
          sourceId: taskRes.majorTask.id,
          targetId: targetRes.majorTask.id,
          placement: hasBefore ? 'before' : 'after'
        },
        opCtx
      );
      return fromOperation(res, true, `reorder task "${taskRes.majorTask.title}"`);
    }

    case 'task.copy': {
      const boardRes = requireBoard(workspace, params);
      if (!boardRes.ok) return boardRes;
      const refs: string[] = [];
      if (Array.isArray(params.tasks)) {
        for (const item of params.tasks) {
          if (typeof item !== 'string' || item.trim().length === 0) {
            return domainError('INVALID_ARGUMENT', 'tasks must be non-empty string references.');
          }
          refs.push(item);
        }
      } else if (typeof params.task === 'string' && params.task.trim().length > 0) {
        refs.push(params.task);
      }
      if (refs.length === 0) {
        return domainError('INVALID_ARGUMENT', 'At least one task reference is required.');
      }
      const majorTaskIds: string[] = [];
      for (const ref of refs) {
        const resolved = resolveMajorTaskRef(boardRes.board, ref);
        if (!resolved.ok) return resolved;
        majorTaskIds.push(resolved.majorTask.id);
      }
      const rawTarget = params.targetBoard;
      let targetBoardId: string | undefined;
      if (rawTarget !== undefined) {
        if (typeof rawTarget !== 'string') {
          return domainError('INVALID_ARGUMENT', 'targetBoard must be a string reference.');
        }
        const targetRes = resolveBoardRef(workspace, rawTarget);
        if (!targetRes.ok) return targetRes;
        targetBoardId = targetRes.board.id;
      }
      const newBoardName =
        typeof params.newBoardName === 'string' ? params.newBoardName : undefined;
      const keepStatusRes = optionalBoolean(params, 'keepStatus');
      if (!keepStatusRes.ok) return keepStatusRes;
      const result = copyMajorTasksToBoard(
        workspace,
        {
          sourceBoardId: boardRes.board.id,
          majorTaskIds,
          targetBoardId,
          newBoardName,
          keepStatus: keepStatusRes.value
        },
        opCtx
      );
      if (!result.ok) return result;
      return {
        ok: true,
        workspace: result.workspace,
        write: true,
        summary: `copy ${majorTaskIds.length} task branch(es) from "${boardRes.board.name}" to "${result.data.boardName}"`,
        data: result.data
      };
    }

    case 'task.delete': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const preview = {
        kind: 'major',
        boardId: boardRes.board.id,
        boardName: boardRes.board.name,
        id: taskRes.majorTask.id,
        title: taskRes.majorTask.title,
        subtaskCount: taskRes.majorTask.subtasks.length
      };
      const confirmError = requireConfirm(
        request,
        preview,
        `Deleting major task "${taskRes.majorTask.title}"`
      );
      if (confirmError) return confirmError;
      const res = ops.deleteMajorTask(
        workspace,
        { boardId: boardRes.board.id, majorTaskId: taskRes.majorTask.id },
        opCtx
      );
      return fromOperation(res, true, `delete task "${taskRes.majorTask.title}"`);
    }

    case 'sub.add': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const titleRes = requireStringParam(params, 'title', 'Subtask title is required.');
      if (!titleRes.ok) return titleRes;
      const res = ops.addSubtask(
        workspace,
        {
          boardId: boardRes.board.id,
          majorTaskId: taskRes.majorTask.id,
          title: titleRes.value
        },
        opCtx
      );
      return fromOperation(res, true, `add subtask "${titleRes.value}"`);
    }

    case 'sub.update': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const subRes = resolveSubFromParams(boardRes.board, taskRes.majorTask, params);
      if (!subRes.ok) return subRes;

      const hasTitle = 'title' in params && params.title !== undefined;
      let nextTitle: string | null = null;
      if (hasTitle) {
        if (typeof params.title !== 'string' || params.title.trim().length === 0) {
          return domainError('INVALID_ARGUMENT', 'Subtask title must not be empty.');
        }
        nextTitle = params.title.trim();
      }
      const completedRes = optionalBoolean(params, 'completed');
      if (!completedRes.ok) return completedRes;

      if (!hasTitle && !completedRes.present) {
        return domainError(
          'INVALID_ARGUMENT',
          'Nothing to update: specify title and/or completed.'
        );
      }

      let current = workspace;
      if (hasTitle && nextTitle !== null) {
        const renamed = ops.renameSubtask(
          current,
          {
            boardId: boardRes.board.id,
            majorTaskId: taskRes.majorTask.id,
            subtaskId: subRes.subtask.id,
            title: nextTitle
          },
          opCtx
        );
        if (!renamed.ok) return renamed;
        current = renamed.workspace;
      }
      if (completedRes.present) {
        const updated = ops.setSubtaskCompleted(
          current,
          {
            boardId: boardRes.board.id,
            majorTaskId: taskRes.majorTask.id,
            subtaskId: subRes.subtask.id,
            completed: completedRes.value
          },
          opCtx
        );
        if (!updated.ok) return updated;
        current = updated.workspace;
      }

      const finalBoard = current.boards.find((board) => board.id === boardRes.board.id);
      const finalTask = finalBoard?.majorTasks.find((task) => task.id === taskRes.majorTask.id);
      const finalSub = finalTask?.subtasks.find((sub) => sub.id === subRes.subtask.id);
      return {
        ok: true,
        workspace: current,
        write: true,
        summary: `update subtask "${subRes.subtask.title}"`,
        data: {
          boardId: boardRes.board.id,
          majorTaskId: taskRes.majorTask.id,
          subtaskId: subRes.subtask.id,
          title: finalSub?.title ?? subRes.subtask.title,
          completed: finalSub?.completed ?? subRes.subtask.completed
        }
      };
    }

    case 'sub.toggle': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const subRes = resolveSubFromParams(boardRes.board, taskRes.majorTask, params);
      if (!subRes.ok) return subRes;
      const res = ops.toggleSubtaskCompleted(
        workspace,
        {
          boardId: boardRes.board.id,
          majorTaskId: taskRes.majorTask.id,
          subtaskId: subRes.subtask.id
        },
        opCtx
      );
      return fromOperation(res, true, `toggle subtask "${subRes.subtask.title}"`);
    }

    case 'sub.reorder': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const subRes = resolveSubFromParams(boardRes.board, taskRes.majorTask, params);
      if (!subRes.ok) return subRes;
      const hasBefore = typeof params.before === 'string' && params.before.trim().length > 0;
      const hasAfter = typeof params.after === 'string' && params.after.trim().length > 0;
      if (hasBefore === hasAfter) {
        return domainError(
          'INVALID_ARGUMENT',
          'sub reorder requires exactly one of --before <subtask> or --after <subtask>.'
        );
      }
      const targetRef = hasBefore ? (params.before as string) : (params.after as string);
      const targetRes = resolveSubtaskRef(boardRes.board, taskRes.majorTask, targetRef);
      if (!targetRes.ok) return targetRes;
      const res = ops.reorderSubtasks(
        workspace,
        {
          boardId: boardRes.board.id,
          majorTaskId: taskRes.majorTask.id,
          sourceSubtaskId: subRes.subtask.id,
          targetSubtaskId: targetRes.subtask.id,
          placement: hasBefore ? 'before' : 'after'
        },
        opCtx
      );
      return fromOperation(res, true, `reorder subtask "${subRes.subtask.title}"`);
    }

    case 'sub.delete': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const subRes = resolveSubFromParams(boardRes.board, taskRes.majorTask, params);
      if (!subRes.ok) return subRes;
      const preview = {
        kind: 'subtask',
        boardId: boardRes.board.id,
        boardName: boardRes.board.name,
        majorTaskId: taskRes.majorTask.id,
        majorTaskTitle: taskRes.majorTask.title,
        id: subRes.subtask.id,
        title: subRes.subtask.title
      };
      const confirmError = requireConfirm(
        request,
        preview,
        `Deleting subtask "${subRes.subtask.title}"`
      );
      if (confirmError) return confirmError;
      const res = ops.deleteSubtask(
        workspace,
        {
          boardId: boardRes.board.id,
          majorTaskId: taskRes.majorTask.id,
          subtaskId: subRes.subtask.id
        },
        opCtx
      );
      return fromOperation(res, true, `delete subtask "${subRes.subtask.title}"`);
    }

    case 'idea.list': {
      return {
        ok: true,
        workspace,
        write: false,
        summary: 'list ideas',
        data: { ideas: workspace.ideas ?? [] }
      };
    }

    case 'idea.add': {
      const contentRes = requireStringParam(params, 'content', 'Idea content is required.');
      if (!contentRes.ok) return contentRes;
      const res = ops.addIdea(workspace, { content: contentRes.value }, opCtx);
      return fromOperation(res, true, 'add idea');
    }

    case 'idea.update': {
      const rawIdea = params.idea;
      if (typeof rawIdea !== 'string') {
        return domainError('INVALID_ARGUMENT', 'An idea reference is required.');
      }
      const ideaRes = resolveIdeaRef(workspace, rawIdea);
      if (!ideaRes.ok) return ideaRes;
      const contentRes = requireStringParam(params, 'content', 'Idea content is required.');
      if (!contentRes.ok) return contentRes;
      const res = ops.updateIdea(
        workspace,
        { ideaId: ideaRes.idea.id, content: contentRes.value },
        opCtx
      );
      return fromOperation(res, true, 'update idea');
    }

    case 'idea.promote': {
      const rawIdea = params.idea;
      if (typeof rawIdea !== 'string') {
        return domainError('INVALID_ARGUMENT', 'An idea reference is required.');
      }
      const ideaRes = resolveIdeaRef(workspace, rawIdea);
      if (!ideaRes.ok) return ideaRes;
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const res = ops.promoteIdeaToMajorTask(
        workspace,
        { ideaId: ideaRes.idea.id, boardId: boardRes.board.id },
        opCtx
      );
      return fromOperation(res, true, 'promote idea to task');
    }

    case 'idea.delete': {
      const rawIdea = params.idea;
      if (typeof rawIdea !== 'string') {
        return domainError('INVALID_ARGUMENT', 'An idea reference is required.');
      }
      const ideaRes = resolveIdeaRef(workspace, rawIdea);
      if (!ideaRes.ok) return ideaRes;
      const preview = {
        kind: 'idea',
        id: ideaRes.idea.id,
        content:
          ideaRes.idea.content.length > 80
            ? `${ideaRes.idea.content.slice(0, 80)}...`
            : ideaRes.idea.content
      };
      const confirmError = requireConfirm(request, preview, 'Deleting an idea');
      if (confirmError) return confirmError;
      const res = ops.deleteIdea(workspace, { ideaId: ideaRes.idea.id }, opCtx);
      return fromOperation(res, true, 'delete idea');
    }

    case 'daily.show': {
      const dailyBoard = getDailyBoard(workspace);
      if (!dailyBoard) {
        return domainError('BOARD_NOT_FOUND', 'Daily Board not found in workspace.');
      }
      const progress = computeBoardProgress(dailyBoard.majorTasks);
      const activeDate =
        workspace.daily?.activeDate ??
        formatLocalDateKey(opCtx.now ? new Date(opCtx.now) : new Date());
      return {
        ok: true,
        workspace,
        write: false,
        summary: `show daily board (${activeDate})`,
        data: {
          date: activeDate,
          boardId: dailyBoard.id,
          boardName: dailyBoard.name,
          progress: {
            completed: progress.completed,
            total: progress.total,
            remaining: progress.remaining,
            percentage: progress.percentage,
            majorTaskCount: progress.majorTaskCount,
            completedMajorTaskCount: progress.completedMajorTaskCount
          },
          majorTasks: dailyBoard.majorTasks
        }
      };
    }

    case 'daily.history': {
      const allRecords = [...(workspace.daily?.records ?? [])].sort((a, b) =>
        b.date.localeCompare(a.date)
      );
      if (params.date !== undefined) {
        if (typeof params.date !== 'string' || !isValidDateKey(params.date.trim())) {
          return domainError('INVALID_ARGUMENT', 'Date must be a valid YYYY-MM-DD calendar date.');
        }
        const dateKey = params.date.trim();
        const found = allRecords.find((rec) => rec.date === dateKey);
        if (!found) {
          return domainError('SNAPSHOT_NOT_FOUND', `No daily archive record found for ${dateKey}.`);
        }
        return {
          ok: true,
          workspace,
          write: false,
          summary: `show daily archive for ${dateKey}`,
          data: { record: found }
        };
      }

      let limit = 30;
      if (params.limit !== undefined) {
        const parsedLimit =
          typeof params.limit === 'number' ? params.limit : Number(params.limit);
        if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
          return domainError('INVALID_ARGUMENT', 'Parameter "limit" must be a positive integer.');
        }
        limit = parsedLimit;
      }

      const sliced = allRecords.slice(0, limit);
      return {
        ok: true,
        workspace,
        write: false,
        summary: `list daily history (${sliced.length}/${allRecords.length})`,
        data: {
          activeDate:
            workspace.daily?.activeDate ??
            formatLocalDateKey(opCtx.now ? new Date(opCtx.now) : new Date()),
          totalRecords: allRecords.length,
          records: sliced.map((rec) => ({
            date: rec.date,
            archivedAt: rec.archivedAt,
            completed: rec.completed,
            total: rec.total,
            percentage: rec.percentage
          }))
        }
      };
    }

    case 'daily.stats': {
      const rawRange = params.range ?? '30d';
      if (rawRange !== '7d' && rawRange !== '30d' && rawRange !== 'all') {
        return domainError('INVALID_ARGUMENT', 'Parameter "range" must be one of: 7d, 30d, all.');
      }
      const todayDateKey =
        workspace.daily?.activeDate ??
        formatLocalDateKey(opCtx.now ? new Date(opCtx.now) : new Date());
      const stats = computeDailyStats(workspace, {
        range: rawRange as DailyStatsRange,
        todayDateKey
      });
      return {
        ok: true,
        workspace,
        write: false,
        summary: `compute daily stats (${rawRange})`,
        data: { stats }
      };
    }

    case 'task.archive': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const taskRes = resolveTaskFromParams(boardRes.board, params);
      if (!taskRes.ok) return taskRes;
      const res = ops.archiveMajorTask(
        workspace,
        { boardId: boardRes.board.id, majorTaskId: taskRes.majorTask.id },
        opCtx
      );
      return fromOperation(res, true, `archive task "${taskRes.majorTask.title}"`);
    }

    case 'task.unarchive': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const rawTask = params.task;
      if (typeof rawTask !== 'string') {
        return domainError('INVALID_ARGUMENT', 'An archived major task reference is required.');
      }
      const archivedRes = resolveArchivedMajorTaskRef(boardRes.board, rawTask);
      if (!archivedRes.ok) return archivedRes;
      const res = ops.unarchiveMajorTask(
        workspace,
        { boardId: boardRes.board.id, archivedTaskId: archivedRes.archivedTask.id },
        opCtx
      );
      return fromOperation(res, true, `unarchive task "${archivedRes.archivedTask.title}"`);
    }

    case 'task.archived': {
      if (params.all === true) {
        if (params.board !== undefined) {
          return domainError('INVALID_ARGUMENT', 'Specify either --board or --all, not both.');
        }
        const timeline = computeArchivedTaskTimeline(workspace, { boardId: 'all' });
        return {
          ok: true,
          workspace,
          write: false,
          summary: `list archived tasks across all boards (${timeline.totalCount})`,
          data: { timeline }
        };
      }
      const boardRes = requireBoard(workspace, params);
      if (!boardRes.ok) return boardRes;
      const timeline = computeArchivedTaskTimeline(workspace, { boardId: boardRes.board.id });
      return {
        ok: true,
        workspace,
        write: false,
        summary: `list archived tasks for board "${boardRes.board.name}" (${timeline.totalCount})`,
        data: { timeline }
      };
    }

    case 'task.archived.delete': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const rawTask = params.task;
      if (typeof rawTask !== 'string') {
        return domainError('INVALID_ARGUMENT', 'An archived major task reference is required.');
      }
      const archivedRes = resolveArchivedMajorTaskRef(boardRes.board, rawTask);
      if (!archivedRes.ok) return archivedRes;
      const target = archivedRes.archivedTask;
      const preview = {
        kind: 'archived_major_task',
        boardId: boardRes.board.id,
        boardName: boardRes.board.name,
        id: target.id,
        title: target.title,
        archivedAt: target.archivedAt,
        subtaskCount: target.subtasks.length
      };
      const confirmError = requireConfirm(
        request,
        preview,
        `Permanently deleting archived major task "${target.title}"`
      );
      if (confirmError) return confirmError;
      const res = ops.deleteArchivedMajorTask(
        workspace,
        { boardId: boardRes.board.id, archivedTaskId: target.id },
        opCtx
      );
      return fromOperation(res, true, `delete archived task "${target.title}"`);
    }

    case 'layout.auto': {
      const boardRes = requireBoard(workspace, params, { requireEditable: true });
      if (!boardRes.ok) return boardRes;
      const res = ops.autoLayoutActiveBoard(
        workspace,
        { boardId: boardRes.board.id },
        opCtx
      );
      return fromOperation(res, true, `auto layout board "${boardRes.board.name}"`);
    }

    default:
      return domainError('INVALID_ARGUMENT', `Unknown command: ${op}`);
  }
}

export type { RefCandidate };