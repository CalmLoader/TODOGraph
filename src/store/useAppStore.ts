import { create } from 'zustand';
import {
  computeNewSubtaskPosition,
  layoutInsertedMajorTasks
} from '../domain/layout';
import {
  copyBoard as copyBoardDomain,
  copyMajorTaskSnapshotToBoard,
  copyMajorTasksToBoard as copyMajorTasksToBoardDomain,
  generateEntityId
} from '../domain/copy';
import {
  getDailyBoard,
  isDailyBoard
} from '../domain/daily';
import {
  getActiveBoard,
  getActiveBoards,
  getActiveNormalBoards,
  getArchivedBoards,
  type OperationResult
} from '../domain/operations';
import * as ops from '../domain/operations';
import {
  pickNextMajorTaskColor,
  type AiSettings,
  type Board,
  type MajorTask,
  type PinMode,
  type Point,
  type StorageConfig,
  type ThemeMode,
  type TodographApi,
  type UpdateStorageConfigRequest,
  type WorkspaceData,
  type WorkspaceSaveResult
} from '../domain/types';
import { createStarterWorkspace } from '../domain/validation';

export {
  getActiveBoard,
  getActiveBoards,
  getActiveNormalBoards,
  getArchivedBoards
} from '../domain/operations';
export { getDailyBoard, isDailyBoard } from '../domain/daily';

function generateId(prefix: string): string {
  return generateEntityId(prefix);
}

export interface PreviewSubtaskItem {
  id: string;
  title: string;
  selected: boolean;
}

export interface PreviewMajorItem {
  id: string;
  title: string;
  selected: boolean;
  subtasks: PreviewSubtaskItem[];
}

export type AiPreviewState =
  | {
      mode: 'global';
      prompt: string;
      items: PreviewMajorItem[];
    }
  | {
      mode: 'breakdown';
      majorTaskId: string;
      majorTaskTitle: string;
      subtasks: PreviewSubtaskItem[];
    };

export interface AppNotice {
  id: number;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

export type PendingDeleteState =
  | {
      kind: 'major';
      majorTaskId: string;
      title: string;
      subtaskCount: number;
    }
  | {
      kind: 'subtask';
      majorTaskId: string;
      subtaskId: string;
      title: string;
      parentTitle: string;
    }
  | {
      kind: 'idea';
      ideaId: string;
      preview: string;
    }
  | {
      kind: 'board';
      boardId: string;
      name: string;
      majorTaskCount: number;
      archived: boolean;
    }
  | {
      kind: 'archivedMajor';
      boardId: string;
      archivedTaskId: string;
      title: string;
      subtaskCount: number;
    };

export type ArchiveCenterTab = 'daily' | 'timeline' | 'boards';

export type SettingsTab = 'display' | 'storage' | 'ai' | 'cli';

export interface CopiedMajorTasksClipboard {
  sourceBoardId: string;
  majorTasks: MajorTask[];
  copiedAt: string;
}

export type CopyDialogState =
  | { mode: 'major'; sourceBoardId: string; majorTaskIds: string[] }
  | { mode: 'board'; sourceBoardId: string };

export type CopyActionResult =
  | {
      ok: true;
      targetBoardId: string;
      createdBoardId?: string;
      copiedCount: number;
      boardName: string;
    }
  | { ok: false; error: string };

export interface AppStoreState {
  workspace: WorkspaceData;
  /** Latest server-confirmed workspace revision; used as baseRevision on save. */
  revision: string;
  hydrated: boolean;
  aiSettings: AiSettings;
  storageConfig: StorageConfig | null;
  settingsTab: SettingsTab;
  pinMode: PinMode;
  isIdeaPoolOpen: boolean;
  hoveredMajorTaskId: string | null;
  focusRequest: { majorTaskId: string; seq: number } | null;
  fitViewSeq: number;
  isAiSettingsOpen: boolean;
  isArchivedBoardsOpen: boolean;
  archiveCenterTab: ArchiveCenterTab;
  archiveTimelineBoardId: string | 'all';
  aiLoading: boolean;
  aiLoadingMajorTaskId: string | null;
  aiPreview: AiPreviewState | null;
  pendingDelete: PendingDeleteState | null;
  notice: AppNotice | null;
  copiedMajorTasks: CopiedMajorTasksClipboard | null;
  copyDialog: CopyDialogState | null;

  hydrate: () => Promise<void>;
  flushSave: () => Promise<void>;
  /** Replaces local state with a newer workspace pushed by the Electron host. */
  syncExternalWorkspace: (update: {
    workspace: WorkspaceData;
    revision: string;
    source?: string;
    op?: string;
  }) => void;

  copyMajorTasksToBoard: (
    sourceBoardId: string,
    majorTaskIds: string[],
    options: { targetBoardId?: string; newBoardName?: string; keepStatus?: boolean }
  ) => CopyActionResult;
  copyBoard: (
    sourceBoardId: string,
    options: {
      mode: 'new-board' | 'merge-into';
      newBoardName?: string;
      targetBoardId?: string;
      keepStatus?: boolean;
    }
  ) => CopyActionResult;
  copySelectedMajorTasks: (majorTaskIds: string[]) => number;
  pasteCopiedMajorTasks: (options?: {
    targetBoardId?: string;
    keepStatus?: boolean;
  }) => string[];
  openCopyMajorTasksDialog: (majorTaskIds: string[]) => void;
  openCopyBoardDialog: (boardId?: string) => void;
  closeCopyDialog: () => void;

  createBoard: (name: string) => void;
  switchBoard: (boardId: string) => void;
  renameBoard: (boardId: string, name: string) => void;
  deleteBoard: (boardId: string) => void;
  requestDeleteBoard: (boardId: string) => void;
  archiveBoard: (boardId: string) => void;
  unarchiveBoard: (boardId: string, switchTo?: boolean) => void;
  openArchivedBoards: () => void;
  openArchiveCenter: (tab?: ArchiveCenterTab, boardId?: string | 'all') => void;
  setArchiveCenterTab: (tab: ArchiveCenterTab) => void;
  setArchiveTimelineBoardId: (boardId: string | 'all') => void;
  closeArchivedBoards: () => void;

