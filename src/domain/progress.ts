import type { MajorTask } from './types';

export interface MajorTaskProgress {
  majorTaskId: string;
  title: string;
  color: string;
  completed: number;
  total: number;
  percentage: number;
  isStandalone: boolean;
  isCompleted: boolean;
}

export interface RingSegment {
  majorTaskId: string;
  title: string;
  color: string;
  startFraction: number;
  endFraction: number;
  completedEndFraction: number;
  completed: number;
  total: number;
  percentage: number;
}

export interface BoardProgress {
  completed: number;
  total: number;
  remaining: number;
  percentage: number;
  majorTaskCount: number;
  completedMajorTaskCount: number;
  majorTasks: MajorTaskProgress[];
  segments: RingSegment[];
}

export function computeMajorTaskProgress(task: MajorTask): MajorTaskProgress {
  if (task.subtasks.length === 0) {
    const completed = task.completed ? 1 : 0;
    return {
      majorTaskId: task.id,
      title: task.title,
      color: task.color,
      completed,
      total: 1,
      percentage: task.completed ? 100 : 0,
      isStandalone: true,
      isCompleted: task.completed
    };
  }

  const total = task.subtasks.length;
  const completed = task.subtasks.reduce(
    (count, subtask) => count + (subtask.completed ? 1 : 0),
    0
  );
  const percentage = Math.round((completed / total) * 100);

  return {
    majorTaskId: task.id,
    title: task.title,
    color: task.color,
    completed,
    total,
    percentage,
    isStandalone: false,
    isCompleted: completed === total
  };
}

export function computeBoardProgress(majorTasks: MajorTask[]): BoardProgress {
  const majorTaskProgress = majorTasks.map(computeMajorTaskProgress);
  const total = majorTaskProgress.reduce((sum, item) => sum + item.total, 0);
  const completed = majorTaskProgress.reduce((sum, item) => sum + item.completed, 0);
  const completedMajorTaskCount = majorTaskProgress.reduce(
    (count, item) => count + (item.isCompleted ? 1 : 0),
    0
  );
  const remaining = Math.max(0, total - completed);
  const percentage = total === 0 ? 0 : Math.round((completed / total) * 100);

  const segments: RingSegment[] = [];
  if (total > 0) {
    let cursor = 0;
    for (const item of majorTaskProgress) {
      const share = item.total / total;
      const startFraction = cursor;
      const endFraction = Math.min(1, cursor + share);
      const completedShare = item.completed / total;
      const completedEndFraction = Math.min(endFraction, startFraction + completedShare);

      segments.push({
        majorTaskId: item.majorTaskId,
        title: item.title,
        color: item.color,
        startFraction,
        endFraction,
        completedEndFraction,
        completed: item.completed,
        total: item.total,
        percentage: item.percentage
      });

      cursor = endFraction;
    }
  }

  return {
    completed,
    total,
    remaining,
    percentage,
    majorTaskCount: majorTasks.length,
    completedMajorTaskCount,
    majorTasks: majorTaskProgress,
    segments
  };
}
