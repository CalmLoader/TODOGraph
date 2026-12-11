import { create } from 'zustand';
import {
  autoLayoutMajorTasks,
  computeNewMajorTaskPosition,
  computeNewSubtaskPosition,
  layoutInsertedMajorTasks,
  restackBranchSubtasks
} from '../domain/layout';
import {
  clampSubtaskCardWidth,
  pickNextMajorTaskColor,
  type AiSettings,
  type Board,
  type IdeaItem,
  type MajorTask,
  type PinMode,
  type Point,
  type StorageConfig,
  type ThemeMode,
  type TodographApi,
  type UpdateStorageConfigRequest,
  type WorkspaceData
} from '../domain/types';
import { createStarterWorkspace } from '../domain/validation';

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
    };

export type SettingsTab = 'display' | 'storage' | 'ai';

export interface AppStoreState {
  workspace: WorkspaceData;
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
  aiLoading: boolean;
  aiLoadingMajorTaskId: string | null;
  aiPreview: AiPreviewState | null;
  pendingDelete: PendingDeleteState | null;
  notice: AppNotice | null;

  hydrate: () => Promise<void>;
  flushSave: () => Promise<void>;

  createBoard: (name: string) => void;
  switchBoard: (boardId: string) => void;
  renameBoard: (boardId: string, name: string) => void;
  deleteBoard: (boardId: string) => void;
  requestDeleteBoard: (boardId: string) => void;
  archiveBoard: (boardId: string) => void;
  unarchiveBoard: (boardId: string, switchTo?: boolean) => void;
  openArchivedBoards: () => void;
  closeArchivedBoards: () => void;

