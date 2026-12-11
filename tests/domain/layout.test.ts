import { describe, expect, it } from 'vitest';
import {
  autoLayoutMajorTasks,
  computeNewMajorTaskPosition,
  computeNewSubtaskPosition,
  LAYOUT_CONSTANTS,
  layoutInsertedMajorTasks
} from '../../src/domain/layout';
import type { MajorTask } from '../../src/domain/types';

function makeMajor(
  id: string,
  subtaskCount: number,
  overrides: Partial<MajorTask> = {}
): MajorTask {
  return {
    id,
    title: `Major ${id}`,
    color: '#38BDF8',
    completed: false,
    collapsed: false,
    position: { x: 0, y: 0 },
    subtasks: Array.from({ length: subtaskCount }, (_, i) => ({
      id: `${id}-s${i + 1}`,
      title: `Sub ${i + 1}`,
      completed: false,
      position: { x: 0, y: 0 }
    })),
    ...overrides
  };
}

describe('two-level deterministic layout', () => {
  it('lays out expanded major tasks and subtasks left-to-right without vertical overlap', () => {
    const input = [makeMajor('m1', 3), makeMajor('m2', 2)];
    const laidOut = autoLayoutMajorTasks(input);

    expect(laidOut[0].position.x).toBe(LAYOUT_CONSTANTS.MAJOR_X);
    expect(laidOut[0].subtasks.every((s) => s.position.x === LAYOUT_CONSTANTS.SUBTASK_X)).toBe(true);

    // Subtasks strictly descending with no overlap
    for (let i = 1; i < laidOut[0].subtasks.length; i++) {
      expect(laidOut[0].subtasks[i].position.y).toBeGreaterThanOrEqual(
        laidOut[0].subtasks[i - 1].position.y + LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT
      );
    }

    // Second branch begins cleanly below first branch's lowest subtask
    const m1Bottom =
      laidOut[0].subtasks[laidOut[0].subtasks.length - 1].position.y +
      LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT;
    expect(laidOut[1].subtasks[0].position.y).toBeGreaterThanOrEqual(
      m1Bottom + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP
    );
  });

  it('compacts vertical spacing when a major task branch is collapsed', () => {
    const collapsed = autoLayoutMajorTasks([
      makeMajor('m1', 5, { collapsed: true }),
      makeMajor('m2', 1)
    ]);
    const expanded = autoLayoutMajorTasks([
      makeMajor('m1', 5, { collapsed: false }),
      makeMajor('m2', 1)
    ]);

    expect(collapsed[1].position.y).toBeLessThan(expanded[1].position.y);
    expect(collapsed[1].position.y).toBe(
      LAYOUT_CONSTANTS.START_Y +
        LAYOUT_CONSTANTS.MAJOR_NODE_HEIGHT +
        LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP
    );
  });

  it('places newly created major tasks and subtasks below existing visible nodes', () => {
    const existing = autoLayoutMajorTasks([makeMajor('m1', 2)]);
    const nextMajorPos = computeNewMajorTaskPosition(existing);
    const m1LastSubBottom =
      existing[0].subtasks[1].position.y + LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT;
    expect(nextMajorPos.x).toBe(LAYOUT_CONSTANTS.MAJOR_X);
    expect(nextMajorPos.y).toBeGreaterThanOrEqual(
      m1LastSubBottom + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP
    );

    const nextSubPos = computeNewSubtaskPosition(existing[0]);
    expect(nextSubPos.x).toBe(LAYOUT_CONSTANTS.SUBTASK_X);
    expect(nextSubPos.y).toBeGreaterThanOrEqual(m1LastSubBottom);
  });

  it('positions batch-inserted AI major tasks cleanly below existing content', () => {
    const existing = autoLayoutMajorTasks([makeMajor('m1', 2)]);
    const inserted = layoutInsertedMajorTasks(existing, [makeMajor('ai1', 2), makeMajor('ai2', 1)]);

    const existingBottom =
      existing[0].subtasks[1].position.y + LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT;
    expect(inserted[0].subtasks[0].position.y).toBeGreaterThanOrEqual(
      existingBottom + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP
    );
    expect(inserted[1].position.y).toBeGreaterThan(
      inserted[0].subtasks[1].position.y + LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT
    );
  });

  it('prevents vertical overlap for tall multi-line subtasks and respects measured DOM heights', () => {
    const longText =
      '这是一段非常长非常长的子任务描述，用于测试自动整理布局时动态计算多行卡片高度，避免任何两个卡片发生重叠';
    const task = makeMajor('tall', 3);
    task.subtasks[0].title = longText;
    task.subtasks[1].title = longText;

    const laidOut = autoLayoutMajorTasks([task, makeMajor('next', 1)], {
      subtaskCardWidth: 280,
      measuredHeights: {
        [task.subtasks[0].id]: 132,
        [task.subtasks[1].id]: 128
      }
    });

    // Subtask 1 must start cleanly below subtask 0's measured 132px height + gap
    expect(laidOut[0].subtasks[1].position.y).toBeGreaterThanOrEqual(
      laidOut[0].subtasks[0].position.y + 132 + LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP
    );
    expect(laidOut[0].subtasks[2].position.y).toBeGreaterThanOrEqual(
      laidOut[0].subtasks[1].position.y + 128 + LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP
    );

    // Next major task branch must sit cleanly below the entire tall branch
    const tallBottom = laidOut[0].subtasks[2].position.y + LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT;
    expect(laidOut[1].position.y).toBeGreaterThanOrEqual(
      tallBottom + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP
    );
  });
});
