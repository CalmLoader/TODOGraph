import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { Check, LayoutGrid, Lightbulb, Maximize2, Plus, X } from 'lucide-react';
import type { Point } from '../../domain/types';
import { getActiveBoard, useAppStore } from '../../store/useAppStore';
import { CanvasControls } from './CanvasControls';
import { DailyFloatingHud } from './DailyFloatingHud';
import { MajorTaskNode, type MajorFlowNode } from './MajorTaskNode';
import { SubtaskNode, type SubtaskFlowNode } from './SubtaskNode';

type TaskFlowNode = MajorFlowNode | SubtaskFlowNode;

interface CanvasContextMenuState {
  x: number;
  y: number;
  flowPosition: Point;
  creating: boolean;
}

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
  const copySelectedMajorTasks = useAppStore((s) => s.copySelectedMajorTasks);
  const pasteCopiedMajorTasks = useAppStore((s) => s.pasteCopiedMajorTasks);
  const showNotice = useAppStore((s) => s.showNotice);
  const isIdeaPoolOpen = useAppStore((s) => s.isIdeaPoolOpen);
  const setIdeaPoolOpen = useAppStore((s) => s.setIdeaPoolOpen);
  const ideaCount = (workspace.ideas ?? []).length;

  const activeBoard = getActiveBoard(workspace);
  const rf = useReactFlow();
  const paneRef = useRef<HTMLElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const lastHandledFocusSeqRef = useRef<number>(0);
  const lastHandledFitSeqRef = useRef<number>(-1);
  const lastBoardIdRef = useRef<string>(activeBoard.id);

  const [contextMenu, setContextMenu] = useState<CanvasContextMenuState | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');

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
        const siblingCount = major.subtasks.length;
        major.subtasks.forEach((sub, index) => {
          list.push({
            id: sub.id,
            type: 'subtask',
            position: sub.position,
            data: {
              majorTaskId: major.id,
              subtask: sub,
              color: major.color,
              index,
              siblingCount
            }
          });
        });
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

  const handleAutoLayout = useCallback(() => {
    const measuredHeights: Record<string, number> = {};
    for (const node of rf.getNodes()) {
      const h = node.measured?.height;
      if (typeof h === 'number' && Number.isFinite(h) && h > 0) {
        measuredHeights[node.id] = h;
      }
    }
    autoLayoutActiveBoard(measuredHeights);
  }, [rf, autoLayoutActiveBoard]);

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

  const handleCanvasContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          '.react-flow__node, .canvas-toolbar, .canvas-idea-trigger, .canvas-context-menu, .canvas-empty-card'
        )
      ) {
        return;
      }

      event.preventDefault();
      const paneRect = paneRef.current?.getBoundingClientRect();
      const menuWidth = 256;
      const menuHeight = 148;
      const rawX = paneRect ? event.clientX - paneRect.left : event.clientX;
      const rawY = paneRect ? event.clientY - paneRect.top : event.clientY;
      const clampedX = paneRect
        ? Math.max(12, Math.min(rawX, paneRect.width - menuWidth - 12))
        : rawX;
      const clampedY = paneRect
        ? Math.max(12, Math.min(rawY, paneRect.height - menuHeight - 12))
        : rawY;

      const flowPosition = rf.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY
      });

      setNewTaskTitle('');
      setContextMenu({
        x: Math.round(clampedX),
        y: Math.round(clampedY),
        flowPosition,
        creating: false
      });
    },
    [rf]
  );

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
    setNewTaskTitle('');
  }, []);

  const commitContextCreate = useCallback(() => {
    if (!contextMenu) return;
    const cleaned = newTaskTitle.trim();
    if (cleaned) {
      addMajorTask(cleaned, contextMenu.flowPosition);
    }
    closeContextMenu();
  }, [contextMenu, newTaskTitle, addMajorTask, closeContextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        closeContextMenu();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeContextMenu();
    };
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu, closeContextMenu]);

  // Canvas-level Ctrl/Cmd+C / Ctrl/Cmd+V copy-paste of selected major task branches.
  // Native text editing in focused inputs/textareas must never be intercepted.
  useEffect(() => {
    const handleClipboardShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'c' && key !== 'v') return;

      const storeState = useAppStore.getState();
      if (
        storeState.isAiSettingsOpen ||
        storeState.isArchivedBoardsOpen ||
        storeState.copyDialog !== null ||
        storeState.pendingDelete !== null ||
        storeState.aiPreview !== null
      ) {
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      if (active) {
        const tag = active.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable) {
          return;
        }
      }

      if (key === 'c') {
        const selectionText = window.getSelection?.()?.toString() ?? '';
        if (selectionText.length > 0) return;

        const selectedIds = rf
          .getNodes()
          .filter((node) => node.selected && node.type === 'majorTask')
          .map((node) => node.id);
        if (selectedIds.length === 0) return;
        const copied = copySelectedMajorTasks(selectedIds);
        if (copied > 0) {
          event.preventDefault();
          showNotice(
            'info',
            `已复制 ${copied} 个大任务，切换到目标看板后按 Ctrl+V 粘贴。`
          );
        }
        return;
      }

      const pasted = pasteCopiedMajorTasks();
      if (pasted.length > 0) {
        event.preventDefault();
        showNotice('success', `已粘贴 ${pasted.length} 个大任务。`);
      }
    };

    window.addEventListener('keydown', handleClipboardShortcut);
    return () => window.removeEventListener('keydown', handleClipboardShortcut);
  }, [rf, copySelectedMajorTasks, pasteCopiedMajorTasks, showNotice]);

  // Smoothly focus a major task branch ONLY when a brand-new focusRequest arrives
  useEffect(() => {
    if (!focusRequest || focusRequest.seq === lastHandledFocusSeqRef.current) return;
    lastHandledFocusSeqRef.current = focusRequest.seq;

    const latestBoard = getActiveBoard(useAppStore.getState().workspace);
    const major = latestBoard.majorTasks.find((mt) => mt.id === focusRequest.majorTaskId);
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
  }, [focusRequest, rf]);

  // Fit graph to viewport ONLY on explicit fitViewSeq updates or board switches (never on check/idea-pool edits)
  useEffect(() => {
    const boardChanged = activeBoard.id !== lastBoardIdRef.current;
    const seqChanged = fitViewSeq !== lastHandledFitSeqRef.current;
    if (!boardChanged && !seqChanged) return;

    lastBoardIdRef.current = activeBoard.id;
    lastHandledFitSeqRef.current = fitViewSeq;

    const latestBoard = getActiveBoard(useAppStore.getState().workspace);
    if (latestBoard.majorTasks.length === 0) return;

    const timer = setTimeout(() => {
      void rf.fitView({ padding: 0.18, duration: 300, maxZoom: 1.1 });
    }, 60);
    return () => clearTimeout(timer);
  }, [fitViewSeq, activeBoard.id, rf]);

  return (
    <main
      className="canvas-pane"
      ref={paneRef}
      aria-label="任务图画布"
      onContextMenu={handleCanvasContextMenu}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={handleNodesChange}
        onNodeDragStop={handleNodeDragStop}
        onPaneClick={closeContextMenu}
        onMoveStart={closeContextMenu}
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

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="canvas-context-menu"
          role="menu"
          aria-label="画布右键菜单"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          {contextMenu.creating ? (
            <div className="canvas-context-create">
              <div className="canvas-context-create-label">在此处新建大任务</div>
              <div className="canvas-context-create-row">
                <input
                  className="manual-add-input"
                  autoFocus
                  value={newTaskTitle}
                  placeholder="输入大任务名称，回车创建..."
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitContextCreate();
                    if (e.key === 'Escape') closeContextMenu();
                  }}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={commitContextCreate}
                  title="确认创建"
                  aria-label="确认创建大任务"
                >
                  <Check size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={closeContextMenu}
                  title="取消"
                  aria-label="取消创建大任务"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="dropdown-item"
                onClick={() =>
                  setContextMenu((prev) => (prev ? { ...prev, creating: true } : null))
                }
              >
                <Plus size={14} style={{ color: 'var(--accent)' }} />
                <span>在此处新建大任务</span>
              </button>
              <button
                type="button"
                className="dropdown-item"
                onClick={() => {
                  closeContextMenu();
                  handleAutoLayout();
                }}
              >
                <LayoutGrid size={14} />
                <span>自动整理布局</span>
              </button>
              <button
                type="button"
                className="dropdown-item"
                onClick={() => {
                  closeContextMenu();
                  void rf.fitView({ padding: 0.18, duration: 280, maxZoom: 1.1 });
                }}
              >
                <Maximize2 size={14} />
                <span>适应画布视野</span>
              </button>
            </>
          )}
        </div>
      )}

      {activeBoard.majorTasks.length === 0 && (
        <div className="canvas-empty-overlay">
          <div className="canvas-empty-card">
            <h3>开始构建你的任务图</h3>
            <p>
              在画布任意空白处<strong>右键</strong>即可新建大任务，或在左下角输入目标由 AI 自动拆解。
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

      <div className="canvas-top-right-dock">
        {!isIdeaPoolOpen && (
          <div className="canvas-top-right-row">
            <button
              type="button"
              className="canvas-idea-trigger"
              onClick={() => setIdeaPoolOpen(true)}
              title="展开灵感池记录编辑区"
            >
              <Lightbulb size={15} style={{ color: 'var(--warning)' }} />
              <span>灵感池</span>
              <span className="major-ratio-badge">{ideaCount}</span>
            </button>
          </div>
        )}
        <DailyFloatingHud />
      </div>

      <CanvasControls
        onZoomOut={() => void rf.zoomOut({ duration: 180 })}
        onZoomIn={() => void rf.zoomIn({ duration: 180 })}
        onFitView={() => void rf.fitView({ padding: 0.18, duration: 280, maxZoom: 1.1 })}
        onAutoLayout={handleAutoLayout}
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
