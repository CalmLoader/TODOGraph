import {
  clampSubtaskCardWidth,
  DEFAULT_SUBTASK_CARD_WIDTH,
  type MajorTask,
  type Point
} from './types';

export const LAYOUT_CONSTANTS = {
  MAJOR_X: 80,
  MAJOR_NODE_WIDTH: 280,
  SUBTASK_X: 440,
  MAJOR_BASE_HEIGHT: 94,
  SUBTASK_BASE_HEIGHT: 30,
  LINE_HEIGHT: 20,
  MAJOR_NODE_HEIGHT: 116,
  SUBTASK_NODE_HEIGHT: 56,
  SUBTASK_VERTICAL_GAP: 18,
  BRANCH_VERTICAL_GAP: 52,
  START_Y: 60
} as const;

export interface LayoutOptions {
  subtaskCardWidth?: number;
  measuredHeights?: Record<string, number>;
}

function estimateVisualUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += ch.charCodeAt(0) > 255 ? 1 : 0.56;
  }
  return units;
}

function estimateWrappedLines(text: string, charsPerLine: number): number {
  const safeChars = Math.max(6, charsPerLine);
  const paragraphs = text.split(/\r?\n/);
  let lines = 0;
  for (const paragraph of paragraphs) {
    const units = estimateVisualUnits(paragraph.trim());
    lines += Math.max(1, Math.ceil(units / safeChars));
  }
  return Math.max(1, lines);
}

export function estimateMajorTaskHeight(title: string): number {
  // Major node width is 280px; title column is ~185px (~12.5 CJK chars at 14px font)
  const lines = estimateWrappedLines(title, 12.5);
  return Math.max(
    LAYOUT_CONSTANTS.MAJOR_NODE_HEIGHT,
    LAYOUT_CONSTANTS.MAJOR_BASE_HEIGHT + lines * 21
  );
}

export function estimateSubtaskHeight(
  title: string,
  subtaskCardWidth: number = DEFAULT_SUBTASK_CARD_WIDTH
): number {
  const clampedWidth = clampSubtaskCardWidth(subtaskCardWidth);
  // Card horizontal padding (22px) + checkbox & gap (28px) + safety margin (24px)
  const textWidth = Math.max(120, clampedWidth - 74);
  const charsPerLine = textWidth / 13.4;
  const lines = estimateWrappedLines(title, charsPerLine);
  return Math.max(
    LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT,
    LAYOUT_CONSTANTS.SUBTASK_BASE_HEIGHT + lines * LAYOUT_CONSTANTS.LINE_HEIGHT
  );
}

function resolveMajorHeight(task: MajorTask, options?: LayoutOptions): number {
  const estimated = estimateMajorTaskHeight(task.title);
  const measured = options?.measuredHeights?.[task.id];
  if (typeof measured === 'number' && Number.isFinite(measured) && measured > 0) {
    return Math.ceil(Math.max(measured, estimated));
  }
  return estimated;
}

function resolveSubtaskHeight(
  subtaskId: string,
  title: string,
  options?: LayoutOptions
): number {
  const estimated = estimateSubtaskHeight(title, options?.subtaskCardWidth);
  const measured = options?.measuredHeights?.[subtaskId];
  if (typeof measured === 'number' && Number.isFinite(measured) && measured > 0) {
    return Math.ceil(Math.max(measured, estimated));
  }
  return estimated;
}

function computeSubtaskStackMetrics(
  subtasks: MajorTask['subtasks'],
  options?: LayoutOptions
): { heights: number[]; totalHeight: number } {
  if (subtasks.length === 0) return { heights: [], totalHeight: 0 };
  const heights = subtasks.map((st) => resolveSubtaskHeight(st.id, st.title, options));
  const totalHeight =
    heights.reduce((sum, h) => sum + h, 0) +
    (heights.length - 1) * LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP;
  return { heights, totalHeight };
}

