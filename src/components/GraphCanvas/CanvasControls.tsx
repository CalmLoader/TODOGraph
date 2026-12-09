import { LayoutGrid, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';

interface CanvasControlsProps {
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFitView: () => void;
  onAutoLayout: () => void;
}

export function CanvasControls({
  onZoomOut,
  onZoomIn,
  onFitView,
  onAutoLayout
}: CanvasControlsProps) {
  return (
    <div className="canvas-toolbar" role="toolbar" aria-label="画布视图控制">
      <button type="button" className="toolbar-btn" onClick={onZoomOut} title="缩小画布">
        <ZoomOut size={15} />
      </button>
      <button type="button" className="toolbar-btn" onClick={onZoomIn} title="放大画布">
        <ZoomIn size={15} />
      </button>
      <button type="button" className="toolbar-btn" onClick={onFitView} title="适应画布视野">
        <Maximize2 size={14} />
        <span>适应视野</span>
      </button>
      <span className="toolbar-divider" />
      <button
        type="button"
        className="toolbar-btn"
        onClick={onAutoLayout}
        title="一键自动整理两层任务布局"
      >
        <LayoutGrid size={14} />
        <span>自动整理</span>
      </button>
    </div>
  );
}
