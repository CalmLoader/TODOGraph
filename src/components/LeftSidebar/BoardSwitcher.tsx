import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FolderPlus,
  Moon,
  MoreVertical,
  Pencil,
  Settings2,
  Sun,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { getActiveBoard, useAppStore } from '../../store/useAppStore';

export function BoardSwitcher() {
  const workspace = useAppStore((s) => s.workspace);
  const aiSettings = useAppStore((s) => s.aiSettings);
  const createBoard = useAppStore((s) => s.createBoard);
  const switchBoard = useAppStore((s) => s.switchBoard);
  const renameBoard = useAppStore((s) => s.renameBoard);
  const deleteBoard = useAppStore((s) => s.deleteBoard);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const openAiSettings = useAppStore((s) => s.openAiSettings);
  const exportBackup = useAppStore((s) => s.exportBackup);
  const importBackup = useAppStore((s) => s.importBackup);

  const activeBoard = getActiveBoard(workspace);
  const canDelete = workspace.boards.length > 1;
  const aiConfigured = Boolean(aiSettings.baseUrl.trim() && aiSettings.model.trim());

  const [mode, setMode] = useState<'idle' | 'create' | 'rename'>('idle');
  const [draftName, setDraftName] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen]);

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
            onClick={openAiSettings}
            title={aiConfigured ? `AI 已配置 (${aiSettings.model})` : '配置 AI 模型接口'}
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
              onClick={() => setMenuOpen((prev) => !prev)}
              title="更多操作与备份"
              aria-label="更多操作与备份"
            >
              <MoreVertical size={16} />
            </button>

            {menuOpen && (
              <div className="dropdown-menu" role="menu">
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
                    deleteBoard(activeBoard.id);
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
            {workspace.boards.map((board) => (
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
            <FolderPlus size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={startRename}
            title="重命名看板"
            aria-label="重命名看板"
          >
            <Pencil size={15} />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            disabled={!canDelete}
            onClick={() => deleteBoard(activeBoard.id)}
            title={canDelete ? '删除当前看板' : '至少保留一个看板'}
            aria-label="删除看板"
          >
            <Trash2 size={15} />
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
    </header>
  );
}
