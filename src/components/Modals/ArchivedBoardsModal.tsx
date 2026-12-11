import { useEffect } from 'react';
import { Archive, ArchiveRestore, Trash2, X } from 'lucide-react';
import { computeBoardProgress } from '../../domain/progress';
import { getArchivedBoards, useAppStore } from '../../store/useAppStore';

function formatArchiveTime(iso: string | null | undefined): string {
  if (!iso) return '未知时间';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

export function ArchivedBoardsModal() {
  const isOpen = useAppStore((s) => s.isArchivedBoardsOpen);
  const workspace = useAppStore((s) => s.workspace);
  const closeArchivedBoards = useAppStore((s) => s.closeArchivedBoards);
  const unarchiveBoard = useAppStore((s) => s.unarchiveBoard);
  const requestDeleteBoard = useAppStore((s) => s.requestDeleteBoard);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeArchivedBoards();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeArchivedBoards]);

  if (!isOpen) return null;

  const archivedBoards = getArchivedBoards(workspace);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="已归档看板"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeArchivedBoards();
      }}
    >
      <div className="modal-card" style={{ maxWidth: 540 }}>
        <div className="modal-header">
          <h2 className="modal-title">
            <Archive size={17} style={{ color: 'var(--accent)' }} />
            <span>已归档看板 ({archivedBoards.length})</span>
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={closeArchivedBoards}
            aria-label="关闭已归档看板"
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          {archivedBoards.length === 0 ? (
            <div className="major-list-empty">
              暂无已归档的看板。
              <br />
              完成阶段性项目后，点击看板旁的归档图标即可收纳到这里。
            </div>
          ) : (
            archivedBoards.map((board) => {
              const progress = computeBoardProgress(board.majorTasks);
              return (
                <div key={board.id} className="archived-board-card">
                  <div className="archived-board-top">
                    <div className="archived-board-name">{board.name}</div>
                    <span className="major-ratio-badge">
                      {progress.percentage}% · {progress.completed}/{progress.total}
                    </span>
                  </div>

                  <div className="mini-progress-track">
                    <div
                      className="mini-progress-fill"
                      style={{
                        width: `${progress.percentage}%`,
                        background:
                          progress.percentage === 100 ? 'var(--success)' : 'var(--accent)'
                      }}
                    />
                  </div>

                  <div className="archived-board-footer">
                    <div className="archived-board-meta">
                      <span>
                        大任务 {progress.completedMajorTaskCount}/{progress.majorTaskCount}
                      </span>
                      <span>·</span>
                      <span>归档于 {formatArchiveTime(board.archivedAt)}</span>
                    </div>

                    <div className="node-chip-group">
                      <button
                        type="button"
                        className="node-chip primary"
                        onClick={() => unarchiveBoard(board.id, true)}
                        title="恢复到活跃看板列表并打开"
                      >
                        <ArchiveRestore size={12} />
                        <span>恢复并打开</span>
                      </button>
                      <button
                        type="button"
                        className="node-mini-icon danger"
                        onClick={() => requestDeleteBoard(board.id)}
                        title="永久删除此归档看板"
                        aria-label={`永久删除归档看板 ${board.name}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={closeArchivedBoards}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
