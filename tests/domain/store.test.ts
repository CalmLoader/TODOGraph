import { describe, expect, it, vi } from 'vitest';
import type { TodographApi, WorkspaceSaveResult } from '../../src/domain/types';
import { createStarterWorkspace } from '../../src/domain/validation';
import {
  createAppStore,
  getActiveBoard,
  getActiveNormalBoards,
  getArchivedBoards,
  getDailyBoard
} from '../../src/store/useAppStore';

function createMockApi(): {
  api: TodographApi;
  saveSpy: ReturnType<typeof vi.fn>;
  generateSpy: ReturnType<typeof vi.fn>;
  breakdownSpy: ReturnType<typeof vi.fn>;
} {
  const starter = createStarterWorkspace('2026-01-01T00:00:00.000Z');
  const saveSpy = vi.fn().mockResolvedValue({ ok: true, revision: 'rev-test' });
  const generateSpy = vi.fn().mockResolvedValue({
    ok: true,
    data: [{ title: 'AI 规划任务', subtasks: ['步骤 1', '步骤 2'] }]
  });
  const breakdownSpy = vi.fn().mockResolvedValue({
    ok: true,
    data: ['细分项 A', '细分项 B']
  });

  const api: TodographApi = {
    workspace: {
      load: vi.fn().mockResolvedValue({ workspace: starter, revision: 'rev-starter' }),
      save: saveSpy,
      exportBackup: vi.fn().mockResolvedValue({ canceled: false, ok: true, filePath: 'out.json' }),
      importBackup: vi.fn().mockResolvedValue({ canceled: true }),
      onExternalUpdated: vi.fn().mockReturnValue(() => {})
    },
    ai: {
      getSettings: vi
        .fn()
        .mockResolvedValue({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' }),
      saveSettings: vi.fn().mockResolvedValue({ ok: true }),
      generateTasks: generateSpy,
      breakdownMajorTask: breakdownSpy
    },
    window: {
      getPinMode: vi.fn().mockResolvedValue('off'),
      setPinMode: vi.fn().mockImplementation(async (mode) => mode),
      onPinModeChanged: vi.fn().mockReturnValue(() => {})
    },
    storage: {
      getConfig: vi.fn().mockResolvedValue({
        dataDir: 'C:\\mock\\data',
        defaultDataDir: 'C:\\mock\\data',
        resolvedBackupDir: 'C:\\mock\\data\\backups',
        backup: {
          enabled: false,
          intervalMinutes: 60,
          backupDir: '',
          maxBackups: 20,
          lastBackupAt: null,
          lastBackupPath: null
        }
      }),
      updateConfig: vi.fn().mockImplementation(async (req) => ({
        ok: true,
        migrated: 'migrated',
        config: {
          dataDir: req.dataDir || 'C:\\mock\\data',
          defaultDataDir: 'C:\\mock\\data',
          resolvedBackupDir: req.backup.backupDir || `${req.dataDir || 'C:\\mock\\data'}\\backups`,
          backup: {
            ...req.backup,
            lastBackupAt: null,
            lastBackupPath: null
          }
        }
      })),
      pickDirectory: vi.fn().mockResolvedValue({ canceled: true }),
      openDirectory: vi.fn().mockResolvedValue({ ok: true }),
      runBackupNow: vi.fn().mockResolvedValue({
        ok: true,
        filePath: 'C:\\mock\\data\\backups\\todograph-auto-20261211-120000.json',
        backedUpAt: '2026-12-11T12:00:00.000Z',
        config: {
          dataDir: 'C:\\mock\\data',
          defaultDataDir: 'C:\\mock\\data',
          resolvedBackupDir: 'C:\\mock\\data\\backups',
          backup: {
            enabled: true,
            intervalMinutes: 30,
            backupDir: '',
            maxBackups: 20,
            lastBackupAt: '2026-12-11T12:00:00.000Z',
            lastBackupPath: 'C:\\mock\\data\\backups\\todograph-auto-20261211-120000.json'
          }
        }
      }),
      onBackupCompleted: vi.fn().mockReturnValue(() => {})
    },
    cli: {
      getInfo: vi.fn().mockResolvedValue({
        channelActive: true,
        dataDir: 'C:\\mock\\data',
        configRoot: 'C:\\mock\\data',
        appVersion: '1.0.0',
        runtimeFile: 'C:\\mock\\data\\runtime.json',
        commands: ['todograph.exe status --json']
      })
    }
  };

  return { api, saveSpy, generateSpy, breakdownSpy };
}

describe('useAppStore', () => {
  it('supports board CRUD while preventing deletion of the last remaining board', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const firstId = store.getState().workspace.boards[0].id;
    store.getState().deleteBoard(firstId);
    expect(getActiveNormalBoards(store.getState().workspace)).toHaveLength(1);

    store.getState().createBoard('新项目看板');
    expect(getActiveNormalBoards(store.getState().workspace)).toHaveLength(2);
    const secondId = store.getState().workspace.activeBoardId;
    expect(secondId).not.toBe(firstId);

    store.getState().renameBoard(secondId, '重命名看板');
    expect(getActiveBoard(store.getState().workspace).name).toBe('重命名看板');

    store.getState().deleteBoard(secondId);
    expect(getActiveNormalBoards(store.getState().workspace)).toHaveLength(1);
    expect(store.getState().workspace.activeBoardId).toBe(firstId);
  });

  it('handles two-level task CRUD, completion toggling, collapse, theme, and debounced save flush', async () => {
    const { api, saveSpy } = createMockApi();
    const store = createAppStore(() => api, 5000);
    await store.getState().hydrate();

    const majorId = store.getState().addMajorTask('独立大任务');
    expect(majorId).toBeTruthy();

    // Toggle standalone major task completion
    store.getState().toggleMajorTaskCompleted(majorId!);
    expect(
      getActiveBoard(store.getState().workspace).majorTasks.find((m) => m.id === majorId)?.completed
    ).toBe(true);

    // Add subtask and toggle subtask completion
    const subId = store.getState().addSubtask(majorId!, '第一个子任务');
    expect(subId).toBeTruthy();
    store.getState().toggleSubtaskCompleted(majorId!, subId!);
    const updatedMajor = getActiveBoard(store.getState().workspace).majorTasks.find(
      (m) => m.id === majorId
    )!;
    expect(updatedMajor.subtasks[0].completed).toBe(true);

    // Collapse & theme toggle
    store.getState().toggleMajorTaskCollapsed(majorId!);
    expect(
      getActiveBoard(store.getState().workspace).majorTasks.find((m) => m.id === majorId)?.collapsed
    ).toBe(true);

    store.getState().toggleTheme();
    expect(store.getState().workspace.theme).toBe('light');

    // Debounced save has not fired yet, flushSave flushes immediately
    expect(saveSpy).not.toHaveBeenCalled();
    await store.getState().flushSave();
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it('supports AI preview selective confirmation and cancellation without mutating board on cancel', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const beforeCount = getActiveBoard(store.getState().workspace).majorTasks.length;

    await store.getState().requestAiGenerateTasks('规划一次旅行');
    expect(store.getState().aiPreview?.mode).toBe('global');

    store.getState().cancelAiPreview();
    expect(store.getState().aiPreview).toBeNull();
    expect(getActiveBoard(store.getState().workspace).majorTasks).toHaveLength(beforeCount);

    await store.getState().requestAiGenerateTasks('规划一次旅行');
    const preview = store.getState().aiPreview!;
    if (preview.mode === 'global') {
      // Deselect second subtask before confirming
      store.getState().togglePreviewSubtask(preview.items[0].id, preview.items[0].subtasks[1].id);
    }
    store.getState().confirmAiPreview();

    const afterTasks = getActiveBoard(store.getState().workspace).majorTasks;
    expect(afterTasks).toHaveLength(beforeCount + 1);
    const added = afterTasks[afterTasks.length - 1];
    expect(added.title).toBe('AI 规划任务');
    expect(added.subtasks).toHaveLength(1);
    expect(added.subtasks[0].title).toBe('步骤 1');
  });

  it('requires confirmation before deleting a major task or subtask and keeps data intact on cancel', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const initialBoard = getActiveBoard(store.getState().workspace);
    const firstMajor = initialBoard.majorTasks[0];
    const firstSub = firstMajor.subtasks[0];

    // Request subtask deletion -> cancel keeps it intact
    store.getState().requestDeleteSubtask(firstMajor.id, firstSub.id);
    expect(store.getState().pendingDelete).toMatchObject({
      kind: 'subtask',
      majorTaskId: firstMajor.id,
      subtaskId: firstSub.id
    });
    expect(getActiveBoard(store.getState().workspace).majorTasks[0].subtasks).toHaveLength(
      firstMajor.subtasks.length
    );

    store.getState().cancelPendingDelete();
    expect(store.getState().pendingDelete).toBeNull();
    expect(getActiveBoard(store.getState().workspace).majorTasks[0].subtasks).toHaveLength(
      firstMajor.subtasks.length
    );

    // Request subtask deletion -> confirm deletes only that subtask
    store.getState().requestDeleteSubtask(firstMajor.id, firstSub.id);
    store.getState().confirmPendingDelete();
    expect(store.getState().pendingDelete).toBeNull();
    expect(getActiveBoard(store.getState().workspace).majorTasks[0].subtasks).toHaveLength(
      firstMajor.subtasks.length - 1
    );

    // Request major task deletion -> cancel keeps it intact, confirm removes it
    const majorCountBefore = getActiveBoard(store.getState().workspace).majorTasks.length;
    store.getState().requestDeleteMajorTask(firstMajor.id);
    expect(store.getState().pendingDelete).toMatchObject({
      kind: 'major',
      majorTaskId: firstMajor.id,
      subtaskCount: firstMajor.subtasks.length - 1
    });
    store.getState().cancelPendingDelete();
    expect(getActiveBoard(store.getState().workspace).majorTasks).toHaveLength(majorCountBefore);

    store.getState().requestDeleteMajorTask(firstMajor.id);
    store.getState().confirmPendingDelete();
    expect(getActiveBoard(store.getState().workspace).majorTasks).toHaveLength(majorCountBefore - 1);
  });

  it('supports idea pool CRUD, promotion to major task, delete confirmation, and window pin modes', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const initialIdeaCount = store.getState().workspace.ideas.length;
    const ideaId = store.getState().addIdea('做一个桌面悬浮灵感池');
    expect(ideaId).toBeTruthy();
    expect(store.getState().workspace.ideas).toHaveLength(initialIdeaCount + 1);

    store.getState().updateIdea(ideaId!, '做一个桌面悬浮灵感池与快捷键');
    expect(store.getState().workspace.ideas[0].content).toBe('做一个桌面悬浮灵感池与快捷键');

    const beforeMajors = getActiveBoard(store.getState().workspace).majorTasks.length;
    store.getState().promoteIdeaToMajorTask(ideaId!);
    expect(getActiveBoard(store.getState().workspace).majorTasks).toHaveLength(beforeMajors + 1);

    // Delete idea requires confirmation
    store.getState().requestDeleteIdea(ideaId!);
    expect(store.getState().pendingDelete?.kind).toBe('idea');
    store.getState().cancelPendingDelete();
    expect(store.getState().workspace.ideas).toHaveLength(initialIdeaCount + 1);

    store.getState().requestDeleteIdea(ideaId!);
    store.getState().confirmPendingDelete();
    expect(store.getState().workspace.ideas).toHaveLength(initialIdeaCount);

    // Pin mode transitions: off -> normal -> mini -> off
    expect(store.getState().pinMode).toBe('off');
    await store.getState().setPinMode('normal');
    expect(store.getState().pinMode).toBe('normal');
    await store.getState().setPinMode('mini');
    expect(store.getState().pinMode).toBe('mini');
    await store.getState().setPinMode('off');
    expect(store.getState().pinMode).toBe('off');
  });

  it('supports adding a major task at custom canvas coordinates and reordering major tasks with layout sync', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const customId = store.getState().addMajorTask('右键创建的大任务', { x: 520.4, y: 240.6 });
    expect(customId).toBeTruthy();

    const afterAdd = getActiveBoard(store.getState().workspace).majorTasks;
    const added = afterAdd.find((m) => m.id === customId)!;
    expect(added.position).toEqual({ x: 520, y: 241 });

    // Move the newly added last task before the first task
    const firstId = afterAdd[0].id;
    store.getState().reorderMajorTasks(customId!, firstId, 'before');

    const reordered = getActiveBoard(store.getState().workspace).majorTasks;
    expect(reordered[0].id).toBe(customId);
    expect(reordered[1].id).toBe(firstId);
    // Canvas vertical coordinates reflect the new top-to-bottom order
    expect(reordered[0].position.y).toBeLessThan(reordered[1].position.y);

    // Move it after the second task (now index 1)
    store.getState().reorderMajorTasks(customId!, firstId, 'after');
    const reorderedAgain = getActiveBoard(store.getState().workspace).majorTasks;
    expect(reorderedAgain[0].id).toBe(firstId);
    expect(reorderedAgain[1].id).toBe(customId);
    expect(reorderedAgain[0].position.y).toBeLessThan(reorderedAgain[1].position.y);
  });

  it('supports reordering subtasks via drag-reorder and up/down move while swapping canvas vertical slots', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const firstMajor = getActiveBoard(store.getState().workspace).majorTasks[0];
    const [s1, s2, s3] = firstMajor.subtasks;
    expect(s1.position.y).toBeLessThan(s2.position.y);
    expect(s2.position.y).toBeLessThan(s3.position.y);

    // Move third subtask before first subtask
    store.getState().reorderSubtasks(firstMajor.id, s3.id, s1.id, 'before');
    const afterDrag = getActiveBoard(store.getState().workspace).majorTasks[0].subtasks;
    expect(afterDrag.map((s) => s.id)).toEqual([s3.id, s1.id, s2.id]);
    expect(afterDrag[0].position.y).toBeLessThan(afterDrag[1].position.y);
    expect(afterDrag[1].position.y).toBeLessThan(afterDrag[2].position.y);

    // Move first subtask down one slot
    store.getState().moveSubtask(firstMajor.id, s3.id, 'down');
    const afterMoveDown = getActiveBoard(store.getState().workspace).majorTasks[0].subtasks;
    expect(afterMoveDown.map((s) => s.id)).toEqual([s1.id, s3.id, s2.id]);

    // Move it back up
    store.getState().moveSubtask(firstMajor.id, s3.id, 'up');
    const afterMoveUp = getActiveBoard(store.getState().workspace).majorTasks[0].subtasks;
    expect(afterMoveUp.map((s) => s.id)).toEqual([s3.id, s1.id, s2.id]);

    // Update subtask card width (clamped to [240, 640])
    store.getState().setSubtaskCardWidth(480);
    expect(store.getState().workspace.subtaskCardWidth).toBe(480);
    store.getState().setSubtaskCardWidth(9999);
    expect(store.getState().workspace.subtaskCardWidth).toBe(640);

    // Update storage path and run immediate backup
    const saveRes = await store.getState().saveStorageConfig({
      dataDir: 'D:\\CustomTodoData',
      backup: { enabled: true, intervalMinutes: 30, backupDir: '', maxBackups: 15 }
    });
    expect(saveRes).toEqual({ ok: true, migrated: 'migrated' });
    expect(store.getState().storageConfig?.dataDir).toBe('D:\\CustomTodoData');
    expect(store.getState().storageConfig?.backup.intervalMinutes).toBe(30);

    const backedUp = await store.getState().runBackupNow();
    expect(backedUp).toBe(true);
    expect(store.getState().storageConfig?.backup.lastBackupAt).toBe('2026-12-11T12:00:00.000Z');
  });

  it('supports archiving boards (auto-creating a blank board if archiving the last active board), restoring, and deleting archived boards with confirmation', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const starterId = getActiveBoard(store.getState().workspace).id;

    // Archiving the only active board automatically creates a fresh active replacement board
    store.getState().archiveBoard(starterId);
    expect(getArchivedBoards(store.getState().workspace).map((b) => b.id)).toEqual([starterId]);
    expect(getActiveNormalBoards(store.getState().workspace)).toHaveLength(1);
    const replacementId = getActiveBoard(store.getState().workspace).id;
    expect(replacementId).not.toBe(starterId);

    // Cannot delete the sole remaining active board
    store.getState().deleteBoard(replacementId);
    expect(getActiveNormalBoards(store.getState().workspace)).toHaveLength(1);

    // Restore archived starter board and switch to it
    store.getState().unarchiveBoard(starterId, true);
    expect(getArchivedBoards(store.getState().workspace)).toHaveLength(0);
    expect(getActiveNormalBoards(store.getState().workspace)).toHaveLength(2);
    expect(getActiveBoard(store.getState().workspace).id).toBe(starterId);

    // Archive starter again while replacement exists -> switches to replacement without creating another board
    store.getState().archiveBoard(starterId);
    expect(getActiveNormalBoards(store.getState().workspace)).toHaveLength(1);
    expect(getActiveBoard(store.getState().workspace).id).toBe(replacementId);
    expect(getArchivedBoards(store.getState().workspace)).toHaveLength(1);

    // Delete archived board via confirmation modal flow
    store.getState().requestDeleteBoard(starterId);
    expect(store.getState().pendingDelete).toMatchObject({
      kind: 'board',
      boardId: starterId,
      archived: true
    });
    store.getState().cancelPendingDelete();
    expect(getArchivedBoards(store.getState().workspace)).toHaveLength(1);

    store.getState().requestDeleteBoard(starterId);
    store.getState().confirmPendingDelete();
    expect(getArchivedBoards(store.getState().workspace)).toHaveLength(0);
  });

  it('copy actions duplicate major task branches and whole boards with fresh IDs and layout', async () => {
    const { api, saveSpy } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const board = getActiveBoard(store.getState().workspace);
    const source = board.majorTasks[0];
    const beforeCount = board.majorTasks.length;

    const branchResult = store.getState().copyMajorTasksToBoard(board.id, [source.id], {
      targetBoardId: board.id
    });
    expect(branchResult.ok).toBe(true);
    if (branchResult.ok) {
      expect(branchResult.copiedCount).toBe(1);
      expect(branchResult.boardName).toBe(board.name);
    }
    const afterBranch = getActiveBoard(store.getState().workspace);
    expect(afterBranch.majorTasks).toHaveLength(beforeCount + 1);
    const copy = afterBranch.majorTasks[afterBranch.majorTasks.length - 1];
    expect(copy.id).not.toBe(source.id);
    expect(copy.subtasks.map((s) => s.title)).toEqual(source.subtasks.map((s) => s.title));
    expect(copy.subtasks.every((s) => s.completed === false)).toBe(true);
    expect(afterBranch.majorTasks[0].id).toBe(source.id);

    const newBoardResult = store.getState().copyBoard(board.id, {
      mode: 'new-board',
      newBoardName: 'Branch Copy'
    });
    expect(newBoardResult.ok).toBe(true);
    if (newBoardResult.ok) {
      expect(newBoardResult.createdBoardId).toBeTruthy();
      expect(getActiveBoard(store.getState().workspace).name).toBe('Branch Copy');
      const newBoardId = newBoardResult.targetBoardId;

      // Merge the new board back into the original board.
      const mergeResult = store.getState().copyBoard(newBoardId, {
        mode: 'merge-into',
        targetBoardId: board.id
      });
      expect(mergeResult.ok).toBe(true);
      const original = store.getState().workspace.boards.find((b) => b.id === board.id)!;
      expect(original.majorTasks.length).toBeGreaterThan(beforeCount + 1);
    }

    const invalid = store.getState().copyMajorTasksToBoard(board.id, ['missing'], {
      targetBoardId: board.id
    });
    expect(invalid).toMatchObject({ ok: false });

    await store.getState().flushSave();
    expect(saveSpy).toHaveBeenCalled();
  });

  it('supports in-store clipboard copy/paste across boards with fresh IDs', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const boardA = getActiveBoard(store.getState().workspace);
    const original = boardA.majorTasks[0];

    expect(store.getState().pasteCopiedMajorTasks()).toEqual([]);
    expect(store.getState().copySelectedMajorTasks([original.id])).toBe(1);
    expect(store.getState().copiedMajorTasks?.majorTasks[0].id).toBe(original.id);
    expect(store.getState().copiedMajorTasks?.sourceBoardId).toBe(boardA.id);

    // Editing the source after copying does not alter the captured clipboard.
    store.getState().renameMajorTask(original.id, 'Edited After Copy');

    store.getState().createBoard('Paste Board');
    const boardB = getActiveBoard(store.getState().workspace);
    expect(boardB.id).not.toBe(boardA.id);

    const pasted = store.getState().pasteCopiedMajorTasks();
    expect(pasted).toHaveLength(1);
    const pastedBoard = getActiveBoard(store.getState().workspace);
    expect(pastedBoard.id).toBe(boardB.id);
    expect(pastedBoard.majorTasks).toHaveLength(1);
    expect(pastedBoard.majorTasks[0].id).toBe(pasted[0]);
    expect(pastedBoard.majorTasks[0].title).toBe(original.title);
    expect(pastedBoard.majorTasks[0].id).not.toBe(original.id);
    expect(pastedBoard.majorTasks[0].subtasks.every((s) => s.completed === false)).toBe(true);

    // Repeated paste regenerates IDs again.
    const pastedAgain = store.getState().pasteCopiedMajorTasks();
    expect(pastedAgain[0]).not.toBe(pasted[0]);
    expect(getActiveBoard(store.getState().workspace).majorTasks).toHaveLength(2);

    // Clipboard survives board switches and pastes into the now-active board.
    store.getState().switchBoard(boardA.id);
    const beforeA = getActiveBoard(store.getState().workspace).majorTasks.length;
    const pastedToA = store.getState().pasteCopiedMajorTasks();
    expect(pastedToA).toHaveLength(1);
    expect(getActiveBoard(store.getState().workspace).majorTasks).toHaveLength(beforeA + 1);
    expect(getActiveBoard(store.getState().workspace).majorTasks.some((t) => t.id === pastedToA[0])).toBe(
      true
    );
  });

  it('opens and closes copy dialogs for major task branches and whole boards', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();
    const board = getActiveBoard(store.getState().workspace);
    const major = board.majorTasks[0];

    expect(store.getState().copyDialog).toBeNull();
    store.getState().openCopyMajorTasksDialog([major.id]);
    expect(store.getState().copyDialog).toEqual({
      mode: 'major',
      sourceBoardId: board.id,
      majorTaskIds: [major.id]
    });
    store.getState().closeCopyDialog();
    expect(store.getState().copyDialog).toBeNull();

    store.getState().openCopyMajorTasksDialog(['missing']);
    expect(store.getState().copyDialog).toBeNull();

    store.getState().openCopyBoardDialog();
    expect(store.getState().copyDialog).toEqual({
      mode: 'board',
      sourceBoardId: board.id
    });
    store.getState().openCopyBoardDialog('missing');
    expect(store.getState().copyDialog).toEqual({
      mode: 'board',
      sourceBoardId: board.id
    });
    store.getState().closeCopyDialog();
    expect(store.getState().copyDialog).toBeNull();
  });

  it('sends baseRevision on saves and advances the store revision after each commit', async () => {
    const { api, saveSpy } = createMockApi();
    saveSpy.mockReset();
    saveSpy
      .mockResolvedValueOnce({ ok: true, revision: 'rev-1' })
      .mockResolvedValue({ ok: true, revision: 'rev-2' });
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();
    expect(store.getState().revision).toBe('rev-starter');

    const id = store.getState().addMajorTask('Revisioned Task')!;
    await store.getState().flushSave();
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenLastCalledWith({
      workspace: expect.any(Object),
      baseRevision: 'rev-starter'
    });
    expect(store.getState().revision).toBe('rev-1');

    store.getState().renameMajorTask(id, 'Renamed Revisioned Task');
    await store.getState().flushSave();
    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect(saveSpy).toHaveBeenLastCalledWith({
      workspace: expect.any(Object),
      baseRevision: 'rev-1'
    });
    expect(store.getState().revision).toBe('rev-2');
  });

  it('syncs the latest workspace/ revision and drops pending local data when a stale save conflicts', async () => {
    const { api, saveSpy } = createMockApi();
    saveSpy.mockReset();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const latestWorkspace = {
      ...store.getState().workspace,
      theme: 'light' as const
    };
    saveSpy.mockResolvedValueOnce({
      ok: false,
      conflict: true,
      error: 'stale base revision',
      latestWorkspace,
      latestRevision: 'rev-latest'
    });

    const localId = store.getState().addMajorTask('Stale Local Change')!;
    expect(
      getActiveBoard(store.getState().workspace).majorTasks.some((t) => t.id === localId)
    ).toBe(true);

    await store.getState().flushSave();
    expect(store.getState().workspace.theme).toBe('light');
    expect(
      getActiveBoard(store.getState().workspace).majorTasks.some((t) => t.id === localId)
    ).toBe(false);
    expect(store.getState().revision).toBe('rev-latest');
    expect(store.getState().notice?.kind).toBe('warning');

    // Pending stale data was dropped: another flush must not re-save it.
    const callsAfterConflict = saveSpy.mock.calls.length;
    await store.getState().flushSave();
    expect(saveSpy.mock.calls.length).toBe(callsAfterConflict);

    // New edits now build on the synced revision.
    saveSpy.mockResolvedValue({ ok: true, revision: 'rev-next' });
    store.getState().addMajorTask('After Conflict');
    await store.getState().flushSave();
    expect(saveSpy).toHaveBeenLastCalledWith({
      workspace: expect.any(Object),
      baseRevision: 'rev-latest'
    });
    expect(store.getState().revision).toBe('rev-next');
  });

  it('applies external workspace updates immediately and cancels pending stale saves', async () => {
    const { api, saveSpy } = createMockApi();
    const store = createAppStore(() => api, 5000);
    await store.getState().hydrate();
    const board = getActiveBoard(store.getState().workspace);
    const firstMajorId = board.majorTasks[0].id;

    store.getState().addMajorTask('Unsaved Local Task');
    store.getState().requestDeleteMajorTask(firstMajorId);
    store.getState().requestFocusMajorTask(firstMajorId);
    expect(store.getState().pendingDelete).not.toBeNull();
    expect(store.getState().focusRequest).not.toBeNull();

    const externalWorkspace = {
      ...store.getState().workspace,
      theme: 'light' as const
    };
    store.getState().syncExternalWorkspace({
      workspace: externalWorkspace,
      revision: 'rev-external',
      source: 'cli'
    });

    expect(store.getState().workspace.theme).toBe('light');
    expect(store.getState().revision).toBe('rev-external');
    expect(store.getState().focusRequest).toBeNull();
    expect(store.getState().pendingDelete).toBeNull();
    expect(store.getState().notice?.kind).toBe('warning');

    await store.getState().flushSave();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('ignores stale in-flight save results after syncExternalWorkspace updates the revision', async () => {
    const { api, saveSpy } = createMockApi();
    saveSpy.mockReset();

    let resolveInFlight!: (value: WorkspaceSaveResult) => void;
    const inFlightPromise = new Promise<WorkspaceSaveResult>((resolve) => {
      resolveInFlight = resolve;
    });
    saveSpy.mockReturnValueOnce(inFlightPromise);

    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();
    store.getState().openCopyBoardDialog();
    expect(store.getState().copyDialog).not.toBeNull();

    // Start an in-flight save from a local edit.
    store.getState().addMajorTask('In-Flight Local Task');
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Before that save finishes, an external CLI update arrives.
    const externalWorkspace = {
      ...store.getState().workspace,
      theme: 'light' as const
    };
    store.getState().syncExternalWorkspace({
      workspace: externalWorkspace,
      revision: 'rev-external-new',
      source: 'cli'
    });
    expect(store.getState().revision).toBe('rev-external-new');
    expect(store.getState().copyDialog).toBeNull();
    expect(store.getState().notice?.kind).toBe('warning');

    // Now the stale in-flight save resolves with an older revision; it MUST NOT clobber rev-external-new.
    resolveInFlight({ ok: true, revision: 'rev-old-stale' });
    await store.getState().flushSave();
    expect(store.getState().revision).toBe('rev-external-new');
    expect(store.getState().workspace.theme).toBe('light');

    // Subsequent edits save against rev-external-new.
    saveSpy.mockResolvedValueOnce({ ok: true, revision: 'rev-after-sync' });
    store.getState().addMajorTask('Post-Sync Edit');
    await store.getState().flushSave();
    expect(saveSpy).toHaveBeenLastCalledWith({
      workspace: expect.any(Object),
      baseRevision: 'rev-external-new'
    });
    expect(store.getState().revision).toBe('rev-after-sync');
  });

  it('hydrate cancels pending local saves and adopts the loaded server workspace', async () => {
    const { api, saveSpy } = createMockApi();
    const store = createAppStore(() => api, 5000);

    // The UI should be gated on `hydrated`, but guard the store itself too: an
    // edit made against the starter workspace before hydration must not be
    // written with the newly loaded revision after hydrate replaces it.
    store.getState().addMajorTask('Pre-hydrate local edit');
    expect(
      getActiveBoard(store.getState().workspace).majorTasks.some(
        (task) => task.title === 'Pre-hydrate local edit'
      )
    ).toBe(true);

    await store.getState().hydrate();
    expect(store.getState().hydrated).toBe(true);
    expect(store.getState().revision).toBe('rev-starter');
    expect(
      getActiveBoard(store.getState().workspace).majorTasks.some(
        (task) => task.title === 'Pre-hydrate local edit'
      )
    ).toBe(false);

    await store.getState().flushSave();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('warns the user when a CLI undo/restore replaces the saved workspace', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const updatedWorkspace = {
      ...store.getState().workspace,
      theme: 'light' as const
    };
    store.getState().syncExternalWorkspace({
      workspace: updatedWorkspace,
      revision: 'rev-restored',
      source: 'cli',
      op: 'snapshot.restore'
    });
    expect(store.getState().workspace.theme).toBe('light');
    expect(store.getState().revision).toBe('rev-restored');
    expect(store.getState().notice?.kind).toBe('warning');
    expect(store.getState().notice?.message).toContain('回滚或恢复');
  });

  it('supports daily HUD toggling without switching boards, daily board navigation, major task archiving, and archive center tabs', async () => {
    const { api } = createMockApi();
    const store = createAppStore(() => api, 0);
    await store.getState().hydrate();

    const starterId = store.getState().workspace.activeBoardId;
    const daily = getDailyBoard(store.getState().workspace)!;
    const sportMajor = daily.majorTasks[0];
    const walkSub = sportMajor.subtasks[0];

    // Toggle daily subtask while staying on the normal starter board
    store.getState().toggleDailySubtaskCompleted(sportMajor.id, walkSub.id);
    expect(store.getState().workspace.activeBoardId).toBe(starterId);
    expect(
      getDailyBoard(store.getState().workspace)!.majorTasks[0].subtasks[0].completed
    ).toBe(true);

    // Switch into Daily Board
    store.getState().switchToDailyBoard();
    expect(store.getState().workspace.activeBoardId).toBe(daily.id);

    // Switch back to starter board and test strict 100%-completion major task archiving
    store.getState().switchBoard(starterId);
    const taskId = store.getState().addMajorTask('可归档大任务')!;
    expect(store.getState().archiveMajorTask(taskId)).toBe(false);
    expect(store.getState().notice?.kind).toBe('warning');

    store.getState().toggleMajorTaskCompleted(taskId);
    expect(store.getState().archiveMajorTask(taskId)).toBe(true);
    expect(getActiveBoard(store.getState().workspace).archivedMajorTasks).toHaveLength(1);

    // Open Archive Center directly on timeline tab for active board
    store.getState().openArchiveCenter('timeline', starterId);
    expect(store.getState().isArchivedBoardsOpen).toBe(true);
    expect(store.getState().archiveCenterTab).toBe('timeline');
    expect(store.getState().archiveTimelineBoardId).toBe(starterId);

    // Restore and re-archive, then delete via confirmation flow
    expect(store.getState().unarchiveMajorTask(starterId, taskId)).toBe(true);
    expect(getActiveBoard(store.getState().workspace).archivedMajorTasks).toHaveLength(0);
    expect(store.getState().archiveMajorTask(taskId)).toBe(true);

    store.getState().requestDeleteArchivedMajorTask(starterId, taskId);
    expect(store.getState().pendingDelete?.kind).toBe('archivedMajor');
    store.getState().confirmPendingDelete();
    expect(getActiveBoard(store.getState().workspace).archivedMajorTasks).toHaveLength(0);
  });
});
