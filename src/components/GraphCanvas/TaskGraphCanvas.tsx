import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type NodeChange,
  type OnNodeDrag
} from '@xyflow/react';
import { Plus } from 'lucide-react';
import { getActiveBoard, useAppStore } from '../../store/useAppStore';
import { CanvasControls } from './CanvasControls';
import { MajorTaskNode, type MajorFlowNode } from './MajorTaskNode';
import { SubtaskNode, type SubtaskFlowNode } from './SubtaskNode';

type TaskFlowNode = MajorFlowNode | SubtaskFlowNode;

const nodeTypes = {
  majorTask: MajorTaskNode,
  subtask: SubtaskNode
};

function TaskGraphCanvasInner() {
  const workspace = useAppStore((s) => s.workspace);
  const hoveredMajorTaskId = useAppStore((s) => s.hoveredMajorTaskId);
  const focusRequest = useAppStore((s) => s.focusRequest);
  const fitViewSeq = useAppStore((s) => s.fitViewSeq);
  const updateMajorTaskPosition = useAppStore((s) => s.updateMajorTaskPosition);
  const updateSubtaskPosition = useAppStore((s) => s.updateSubtaskPosition);
  const autoLayoutActiveBoard = useAppStore((s) => s.autoLayoutActiveBoard);
  const addMajorTask = useAppStore((s) => s.addMajorTask);
  const requestFocusMajorTask = useAppStore((s) => s.requestFocusMajorTask);

  const activeBoard = getActiveBoard(workspace);
  const rf = useReactFlow();

  const derivedNodes = useMemo<TaskFlowNode[]>(() => {
    const list: TaskFlowNode[] = [];
    for (const major of activeBoard.majorTasks) {
      list.push({
        id: major.id,
        type: 'majorTask',
        position: major.position,
        data: { majorTask: major }
      });

      if (!major.collapsed) {
        for (const sub of major.subtasks) {
          list.push({
            id: sub.id,
            type: 'subtask',
            position: sub.position,
            data: {
              majorTaskId: major.id,
              subtask: sub,
              color: major.color
            }
          });
        }
      }
    }
    return list;
  }, [activeBoard.majorTasks]);

  const [nodes, setNodes] = useState<TaskFlowNode[]>(derivedNodes);

  useEffect(() => {
    setNodes(derivedNodes);
  }, [derivedNodes]);

  const edges = useMemo<Edge[]>(() => {
    const list: Edge[] = [];
    for (const major of activeBoard.majorTasks) {
      if (major.collapsed) continue;
      const isHovered = hoveredMajorTaskId === major.id;
      const isDimmed = hoveredMajorTaskId !== null && !isHovered;

      for (const sub of major.subtasks) {
        list.push({
          id: `edge-${major.id}-${sub.id}`,
          source: major.id,
          target: sub.id,
          type: 'default',
          animated: isHovered && !sub.completed,
          style: {
            stroke: sub.completed || isHovered ? major.color : 'var(--border-strong)',
            strokeWidth: sub.completed || isHovered ? 2.4 : 1.8,
            opacity: isDimmed ? 0.16 : sub.completed ? 0.95 : 0.65,
            transition: 'stroke 0.2s ease, opacity 0.2s ease, stroke-width 0.2s ease'
          }
        });
      }
    }
    return list;
  }, [activeBoard.majorTasks, hoveredMajorTaskId]);

  const handleNodesChange = useCallback((changes: NodeChange<TaskFlowNode>[]) => {
    setNodes((prev) => applyNodeChanges(changes, prev));
  }, []);

  const handleNodeDragStop: OnNodeDrag<TaskFlowNode> = useCallback(
    (_event, node) => {
      if (node.type === 'majorTask') {
        updateMajorTaskPosition(node.id, node.position);
      } else if (node.type === 'subtask') {
        updateSubtaskPosition(node.data.majorTaskId, node.id, node.position);
      }
    },
    [updateMajorTaskPosition, updateSubtaskPosition]
  );

  // Smoothly focus a major task branch when clicked in the left sidebar
  useEffect(() => {
    if (!focusRequest) return;
    const major = activeBoard.majorTasks.find((mt) => mt.id === focusRequest.majorTaskId);
    if (!major) return;

    const targetIds: Array<{ id: string }> = [{ id: major.id }];
    if (!major.collapsed) {
      for (const sub of major.subtasks) {
        targetIds.push({ id: sub.id });
      }
    }

    const timer = setTimeout(() => {
      void rf.fitView({
        nodes: targetIds,
        padding: 0.36,
        duration: 400,
        maxZoom: 1.15
      });
    }, 30);

    return () => clearTimeout(timer);
  }, [focusRequest, activeBoard.majorTasks, rf]);

  // Fit graph to viewport on hydration, board switch, auto-layout, and batch insert
  useEffect(() => {
    if (activeBoard.majorTasks.length === 0) return;
    const timer = setTimeout(() => {
      void rf.fitView({ padding: 0.18, duration: 320, maxZoom: 1.1 });
    }, 40);
    return () => clearTimeout(timer);
  }, [fitViewSeq, activeBoard.id, rf]);

  return (
    <main className="canvas-pane" aria-label="任务图画布">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={handleNodesChange}
        onNodeDragStop={handleNodeDragStop}
        nodesConnectable={false}
        elementsSelectable
        minZoom={0.25}
        maxZoom={2}
        fitView
        fitViewOptions={{ padding: 0.18, maxZoom: 1.1 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.4}
          color="var(--canvas-dot)"
        />
      </ReactFlow>

      {activeBoard.majorTasks.length === 0 && (
        <div className="canvas-empty-overlay">
          <div className="canvas-empty-card">
            <h3>开始构建你的任务图</h3>
            <p>
              在左下角输入自然语言目标由 AI 自动拆解，或直接添加一个大任务节点开始规划进度。
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const id = addMajorTask('新建大任务');
                if (id) requestFocusMajorTask(id);
              }}
            >
              <Plus size={15} />
              <span>创建第一个大任务</span>
            </button>
          </div>
        </div>
      )}

      <CanvasControls
        onZoomOut={() => void rf.zoomOut({ duration: 180 })}
        onZoomIn={() => void rf.zoomIn({ duration: 180 })}
        onFitView={() => void rf.fitView({ padding: 0.18, duration: 280, maxZoom: 1.1 })}
        onAutoLayout={autoLayoutActiveBoard}
      />
    </main>
  );
}

export function TaskGraphCanvas() {
  return (
    <ReactFlowProvider>
      <TaskGraphCanvasInner />
    </ReactFlowProvider>
  );
}
