import type { BoardProgress } from '../../domain/progress';
import { useAppStore } from '../../store/useAppStore';

interface MajorTaskListProps {
  progress: BoardProgress;
}

export function MajorTaskList({ progress }: MajorTaskListProps) {
  const hoveredMajorTaskId = useAppStore((s) => s.hoveredMajorTaskId);
  const setHoveredMajorTaskId = useAppStore((s) => s.setHoveredMajorTaskId);
  const requestFocusMajorTask = useAppStore((s) => s.requestFocusMajorTask);

  return (
    <section className="major-list-section" aria-label="大任务列表">
      <div className="section-label">
        <span>大任务总览</span>
        <span>{progress.majorTaskCount} 项</span>
      </div>

      {progress.majorTasks.length === 0 ? (
        <div className="major-list-empty">
          当前看板还没有任务。
          <br />
          在下方输入目标让 AI 生成，或点击手动添加大任务。
        </div>
      ) : (
        <div className="major-list-scroll">
          {progress.majorTasks.map((task) => {
            const isHighlighted = hoveredMajorTaskId === task.majorTaskId;
            return (
              <button
                key={task.majorTaskId}
                type="button"
                className={`major-list-item${isHighlighted ? ' highlighted' : ''}`}
                onMouseEnter={() => setHoveredMajorTaskId(task.majorTaskId)}
                onMouseLeave={() => setHoveredMajorTaskId(null)}
                onClick={() => requestFocusMajorTask(task.majorTaskId)}
                title={`点击定位到「${task.title}」`}
              >
                <div className="major-list-top">
                  <span className="color-dot" style={{ background: task.color }} />
                  <span className="major-list-title">{task.title}</span>
                  <span className="major-list-ratio">
                    {task.completed}/{task.total}
                  </span>
                </div>
                <div className="mini-progress-track">
                  <div
                    className="mini-progress-fill"
                    style={{
                      width: `${task.percentage}%`,
                      background: task.color
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
