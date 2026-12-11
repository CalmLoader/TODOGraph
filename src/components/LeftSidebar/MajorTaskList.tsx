import { useState, type DragEvent } from 'react';
import { Check, ChevronDown, ChevronRight, GripVertical } from 'lucide-react';
import type { BoardProgress } from '../../domain/progress';
import { getActiveBoard, useAppStore } from '../../store/useAppStore';

interface MajorTaskListProps {
  progress: BoardProgress;
}

export function MajorTaskList({ progress }: MajorTaskListProps) {
  const workspace = useAppStore((s) => s.workspace);
  const hoveredMajorTaskId = useAppStore((s) => s.hoveredMajorTaskId);
  const setHoveredMajorTaskId = useAppStore((s) => s.setHoveredMajorTaskId);
  const requestFocusMajorTask = useAppStore((s) => s.requestFocusMajorTask);
  const reorderMajorTasks = useAppStore((s) => s.reorderMajorTasks);
  const reorderSubtasks = useAppStore((s) => s.reorderSubtasks);
  const toggleSubtaskCompleted = useAppStore((s) => s.toggleSubtaskCompleted);

  const activeBoard = getActiveBoard(workspace);

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [draggedMajorId, setDraggedMajorId] = useState<string | null>(null);
  const [majorDropTarget, setMajorDropTarget] = useState<{
    id: string;
    placement: 'before' | 'after';
  } | null>(null);

  const [draggedSub, setDraggedSub] = useState<{
    majorTaskId: string;
    subtaskId: string;
  } | null>(null);
  const [subDropTarget, setSubDropTarget] = useState<{
    majorTaskId: string;
    subtaskId: string;
    placement: 'before' | 'after';
  } | null>(null);

  const toggleExpand = (majorTaskId: string) => {
    setExpandedIds((prev) => ({ ...prev, [majorTaskId]: !prev[majorTaskId] }));
  };

  const handleMajorDragStart = (event: DragEvent<HTMLDivElement>, id: string) => {
    setDraggedMajorId(id);
    setDraggedSub(null);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `major:${id}`);
  };

  const handleMajorDragOver = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    if (draggedSub) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const raw = draggedMajorId
      ? `major:${draggedMajorId}`
      : event.dataTransfer.getData('text/plain');
    if (!raw.startsWith('major:')) return;
    const activeSource = raw.slice('major:'.length);
    if (!activeSource || activeSource === targetId) {
      if (majorDropTarget) setMajorDropTarget(null);
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const placement: 'before' | 'after' =
      event.clientY - rect.top < rect.height / 2 ? 'before' : 'after';

    if (
      !majorDropTarget ||
      majorDropTarget.id !== targetId ||
      majorDropTarget.placement !== placement
    ) {
      setMajorDropTarget({ id: targetId, placement });
    }
  };

  const handleMajorDrop = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    if (draggedSub) return;
    event.preventDefault();
    const raw = draggedMajorId
      ? `major:${draggedMajorId}`
      : event.dataTransfer.getData('text/plain');
    if (raw.startsWith('major:')) {
      const sourceId = raw.slice('major:'.length);
      const placement =
        majorDropTarget?.id === targetId
          ? majorDropTarget.placement
          : (() => {
              const rect = event.currentTarget.getBoundingClientRect();
              return event.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
            })();

      if (sourceId && sourceId !== targetId) {
        reorderMajorTasks(sourceId, targetId, placement);
      }
    }
    setDraggedMajorId(null);
    setMajorDropTarget(null);
  };

  const handleMajorDragEnd = () => {
    setDraggedMajorId(null);
    setMajorDropTarget(null);
  };

  const handleSubDragStart = (
    event: DragEvent<HTMLDivElement>,
    majorTaskId: string,
    subtaskId: string
  ) => {
    event.stopPropagation();
    setDraggedSub({ majorTaskId, subtaskId });
    setDraggedMajorId(null);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `sub:${majorTaskId}:${subtaskId}`);
  };

  const handleSubDragOver = (
    event: DragEvent<HTMLDivElement>,
    majorTaskId: string,
    targetSubtaskId: string
  ) => {
    event.stopPropagation();
    const raw = draggedSub
      ? `sub:${draggedSub.majorTaskId}:${draggedSub.subtaskId}`
      : event.dataTransfer.getData('text/plain');
    if (!raw.startsWith(`sub:${majorTaskId}:`)) return;

    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const sourceSubId = raw.slice(`sub:${majorTaskId}:`.length);
    if (!sourceSubId || sourceSubId === targetSubtaskId) {
      if (subDropTarget) setSubDropTarget(null);
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const placement: 'before' | 'after' =
      event.clientY - rect.top < rect.height / 2 ? 'before' : 'after';

    if (
      !subDropTarget ||
      subDropTarget.subtaskId !== targetSubtaskId ||
      subDropTarget.placement !== placement
    ) {
      setSubDropTarget({ majorTaskId, subtaskId: targetSubtaskId, placement });
    }
  };

  const handleSubDrop = (
    event: DragEvent<HTMLDivElement>,
    majorTaskId: string,
    targetSubtaskId: string
  ) => {
    event.stopPropagation();
    event.preventDefault();
    const raw = draggedSub
      ? `sub:${draggedSub.majorTaskId}:${draggedSub.subtaskId}`
      : event.dataTransfer.getData('text/plain');

    if (raw.startsWith(`sub:${majorTaskId}:`)) {
      const sourceSubId = raw.slice(`sub:${majorTaskId}:`.length);
      const placement =
        subDropTarget?.subtaskId === targetSubtaskId
          ? subDropTarget.placement
          : (() => {
              const rect = event.currentTarget.getBoundingClientRect();
              return event.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
            })();

      if (sourceSubId && sourceSubId !== targetSubtaskId) {
        reorderSubtasks(majorTaskId, sourceSubId, targetSubtaskId, placement);
      }
    }

    setDraggedSub(null);
    setSubDropTarget(null);
  };

  const handleSubDragEnd = (event: DragEvent<HTMLDivElement>) => {
    event.stopPropagation();
    setDraggedSub(null);
    setSubDropTarget(null);
  };

  return (
    <section className="major-list-section" aria-label="大任务列表">
      <div className="section-label">
        <span>大任务总览（可拖拽排序）</span>
        <span>
          已完成 {progress.completedMajorTaskCount}/{progress.majorTaskCount}
        </span>
      </div>

      {progress.majorTasks.length === 0 ? (
        <div className="major-list-empty">
          当前看板还没有任务。
          <br />
          在下方输入目标让 AI 生成，或在右侧画布右键新建大任务。
        </div>
      ) : (
        <div className="major-list-scroll">
          {progress.majorTasks.map((task) => {
            const majorModel = activeBoard.majorTasks.find((m) => m.id === task.majorTaskId);
            const subtasks = majorModel?.subtasks ?? [];
            const isExpanded = Boolean(expandedIds[task.majorTaskId]);

            const isHighlighted = hoveredMajorTaskId === task.majorTaskId;
            const isDragging = draggedMajorId === task.majorTaskId;
            const isDropBefore =
              majorDropTarget?.id === task.majorTaskId && majorDropTarget.placement === 'before';
            const isDropAfter =
              majorDropTarget?.id === task.majorTaskId && majorDropTarget.placement === 'after';

            return (
              <div
                key={task.majorTaskId}
                className={`major-list-group${isDragging ? ' dragging' : ''}${isDropBefore ? ' drop-before' : ''}${isDropAfter ? ' drop-after' : ''}`}
                onDragOver={(e) => handleMajorDragOver(e, task.majorTaskId)}
                onDrop={(e) => handleMajorDrop(e, task.majorTaskId)}
              >
                <div
                  role="button"
                  tabIndex={0}
                  draggable
                  data-major-id={task.majorTaskId}
                  className={`major-list-item${isHighlighted ? ' highlighted' : ''}`}
                  onDragStart={(e) => handleMajorDragStart(e, task.majorTaskId)}
                  onDragEnd={handleMajorDragEnd}
                  onMouseEnter={() => setHoveredMajorTaskId(task.majorTaskId)}
                  onMouseLeave={() => setHoveredMajorTaskId(null)}
                  onClick={() => requestFocusMajorTask(task.majorTaskId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      requestFocusMajorTask(task.majorTaskId);
                    }
                  }}
                  title={`点击定位到「${task.title}」，上下拖拽可调整顺序`}
                >
                  <div className="major-list-top">
                    <span className="drag-handle" aria-hidden="true">
                      <GripVertical size={13} />
                    </span>
                    <span className="color-dot" style={{ background: task.color }} />
                    <span className="major-list-title">{task.title}</span>
                    <span className="major-list-ratio">
                      {task.completed}/{task.total}
                    </span>
                    {subtasks.length > 0 && (
                      <button
                        type="button"
                        className="sidebar-expand-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleExpand(task.majorTaskId);
                        }}
                        title={isExpanded ? '收起小任务排序列表' : '展开小任务（支持拖拽排序）'}
                        aria-label={isExpanded ? '收起子任务列表' : '展开子任务列表'}
                      >
                        {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                    )}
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
                </div>

                {isExpanded && subtasks.length > 0 && (
                  <div className="sidebar-subtask-list">
                    {subtasks.map((sub) => {
                      const isSubDragging =
                        draggedSub?.majorTaskId === task.majorTaskId &&
                        draggedSub.subtaskId === sub.id;
                      const isSubBefore =
                        subDropTarget?.majorTaskId === task.majorTaskId &&
                        subDropTarget.subtaskId === sub.id &&
                        subDropTarget.placement === 'before';
                      const isSubAfter =
                        subDropTarget?.majorTaskId === task.majorTaskId &&
                        subDropTarget.subtaskId === sub.id &&
                        subDropTarget.placement === 'after';

                      return (
                        <div
                          key={sub.id}
                          draggable
                          data-subtask-id={sub.id}
                          className={`sidebar-subtask-item${isSubDragging ? ' dragging' : ''}${isSubBefore ? ' drop-before' : ''}${isSubAfter ? ' drop-after' : ''}`}
                          onDragStart={(e) => handleSubDragStart(e, task.majorTaskId, sub.id)}
                          onDragOver={(e) => handleSubDragOver(e, task.majorTaskId, sub.id)}
                          onDrop={(e) => handleSubDrop(e, task.majorTaskId, sub.id)}
                          onDragEnd={handleSubDragEnd}
                          onMouseEnter={() => setHoveredMajorTaskId(task.majorTaskId)}
                          onMouseLeave={() => setHoveredMajorTaskId(null)}
                          title="上下拖拽调整小任务顺序"
                        >
                          <span className="drag-handle" aria-hidden="true">
                            <GripVertical size={12} />
                          </span>
                          <button
                            type="button"
                            className={`task-checkbox${sub.completed ? ' checked' : ''}`}
                            style={{
                              width: 15,
                              height: 15,
                              borderColor: sub.completed ? task.color : undefined,
                              background: sub.completed ? task.color : undefined
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSubtaskCompleted(task.majorTaskId, sub.id);
                            }}
                            aria-label={`切换小任务 ${sub.title}`}
                          >
                            {sub.completed && <Check size={10} strokeWidth={3} />}
                          </button>
                          <span
                            className={`sidebar-subtask-title${sub.completed ? ' done' : ''}`}
                          >
                            {sub.title}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