export function autoLayoutMajorTasks(
  majorTasks: MajorTask[],
  options?: LayoutOptions
): MajorTask[] {
  let cursorY: number = LAYOUT_CONSTANTS.START_Y;

  return majorTasks.map((task) => {
    const majorHeight = resolveMajorHeight(task, options);
    const visibleSubtasks = task.collapsed ? [] : task.subtasks;
    const visibleMetrics = computeSubtaskStackMetrics(visibleSubtasks, options);
    const allMetrics = computeSubtaskStackMetrics(task.subtasks, options);

    const branchHeight = Math.max(majorHeight, visibleMetrics.totalHeight);
    const majorY = Math.round(cursorY + (branchHeight - majorHeight) / 2);

    let subCursorY =
      visibleSubtasks.length > 0
        ? Math.round(cursorY + (branchHeight - visibleMetrics.totalHeight) / 2)
        : majorY;

    const laidOutSubtasks = task.subtasks.map((subtask, index) => {
      const y = subCursorY;
      const h = allMetrics.heights[index] ?? LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT;
      subCursorY += h + LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP;
      return {
        ...subtask,
        position: {
          x: LAYOUT_CONSTANTS.SUBTASK_X,
          y
        }
      };
    });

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

export function getGraphBottomY(
  majorTasks: MajorTask[],
  options?: LayoutOptions
): number | null {
  if (majorTasks.length === 0) return null;

  let maxBottom = -Infinity;
  for (const task of majorTasks) {
    const majorHeight = resolveMajorHeight(task, options);
    maxBottom = Math.max(maxBottom, task.position.y + majorHeight);
    if (!task.collapsed) {
      for (const subtask of task.subtasks) {
        const subHeight = resolveSubtaskHeight(subtask.id, subtask.title, options);
        maxBottom = Math.max(maxBottom, subtask.position.y + subHeight);
      }
    }
  }
  return maxBottom === -Infinity ? null : maxBottom;
}

export function computeNewMajorTaskPosition(
  existingMajorTasks: MajorTask[],
  options?: LayoutOptions
): Point {
  const bottom = getGraphBottomY(existingMajorTasks, options);
  return {
    x: LAYOUT_CONSTANTS.MAJOR_X,
    y:
      bottom === null
        ? LAYOUT_CONSTANTS.START_Y
        : Math.round(bottom + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP)
  };
}

export function computeNewSubtaskPosition(
  majorTask: MajorTask,
  options?: LayoutOptions
): Point {
  const defaultX = majorTask.position.x + (LAYOUT_CONSTANTS.SUBTASK_X - LAYOUT_CONSTANTS.MAJOR_X);
  if (majorTask.subtasks.length === 0) {
    const majorHeight = resolveMajorHeight(majorTask, options);
    return {
      x: defaultX,
      y: Math.round(
        majorTask.position.y + (majorHeight - LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT) / 2
      )
    };
  }

  let maxBottom = -Infinity;
  let lastX = defaultX;
  for (const sub of majorTask.subtasks) {
    const subHeight = resolveSubtaskHeight(sub.id, sub.title, options);
    const subBottom = sub.position.y + subHeight;
    if (subBottom >= maxBottom) {
      maxBottom = subBottom;
      lastX = sub.position.x;
    }
  }

  return {
    x: lastX,
    y: Math.round(maxBottom + LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP)
  };
}

export function layoutInsertedMajorTasks(
  existingMajorTasks: MajorTask[],
  incomingMajorTasks: MajorTask[],
  options?: LayoutOptions
): MajorTask[] {
  const bottom = getGraphBottomY(existingMajorTasks, options);
  let cursorY =
    bottom === null
      ? LAYOUT_CONSTANTS.START_Y
      : Math.round(bottom + LAYOUT_CONSTANTS.BRANCH_VERTICAL_GAP);

  return incomingMajorTasks.map((task) => {
    const majorHeight = resolveMajorHeight(task, options);
    const metrics = computeSubtaskStackMetrics(task.subtasks, options);
    const branchHeight = Math.max(majorHeight, metrics.totalHeight);
    const majorY = Math.round(cursorY + (branchHeight - majorHeight) / 2);

    let subCursorY =
      task.subtasks.length > 0
        ? Math.round(cursorY + (branchHeight - metrics.totalHeight) / 2)
        : majorY;

    const subtasks = task.subtasks.map((sub, idx) => {
      const y = subCursorY;
      subCursorY +=
        (metrics.heights[idx] ?? LAYOUT_CONSTANTS.SUBTASK_NODE_HEIGHT) +
        LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP;
      return {
        ...sub,
        position: {
          x: LAYOUT_CONSTANTS.SUBTASK_X,
          y
        }
      };
    });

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

export function restackBranchSubtasks(
  subtasks: MajorTask['subtasks'],
  options?: LayoutOptions
): MajorTask['subtasks'] {
  if (subtasks.length <= 1) return subtasks;
  const startY = Math.min(...subtasks.map((s) => s.position.y));
  const targetX = subtasks[0].position.x;

  let cursorY = Math.round(startY);
  return subtasks.map((st) => {
    const y = cursorY;
    const h = resolveSubtaskHeight(st.id, st.title, options);
    cursorY += h + LAYOUT_CONSTANTS.SUBTASK_VERTICAL_GAP;
    return {
      ...st,
      position: { x: targetX, y }
    };
  });
}
