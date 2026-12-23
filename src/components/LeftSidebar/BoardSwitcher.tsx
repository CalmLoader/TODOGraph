import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Download,
  FolderPlus,
  Lightbulb,
  Minimize2,
  Moon,
  MoreVertical,
  Pencil,
  Pin,
  PinOff,
  Settings2,
  Sun,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import {
  getActiveBoard,
  getActiveBoards,
  getArchivedBoards,
  useAppStore
} from '../../store/useAppStore';

export function BoardSwitcher() {
  const workspace = useAppStore((s) => s.workspace);
  const aiSettings = useAppStore((s) => s.aiSettings);
  const pinMode = useAppStore((s) => s.pinMode);
  const isIdeaPoolOpen = useAppStore((s) => s.isIdeaPoolOpen);
  const createBoard = useAppStore((s) => s.createBoard);
  const switchBoard = useAppStore((s) => s.switchBoard);
  const renameBoard = useAppStore((s) => s.renameBoard);
  const requestDeleteBoard = useAppStore((s) => s.requestDeleteBoard);
  const archiveBoard = useAppStore((s) => s.archiveBoard);
  const openCopyBoardDialog = useAppStore((s) => s.openCopyBoardDialog);
  const openArchivedBoards = useAppStore((s) => s.openArchivedBoards);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const setPinMode = useAppStore((s) => s.setPinMode);
  const toggleIdeaPool = useAppStore((s) => s.toggleIdeaPool);
  const openAiSettings = useAppStore((s) => s.openAiSettings);
  const exportBackup = useAppStore((s) => s.exportBackup);
  const importBackup = useAppStore((s) => s.importBackup);

  const activeBoards = getActiveBoards(workspace);
  const archivedBoards = getArchivedBoards(workspace);
  const activeBoard = getActiveBoard(workspace);
  const canDelete = activeBoards.length > 1;
  const aiConfigured = Boolean(aiSettings.baseUrl.trim() && aiSettings.model.trim());
  const ideaCount = (workspace.ideas ?? []).length;

  const [mode, setMode] = useState<'idle' | 'create' | 'rename'>('idle');
  const [draftName, setDraftName] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [pinMenuOpen, setPinMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const pinMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen && !pinMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
      if (pinMenuRef.current && !pinMenuRef.current.contains(event.target as Node)) {
        setPinMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen, pinMenuOpen]);

  const startCreate = () => {
    setDraftName('');
    setMode('create');
    setMenuOpen(false);
  };

  const startRename = () => {
    setDraftName(activeBoard.name);
    setMode('rename');
    setMenuOpen(false);
  };

  const submitDraft = () => {
    const cleaned = draftName.trim();
    if (!cleaned) {
      setMode('idle');
      return;
    }
    if (mode === 'create') {
      createBoard(cleaned);
    } else if (mode === 'rename') {
      renameBoard(activeBoard.id, cleaned);
    }
    setMode('idle');
    setDraftName('');
  };

  return (
    <header className="sidebar-header">
      <div className="sidebar-brand-row">
        <div className="brand-mark">
          <span className="brand-dot" />
          <span>TODOGraph</span>
        </div>

        <div className="icon-btn-group">
          <div className="popover-wrap" ref={pinMenuRef}>
            <button
              type="button"
              className={`icon-btn${pinMode !== 'off' ? ' active-pin' : ''}`}
              onClick={() => {
                setPinMenuOpen((prev) => !prev);
                setMenuOpen(false);
              }}
              title={
                pinMode === 'normal'
                  ? '已置顶（保持当前样式），点击切换'
                  : pinMode === 'mini'
                    ? '已置顶（缩略图模式），点击切换'
                    : '窗口置顶模式'
              }
              aria-label="窗口置顶模式"
            >
              <Pin size={15} />
            </button>

            {pinMenuOpen && (
              <div className="dropdown-menu" role="menu" style={{ minWidth: 190 }}>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setPinMenuOpen(false);
                    void setPinMode('normal');
                  }}
                >
                  <Pin size={14} style={{ color: 'var(--accent)' }} />
                  <span style={{ flex: 1 }}>置顶（当前样式）</span>
                  {pinMode === 'normal' && <Check size={14} style={{ color: 'var(--accent)' }} />}
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setPinMenuOpen(false);
                    void setPinMode('mini');
                  }}
                >
                  <Minimize2 size={14} style={{ color: '#a78bfa' }} />
                  <span style={{ flex: 1 }}>置顶（缩略图模式）</span>
                  {pinMode === 'mini' && <Check size={14} style={{ color: 'var(--accent)' }} />}
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  disabled={pinMode === 'off'}
                  onClick={() => {
                    setPinMenuOpen(false);
                    void setPinMode('off');
                  }}
                >
                  <PinOff size={14} />
                  <span style={{ flex: 1 }}>取消置顶</span>
                  {pinMode === 'off' && <Check size={14} />}
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className={`icon-btn${isIdeaPoolOpen ? ' active-idea' : ''}`}
            onClick={toggleIdeaPool}
            title={isIdeaPoolOpen ? '收起灵感池' : `打开灵感池 (${ideaCount})`}
            aria-label="切换灵感池"
            style={{ position: 'relative' }}
          >
            <Lightbulb size={15} />
            {ideaCount > 0 && <span className="icon-badge-dot" />}
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={toggleTheme}
            title={workspace.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
            aria-label="切换主题"
          >
            {workspace.theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => openAiSettings('storage')}
            title={
              aiConfigured
                ? `应用设置 · AI 已配置 (${aiSettings.model})`
                : '应用设置（存储路径、定时备份、显示与 AI）'
            }
            aria-label="AI 设置"
            style={{ position: 'relative' }}
          >
            <Settings2 size={16} />
            {aiConfigured && (
              <span
                style={{
                  position: 'absolute',
                  top: 5,
                  right: 5,
                  width: 6,
                  height: 6,
                  borderRadius: '999px',
                  background: 'var(--success)'
                }}
              />
            )}
          </button>

          <div className="popover-wrap" ref={menuRef}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setMenuOpen((prev) => !prev);
                setPinMenuOpen(false);
              }}
              title="更多操作与备份"
              aria-label="更多操作与备份"
            >
              <MoreVertical size={16} />
            </button>

            {menuOpen && (
              <div className="dropdown-menu" role="menu" style={{ minWidth: 184 }}>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    archiveBoard(activeBoard.id);
                  }}
                >
                  <Archive size={14} />
                  <span>归档当前看板</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    openCopyBoardDialog(activeBoard.id);
                  }}
                >
                  <Copy size={14} />
                  <span>复制看板</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    openArchivedBoards();
                  }}
                >
                  <Archive size={14} style={{ color: 'var(--accent)' }} />
                  <span style={{ flex: 1 }}>已归档看板</span>
                  <span className="major-ratio-badge">{archivedBoards.length}</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    void exportBackup();
                  }}
                >
                  <Download size={14} />
                  <span>导出 JSON 备份</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false);
                    void importBackup();
                  }}
                >
                  <Upload size={14} />
                  <span>导入 JSON 备份</span>
                </button>
                <button type="button" className="dropdown-item" onClick={startRename}>
                  <Pencil size={14} />
                  <span>重命名当前看板</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item danger"
                  disabled={!canDelete}
                  onClick={() => {
                    setMenuOpen(false);
                    requestDeleteBoard(activeBoard.id);
                  }}
                >
                  <Trash2 size={14} />
                  <span>删除当前看板</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {mode === 'idle' ? (
        <div className="board-row">
          <select
            className="board-select"
            value={activeBoard.id}
            onChange={(e) => switchBoard(e.target.value)}
            aria-label="选择任务看板"
          >
            {activeBoards.map((board) => (
              <option key={board.id} value={board.id}>
                {board.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="icon-btn"
            onClick={startCreate}
            title="新建看板"
            aria-label="新建看板"
          >
            <FolderPlus size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={startRename}
            title="重命名看板"
            aria-label="重命名看板"
          >
            <Pencil size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => archiveBoard(activeBoard.id)}
            title="归档当前看板"
            aria-label="归档当前看板"
          >
            <Archive size={14} />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            disabled={!canDelete}
            onClick={() => requestDeleteBoard(activeBoard.id)}
            title={canDelete ? '删除当前看板' : '至少保留一个活跃看板'}
            aria-label="删除看板"
          >
            <Trash2 size={14} />
          </button>
        </div>
      ) : (
        <div className="board-row">
          <input
            className="board-inline-input"
            autoFocus
            value={draftName}
            placeholder={mode === 'create' ? '输入新看板名称...' : '输入新的看板名称...'}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitDraft();
              if (e.key === 'Escape') setMode('idle');
            }}
          />
          <button
            type="button"
            className="icon-btn"
            onClick={submitDraft}
            title="确认"
            aria-label="确认"
          >
            <Check size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setMode('idle')}
            title="取消"
            aria-label="取消"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {archivedBoards.length > 0 && (
        <button
          type="button"
          className="archived-strip-btn"
          onClick={openArchivedBoards}
          title="查看或恢复已归档的看板"
        >
          <Archive size={13} style={{ color: 'var(--accent)' }} />
          <span>已归档看板 ({archivedBoards.length})</span>
          <span className="archived-strip-action">查看 / 恢复</span>
        </button>
      )}
    </header>
  );
}