  switchToDailyBoard: () => void;
  toggleDailyMajorTaskCompleted: (majorTaskId: string) => void;
  toggleDailySubtaskCompleted: (majorTaskId: string, subtaskId: string) => void;

  addMajorTask: (title: string, customPosition?: Point) => string | null;
  renameMajorTask: (majorTaskId: string, title: string) => void;
  deleteMajorTask: (majorTaskId: string) => void;
  requestDeleteMajorTask: (majorTaskId: string) => void;
  archiveMajorTask: (majorTaskId: string) => boolean;
  unarchiveMajorTask: (boardId: string, archivedTaskId: string) => boolean;
  deleteArchivedMajorTask: (boardId: string, archivedTaskId: string) => void;
  requestDeleteArchivedMajorTask: (boardId: string, archivedTaskId: string) => void;
  reorderMajorTasks: (
    sourceId: string,
    targetId: string,
    placement: 'before' | 'after'
  ) => void;
  toggleMajorTaskCompleted: (majorTaskId: string) => void;
  toggleMajorTaskCollapsed: (majorTaskId: string) => void;
  updateMajorTaskPosition: (majorTaskId: string, position: Point) => void;

  addSubtask: (majorTaskId: string, title: string) => string | null;
  renameSubtask: (majorTaskId: string, subtaskId: string, title: string) => void;
  toggleSubtaskCompleted: (majorTaskId: string, subtaskId: string) => void;
  deleteSubtask: (majorTaskId: string, subtaskId: string) => void;
  requestDeleteSubtask: (majorTaskId: string, subtaskId: string) => void;
  reorderSubtasks: (
    majorTaskId: string,
    sourceSubtaskId: string,
    targetSubtaskId: string,
    placement: 'before' | 'after'
  ) => void;
  moveSubtask: (majorTaskId: string, subtaskId: string, direction: 'up' | 'down') => void;
  cancelPendingDelete: () => void;
  confirmPendingDelete: () => void;
  updateSubtaskPosition: (majorTaskId: string, subtaskId: string, position: Point) => void;

  autoLayoutActiveBoard: (measuredHeights?: Record<string, number>) => void;
  setHoveredMajorTaskId: (majorTaskId: string | null) => void;
  requestFocusMajorTask: (majorTaskId: string) => void;

  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  setSubtaskCardWidth: (width: number) => void;

  setPinMode: (mode: PinMode) => Promise<void>;
  syncPinMode: (mode: PinMode) => void;
  toggleIdeaPool: () => void;
  setIdeaPoolOpen: (open: boolean) => void;

  addIdea: (content: string) => string | null;
  updateIdea: (ideaId: string, content: string) => void;
  deleteIdea: (ideaId: string) => void;
  requestDeleteIdea: (ideaId: string) => void;
  promoteIdeaToMajorTask: (ideaId: string) => void;

