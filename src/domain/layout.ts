import type { MajorTask, Point } from './types';

export const LAYOUT_CONSTANTS = {
  MAJOR_X: 80,
  SUBTASK_X: 430,
  MAJOR_NODE_HEIGHT: 112,
  SUBTASK_NODE_HEIGHT: 56,
  SUBTASK_VERTICAL_GAP: 18,
  BRANCH_VERTICAL_GAP: 48,
  START_Y: 60
} as const;

const SUBTASK_STEP =
  LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT + LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP;

function getSubtaskStackHeight(count: number): number {
  if (count <= 0) return 0;
  return count * LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT + (count - 1) * LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP;
}

export function autoLayoutMajorTasks(majorTasks: MajorTask[]): MajorTask[] {
  let cursorY: number = LAYOUT_CONSTANTS.START_Y;

  return majorTasks.map((task) => {
    const visibleSubtasks = task.collapsed ? [] : task.subtasks;
    const stackHeight = getSubtaskStackHeight(visibleSubtasks.length);
    const branchHeight = Math.max(LAYOUT_CONSTANTS.MAJOR_NODE_HEIGHT, stackHeight);

    const majorY = Math.round(cursorY + (branchHeight - LAYOUT_CONSTANTS.MAJOR_NODE_HEIGHT) / 2);
    const subtaskStartY =
      visibleSubtasks.length > 0
        ? Math.round(cursorY + (branchHeight - stackHeight) / 2)
        : majorY;

    const laidOutSubtasks = task.subtasks.map((subtask, index) => ({
      ...subtask,
      position: {
        x: LAYOUT_CONSTANTS.SUBTASK_X,
        y: subtaskStartY + index * SUBTASK_STEP
      }
    }));

    cursorY += branchHeight + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP;

    return {
      ...task,
      position: {
        x: LAYOUT_CONSTANTS.MAJOR_X,
        y: majorY
      },
      subtasks: laidOutSubtasks
    };
  });
}

export function getGraphBottomY(majorTasks: MajorTask[]): number | null {
  if (majorTasks.length === 0) return null;

  let maxBottom = -Infinity;
  for (const task of majorTasks) {
    maxBottom = Math.max(maxBottom, task.position.y + LAYOUT_CONSTANTS.MAJOR_NODE_HEIGHT);
    if (!task.collapsed) {
      for (const subtask of task.subtasks) {
        maxBottom = Math.max(maxBottom, subtask.position.y + LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT);
      }
    }
  }
  return maxBottom === -Infinity ? null : maxBottom;
}

export function computeNewMajorTaskPosition(existingMajorTasks: MajorTask[]): Point {
  const bottom = getGraphBottomY(existingMajorTasks);
  return {
    x: LAYOUT_CONSTANTS.MAJOR_X,
    y: bottom === null ? LAYOUT_CONSTANTS.START_Y : Math.round(bottom + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP)
  };
}

export function computeNewSubtaskPosition(majorTask: MajorTask): Point {
  const defaultX = majorTask.position.x + (LAYOUT_CONSTANTS.SUBTASK_X - LAYOUT_CONSTANTS.MAJOR_X);
  if (majorTask.subtasks.length === 0) {
    return {
      x: defaultX,
      y: Math.round(
        majorTask.position.y +
          (LAYOUT_CONSTANTS.MAJOR_NODE_HEIGHT - LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT) / 2
      )
    };
  }

  let maxY = -Infinity;
  let lastX = defaultX;
  for (const sub of majorTask.subtasks) {
    if (sub.position.y >= maxY) {
      maxY = sub.position.y;
      lastX = sub.position.x;
    }
  }

  return {
    x: lastX,
    y: Math.round(maxY + SUBTASK_STEP)
  };
}

export function layoutInsertedMajorTasks(
  existingMajorTasks: MajorTask[],
  incomingMajorTasks: MajorTask[]
): MajorTask[] {
  const bottom = getGraphBottomY(existingMajorTasks);
  let cursorY =
    bottom === null
      ? LAYOUT_CONSTANTS.START_Y
      : Math.round(bottom + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP);

  return incomingMajorTasks.map((task) => {
    const stackHeight = getSubtaskStackHeight(task.subtasks.length);
    const branchHeight = Math.max(LAYOUT_CONSTANTS.MAJOR_NODE_HEIGHT, stackHeight);
    const majorY = Math.round(cursorY + (branchHeight - LAYOUT_CONSTANTS.MAJOR_NODE_HEIGHT) / 2);
    const subtaskStartY =
      task.subtasks.length > 0
        ? Math.round(cursorY + (branchHeight - stackHeight) / 2)
        : majorY;

    const subtasks = task.subtasks.map((sub, idx) => ({
      ...sub,
      position: {
        x: LAYOUT_CONSTANTS.SUBTASK_X,
        y: subtaskStartY + idx * SUBTASK_STEP
      }
    }));

    cursorY += branchHeight + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP;

    return {
      ...task,
      position: {
        x: LAYOUT_CONSTANTS.MAJOR_X,
        y: majorY
      },
      subtasks
    };
  });
}
