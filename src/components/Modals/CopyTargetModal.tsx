import { useEffect, useState } from 'react';
import { Copy, X } from 'lucide-react';
import { getActiveBoards, useAppStore } from '../../store/useAppStore';

type MajorTargetMode = 'current' | 'target' | 'new';
type BoardTargetMode = 'new' | 'merge';

const optionRowStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontSize: 13,
  fontWeight: 600,
  color: 'var(--text-primary)',
  cursor: 'pointer'
} as const;

export function CopyTargetModal() {
  const copyDialog = useAppStore((s) => s.copyDialog);
  const workspace = useAppStore((s) => s.workspace);
  const closeCopyDialog = useAppStore((s) => s.closeCopyDialog);
  const copyMajorTasksToBoard = useAppStore((s) => s.copyMajorTasksToBoard);
  const copyBoard = useAppStore((s) => s.copyBoard);
  const showNotice = useAppStore((s) => s.showNotice);

  const [majorMode, setMajorMode] = useState<MajorTargetMode>('current');
  const [boardMode, setBoardMode] = useState<BoardTargetMode>('new');
  const [targetBoardId, setTargetBoardId] = useState('');
  const [newBoardName, setNewBoardName] = useState('');
  const [keepStatus, setKeepStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sourceBoard = copyDialog
    ? workspace.boards.find((board) => board.id === copyDialog.sourceBoardId)
    : undefined;
  const targetCandidates = copyDialog
    ? getActiveBoards(workspace).filter((board) => board.id !== copyDialog.sourceBoardId)
    : [];

  useEffect(() => {
    if (!copyDialog) return;
    const state = useAppStore.getState();
    const board = state.workspace.boards.find((item) => item.id === copyDialog.sourceBoardId);
    const candidates = getActiveBoards(state.workspace).filter(
      (item) => item.id !== copyDialog.sourceBoardId
    );
    setMajorMode('current');
    setBoardMode('new');
    setTargetBoardId(candidates[0]?.id ?? '');
    setNewBoardName(board ? `${board.name} 副本` : '新看板');
    setKeepStatus(false);
    setError(null);
  }, [copyDialog]);

  useEffect(() => {
    if (!copyDialog) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCopyDialog();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [copyDialog, closeCopyDialog]);

  if (!copyDialog || !sourceBoard) return null;

  const isMajorMode = copyDialog.mode === 'major';
  const majorNames =
    copyDialog.mode === 'major'
      ? sourceBoard.majorTasks
          .filter((task) => copyDialog.majorTaskIds.includes(task.id))
          .map((task) => task.title)
      : [];

  const handleConfirm = () => {
    setError(null);

    if (copyDialog.mode === 'major') {
      let options: { targetBoardId?: string; newBoardName?: string; keepStatus?: boolean };
      if (majorMode === 'current') {
        options = { targetBoardId: sourceBoard.id, keepStatus };
      } else if (majorMode === 'target') {
        if (!targetBoardId) {
          setError('请选择目标看板。');
          return;
        }
        options = { targetBoardId, keepStatus };
      } else {
        const name = newBoardName.trim();
        if (!name) {
          setError('请输入新看板名称。');
          return;
        }
        options = { newBoardName: name, keepStatus };
      }

      const result = copyMajorTasksToBoard(sourceBoard.id, copyDialog.majorTaskIds, options);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      closeCopyDialog();
      showNotice(
        'success',
        `已复制 ${result.copiedCount} 个大任务到「${result.boardName}」。`
      );
      return;
    }

    if (boardMode === 'new') {
      const name = newBoardName.trim();
      if (!name) {
        setError('请输入新看板名称。');
        return;
      }
      const result = copyBoard(sourceBoard.id, {
        mode: 'new-board',
        newBoardName: name,
        keepStatus
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      closeCopyDialog();
      showNotice(
        'success',
        `已复制看板为「${result.boardName}」，共 ${result.copiedCount} 个大任务。`
      );
      return;
    }

    if (!targetBoardId) {
      setError('请选择目标看板。');
      return;
    }
    const result = copyBoard(sourceBoard.id, {
      mode: 'merge-into',
      targetBoardId,
      keepStatus
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    closeCopyDialog();
    showNotice(
      'success',
      `已将 ${result.copiedCount} 个大任务合并复制到「${result.boardName}」。`
    );
  };

  const heading = isMajorMode ? '复制大任务分支' : '复制看板';
  const summary =
    copyDialog.mode === 'major'
      ? `来源：${sourceBoard.name} · ${majorNames.length > 0 ? `「${majorNames.join('」「')}」` : `${copyDialog.majorTaskIds.length} 个大任务`}（含全部小任务）`
      : `来源看板：${sourceBoard.name} · ${sourceBoard.majorTasks.length} 个大任务`;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="复制目标选择"
      style={{ zIndex: 52 }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeCopyDialog();
      }}
    >
      <div className="modal-card" style={{ maxWidth: 500 }}>
        <div className="modal-header">
          <h2 className="modal-title">
            <Copy size={17} />
            <span>{heading}</span>
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={closeCopyDialog}
            aria-label="关闭复制对话框"
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 12 }}>
          <div className="form-hint" style={{ fontSize: 12.5 }}>
            {summary}
          </div>

          {isMajorMode ? (
            <div className="form-field" role="radiogroup" aria-label="复制目标">
              <label className="form-label">复制到</label>
              <label style={optionRowStyle}>
                <input
                  type="radio"
                  name="copy-major-target"
                  checked={majorMode === 'current'}
                  onChange={() => setMajorMode('current')}
                />
                <span>复制到当前看板「{sourceBoard.name}」</span>
              </label>
              <label style={optionRowStyle}>
                <input
                  type="radio"
                  name="copy-major-target"
                  checked={majorMode === 'target'}
                  onChange={() => setMajorMode('target')}
                />
                <span>复制到其他活跃看板</span>
              </label>
              {majorMode === 'target' && (
                <select
                  className="form-input"
                  value={targetBoardId}
                  aria-label="选择目标看板"
                  onChange={(event) => setTargetBoardId(event.target.value)}
                >
                  {targetCandidates.length === 0 ? (
                    <option value="">暂无其他活跃看板</option>
                  ) : (
                    targetCandidates.map((board) => (
                      <option key={board.id} value={board.id}>
                        {board.name}
                      </option>
                    ))
                  )}
                </select>
              )}
              <label style={optionRowStyle}>
                <input
                  type="radio"
                  name="copy-major-target"
                  checked={majorMode === 'new'}
                  onChange={() => setMajorMode('new')}
                />
                <span>复制到新看板</span>
              </label>
              {majorMode === 'new' && (
                <input
                  className="form-input"
                  value={newBoardName}
                  aria-label="新看板名称"
                  placeholder="输入新看板名称..."
                  onChange={(event) => setNewBoardName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') handleConfirm();
                  }}
                />
              )}
            </div>
          ) : (
            <div className="form-field" role="radiogroup" aria-label="复制方式">
              <label className="form-label">复制方式</label>
              <label style={optionRowStyle}>
                <input
                  type="radio"
                  name="copy-board-mode"
                  checked={boardMode === 'new'}
                  onChange={() => setBoardMode('new')}
                />
                <span>复制为新看板</span>
              </label>
              {boardMode === 'new' && (
                <input
                  className="form-input"
                  value={newBoardName}
                  aria-label="新看板名称"
                  placeholder="输入新看板名称..."
                  onChange={(event) => setNewBoardName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') handleConfirm();
                  }}
                />
              )}
              <label style={optionRowStyle}>
                <input
                  type="radio"
                  name="copy-board-mode"
                  checked={boardMode === 'merge'}
                  onChange={() => setBoardMode('merge')}
                />
                <span>合并复制所有大任务到其他活跃看板</span>
              </label>
              {boardMode === 'merge' && (
                <select
                  className="form-input"
                  value={targetBoardId}
                  aria-label="选择目标看板"
                  onChange={(event) => setTargetBoardId(event.target.value)}
                >
                  {targetCandidates.length === 0 ? (
                    <option value="">暂无其他活跃看板</option>
                  ) : (
                    targetCandidates.map((board) => (
                      <option key={board.id} value={board.id}>
                        {board.name}
                      </option>
                    ))
                  )}
                </select>
              )}
            </div>
          )}

          <div className="settings-divider" />

          <label className="toggle-row">
            <input
              type="checkbox"
              checked={keepStatus}
              onChange={(event) => setKeepStatus(event.target.checked)}
            />
            <span>保留当前完成状态</span>
          </label>
          <span className="form-hint">
            默认复制后大任务与小任务全部重置为未完成；勾选此项将保留原完成进度。
          </span>

          {error && (
            <div style={{ fontSize: 12.5, color: 'var(--danger)' }}>{error}</div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={closeCopyDialog}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={handleConfirm}>
            <Copy size={14} />
            <span>确认复制</span>
          </button>
        </div>
      </div>
    </div>
  );
}