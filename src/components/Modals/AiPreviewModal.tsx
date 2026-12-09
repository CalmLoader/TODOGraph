import { useEffect } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export function AiPreviewModal() {
  const aiPreview = useAppStore((s) => s.aiPreview);
  const togglePreviewMajorTask = useAppStore((s) => s.togglePreviewMajorTask);
  const togglePreviewSubtask = useAppStore((s) => s.togglePreviewSubtask);
  const toggleBreakdownSubtask = useAppStore((s) => s.toggleBreakdownSubtask);
  const cancelAiPreview = useAppStore((s) => s.cancelAiPreview);
  const confirmAiPreview = useAppStore((s) => s.confirmAiPreview);

  useEffect(() => {
    if (!aiPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelAiPreview();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [aiPreview, cancelAiPreview]);

  if (!aiPreview) return null;

  const selectedCount =
    aiPreview.mode === 'global'
      ? aiPreview.items.filter((item) => item.selected).length
      : aiPreview.subtasks.filter((st) => st.selected).length;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="AI 任务预览确认"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancelAiPreview();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 className="modal-title">
            <Sparkles size={17} style={{ color: '#a78bfa' }} />
            <span>
              {aiPreview.mode === 'global'
                ? 'AI 生成任务预览'
                : `为「${aiPreview.majorTaskTitle}」拆解的小任务`}
            </span>
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={cancelAiPreview}
            aria-label="取消预览"
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          <div className="form-hint">
            勾选需要加入画布的条目，确认后将自动无重叠排列；取消不会修改当前看板。
          </div>

          {aiPreview.mode === 'global' ? (
            aiPreview.items.map((item) => (
              <div key={item.id} className="preview-group">
                <label className="preview-check-row major">
                  <input
                    type="checkbox"
                    checked={item.selected}
                    onChange={() => togglePreviewMajorTask(item.id)}
                  />
                  <span>{item.title}</span>
                </label>

                {item.subtasks.length > 0 && (
                  <div className="preview-sub-list">
                    {item.subtasks.map((sub) => (
                      <label key={sub.id} className="preview-check-row">
                        <input
                          type="checkbox"
                          checked={item.selected && sub.selected}
                          disabled={!item.selected}
                          onChange={() => togglePreviewSubtask(item.id, sub.id)}
                        />
                        <span>{sub.title}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))
          ) : (
            <div className="preview-group">
              {aiPreview.subtasks.map((sub) => (
                <label key={sub.id} className="preview-check-row">
                  <input
                    type="checkbox"
                    checked={sub.selected}
                    onChange={() => toggleBreakdownSubtask(sub.id)}
                  />
                  <span>{sub.title}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={cancelAiPreview}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={selectedCount === 0}
            onClick={confirmAiPreview}
          >
            {aiPreview.mode === 'global'
              ? `确认添加 (${selectedCount} 个大任务)`
              : `确认添加 (${selectedCount} 个小任务)`}
          </button>
        </div>
      </div>
    </div>
  );
}