  addMajorTask: (title: string, customPosition?: Point) => string | null;
  renameMajorTask: (majorTaskId: string, title: string) => void;
  deleteMajorTask: (majorTaskId: string) => void;
  requestDeleteMajorTask: (majorTaskId: string) => void;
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

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function getActiveBoards(workspace: WorkspaceData): Board[] {
  const active = workspace.boards.filter((b) => !b.archived);
  return active.length > 0 ? active : workspace.boards.slice(0, 1);
}

export function getArchivedBoards(workspace: WorkspaceData): Board[] {
  return workspace.boards
    .filter((b) => Boolean(b.archived))
    .sort((a, b) => (b.archivedAt ?? b.updatedAt).localeCompare(a.archivedAt ?? a.updatedAt));
}

export function getActiveBoard(workspace: WorkspaceData): Board {
  const activeBoards = getActiveBoards(workspace);
  return activeBoards.find((b) => b.id === workspace.activeBoardId) ?? activeBoards[0];
}

export function createAppStore(
  getApi: () => TodographApi | undefined = () =>
    (globalThis as { todographApi?: TodographApi }).todographApi,
  debounceMs = 280
) {
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingWorkspace: WorkspaceData | null = null;
  let noticeSeq = 1;
  let focusSeq = 1;

  const persistNow = async (data: WorkspaceData): Promise<void> => {
    const api = getApi();
    if (!api) return;
    await api.workspace.save(data);
  };

  const scheduleSave = (data: WorkspaceData): void => {
    pendingWorkspace = data;
    if (saveTimer) {
      clearTimeout(saveTimer);
    }
    if (debounceMs <= 0) {
      const toSave = pendingWorkspace;
      pendingWorkspace = null;
      if (toSave) void persistNow(toSave);
      return;
    }
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const toSave = pendingWorkspace;
      pendingWorkspace = null;
      if (toSave) void persistNow(toSave);
    }, debounceMs);
  };

  return create<AppStoreState>((set, get) => {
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
      aiLoading: false,
      aiLoadingMajorTaskId: null,
      aiPreview: null,
      pendingDelete: null,
      notice: null,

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

          set({
            workspace: loadResult.workspace,
            aiSettings,
            pinMode,
            storageConfig,
            hydrated: true,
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
        const toSave = pendingWorkspace;
        pendingWorkspace = null;
        if (toSave) {
          await persistNow(toSave);
        }
      },

      createBoard: (name: string) => {
        const cleaned = name.trim();
        if (!cleaned) return;
        const now = new Date().toISOString();
        const newBoard: Board = {
          id: generateId('board'),
          name: cleaned,
          createdAt: now,
          updatedAt: now,
          archived: false,
          archivedAt: null,
          majorTasks: []
        };
        mutateWorkspace(
          (ws) => ({
            ...ws,
            activeBoardId: newBoard.id,
            boards: [...ws.boards, newBoard]
          }),
          { hoveredMajorTaskId: null, fitViewSeq: get().fitViewSeq + 1 }
        );
      },

      switchBoard: (boardId: string) => {
        const target = get().workspace.boards.find((b) => b.id === boardId && !b.archived);
        if (!target || get().workspace.activeBoardId === boardId) return;
        mutateWorkspace(
          (ws) => ({
            ...ws,
            activeBoardId: boardId
          }),
          { hoveredMajorTaskId: null, fitViewSeq: get().fitViewSeq + 1 }
        );
      },

      renameBoard: (boardId: string, name: string) => {
        const cleaned = name.trim();
        if (!cleaned) return;
        const now = new Date().toISOString();
        mutateWorkspace((ws) => ({
          ...ws,
          boards: ws.boards.map((b) =>
            b.id === boardId ? { ...b, name: cleaned, updatedAt: now } : b
          )
        }));
      },

      deleteBoard: (boardId: string) => {
        const current = get().workspace;
        const target = current.boards.find((b) => b.id === boardId);
        if (!target) return;

        // Prevent deleting the last remaining active board; archived boards can always be deleted
        const activeBoards = current.boards.filter((b) => !b.archived);
        if (!target.archived && activeBoards.length <= 1) return;

        const remaining = current.boards.filter((b) => b.id !== boardId);
        const remainingActive = remaining.filter((b) => !b.archived);
        if (remainingActive.length === 0) return;

        const nextActiveId =
          current.activeBoardId === boardId ? remainingActive[0].id : current.activeBoardId;
        mutateWorkspace(
          (ws) => ({
            ...ws,
            activeBoardId: nextActiveId,
            boards: remaining
          }),
          current.activeBoardId === boardId
            ? { hoveredMajorTaskId: null, fitViewSeq: get().fitViewSeq + 1 }
            : undefined
        );
      },

      requestDeleteBoard: (boardId: string) => {
        const current = get().workspace;
        const target = current.boards.find((b) => b.id === boardId);
        if (!target) return;
        const activeBoards = current.boards.filter((b) => !b.archived);
        if (!target.archived && activeBoards.length <= 1) return;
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

        const now = new Date().toISOString();
        const otherActive = current.boards.filter((b) => b.id !== boardId && !b.archived);
        let createdReplacement: Board | null = null;

        if (otherActive.length === 0) {
          createdReplacement = {
            id: generateId('board'),
            name: '新看板',
            createdAt: now,
            updatedAt: now,
            archived: false,
            archivedAt: null,
            majorTasks: []
          };
        }

        const nextActiveId =
          current.activeBoardId === boardId
            ? (otherActive[0]?.id ?? createdReplacement!.id)
            : current.activeBoardId;

        mutateWorkspace(
          (ws) => {
            const updatedBoards = ws.boards.map((b) =>
              b.id === boardId
                ? { ...b, archived: true, archivedAt: now, updatedAt: now }
                : b
            );
            return {
              ...ws,
              activeBoardId: nextActiveId,
              boards: createdReplacement ? [...updatedBoards, createdReplacement] : updatedBoards
            };
          },
          { hoveredMajorTaskId: null, fitViewSeq: get().fitViewSeq + 1 }
        );

        get().showNotice(
          'success',
          createdReplacement
            ? `已归档看板「${target.name}」，并自动新建空白看板。`
            : `已归档看板「${target.name}」，可随时在「已归档看板」中查看或恢复。`
        );
      },

      unarchiveBoard: (boardId: string, switchTo = true) => {
        const current = get().workspace;
        const target = current.boards.find((b) => b.id === boardId && b.archived);
        if (!target) return;

        const now = new Date().toISOString();
        mutateWorkspace(
          (ws) => ({
            ...ws,
            activeBoardId: switchTo ? boardId : ws.activeBoardId,
            boards: ws.boards.map((b) =>
              b.id === boardId
                ? { ...b, archived: false, archivedAt: null, updatedAt: now }
                : b
            )
          }),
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

      openArchivedBoards: () => set({ isArchivedBoardsOpen: true }),
      closeArchivedBoards: () => set({ isArchivedBoardsOpen: false }),

      addMajorTask: (title: string, customPosition?: Point) => {
        const cleaned = title.trim();
        if (!cleaned) return null;
        const activeBoard = getActiveBoard(get().workspace);
        const id = generateId('major');
        const position = customPosition
          ? { x: Math.round(customPosition.x), y: Math.round(customPosition.y) }
          : computeNewMajorTaskPosition(activeBoard.majorTasks, {
              subtaskCardWidth: get().workspace.subtaskCardWidth
            });
        const color = pickNextMajorTaskColor(activeBoard.majorTasks.length);

        const newTask: MajorTask = {
          id,
          title: cleaned,
          color,
          completed: false,
          collapsed: false,
          position,
          subtasks: []
        };

        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: [...board.majorTasks, newTask]
        }));
        return id;
      },

      renameMajorTask: (majorTaskId: string, title: string) => {
        const cleaned = title.trim();
        if (!cleaned) return;
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) =>
            mt.id === majorTaskId ? { ...mt, title: cleaned } : mt
          )
        }));
      },

      deleteMajorTask: (majorTaskId: string) => {
        mutateActiveBoard(
          (board) => ({
            ...board,
            majorTasks: board.majorTasks.filter((mt) => mt.id !== majorTaskId)
          }),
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
        if (!sourceId || !targetId || sourceId === targetId) return;
        mutateActiveBoard((board) => {
          const sourceIndex = board.majorTasks.findIndex((mt) => mt.id === sourceId);
          const targetExists = board.majorTasks.some((mt) => mt.id === targetId);
          if (sourceIndex === -1 || !targetExists) return board;

          const next = [...board.majorTasks];
          const [moved] = next.splice(sourceIndex, 1);
          const targetIndex = next.findIndex((mt) => mt.id === targetId);
          if (targetIndex === -1) return board;

          const insertIndex = placement === 'before' ? targetIndex : targetIndex + 1;
          next.splice(insertIndex, 0, moved);

          // Skip no-op reorder
          const unchanged = next.every((mt, idx) => mt.id === board.majorTasks[idx]?.id);
          if (unchanged) return board;

          return {
            ...board,
            majorTasks: autoLayoutMajorTasks(next, {
              subtaskCardWidth: get().workspace.subtaskCardWidth
            })
          };
        });
      },

      toggleMajorTaskCompleted: (majorTaskId: string) => {
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) => {
            if (mt.id !== majorTaskId || mt.subtasks.length > 0) return mt;
            return { ...mt, completed: !mt.completed };
          })
        }));
      },

      toggleMajorTaskCollapsed: (majorTaskId: string) => {
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) =>
            mt.id === majorTaskId ? { ...mt, collapsed: !mt.collapsed } : mt
          )
        }));
      },

      updateMajorTaskPosition: (majorTaskId: string, position: Point) => {
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) =>
            mt.id === majorTaskId
              ? { ...mt, position: { x: Math.round(position.x), y: Math.round(position.y) } }
              : mt
          )
        }));
      },

      addSubtask: (majorTaskId: string, title: string) => {
        const cleaned = title.trim();
        if (!cleaned) return null;
        const activeBoard = getActiveBoard(get().workspace);
        const parent = activeBoard.majorTasks.find((mt) => mt.id === majorTaskId);
        if (!parent) return null;

        const id = generateId('sub');
        const position = computeNewSubtaskPosition(parent, {
          subtaskCardWidth: get().workspace.subtaskCardWidth
        });
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) => {
            if (mt.id !== majorTaskId) return mt;
            return {
              ...mt,
              collapsed: false,
              subtasks: [
                ...mt.subtasks,
                {
                  id,
                  title: cleaned,
                  completed: false,
                  position
                }
              ]
            };
          })
        }));
        return id;
      },

      renameSubtask: (majorTaskId: string, subtaskId: string, title: string) => {
        const cleaned = title.trim();
        if (!cleaned) return;
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) => {
            if (mt.id !== majorTaskId) return mt;
            return {
              ...mt,
              subtasks: mt.subtasks.map((st) =>
                st.id === subtaskId ? { ...st, title: cleaned } : st
              )
            };
          })
        }));
      },

      toggleSubtaskCompleted: (majorTaskId: string, subtaskId: string) => {
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) => {
            if (mt.id !== majorTaskId) return mt;
            return {
              ...mt,
              subtasks: mt.subtasks.map((st) =>
                st.id === subtaskId ? { ...st, completed: !st.completed } : st
              )
            };
          })
        }));
      },

      deleteSubtask: (majorTaskId: string, subtaskId: string) => {
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) => {
            if (mt.id !== majorTaskId) return mt;
            return {
              ...mt,
              subtasks: mt.subtasks.filter((st) => st.id !== subtaskId)
            };
          })
        }));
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
        if (!sourceSubtaskId || !targetSubtaskId || sourceSubtaskId === targetSubtaskId) return;
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) => {
            if (mt.id !== majorTaskId) return mt;
            const sourceIdx = mt.subtasks.findIndex((st) => st.id === sourceSubtaskId);
            const targetExists = mt.subtasks.some((st) => st.id === targetSubtaskId);
            if (sourceIdx === -1 || !targetExists) return mt;

            const next = [...mt.subtasks];
            const [moved] = next.splice(sourceIdx, 1);
            const targetIdx = next.findIndex((st) => st.id === targetSubtaskId);
            if (targetIdx === -1) return mt;

            const insertIdx = placement === 'before' ? targetIdx : targetIdx + 1;
            next.splice(insertIdx, 0, moved);

            if (next.every((st, idx) => st.id === mt.subtasks[idx]?.id)) return mt;

            return {
              ...mt,
              subtasks: restackBranchSubtasks(next, {
                subtaskCardWidth: get().workspace.subtaskCardWidth
              })
            };
          })
        }));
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
        } else {
          get().deleteIdea(pending.ideaId);
        }
        set({ pendingDelete: null });
      },

      updateSubtaskPosition: (majorTaskId: string, subtaskId: string, position: Point) => {
        mutateActiveBoard((board) => ({
          ...board,
          majorTasks: board.majorTasks.map((mt) => {
            if (mt.id !== majorTaskId) return mt;
            return {
              ...mt,
              subtasks: mt.subtasks.map((st) =>
                st.id === subtaskId
                  ? { ...st, position: { x: Math.round(position.x), y: Math.round(position.y) } }
                  : st
              )
            };
          })
        }));
      },

      autoLayoutActiveBoard: (measuredHeights?: Record<string, number>) => {
        const subtaskCardWidth = get().workspace.subtaskCardWidth;
        mutateActiveBoard(
          (board) => ({
            ...board,
            majorTasks: autoLayoutMajorTasks(board.majorTasks, {
              subtaskCardWidth,
              measuredHeights
            })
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
        mutateWorkspace((ws) => ({ ...ws, theme: next }));
      },

      setTheme: (theme: ThemeMode) => {
        if (get().workspace.theme === theme) return;
        mutateWorkspace((ws) => ({ ...ws, theme }));
      },

      setSubtaskCardWidth: (width: number) => {
        const clamped = clampSubtaskCardWidth(width);
        if (get().workspace.subtaskCardWidth === clamped) return;
        const now = new Date().toISOString();
        mutateWorkspace(
          (ws) => {
            const activeId = getActiveBoard(ws).id;
            return {
              ...ws,
              subtaskCardWidth: clamped,
              boards: ws.boards.map((board) =>
                board.id === activeId
                  ? {
                      ...board,
                      updatedAt: now,
                      majorTasks: autoLayoutMajorTasks(board.majorTasks, {
                        subtaskCardWidth: clamped
                      })
                    }
                  : board
              )
            };
          },
          { fitViewSeq: get().fitViewSeq + 1 }
        );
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
        const cleaned = content.trim();
        if (!cleaned) return null;
        const now = new Date().toISOString();
        const id = generateId('idea');
        const newIdea: IdeaItem = {
          id,
          content: cleaned,
          createdAt: now,
          updatedAt: now
        };
        mutateWorkspace((ws) => ({
          ...ws,
          ideas: [newIdea, ...(ws.ideas ?? [])]
        }));
        return id;
      },

      updateIdea: (ideaId: string, content: string) => {
        const cleaned = content.trim();
        if (!cleaned) return;
        const now = new Date().toISOString();
        mutateWorkspace((ws) => ({
          ...ws,
          ideas: (ws.ideas ?? []).map((idea) =>
            idea.id === ideaId ? { ...idea, content: cleaned, updatedAt: now } : idea
          )
        }));
      },

      deleteIdea: (ideaId: string) => {
        mutateWorkspace((ws) => ({
          ...ws,
          ideas: (ws.ideas ?? []).filter((idea) => idea.id !== ideaId)
        }));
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
        const target = (get().workspace.ideas ?? []).find((idea) => idea.id === ideaId);
        if (!target) return;
        const firstLine = target.content.split(/\r?\n/)[0]?.trim() || target.content.trim();
        const title = firstLine.length > 60 ? `${firstLine.slice(0, 60)}...` : firstLine;
        const id = get().addMajorTask(title);
        if (id) {
          get().requestFocusMajorTask(id);
          get().showNotice('success', `已将灵感「${title}」添加为画布大任务。`);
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
          nextState.fitViewSeq = get().fitViewSeq + 1;
        }
        if (res.aiSettings) {
          nextState.aiSettings = res.aiSettings;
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

          const incoming: MajorTask[] = selectedItems.map((item, idx) => ({
            id: generateId('major'),
            title: item.title,
            color: pickNextMajorTaskColor(baseColorCount + idx),
            completed: false,
            collapsed: false,
            position: { x: 0, y: 0 },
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
              let working: MajorTask = { ...mt, collapsed: false };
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
        const res = await api.workspace.importBackup();
        if (res.canceled) return;
        if (!res.ok) {
          get().showNotice('error', `导入失败：${res.error}`);
          return;
        }
        set({
          workspace: res.workspace,
          hoveredMajorTaskId: null,
          focusRequest: null,
          pendingDelete: null,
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