  openAiSettings: (tab?: SettingsTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  closeAiSettings: () => void;
  saveAiSettings: (settings: AiSettings) => Promise<boolean>;
  syncStorageConfig: (config: StorageConfig) => void;
  saveStorageConfig: (
    request: UpdateStorageConfigRequest
  ) => Promise<{ ok: true; migrated: 'unchanged' | 'migrated' | 'loaded_existing' } | { ok: false; error: string }>;
  runBackupNow: () => Promise<boolean>;
  requestAiGenerateTasks: (prompt: string) => Promise<void>;
  requestAiBreakdown: (majorTaskId: string) => Promise<void>;
  togglePreviewMajorTask: (previewMajorId: string) => void;
  togglePreviewSubtask: (previewMajorId: string, previewSubId: string) => void;
  toggleBreakdownSubtask: (previewSubId: string) => void;
  cancelAiPreview: () => void;
  confirmAiPreview: () => void;

  exportBackup: () => Promise<void>;
  importBackup: () => Promise<void>;

  showNotice: (kind: AppNotice['kind'], message: string) => void;
  dismissNotice: () => void;
}

export function createAppStore(
  getApi: () => TodographApi | undefined = () =>
    (globalThis as { todographApi?: TodographApi }).todographApi,
  debounceMs = 280
) {
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingWorkspace: WorkspaceData | null = null;
  let saveInFlight: Promise<void> | null = null;
  let syncEpoch = 0;
  let noticeSeq = 1;
  let focusSeq = 1;

  return create<AppStoreState>((set, get) => {
    /**
     * Cancels any pending debounced save and invalidates in-flight save
     * results. Must be called before adopting a server workspace/revision via
     * hydrate, import, storage switch, conflict sync or external update.
     */
    const cancelPendingSave = (): void => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      pendingWorkspace = null;
      syncEpoch += 1;
    };

    const adoptServerWorkspace = (
      workspace: WorkspaceData,
      revision: string,
      extra?: Partial<AppStoreState>
    ): void => {
      cancelPendingSave();
      set({ workspace, revision, ...extra });
    };

    /**
     * Serialized, revision-checked persistence. Pending workspaces are drained
     * one at a time; each save uses the latest confirmed revision as its
     * baseRevision so queued local edits follow successful commits.
     */
    const performSave = async (): Promise<void> => {
      if (saveInFlight) {
        await saveInFlight;
        if (pendingWorkspace && !saveTimer) {
          await performSave();
        }
        return;
      }
      const api = getApi();
      if (!api) {
        pendingWorkspace = null;
        return;
      }

      const run = (async () => {
        while (pendingWorkspace) {
          const toSave = pendingWorkspace;
          pendingWorkspace = null;
          const epoch = syncEpoch;
          const baseRevision = get().revision;
          let result: WorkspaceSaveResult;
          try {
            result = await api.workspace.save({ workspace: toSave, baseRevision });
          } catch (error) {
            if (epoch !== syncEpoch) break;
            get().showNotice(
              'error',
              `保存本地数据失败：${error instanceof Error ? error.message : String(error)}`
            );
            break;
          }

          if (epoch !== syncEpoch) {
            // An external workspace sync/load superseded this in-flight save;
            // ignore its stale outcome so it cannot clobber the newer revision
            // or discard edits started on top of the synced state.
            continue;
          }

          if (result.ok) {
            set({ revision: result.revision });
            continue;
          }

          if (result.conflict) {
            cancelPendingSave();
            set({
              workspace: result.latestWorkspace,
              revision: result.latestRevision,
              hoveredMajorTaskId: null,
              focusRequest: null,
              pendingDelete: null,
              copyDialog: null,
              fitViewSeq: get().fitViewSeq + 1
            });
            get().showNotice(
              'warning',
              '检测到数据已被其他窗口或 CLI 更新，已同步最新内容（过期的本地修改未写入）。'
            );
            break;
          }

          get().showNotice('error', `保存本地数据失败：${result.error}`);
          break;
        }
      })();

      saveInFlight = run;
      try {
        await run;
      } finally {
        if (saveInFlight === run) {
          saveInFlight = null;
        }
      }
    };

    const scheduleSave = (data: WorkspaceData): void => {
      pendingWorkspace = data;
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (debounceMs <= 0) {
        void performSave();
        return;
      }
      saveTimer = setTimeout(() => {
        saveTimer = null;
        void performSave();
      }, debounceMs);
    };

    const applyResult = <T>(
      result: OperationResult<T>,
      extra?: Partial<AppStoreState>
    ): T | null => {
      if (!result.ok) return null;
      set({ workspace: result.workspace, ...extra });
      scheduleSave(result.workspace);
      return result.data;
    };

    const mutateWorkspace = (
      updater: (ws: WorkspaceData) => WorkspaceData,
      extra?: Partial<AppStoreState>
    ): void => {
      const nextWorkspace = updater(get().workspace);
      set({ workspace: nextWorkspace, ...extra });
      scheduleSave(nextWorkspace);
    };

    const mutateActiveBoard = (
      updater: (board: Board) => Board,
      extra?: Partial<AppStoreState>
    ): void => {
      const now = new Date().toISOString();
      mutateWorkspace((ws) => {
        const activeId = getActiveBoard(ws).id;
        return {
          ...ws,
          boards: ws.boards.map((board) =>
            board.id === activeId ? { ...updater(board), updatedAt: now } : board
          )
        };
      }, extra);
    };

    return {
      workspace: createStarterWorkspace(),
      revision: '',
      hydrated: false,
      aiSettings: { baseUrl: '', apiKey: '', model: '' },
      storageConfig: null,
      settingsTab: 'storage',
      pinMode: 'off',
      isIdeaPoolOpen: false,
      hoveredMajorTaskId: null,
      focusRequest: null,
      fitViewSeq: 0,
      isAiSettingsOpen: false,
      isArchivedBoardsOpen: false,
      archiveCenterTab: 'daily',
      archiveTimelineBoardId: 'all',
      aiLoading: false,
      aiLoadingMajorTaskId: null,
      aiPreview: null,
      pendingDelete: null,
      notice: null,
      copiedMajorTasks: null,
      copyDialog: null,

      hydrate: async () => {
        const api = getApi();
        if (!api) {
          set({ hydrated: true });
          return;
        }
        try {
          const [loadResult, aiSettings, pinMode, storageConfig] = await Promise.all([
            api.workspace.load(),
            api.ai.getSettings(),
            api.window?.getPinMode ? api.window.getPinMode() : Promise.resolve('off' as PinMode),
            api.storage?.getConfig ? api.storage.getConfig() : Promise.resolve(null)
          ]);

          adoptServerWorkspace(loadResult.workspace, loadResult.revision ?? '', {
            aiSettings,
            pinMode,
            storageConfig,
            hydrated: true,
            hoveredMajorTaskId: null,
            focusRequest: null,
            pendingDelete: null,
            copyDialog: null,
            fitViewSeq: get().fitViewSeq + 1
          });

          if (loadResult.recoveredFromCorrupt) {
            get().showNotice(
              'warning',
              `检测到本地数据文件损坏，已自动备份至 ${loadResult.corruptBackupPath ?? '用户目录'} 并恢复为默认看板。`
            );
          }
        } catch (error) {
          set({ hydrated: true });
          get().showNotice(
            'error',
            `加载本地数据失败：${error instanceof Error ? error.message : String(error)}`
          );
        }
      },

      flushSave: async () => {
        if (saveTimer) {
          clearTimeout(saveTimer);
          saveTimer = null;
        }
        await performSave();
      },

      syncExternalWorkspace: (update) => {
        const hadPendingLocal =
          pendingWorkspace !== null || saveTimer !== null || saveInFlight !== null;
        const isDailyRollover =
          update.source === 'daily-rollover' || update.op === 'daily.rollover';
        const currentActiveBoard = getActiveBoard(get().workspace);
        const keepNormalBoardViewport =
          isDailyRollover &&
          !isDailyBoard(currentActiveBoard) &&
          update.workspace.activeBoardId === currentActiveBoard.id;
        adoptServerWorkspace(
          update.workspace,
          update.revision,
          keepNormalBoardViewport
            ? undefined
            : {
                hoveredMajorTaskId: null,
                focusRequest: null,
                pendingDelete: null,
                copyDialog: null,
                fitViewSeq: get().fitViewSeq + 1
              }
        );
        if (hadPendingLocal) {
          get().showNotice(
            'warning',
            '已同步最新数据；尚未保存的本地修改已被最新的外部数据覆盖。'
          );
        } else if (update.op === 'undo' || update.op === 'snapshot.restore') {
          get().showNotice(
            'warning',
            'CLI 已回滚或恢复工作区，画布已同步为该版本。如需回到之前的状态，可在快照中恢复。'
          );
        } else if (update.source === 'daily-rollover' || update.op === 'daily.rollover') {
          get().showNotice(
            'info',
            '已进入新的一天，昨日每日看板已自动归档并开启今日全新清单。'
          );
        }
      },

      copyMajorTasksToBoard: (sourceBoardId, majorTaskIds, options) => {
        const activeBefore = get().workspace.activeBoardId;
        const result = copyMajorTasksToBoardDomain(get().workspace, {
          sourceBoardId,
          majorTaskIds,
          targetBoardId: options.targetBoardId,
          newBoardName: options.newBoardName,
          keepStatus: options.keepStatus
        });
        if (!result.ok) {
          return { ok: false, error: result.message };
        }
        const visibleBoardChanged =
          result.data.createdBoardId !== undefined || result.data.targetBoardId === activeBefore;
        set({
          workspace: result.workspace,
          hoveredMajorTaskId: null,
          ...(visibleBoardChanged ? { fitViewSeq: get().fitViewSeq + 1 } : {})
        });
        scheduleSave(result.workspace);
        return {
          ok: true,
          targetBoardId: result.data.targetBoardId,
          createdBoardId: result.data.createdBoardId,
          copiedCount: result.data.copiedMajorTaskIds.length,
          boardName: result.data.boardName
        };
      },

      copyBoard: (sourceBoardId, options) => {
        const activeBefore = get().workspace.activeBoardId;
        const result = copyBoardDomain(get().workspace, {
          sourceBoardId,
          mode: options.mode,
          newBoardName: options.newBoardName,
          targetBoardId: options.targetBoardId,
          keepStatus: options.keepStatus
        });
        if (!result.ok) {
          return { ok: false, error: result.message };
        }
        const visibleBoardChanged =
          result.data.createdBoardId !== undefined || result.data.boardId === activeBefore;
        set({
          workspace: result.workspace,
          hoveredMajorTaskId: null,
          focusRequest: null,
          ...(visibleBoardChanged ? { fitViewSeq: get().fitViewSeq + 1 } : {})
        });
        scheduleSave(result.workspace);
        return {
          ok: true,
          targetBoardId: result.data.boardId,
          createdBoardId: result.data.createdBoardId,
          copiedCount: result.data.copiedMajorTaskIds.length,
          boardName: result.data.boardName
        };
      },

      copySelectedMajorTasks: (majorTaskIds) => {
        const board = getActiveBoard(get().workspace);
        const selected: MajorTask[] = [];
        const seen = new Set<string>();
        for (const id of majorTaskIds) {
          if (seen.has(id)) continue;
          const task = board.majorTasks.find((item) => item.id === id);
          if (!task) continue;
          seen.add(id);
          selected.push(JSON.parse(JSON.stringify(task)) as MajorTask);
        }
        if (selected.length === 0) return 0;
        set({
          copiedMajorTasks: {
            sourceBoardId: board.id,
            majorTasks: selected,
            copiedAt: new Date().toISOString()
          }
        });
        return selected.length;
      },

      pasteCopiedMajorTasks: (options) => {
        const clipboard = get().copiedMajorTasks;
        if (!clipboard) return [];
        const workspace = get().workspace;
        const targetBoardId = options?.targetBoardId ?? getActiveBoard(workspace).id;
        const result = copyMajorTaskSnapshotToBoard(workspace, {
          majorTasks: clipboard.majorTasks,
          targetBoardId,
          keepStatus: options?.keepStatus ?? false
        });
        if (!result.ok) {
          get().showNotice('error', result.message);
          return [];
        }
        set({
          workspace: result.workspace,
          hoveredMajorTaskId: null,
          fitViewSeq: get().fitViewSeq + 1
        });
        scheduleSave(result.workspace);
        return result.data.copiedMajorTaskIds;
      },

      openCopyMajorTasksDialog: (majorTaskIds) => {
        const board = getActiveBoard(get().workspace);
        const valid = Array.from(new Set(majorTaskIds)).filter((id) =>
          board.majorTasks.some((task) => task.id === id)
        );
        if (valid.length === 0) return;
        set({
          copyDialog: { mode: 'major', sourceBoardId: board.id, majorTaskIds: valid }
        });
      },

      openCopyBoardDialog: (boardId) => {
        const workspace = get().workspace;
        const board = boardId
          ? workspace.boards.find((item) => item.id === boardId)
          : getActiveBoard(workspace);
        if (!board || board.archived) return;
        set({ copyDialog: { mode: 'board', sourceBoardId: board.id } });
      },

      closeCopyDialog: () => set({ copyDialog: null }),

      createBoard: (name: string) => {
        applyResult(ops.createBoard(get().workspace, { name }), {
          hoveredMajorTaskId: null,
          fitViewSeq: get().fitViewSeq + 1
        });
      },

      switchBoard: (boardId: string) => {
        const current = get().workspace;
        const target = current.boards.find((b) => b.id === boardId && !b.archived);
        if (!target || current.activeBoardId === boardId) return;
        applyResult(ops.switchBoard(current, { boardId }), {
          hoveredMajorTaskId: null,
          fitViewSeq: get().fitViewSeq + 1
        });
      },

      renameBoard: (boardId: string, name: string) => {
        applyResult(ops.renameBoard(get().workspace, { boardId, name }));
      },

      deleteBoard: (boardId: string) => {
        const current = get().workspace;
        const wasActive = current.activeBoardId === boardId;
        applyResult(
          ops.deleteBoard(current, { boardId }),
          wasActive
            ? { hoveredMajorTaskId: null, fitViewSeq: get().fitViewSeq + 1 }
            : undefined
        );
      },

      requestDeleteBoard: (boardId: string) => {
        const current = get().workspace;
        const target = current.boards.find((b) => b.id === boardId);
        if (!target || isDailyBoard(target)) return;
        const activeNormalBoards = getActiveNormalBoards(current);
        if (!target.archived && activeNormalBoards.length <= 1) return;
        set({
          pendingDelete: {
            kind: 'board',
            boardId: target.id,
            name: target.name,
            majorTaskCount: target.majorTasks.length,
            archived: Boolean(target.archived)
          }
        });
      },

      archiveBoard: (boardId: string) => {
        const current = get().workspace;
        const target = current.boards.find((b) => b.id === boardId && !b.archived);
        if (!target) return;
        const result = ops.archiveBoard(current, { boardId });
        if (!result.ok) return;
        set({
          workspace: result.workspace,
          hoveredMajorTaskId: null,
          fitViewSeq: get().fitViewSeq + 1
        });
        scheduleSave(result.workspace);
        get().showNotice(
          'success',
          result.data.replacementBoardId
            ? `已归档看板「${target.name}」，并自动新建空白看板。`
            : `已归档看板「${target.name}」，可随时在「已归档看板」中查看或恢复。`
        );
      },

      unarchiveBoard: (boardId: string, switchTo = true) => {
        const current = get().workspace;
        const target = current.boards.find((b) => b.id === boardId && b.archived);
        if (!target) return;
        applyResult(
          ops.unarchiveBoard(current, { boardId, switchTo }),
          switchTo
            ? {
                isArchivedBoardsOpen: false,
                hoveredMajorTaskId: null,
                fitViewSeq: get().fitViewSeq + 1
              }
            : undefined
        );
        get().showNotice('success', `已恢复看板「${target.name}」。`);
      },

      openArchivedBoards: () =>
        set({ isArchivedBoardsOpen: true, archiveCenterTab: 'boards' }),
      openArchiveCenter: (tab = 'daily', boardId) => {
        const activeBoard = getActiveBoard(get().workspace);
        const resolvedBoardId =
          boardId ?? (isDailyBoard(activeBoard) ? 'all' : activeBoard.id);
        set({
          isArchivedBoardsOpen: true,
          archiveCenterTab: tab,
          archiveTimelineBoardId: resolvedBoardId
        });
      },
      setArchiveCenterTab: (tab: ArchiveCenterTab) => set({ archiveCenterTab: tab }),
      setArchiveTimelineBoardId: (boardId: string | 'all') =>
        set({ archiveTimelineBoardId: boardId }),
      closeArchivedBoards: () => set({ isArchivedBoardsOpen: false }),

      switchToDailyBoard: () => {
        const current = get().workspace;
        const daily = getDailyBoard(current);
        if (!daily || current.activeBoardId === daily.id) return;
        applyResult(ops.switchBoard(current, { boardId: daily.id }), {
          hoveredMajorTaskId: null,
          fitViewSeq: get().fitViewSeq + 1
        });
      },

      toggleDailyMajorTaskCompleted: (majorTaskId: string) => {
        const current = get().workspace;
        const daily = getDailyBoard(current);
        if (!daily) return;
        applyResult(
          ops.toggleMajorTaskCompleted(current, { boardId: daily.id, majorTaskId })
        );
      },

      toggleDailySubtaskCompleted: (majorTaskId: string, subtaskId: string) => {
        const current = get().workspace;
        const daily = getDailyBoard(current);
        if (!daily) return;
        applyResult(
          ops.toggleSubtaskCompleted(current, {
            boardId: daily.id,
            majorTaskId,
            subtaskId
          })
        );
      },

      archiveMajorTask: (majorTaskId: string) => {
        const current = get().workspace;
        const result = ops.archiveMajorTask(current, { majorTaskId });
        if (!result.ok) {
          get().showNotice('warning', result.message);
          return false;
        }
        set({
          workspace: result.workspace,
          ...(get().hoveredMajorTaskId === majorTaskId ? { hoveredMajorTaskId: null } : {})
        });
        scheduleSave(result.workspace);
        get().showNotice(
          'success',
          `已归档大任务「${result.data.archivedTask.title}」，可在本看板时间线查看或恢复。`
        );
        return true;
      },

      unarchiveMajorTask: (boardId: string, archivedTaskId: string) => {
        const current = get().workspace;
        const result = ops.unarchiveMajorTask(current, { boardId, archivedTaskId });
        if (!result.ok) {
          get().showNotice('warning', result.message);
          return false;
        }
        set({
          workspace: result.workspace,
          ...(current.activeBoardId === boardId ? { fitViewSeq: get().fitViewSeq + 1 } : {})
        });
        scheduleSave(result.workspace);
        get().showNotice('success', '已将该大任务恢复到画布。');
        return true;
      },

      deleteArchivedMajorTask: (boardId: string, archivedTaskId: string) => {
        const result = ops.deleteArchivedMajorTask(get().workspace, {
          boardId,
          archivedTaskId
        });
        if (!result.ok) return;
        applyResult(result);
        get().showNotice('info', `已永久删除归档大任务「${result.data.title}」。`);
      },

      requestDeleteArchivedMajorTask: (boardId: string, archivedTaskId: string) => {
        const board = get().workspace.boards.find((b) => b.id === boardId);
        const target = (board?.archivedMajorTasks ?? []).find(
          (item) => item.id === archivedTaskId
        );
        if (!board || !target) return;
        set({
          pendingDelete: {
            kind: 'archivedMajor',
            boardId: board.id,
            archivedTaskId: target.id,
            title: target.title,
            subtaskCount: target.subtasks.length
          }
        });
      },

      addMajorTask: (title: string, customPosition?: Point) => {
        const result = applyResult(
          ops.addMajorTask(get().workspace, {
            title,
            ...(customPosition ? { position: customPosition } : {})
          })
        );
        return result ? result.majorTaskId : null;
      },

      renameMajorTask: (majorTaskId: string, title: string) => {
        applyResult(ops.renameMajorTask(get().workspace, { majorTaskId, title }));
      },

      deleteMajorTask: (majorTaskId: string) => {
        applyResult(
          ops.deleteMajorTask(get().workspace, { majorTaskId }),
          get().hoveredMajorTaskId === majorTaskId ? { hoveredMajorTaskId: null } : undefined
        );
      },

      requestDeleteMajorTask: (majorTaskId: string) => {
        const activeBoard = getActiveBoard(get().workspace);
        const target = activeBoard.majorTasks.find((mt) => mt.id === majorTaskId);
        if (!target) return;
        set({
          pendingDelete: {
            kind: 'major',
            majorTaskId: target.id,
            title: target.title,
            subtaskCount: target.subtasks.length
          }
        });
      },

      reorderMajorTasks: (
        sourceId: string,
        targetId: string,
        placement: 'before' | 'after'
      ) => {
        applyResult(
          ops.reorderMajorTasks(get().workspace, { sourceId, targetId, placement })
        );
      },

      toggleMajorTaskCompleted: (majorTaskId: string) => {
        applyResult(ops.toggleMajorTaskCompleted(get().workspace, { majorTaskId }));
      },

      toggleMajorTaskCollapsed: (majorTaskId: string) => {
        applyResult(ops.toggleMajorTaskCollapsed(get().workspace, { majorTaskId }));
      },

      updateMajorTaskPosition: (majorTaskId: string, position: Point) => {
        applyResult(
          ops.updateMajorTaskPosition(get().workspace, { majorTaskId, position })
        );
      },

      addSubtask: (majorTaskId: string, title: string) => {
        const result = applyResult(
          ops.addSubtask(get().workspace, { majorTaskId, title })
        );
        return result ? result.subtaskId : null;
      },

      renameSubtask: (majorTaskId: string, subtaskId: string, title: string) => {
        applyResult(
          ops.renameSubtask(get().workspace, { majorTaskId, subtaskId, title })
        );
      },

      toggleSubtaskCompleted: (majorTaskId: string, subtaskId: string) => {
        applyResult(
          ops.toggleSubtaskCompleted(get().workspace, { majorTaskId, subtaskId })
        );
      },

      deleteSubtask: (majorTaskId: string, subtaskId: string) => {
        applyResult(
          ops.deleteSubtask(get().workspace, { majorTaskId, subtaskId })
        );
      },

      requestDeleteSubtask: (majorTaskId: string, subtaskId: string) => {
        const activeBoard = getActiveBoard(get().workspace);
        const parent = activeBoard.majorTasks.find((mt) => mt.id === majorTaskId);
        const target = parent?.subtasks.find((st) => st.id === subtaskId);
        if (!parent || !target) return;
        set({
          pendingDelete: {
            kind: 'subtask',
            majorTaskId: parent.id,
            subtaskId: target.id,
            title: target.title,
            parentTitle: parent.title
          }
        });
      },

      reorderSubtasks: (
        majorTaskId: string,
        sourceSubtaskId: string,
        targetSubtaskId: string,
        placement: 'before' | 'after'
      ) => {
        applyResult(
          ops.reorderSubtasks(get().workspace, {
            majorTaskId,
            sourceSubtaskId,
            targetSubtaskId,
            placement
          })
        );
      },

      moveSubtask: (majorTaskId: string, subtaskId: string, direction: 'up' | 'down') => {
        const activeBoard = getActiveBoard(get().workspace);
        const parent = activeBoard.majorTasks.find((mt) => mt.id === majorTaskId);
        if (!parent) return;
        const idx = parent.subtasks.findIndex((st) => st.id === subtaskId);
        if (idx === -1) return;
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (targetIdx < 0 || targetIdx >= parent.subtasks.length) return;
        const targetId = parent.subtasks[targetIdx].id;
        get().reorderSubtasks(
          majorTaskId,
          subtaskId,
          targetId,
          direction === 'up' ? 'before' : 'after'
        );
      },

      cancelPendingDelete: () => set({ pendingDelete: null }),

      confirmPendingDelete: () => {
        const pending = get().pendingDelete;
        if (!pending) return;
        if (pending.kind === 'major') {
          get().deleteMajorTask(pending.majorTaskId);
        } else if (pending.kind === 'subtask') {
          get().deleteSubtask(pending.majorTaskId, pending.subtaskId);
        } else if (pending.kind === 'board') {
          get().deleteBoard(pending.boardId);
        } else if (pending.kind === 'archivedMajor') {
          get().deleteArchivedMajorTask(pending.boardId, pending.archivedTaskId);
        } else {
          get().deleteIdea(pending.ideaId);
        }
        set({ pendingDelete: null });
      },

      updateSubtaskPosition: (majorTaskId: string, subtaskId: string, position: Point) => {
        applyResult(
          ops.updateSubtaskPosition(get().workspace, { majorTaskId, subtaskId, position })
        );
      },

      autoLayoutActiveBoard: (measuredHeights?: Record<string, number>) => {
        applyResult(
          ops.autoLayoutActiveBoard(get().workspace, {
            ...(measuredHeights ? { measuredHeights } : {})
          }),
          { fitViewSeq: get().fitViewSeq + 1 }
        );
      },

      setHoveredMajorTaskId: (majorTaskId: string | null) => {
        if (get().hoveredMajorTaskId === majorTaskId) return;
        set({ hoveredMajorTaskId: majorTaskId });
      },

      requestFocusMajorTask: (majorTaskId: string) => {
        set({ focusRequest: { majorTaskId, seq: focusSeq++ } });
      },

      toggleTheme: () => {
        const next: ThemeMode = get().workspace.theme === 'dark' ? 'light' : 'dark';
        applyResult(ops.setTheme(get().workspace, { theme: next }));
      },

      setTheme: (theme: ThemeMode) => {
        if (get().workspace.theme === theme) return;
        applyResult(ops.setTheme(get().workspace, { theme }));
      },

      setSubtaskCardWidth: (width: number) => {
        const currentWidth = get().workspace.subtaskCardWidth;
        const result = ops.setSubtaskCardWidth(get().workspace, { width });
        if (!result.ok || result.workspace.subtaskCardWidth === currentWidth) return;
        applyResult(result, {
          fitViewSeq: get().fitViewSeq + 1
        });
      },

      setPinMode: async (mode: PinMode) => {
        const api = getApi();
        if (api?.window?.setPinMode) {
          const applied = await api.window.setPinMode(mode);
          set({ pinMode: applied });
          return;
        }
        set({ pinMode: mode });
      },

      syncPinMode: (mode: PinMode) => {
        if (get().pinMode === mode) return;
        set({ pinMode: mode });
      },

      toggleIdeaPool: () => {
        set({ isIdeaPoolOpen: !get().isIdeaPoolOpen });
      },

      setIdeaPoolOpen: (open: boolean) => {
        set({ isIdeaPoolOpen: open });
      },

      addIdea: (content: string) => {
        const result = applyResult(ops.addIdea(get().workspace, { content }));
        return result ? result.ideaId : null;
      },

      updateIdea: (ideaId: string, content: string) => {
        applyResult(ops.updateIdea(get().workspace, { ideaId, content }));
      },

      deleteIdea: (ideaId: string) => {
        applyResult(ops.deleteIdea(get().workspace, { ideaId }));
      },

      requestDeleteIdea: (ideaId: string) => {
        const target = (get().workspace.ideas ?? []).find((idea) => idea.id === ideaId);
        if (!target) return;
        const firstLine = target.content.split(/\r?\n/)[0] ?? target.content;
        const preview = firstLine.length > 36 ? `${firstLine.slice(0, 36)}...` : firstLine;
        set({
          pendingDelete: {
            kind: 'idea',
            ideaId: target.id,
            preview
          }
        });
      },

      promoteIdeaToMajorTask: (ideaId: string) => {
        const result = applyResult(
          ops.promoteIdeaToMajorTask(get().workspace, { ideaId })
        );
        if (result) {
          get().requestFocusMajorTask(result.majorTaskId);
          get().showNotice('success', `已将灵感「${result.title}」添加为画布大任务。`);
        }
      },

      openAiSettings: (tab?: SettingsTab) =>
        set({
          isAiSettingsOpen: true,
          settingsTab: tab ?? get().settingsTab
        }),
      setSettingsTab: (tab: SettingsTab) => set({ settingsTab: tab }),
      closeAiSettings: () => set({ isAiSettingsOpen: false }),

      syncStorageConfig: (config: StorageConfig) => set({ storageConfig: config }),

      saveStorageConfig: async (request: UpdateStorageConfigRequest) => {
        const api = getApi();
        if (!api?.storage?.updateConfig) {
          return { ok: false as const, error: '当前运行环境不支持本地存储路径配置。' };
        }
        await get().flushSave();
        const res = await api.storage.updateConfig(request);
        if (!res.ok) {
          return { ok: false as const, error: res.error };
        }

        const nextState: Partial<AppStoreState> = {
          storageConfig: res.config
        };

        if (res.migrated === 'loaded_existing' && res.workspace) {
          nextState.workspace = res.workspace;
          nextState.hoveredMajorTaskId = null;
          nextState.focusRequest = null;
          nextState.pendingDelete = null;
          nextState.copyDialog = null;
          nextState.fitViewSeq = get().fitViewSeq + 1;
        } else if (res.workspace) {
          nextState.workspace = res.workspace;
          nextState.hoveredMajorTaskId = null;
          nextState.focusRequest = null;
          nextState.pendingDelete = null;
          nextState.copyDialog = null;
        }
        if (res.revision) {
          nextState.revision = res.revision;
        }
        if (res.aiSettings) {
          nextState.aiSettings = res.aiSettings;
        }

        if (res.workspace) {
          // Data directory or workspace content was replaced: drop any local
          // debounced edits and invalidate in-flight saves before adopting it.
          cancelPendingSave();
        }
        set(nextState);
        return { ok: true as const, migrated: res.migrated };
      },

      runBackupNow: async () => {
        const api = getApi();
        if (!api?.storage?.runBackupNow) {
          get().showNotice('error', '当前运行环境不支持自动备份。');
          return false;
        }
        await get().flushSave();
        const res = await api.storage.runBackupNow();
        if (!res.ok) {
          get().showNotice('error', res.error);
          return false;
        }
        set({ storageConfig: res.config });
        get().showNotice('success', `已完成备份：${res.filePath}`);
        return true;
      },

      saveAiSettings: async (settings: AiSettings) => {
        const normalized: AiSettings = {
          baseUrl: settings.baseUrl.trim(),
          apiKey: settings.apiKey.trim(),
          model: settings.model.trim()
        };
        const api = getApi();
        if (api) {
          const res = await api.ai.saveSettings(normalized);
          if (!res.ok) {
            get().showNotice('error', `保存 AI 设置失败：${res.error}`);
            return false;
          }
        }
        set({ aiSettings: normalized, isAiSettingsOpen: false });
        get().showNotice('success', 'AI 接口配置已保存。');
        return true;
      },

      requestAiGenerateTasks: async (prompt: string) => {
        const cleaned = prompt.trim();
        if (!cleaned) return;
        const settings = get().aiSettings;
        if (!settings.baseUrl.trim() || !settings.model.trim()) {
          set({ isAiSettingsOpen: true, settingsTab: 'ai' });
          get().showNotice('info', '请先配置 AI 接口 Base URL 和模型名称。');
          return;
        }

        const api = getApi();
        if (!api) {
          get().showNotice('error', '当前运行环境不支持桌面主进程 AI 调用。');
          return;
        }

        const activeBoard = getActiveBoard(get().workspace);
        set({ aiLoading: true, aiLoadingMajorTaskId: null });
        try {
          const res = await api.ai.generateTasks({
            prompt: cleaned,
            boardName: activeBoard.name,
            existingMajorTasks: activeBoard.majorTasks.map((mt) => mt.title)
          });

          if (!res.ok) {
            if (res.code === 'missing_config') {
              set({ isAiSettingsOpen: true, settingsTab: 'ai' });
            }
            get().showNotice('error', res.message);
            return;
          }

          set({
            aiPreview: {
              mode: 'global',
              prompt: cleaned,
              items: res.data.map((mt) => ({
                id: generateId('prev-m'),
                title: mt.title,
                selected: true,
                subtasks: mt.subtasks.map((st) => ({
                  id: generateId('prev-s'),
                  title: st,
                  selected: true
                }))
              }))
            }
          });
        } catch (error) {
          get().showNotice(
            'error',
            `AI 生成失败：${error instanceof Error ? error.message : String(error)}`
          );
        } finally {
          set({ aiLoading: false, aiLoadingMajorTaskId: null });
        }
      },

      requestAiBreakdown: async (majorTaskId: string) => {
        const settings = get().aiSettings;
        if (!settings.baseUrl.trim() || !settings.model.trim()) {
          set({ isAiSettingsOpen: true, settingsTab: 'ai' });
          get().showNotice('info', '请先配置 AI 接口 Base URL 和模型名称。');
          return;
        }

        const api = getApi();
        if (!api) {
          get().showNotice('error', '当前运行环境不支持桌面主进程 AI 调用。');
          return;
        }

        const activeBoard = getActiveBoard(get().workspace);
        const target = activeBoard.majorTasks.find((mt) => mt.id === majorTaskId);
        if (!target) return;

        set({ aiLoading: true, aiLoadingMajorTaskId: majorTaskId });
        try {
          const res = await api.ai.breakdownMajorTask({
            majorTaskTitle: target.title,
            existingSubtasks: target.subtasks.map((st) => st.title)
          });

          if (!res.ok) {
            if (res.code === 'missing_config') {
              set({ isAiSettingsOpen: true, settingsTab: 'ai' });
            }
            get().showNotice('error', res.message);
            return;
          }

          set({
            aiPreview: {
              mode: 'breakdown',
              majorTaskId: target.id,
              majorTaskTitle: target.title,
              subtasks: res.data.map((title) => ({
                id: generateId('prev-s'),
                title,
                selected: true
              }))
            }
          });
        } catch (error) {
          get().showNotice(
            'error',
            `AI 拆解失败：${error instanceof Error ? error.message : String(error)}`
          );
        } finally {
          set({ aiLoading: false, aiLoadingMajorTaskId: null });
        }
      },

      togglePreviewMajorTask: (previewMajorId: string) => {
        const preview = get().aiPreview;
        if (!preview || preview.mode !== 'global') return;
        set({
          aiPreview: {
            ...preview,
            items: preview.items.map((item) => {
              if (item.id !== previewMajorId) return item;
              const nextSelected = !item.selected;
              return {
                ...item,
                selected: nextSelected,
                subtasks: item.subtasks.map((st) => ({ ...st, selected: nextSelected }))
              };
            })
          }
        });
      },

      togglePreviewSubtask: (previewMajorId: string, previewSubId: string) => {
        const preview = get().aiPreview;
        if (!preview || preview.mode !== 'global') return;
        set({
          aiPreview: {
            ...preview,
            items: preview.items.map((item) => {
              if (item.id !== previewMajorId) return item;
              const subtasks = item.subtasks.map((st) =>
                st.id === previewSubId ? { ...st, selected: !st.selected } : st
              );
              const anySelected = subtasks.some((st) => st.selected);
              return {
                ...item,
                selected: anySelected ? true : item.selected,
                subtasks
              };
            })
          }
        });
      },

      toggleBreakdownSubtask: (previewSubId: string) => {
        const preview = get().aiPreview;
        if (!preview || preview.mode !== 'breakdown') return;
        set({
          aiPreview: {
            ...preview,
            subtasks: preview.subtasks.map((st) =>
              st.id === previewSubId ? { ...st, selected: !st.selected } : st
            )
          }
        });
      },

      cancelAiPreview: () => set({ aiPreview: null }),

      confirmAiPreview: () => {
        const preview = get().aiPreview;
        if (!preview) return;

        if (preview.mode === 'global') {
          const selectedItems = preview.items.filter((item) => item.selected);
          if (selectedItems.length === 0) {
            set({ aiPreview: null });
            return;
          }

          const activeBoard = getActiveBoard(get().workspace);
          const baseColorCount = activeBoard.majorTasks.length;
          const createdAt = new Date().toISOString();

          const incoming: MajorTask[] = selectedItems.map((item, idx) => ({
            id: generateId('major'),
            title: item.title,
            color: pickNextMajorTaskColor(baseColorCount + idx),
            completed: false,
            collapsed: false,
            position: { x: 0, y: 0 },
            createdAt,
            subtasks: item.subtasks
              .filter((st) => st.selected)
              .map((st) => ({
                id: generateId('sub'),
                title: st.title,
                completed: false,
                position: { x: 0, y: 0 }
              }))
          }));

          const positioned = layoutInsertedMajorTasks(activeBoard.majorTasks, incoming, {
            subtaskCardWidth: get().workspace.subtaskCardWidth
          });

          mutateActiveBoard(
            (board) => ({
              ...board,
              majorTasks: [...board.majorTasks, ...positioned]
            }),
            { aiPreview: null, fitViewSeq: get().fitViewSeq + 1 }
          );

          get().showNotice('success', `已添加 ${positioned.length} 个大任务到画布。`);
          return;
        }

        const selectedSubs = preview.subtasks.filter((st) => st.selected);
        if (selectedSubs.length === 0) {
          set({ aiPreview: null });
          return;
        }

        mutateActiveBoard(
          (board) => ({
            ...board,
            majorTasks: board.majorTasks.map((mt) => {
              if (mt.id !== preview.majorTaskId) return mt;
              let working: MajorTask = { ...mt, collapsed: false, completedAt: undefined };
              for (const sub of selectedSubs) {
                const pos = computeNewSubtaskPosition(working, {
                  subtaskCardWidth: get().workspace.subtaskCardWidth
                });
                working = {
                  ...working,
                  subtasks: [
                    ...working.subtasks,
                    {
                      id: generateId('sub'),
                      title: sub.title,
                      completed: false,
                      position: pos
                    }
                  ]
                };
              }
              return working;
            })
          }),
          { aiPreview: null }
        );

        get().showNotice('success', `已为「${preview.majorTaskTitle}」添加 ${selectedSubs.length} 个小任务。`);
      },

      exportBackup: async () => {
        const api = getApi();
        if (!api) return;
        await get().flushSave();
        const res = await api.workspace.exportBackup(get().workspace);
        if (res.canceled) return;
        if (res.ok) {
          get().showNotice('success', `已导出备份至 ${res.filePath}`);
        } else {
          get().showNotice('error', `导出备份失败：${res.error}`);
        }
      },

      importBackup: async () => {
        const api = getApi();
        if (!api) return;
        await get().flushSave();
        const res = await api.workspace.importBackup();
        if (res.canceled) return;
        if (!res.ok) {
          get().showNotice('error', `导入失败：${res.error}`);
          return;
        }
        adoptServerWorkspace(res.workspace, res.revision, {
          hoveredMajorTaskId: null,
          focusRequest: null,
          pendingDelete: null,
          copyDialog: null,
          fitViewSeq: get().fitViewSeq + 1
        });
        get().showNotice('success', `已从 ${res.filePath} 导入备份。`);
      },

      showNotice: (kind, message) => {
        set({ notice: { id: noticeSeq++, kind, message } });
      },

      dismissNotice: () => set({ notice: null })
    };
  });
}

export const useAppStore = createAppStore();
