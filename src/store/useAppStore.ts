import { create } from 'zustand';
import {
  autoLayoutMajorTasks,
  computeNewMajorTaskPosition,
  computeNewSubtaskPosition,
  layoutInsertedMajorTasks
} from '../domain/layout';
import {
  pickNextMajorTaskColor,
  type AiSettings,
  type Board,
  type MajorTask,
  type Point,
  type ThemeMode,
  type TodographApi,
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
    };

export interface AppStoreState {
  workspace: WorkspaceData;
  hydrated: boolean;
  aiSettings: AiSettings;
  hoveredMajorTaskId: string | null;
  focusRequest: { majorTaskId: string; seq: number } | null;
  fitViewSeq: number;
  isAiSettingsOpen: boolean;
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

  addMajorTask: (title: string) => string | null;
  renameMajorTask: (majorTaskId: string, title: string) => void;
  deleteMajorTask: (majorTaskId: string) => void;
  requestDeleteMajorTask: (majorTaskId: string) => void;
  toggleMajorTaskCompleted: (majorTaskId: string) => void;
  toggleMajorTaskCollapsed: (majorTaskId: string) => void;
  updateMajorTaskPosition: (majorTaskId: string, position: Point) => void;

  addSubtask: (majorTaskId: string, title: string) => string | null;
  renameSubtask: (majorTaskId: string, subtaskId: string, title: string) => void;
  toggleSubtaskCompleted: (majorTaskId: string, subtaskId: string) => void;
  deleteSubtask: (majorTaskId: string, subtaskId: string) => void;
  requestDeleteSubtask: (majorTaskId: string, subtaskId: string) => void;
  cancelPendingDelete: () => void;
  confirmPendingDelete: () => void;
  updateSubtaskPosition: (majorTaskId: string, subtaskId: string, position: Point) => void;

  autoLayoutActiveBoard: () => void;
  setHoveredMajorTaskId: (majorTaskId: string | null) => void;
  requestFocusMajorTask: (majorTaskId: string) => void;

  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;

  openAiSettings: () => void;
  closeAiSettings: () => void;
  saveAiSettings: (settings: AiSettings) => Promise<boolean>;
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

export function getActiveBoard(workspace: WorkspaceData): Board {
  return (
    workspace.boards.find((b) => b.id === workspace.activeBoardId) ?? workspace.boards[0]
  );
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
      hoveredMajorTaskId: null,
      focusRequest: null,
      fitViewSeq: 0,
      isAiSettingsOpen: false,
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
          const [loadResult, aiSettings] = await Promise.all([
            api.workspace.load(),
            api.ai.getSettings()
          ]);

          set({
            workspace: loadResult.workspace,
            aiSettings,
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
        const exists = get().workspace.boards.some((b) => b.id === boardId);
        if (!exists || get().workspace.activeBoardId === boardId) return;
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
        if (current.boards.length <= 1) return;
        const remaining = current.boards.filter((b) => b.id !== boardId);
        if (remaining.length === 0) return;
        const nextActiveId =
          current.activeBoardId === boardId ? remaining[0].id : current.activeBoardId;
        mutateWorkspace(
          (ws) => ({
            ...ws,
            activeBoardId: nextActiveId,
            boards: remaining
          }),
          { hoveredMajorTaskId: null, fitViewSeq: get().fitViewSeq + 1 }
        );
      },

      addMajorTask: (title: string) => {
        const cleaned = title.trim();
        if (!cleaned) return null;
        const activeBoard = getActiveBoard(get().workspace);
        const id = generateId('major');
        const position = computeNewMajorTaskPosition(activeBoard.majorTasks);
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
        const position = computeNewSubtaskPosition(parent);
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

      cancelPendingDelete: () => set({ pendingDelete: null }),

      confirmPendingDelete: () => {
        const pending = get().pendingDelete;
        if (!pending) return;
        if (pending.kind === 'major') {
          get().deleteMajorTask(pending.majorTaskId);
        } else {
          get().deleteSubtask(pending.majorTaskId, pending.subtaskId);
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

      autoLayoutActiveBoard: () => {
        mutateActiveBoard(
          (board) => ({
            ...board,
            majorTasks: autoLayoutMajorTasks(board.majorTasks)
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

      openAiSettings: () => set({ isAiSettingsOpen: true }),
      closeAiSettings: () => set({ isAiSettingsOpen: false }),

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
          set({ isAiSettingsOpen: true });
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
              set({ isAiSettingsOpen: true });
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
          set({ isAiSettingsOpen: true });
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
              set({ isAiSettingsOpen: true });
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

          const positioned = layoutInsertedMajorTasks(activeBoard.majorTasks, incoming);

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
                const pos = computeNewSubtaskPosition(working);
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
