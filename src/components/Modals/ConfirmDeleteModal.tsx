import { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export function ConfirmDeleteModal() {
  const pendingDelete = useAppStore((s) => s.pendingDelete);
  const cancelPendingDelete = useAppStore((s) => s.cancelPendingDelete);
  const confirmPendingDelete = useAppStore((s) => s.confirmPendingDelete);

  useEffect(() => {
    if (!pendingDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelPendingDelete();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        confirmPendingDelete();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDelete, cancelPendingDelete, confirmPendingDelete]);

  if (!pendingDelete) return null;

  const modalHeading =
    pendingDelete.kind === 'major'
      ? '确认删除大任务'
      : pendingDelete.kind === 'subtask'
        ? '确认删除小任务'
        : '确认删除灵感';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="确认删除任务"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancelPendingDelete();
      }}
    >
      <div className="modal-card" style={{ maxWidth: 420 }}>
        <div className="modal-header">
          <h2 className="modal-title">
            <AlertTriangle size={17} style={{ color: 'var(--danger)' }} />
            <span>{modalHeading}</span>
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={cancelPendingDelete}
            aria-label="取消删除"
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 10 }}>
          <div style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--text-primary)' }}>
            {pendingDelete.kind === 'major' ? (
              <>
                确定要删除大任务 <strong>「{pendingDelete.title}」</strong> 吗？
              </>
            ) : pendingDelete.kind === 'subtask' ? (
              <>
                确定要删除「{pendingDelete.parentTitle}」下的小任务{' '}
                <strong>「{pendingDelete.title}」</strong> 吗？
              </>
            ) : (
              <>
                确定要删除灵感记录 <strong>「{pendingDelete.preview}」</strong> 吗？
              </>
            )}
          </div>

          <div
            className="form-hint"
            style={{
              color:
                pendingDelete.kind === 'major' && pendingDelete.subtaskCount > 0
                  ? 'var(--danger)'
                  : undefined
            }}
          >
            {pendingDelete.kind === 'major' && pendingDelete.subtaskCount > 0
              ? `此操作将一并删除该大任务下的 ${pendingDelete.subtaskCount} 个小任务，删除后无法撤销。`
              : '删除后无法撤销。'}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={cancelPendingDelete}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-danger"
            autoFocus
            onClick={confirmPendingDelete}
          >
            确认删除
          </button>
        </div>
      </div>
    </div>
  );
}
