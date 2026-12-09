import { useState, type CSSProperties } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Check, Pencil, Trash2 } from 'lucide-react';
import type { Subtask } from '../../domain/types';
import { useAppStore } from '../../store/useAppStore';

export type SubtaskNodeData = {
  majorTaskId: string;
  subtask: Subtask;
  color: string;
};

export type SubtaskFlowNode = Node<SubtaskNodeData, 'subtask'>;

export function SubtaskNode({ data }: NodeProps<SubtaskFlowNode>) {
  const { majorTaskId, subtask, color } = data;

  const hoveredMajorTaskId = useAppStore((s) => s.hoveredMajorTaskId);
  const setHoveredMajorTaskId = useAppStore((s) => s.setHoveredMajorTaskId);
  const toggleSubtaskCompleted = useAppStore((s) => s.toggleSubtaskCompleted);
  const renameSubtask = useAppStore((s) => s.renameSubtask);
  const requestDeleteSubtask = useAppStore((s) => s.requestDeleteSubtask);

  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(subtask.title);

  const isHighlighted = hoveredMajorTaskId === majorTaskId;
  const isDimmed = hoveredMajorTaskId !== null && !isHighlighted;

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
      className={`subtask-node${subtask.completed ? ' completed' : ''}${isHighlighted ? ' highlighted' : ''}${isDimmed ? ' dimmed' : ''}`}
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
        <input
          className="node-inline-input nodrag"
          autoFocus
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitRename();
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

      <div className="subtask-actions nodrag">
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
    </div>
  );
}
