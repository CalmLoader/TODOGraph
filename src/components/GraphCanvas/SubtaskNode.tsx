import { useState, type CSSProperties } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { ArrowDown, ArrowUp, Check, Pencil, Trash2 } from 'lucide-react';
import type { Subtask } from '../../domain/types';
import { useAppStore } from '../../store/useAppStore';
import { AutoResizeTextarea } from '../Common/AutoResizeTextarea';

export type SubtaskNodeData = {
  majorTaskId: string;
  subtask: Subtask;
  color: string;
  index: number;
  siblingCount: number;
};

export type SubtaskFlowNode = Node<SubtaskNodeData, 'subtask'>;

export function SubtaskNode({ data }: NodeProps<SubtaskFlowNode>) {
  const { majorTaskId, subtask, color, index, siblingCount } = data;

  const hoveredMajorTaskId = useAppStore((s) => s.hoveredMajorTaskId);
  const setHoveredMajorTaskId = useAppStore((s) => s.setHoveredMajorTaskId);
  const toggleSubtaskCompleted = useAppStore((s) => s.toggleSubtaskCompleted);
  const renameSubtask = useAppStore((s) => s.renameSubtask);
  const requestDeleteSubtask = useAppStore((s) => s.requestDeleteSubtask);
  const moveSubtask = useAppStore((s) => s.moveSubtask);

  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(subtask.title);

  const isHighlighted = hoveredMajorTaskId === majorTaskId;
  const isDimmed = hoveredMajorTaskId !== null && !isHighlighted;
  const canMoveUp = index > 0;
  const canMoveDown = index < siblingCount - 1;

  const commitRename = () => {
    const cleaned = draftTitle.trim();
    if (cleaned && cleaned !== subtask.title) {
      renameSubtask(majorTaskId, subtask.id, cleaned);
    } else {
      setDraftTitle(subtask.title);
    }
    setEditing(false);
  };

  const nodeStyle = {
    '--node-accent': color
  } as CSSProperties;

  return (
    <div
      className={`subtask-node${subtask.completed ? ' completed' : ''}${isHighlighted ? ' highlighted' : ''}${isDimmed ? ' dimmed' : ''}${editing ? ' is-editing' : ''}`}
      style={nodeStyle}
      onMouseEnter={() => setHoveredMajorTaskId(majorTaskId)}
      onMouseLeave={() => setHoveredMajorTaskId(null)}
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={false}
        style={{ background: subtask.completed ? color : 'var(--border-strong)' }}
      />

      <button
        type="button"
        className={`task-checkbox nodrag${subtask.completed ? ' checked' : ''}`}
        onClick={() => toggleSubtaskCompleted(majorTaskId, subtask.id)}
        title={subtask.completed ? '取消完成' : '标记完成'}
        aria-label={`切换小任务 ${subtask.title} 完成状态`}
      >
        {subtask.completed && <Check size={12} strokeWidth={3} />}
      </button>

      {editing ? (
        <AutoResizeTextarea
          className="node-inline-textarea nodrag"
          autoFocus
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              commitRename();
            }
            if (e.key === 'Escape') {
              setDraftTitle(subtask.title);
              setEditing(false);
            }
          }}
        />
      ) : (
        <span
          className={`subtask-title${subtask.completed ? ' completed' : ''}`}
          onDoubleClick={() => {
            setDraftTitle(subtask.title);
            setEditing(true);
          }}
          title="双击编辑小任务标题"
        >
          {subtask.title}
        </span>
      )}

      {!editing && (
        <div className="subtask-actions nodrag">
          {siblingCount > 1 && (
            <>
              <button
                type="button"
                className="node-mini-icon"
                disabled={!canMoveUp}
                onClick={() => moveSubtask(majorTaskId, subtask.id, 'up')}
                title="上移小任务"
                aria-label="上移小任务"
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="node-mini-icon"
                disabled={!canMoveDown}
                onClick={() => moveSubtask(majorTaskId, subtask.id, 'down')}
                title="下移小任务"
                aria-label="下移小任务"
              >
                <ArrowDown size={13} />
              </button>
            </>
          )}
          <button
            type="button"
            className="node-mini-icon"
            onClick={() => {
              setDraftTitle(subtask.title);
              setEditing(true);
            }}
            title="编辑小任务"
            aria-label="编辑小任务"
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className="node-mini-icon danger"
            onClick={() => requestDeleteSubtask(majorTaskId, subtask.id)}
            title="删除小任务"
            aria-label="删除小任务"
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
