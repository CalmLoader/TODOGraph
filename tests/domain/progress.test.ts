import { describe, expect, it } from 'vitest';
import { computeBoardProgress, computeMajorTaskProgress } from '../../src/domain/progress';
import type { MajorTask } from '../../src/domain/types';

function makeMajorTask(overrides: Partial<MajorTask> = {}): MajorTask {
  return {
    id: 'm1',
    title: 'Major Task',
    color: '#38BDF8',
    completed: false,
    collapsed: false,
    position: { x: 0, y: 0 },
    subtasks: [],
    ...overrides
  };
}

describe('progress calculation', () => {
  it('returns 0% and 0/0 for an empty board', () => {
    const result = computeBoardProgress([]);
    expect(result).toEqual({
      completed: 0,
      total: 0,
      remaining: 0,
      percentage: 0,
      majorTaskCount: 0,
      completedMajorTaskCount: 0,
      majorTasks: [],
      segments: []
    });
  });

  it('computes executable-item progress across mixed subtasks and standalone major tasks', () => {
    const taskA = makeMajorTask({
      id: 'a',
      title: 'Task A',
      color: '#38BDF8',
      subtasks: [
        { id: 'a1', title: 'S1', completed: true, position: { x: 0, y: 0 } },
        { id: 'a2', title: 'S2', completed: true, position: { x: 0, y: 0 } },
        { id: 'a3', title: 'S3', completed: false, position: { x: 0, y: 0 } }
      ]
    });
    const taskB = makeMajorTask({
      id: 'b',
      title: 'Task B',
      color: '#A78BFA',
      completed: true,
      subtasks: []
    });

    const board = computeBoardProgress([taskA, taskB]);
    expect(board.completed).toBe(3);
    expect(board.total).toBe(4);
    expect(board.remaining).toBe(1);
    expect(board.percentage).toBe(75);
    expect(board.majorTaskCount).toBe(2);
    expect(board.completedMajorTaskCount).toBe(1);

    expect(board.segments).toHaveLength(2);
    expect(board.segments[0].startFraction).toBeCloseTo(0);
    expect(board.segments[0].endFraction).toBeCloseTo(0.75);
    expect(board.segments[0].completedEndFraction).toBeCloseTo(0.5);

    expect(board.segments[1].startFraction).toBeCloseTo(0.75);
    expect(board.segments[1].endFraction).toBeCloseTo(1);
    expect(board.segments[1].completedEndFraction).toBeCloseTo(1);
  });

  it('transitions a previously completed standalone major task to derived progress when first subtask is added', () => {
    const standaloneDone = makeMajorTask({
      id: 'm1',
      completed: true,
      subtasks: []
    });
    expect(computeMajorTaskProgress(standaloneDone)).toMatchObject({
      completed: 1,
      total: 1,
      percentage: 100,
      isStandalone: true,
      isCompleted: true
    });

    const withFirstSubtask = makeMajorTask({
      id: 'm1',
      completed: true, // stale standalone flag should be ignored once subtasks exist
      subtasks: [
        { id: 's1', title: 'First Subtask', completed: false, position: { x: 0, y: 0 } }
      ]
    });
    expect(computeMajorTaskProgress(withFirstSubtask)).toMatchObject({
      completed: 0,
      total: 1,
      percentage: 0,
      isStandalone: false,
      isCompleted: false
    });
  });
});
