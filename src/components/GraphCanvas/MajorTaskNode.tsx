import { useState, type CSSProperties } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { computeMajorTaskProgress } from '../../domain/progress';
import type { MajorTask } from '../../domain/types';
import { getActiveBoard, isDailyBoard, useAppStore } from '../../store/useAppStore';
import { AutoResizeTextarea } from '../Common/AutoResizeTextarea';

export type MajorNodeData = {
  majorTask: MajorTask;
};

export type MajorFlowNode = Node<MajorNodeData, 'majorTask'>;

export function MajorTaskNode({ data }: NodeProps<MajorFlowNode>) {
  const { majorTask } = data;

  const workspace = useAppStore((s) => s.workspace);
  const hoveredMajorTaskId = useAppStore((s) => s.hoveredMajorTaskId);
  const setHoveredMajorTaskId = useAppStore((s) => s.setHoveredMajorTaskId);
  const renameMajorTask = useAppStore((s) => s.renameMajorTask);
  const requestDeleteMajorTask = useAppStore((s) => s.requestDeleteMajorTask);
  const archiveMajorTask = useAppStore((s) => s.archiveMajorTask);
  const openCopyMajorTasksDialog = useAppStore((s) => s.openCopyMajorTasksDialog);
  const toggleMajorTaskCompleted = useAppStore((s) => s.toggleMajorTaskCompleted);
  const toggleMajorTaskCollapsed = useAppStore((s) => s.toggleMajorTaskCollapsed);
  const addSubtask = useAppStore((s) => s.addSubtask);
  const requestAiBreakdown = useAppStore((s) => s.requestAiBreakdown);
  const aiLoading = useAppStore((s) => s.aiLoading);
  const aiLoadingMajorTaskId = useAppStore((s) => s.aiLoadingMajorTaskId);

  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(majorTask.title);
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');

  const activeBoard = getActiveBoard(workspace);
  const onDailyBoard = isDailyBoard(activeBoard);
  const progress = computeMajorTaskProgress(majorTask);
  const isHighlighted = hoveredMajorTaskId === majorTask.id;
  const isDimmed = hoveredMajorTaskId !== null && !isHighlighted;
  const isBreakingDown = aiLoading && aiLoadingMajorTaskId === majorTask.id;

  const commitRename = () => {
    const cleaned = draftTitle.trim();
    if (cleaned && cleaned !== majorTask.title) {
      renameMajorTask(majorTask.id, cleaned);
    } else {
      setDraftTitle(majorTask.title);
    }
    setEditing(false);
  };

  const commitAddSubtask = () => {
    const cleaned = newSubtaskTitle.trim();
    if (cleaned) {
      addSubtask(majorTask.id, cleaned);
    }
    setNewSubtaskTitle('');
    setAddingSubtask(false);
  };

  const nodeStyle = {
    '--node-accent': majorTask.color
  } as CSSProperties;

  return (
    <div
      className={`major-node${isHighlighted ? ' highlighted' : ''}${isDimmed ? ' dimmed' : ''}`}
      style={nodeStyle}
      onMouseEnter={() => setHoveredMajorTaskId(majorTask.id)}
      onMouseLeave={() => setHoveredMajorTaskId(null)}
    >
      <div className="major-node-header">
        <span className="major-accent-bar" style={{ background: majorTask.color }} />

        {progress.isStandalone && (
          <button
            type="button"
            className={`task-checkbox nodrag${progress.isCompleted ? ' checked' : ''}`}
            style={{ marginTop: 2 }}
            onClick={() => toggleMajorTaskCompleted(majorTask.id)}
            title={progress.isCompleted ? '取消完成' : '标记完成'}
            aria-label={`切换大任务 ${majorTask.title} 完成状态`}
          >
            {progress.isCompleted && <Check size={12} strokeWidth={3} />}
          </button>
        )}

        <div className="major-title-wrap">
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
                  setDraftTitle(majorTask.title);
                  setEditing(false);
                }
              }}
            />
          ) : (
            <div
              className={`major-title${progress.isCompleted ? ' done' : ''}`}
              onDoubleClick={() => {
                setDraftTitle(majorTask.title);
                setEditing(true);
              }}
              title="双击编辑大任务标题"
            >
              {majorTask.title}
            </div>
          )}
        </div>

        <span className="major-ratio-badge">
          {progress.completed}/{progress.total}
        </span>
      </div>

      <div className="major-progress-row">
        <div className="mini-progress-track">
          <div
            className="mini-progress-fill"
            style={{
              width: `${progress.percentage}%`,
              background: majorTask.color
            }}
          />
        </div>
        <span className="major-progress-pct">{progress.percentage}%</span>
      </div>

      {addingSubtask && (
        <div className="subtask-add-inline nodrag">
          <input
            className="node-inline-input"
            autoFocus
            value={newSubtaskTitle}
            placeholder="输入小任务名称，回车确认..."
            onChange={(e) => setNewSubtaskTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitAddSubtask();
              if (e.key === 'Escape') {
                setNewSubtaskTitle('');
                setAddingSubtask(false);
              }
            }}
          />
          <button
            type="button"
            className="node-mini-icon"
            onClick={commitAddSubtask}
            title="确认添加小任务"
            aria-label="确认添加小任务"
          >
            <Check size={14} />
          </button>
          <button
            type="button"
            className="node-mini-icon"
            onClick={() => {
              setNewSubtaskTitle('');
              setAddingSubtask(false);
            }}
            title="取消"
            aria-label="取消添加小任务"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className="major-footer nodrag">
        <div className="node-chip-group">
          <button
            type="button"
            className="node-chip"
            onClick={() => setAddingSubtask(true)}
            title="手动添加小任务"
          >
            <Plus size={12} />
            <span>小任务</span>
          </button>

          <button
            type="button"
            className="node-chip ai"
            disabled={aiLoading}
            onClick={() => void requestAiBreakdown(majorTask.id)}
            title="让 AI 为此大任务拆解小任务"
          >
            {isBreakingDown ? (
              <Loader2 size={12} className="spin" />
            ) : (
              <Sparkles size={12} />
            )}
            <span>{isBreakingDown ? '拆解中' : 'AI 拆解'}</span>
          </button>
        </div>

        <div className="node-chip-group">
          {majorTask.subtasks.length > 0 && (
            <button
              type="button"
              className="node-mini-icon"
              onClick={() => toggleMajorTaskCollapsed(majorTask.id)}
              title={
                majorTask.collapsed
                  ? `展开 ${majorTask.subtasks.length} 个小任务`
                  : '折叠小任务'
              }
              aria-label={majorTask.collapsed ? '展开小任务' : '折叠小任务'}
            >
              {majorTask.collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
            </button>
          )}

          {!onDailyBoard && (
            <button
              type="button"
              className={`node-mini-icon${progress.isCompleted ? ' archive-ready' : ''}`}
              disabled={!progress.isCompleted}
              onClick={() => archiveMajorTask(majorTask.id)}
              title={
                progress.isCompleted
                  ? '归档此已完成大任务到本看板时间线'
                  : `全部完成后可归档（当前 ${progress.completed}/${progress.total}）`
              }
              aria-label="归档大任务"
            >
              <Archive size={13} />
            </button>
          )}

          <button
            type="button"
            className="node-mini-icon"
            onClick={() => openCopyMajorTasksDialog([majorTask.id])}
            title="复制大任务及其小任务到当前/其他/新看板"
            aria-label="复制大任务"
          >
            <Copy size={13} />
          </button>

          <button
            type="button"
            className="node-mini-icon"
            onClick={() => {
              setDraftTitle(majorTask.title);
              setEditing(true);
            }}
            title="编辑大任务标题"
            aria-label="编辑大任务标题"
          >
            <Pencil size={13} />
          </button>

          <button
            type="button"
            className="node-mini-icon danger"
            onClick={() => requestDeleteMajorTask(majorTask.id)}
            title="删除大任务及其小任务"
            aria-label="删除大任务"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        isConnectable={false}
        style={{
          background: majorTask.color,
          opacity: !majorTask.collapsed && majorTask.subtasks.length > 0 ? 1 : 0
        }}
      />
    </div>
  );
}
