import { useMemo } from 'react';
import { computeBoardProgress } from '../../domain/progress';
import { getActiveBoard, useAppStore } from '../../store/useAppStore';
import { AiQuickAddDock } from './AiQuickAddDock';
import { BoardSwitcher } from './BoardSwitcher';
import { CircularProgressRing } from './CircularProgressRing';
import { MajorTaskList } from './MajorTaskList';

export function LeftSidebar() {
  const workspace = useAppStore((s) => s.workspace);
  const activeBoard = getActiveBoard(workspace);

  const progress = useMemo(
    () => computeBoardProgress(activeBoard.majorTasks),
    [activeBoard.majorTasks]
  );

  return (
    <aside className="left-sidebar">
      <BoardSwitcher />
      <CircularProgressRing progress={progress} />
      <MajorTaskList progress={progress} />
      <AiQuickAddDock />
    </aside>
  );
}
