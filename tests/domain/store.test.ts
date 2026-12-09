import { describe, expect, it, vi } from 'vitest';
import type { TodographApi } from '../../src/domain/types';
import { createStarterWorkspace } from '../../src/domain/validation';
import { createAppStore, getActiveBoard } from '../../src/store/useAppStore';

function createMockApi(): {
  api: TodographApi;
  saveSpy: ReturnType<typeof vi.fn>;
  generateSpy: ReturnType<typeof vi.fn>;
  breakdownSpy: ReturnType<typeof vi.fn>;
} {
  const starter = createStarterWorkspace('2026-01-01T00:00:00.000Z');
  const saveSpy = vi.fn().mockResolvedValue({ ok: true });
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
      load: vi.fn().mockResolvedValue({ workspace: starter }),
      save: saveSpy,
      exportBackup: vi.fn().mockResolvedValue({ canceled: false, ok: true, filePath: 'out.json' }),
      importBackup: vi.fn().mockResolvedValue({ canceled: true })
    },
    ai: {
      getSettings: vi
        .fn()
        .mockResolvedValue({ baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' }),
      saveSettings: vi.fn().mockResolvedValue({ ok: true }),
      generateTasks: generateSpy,
      breakdownMajorTask: breakdownSpy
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
    expect(store.getState().workspace.boards).toHaveLength(1);

    store.getState().createBoard('新项目看板');
    expect(store.getState().workspace.boards).toHaveLength(2);
    const secondId = store.getState().workspace.activeBoardId;
    expect(secondId).not.toBe(firstId);

    store.getState().renameBoard(secondId, '重命名看板');
    expect(getActiveBoard(store.getState().workspace).name).toBe('重命名看板');

    store.getState().deleteBoard(secondId);
    expect(store.getState().workspace.boards).toHaveLength(1);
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
});
