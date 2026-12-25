import { useMemo, useState } from 'react';
import {
  Check,
  Lightbulb,
  ListChecks,
  Maximize2,
  Moon,
  PinOff,
  Plus,
  Sun,
  Trash2
} from 'lucide-react';
import { computeBoardProgress, computeMajorTaskProgress } from '../../domain/progress';
import {
  getActiveBoard,
  getActiveBoards,
  isDailyBoard,
  useAppStore
} from '../../store/useAppStore';
import { CircularProgressRing } from '../LeftSidebar/CircularProgressRing';

export function MiniPinnedView() {
  const workspace = useAppStore((s) => s.workspace);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const setPinMode = useAppStore((s) => s.setPinMode);
  const switchBoard = useAppStore((s) => s.switchBoard);
  const toggleSubtaskCompleted = useAppStore((s) => s.toggleSubtaskCompleted);
  const toggleMajorTaskCompleted = useAppStore((s) => s.toggleMajorTaskCompleted);
  const addMajorTask = useAppStore((s) => s.addMajorTask);
  const addIdea = useAppStore((s) => s.addIdea);
  const requestDeleteIdea = useAppStore((s) => s.requestDeleteIdea);

  const activeBoards = getActiveBoards(workspace);
  const activeBoard = getActiveBoard(workspace);
  const ideas = workspace.ideas ?? [];
  const progress = useMemo(
    () => computeBoardProgress(activeBoard.majorTasks),
    [activeBoard.majorTasks]
  );

  const [tab, setTab] = useState<'tasks' | 'ideas'>('tasks');
  const [quickInput, setQuickInput] = useState('');

  const handleQuickSubmit = () => {
    const cleaned = quickInput.trim();
    if (!cleaned) return;
    if (tab === 'ideas') {
      addIdea(cleaned);
    } else {
      addMajorTask(cleaned);
    }
    setQuickInput('');
  };

  return (
    <div className="mini-shell" aria-label="缩略图置顶模式">
      <header className="mini-header">
        <div className="mini-header-left">
          <span className="brand-dot" />
          <select
            className="mini-board-select"
            value={activeBoard.id}
            onChange={(e) => switchBoard(e.target.value)}
            aria-label="切换看板"
          >
            {activeBoards.map((board) => (
              <option key={board.id} value={board.id}>
                {isDailyBoard(board) ? `每日 · ${board.name}` : board.name}
              </option>
            ))}
          </select>
        </div>

        <div className="icon-btn-group">
          <button
            type="button"
            className="icon-btn"
            onClick={toggleTheme}
            title={workspace.theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
            aria-label="切换主题"
          >
            {workspace.theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void setPinMode('normal')}
            title="恢复完整窗口（保持置顶）"
            aria-label="恢复完整窗口并保持置顶"
          >
            <Maximize2 size={14} />
          </button>
          <button
            type="button"
            className="icon-btn active-pin"
            onClick={() => void setPinMode('off')}
            title="取消置顶并恢复完整窗口"
            aria-label="取消置顶"
          >
            <PinOff size={14} />
          </button>
        </div>
      </header>

      <CircularProgressRing progress={progress} compact />

      <div className="mini-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tasks'}
          className={`mini-tab${tab === 'tasks' ? ' active' : ''}`}
          onClick={() => setTab('tasks')}
        >
          <ListChecks size={13} />
          <span>任务 ({progress.completed}/{progress.total})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ideas'}
          className={`mini-tab${tab === 'ideas' ? ' active' : ''}`}
          onClick={() => setTab('ideas')}
        >
          <Lightbulb size={13} />
          <span>灵感池 ({ideas.length})</span>
        </button>
      </div>

      <div className="mini-body">
        {tab === 'tasks' ? (
          activeBoard.majorTasks.length === 0 ? (
            <div className="major-list-empty">当前看板暂无任务，在下方快速添加。</div>
          ) : (
            activeBoard.majorTasks.map((major) => {
              const mp = computeMajorTaskProgress(major);
              return (
                <div key={major.id} className="mini-group">
                  <div className="mini-group-header">
                    {mp.isStandalone ? (
                      <button
                        type="button"
                        className={`task-checkbox${mp.isCompleted ? ' checked' : ''}`}
                        style={{
                          width: 16,
                          height: 16,
                          borderColor: mp.isCompleted ? major.color : undefined,
                          background: mp.isCompleted ? major.color : undefined
                        }}
                        onClick={() => toggleMajorTaskCompleted(major.id)}
                        aria-label={`切换大任务 ${major.title}`}
                      >
                        {mp.isCompleted && <Check size={10} strokeWidth={3} />}
                      </button>
                    ) : (
                      <span className="color-dot" style={{ background: major.color }} />
                    )}
                    <span className={`mini-group-title${mp.isCompleted ? ' done' : ''}`}>
                      {major.title}
                    </span>
                    <span className="major-list-ratio">
                      {mp.completed}/{mp.total}
                    </span>
                  </div>

                  {major.subtasks.length > 0 && (
                    <div className="mini-subtask-list">
                      {major.subtasks.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          className="mini-subtask-row"
                          onClick={() => toggleSubtaskCompleted(major.id, sub.id)}
                        >
                          <span
                            className={`task-checkbox${sub.completed ? ' checked' : ''}`}
                            style={{
                              width: 15,
                              height: 15,
                              borderColor: sub.completed ? major.color : undefined,
                              background: sub.completed ? major.color : undefined
                            }}
                          >
                            {sub.completed && <Check size={10} strokeWidth={3} />}
                          </span>
                          <span className={`mini-subtask-text${sub.completed ? ' done' : ''}`}>
                            {sub.title}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )
        ) : ideas.length === 0 ? (
          <div className="major-list-empty">暂无灵感，在下方随手记录一条。</div>
        ) : (
          ideas.map((idea) => (
            <div key={idea.id} className="mini-idea-item">
              <div className="mini-idea-text">{idea.content}</div>
              <button
                type="button"
                className="node-mini-icon danger"
                onClick={() => requestDeleteIdea(idea.id)}
                title="删除灵感"
                aria-label="删除灵感"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))
        )}
      </div>

      <div className="mini-footer">
        <input
          className="mini-quick-input"
          value={quickInput}
          onChange={(e) => setQuickInput(e.target.value)}
          placeholder={tab === 'ideas' ? '随手记一条灵感，回车保存...' : '快速添加大任务，回车创建...'}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleQuickSubmit();
          }}
        />
        <button
          type="button"
          className="icon-btn"
          disabled={!quickInput.trim()}
          onClick={handleQuickSubmit}
          title={tab === 'ideas' ? '记录灵感' : '添加大任务'}
          aria-label={tab === 'ideas' ? '记录灵感' : '添加大任务'}
        >
          <Plus size={15} />
        </button>
      </div>
    </div>
  );
}
