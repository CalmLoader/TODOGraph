import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CalendarCheck2,
  Check,
  ChevronDown,
  EyeOff
} from 'lucide-react';
import { computeBoardProgress, computeMajorTaskProgress } from '../../domain/progress';
import {
  getActiveBoard,
  getDailyBoard,
  isDailyBoard,
  useAppStore
} from '../../store/useAppStore';

const HUD_COLLAPSED_KEY = 'todograph.dailyHudCollapsed';

function readInitialCollapsed(): boolean {
  try {
    return window.localStorage.getItem(HUD_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function DailyFloatingHud() {
  const workspace = useAppStore((s) => s.workspace);
  const switchToDailyBoard = useAppStore((s) => s.switchToDailyBoard);
  const toggleDailyMajorTaskCompleted = useAppStore((s) => s.toggleDailyMajorTaskCompleted);
  const toggleDailySubtaskCompleted = useAppStore((s) => s.toggleDailySubtaskCompleted);

  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);

  const activeBoard = getActiveBoard(workspace);
  const dailyBoard = getDailyBoard(workspace);

  const progress = useMemo(
    () => computeBoardProgress(dailyBoard?.majorTasks ?? []),
    [dailyBoard?.majorTasks]
  );

  // Hide automatically when already viewing the full Daily Board
  if (!dailyBoard || isDailyBoard(activeBoard)) {
    return null;
  }

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(HUD_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const dateShort = workspace.daily?.activeDate ? workspace.daily.activeDate.slice(5) : '';
  const allDone = progress.total > 0 && progress.completed === progress.total;

  if (collapsed) {
    return (
      <button
        type="button"
        className={`daily-hud-pill${allDone ? ' complete' : ''}`}
        onClick={toggleCollapsed}
        title="展开右上角每日看板快捷打卡栏"
        aria-label="展开每日看板浮层"
      >
        <CalendarCheck2 size={14} style={{ color: allDone ? 'var(--success)' : 'var(--accent)' }} />
        <span>今日每日</span>
        <span className="major-ratio-badge">
          {progress.completed}/{progress.total}
        </span>
        <ChevronDown size={13} />
      </button>
    );
  }

  return (
    <section
      className="daily-hud-card"
      aria-label="今日每日看板悬浮栏"
      onWheel={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="daily-hud-header">
        <div className="daily-hud-title-group">
          <CalendarCheck2
            size={15}
            style={{ color: allDone ? 'var(--success)' : 'var(--accent)', flexShrink: 0 }}
          />
          <span className="daily-hud-title">{dailyBoard.name}</span>
          {dateShort && <span className="daily-hud-date">{dateShort}</span>}
          <span className={`daily-entry-badge${allDone ? ' complete' : ''}`}>
            {progress.completed}/{progress.total}
          </span>
        </div>

        <div className="daily-hud-actions">
          <button
            type="button"
            className="node-mini-icon"
            onClick={switchToDailyBoard}
            title="进入完整每日看板画布"
            aria-label="进入完整每日看板画布"
          >
            <ArrowUpRight size={14} />
          </button>
          <button
            type="button"
            className="node-mini-icon"
            onClick={toggleCollapsed}
            title="隐藏/收起每日浮层"
            aria-label="收起每日浮层"
          >
            <EyeOff size={13} />
          </button>
        </div>
      </div>

      <div className="mini-progress-track" style={{ margin: '0 12px 6px' }}>
        <div
          className="mini-progress-fill"
          style={{
            width: `${progress.percentage}%`,
            background: allDone ? 'var(--success)' : 'var(--accent)'
          }}
        />
      </div>

      <div className="daily-hud-body">
        {dailyBoard.majorTasks.length === 0 ? (
          <div className="daily-hud-empty">
            暂无每日任务，点击右上角箭头进入完整每日看板规划。
          </div>
        ) : (
          dailyBoard.majorTasks.map((major) => {
            const mp = computeMajorTaskProgress(major);
            return (
              <div key={major.id} className="daily-hud-group">
                {mp.isStandalone ? (
                  <button
                    type="button"
                    className="daily-hud-item standalone"
                    onClick={() => toggleDailyMajorTaskCompleted(major.id)}
                  >
                    <span
                      className={`task-checkbox${major.completed ? ' checked' : ''}`}
                      style={{
                        width: 15,
                        height: 15,
                        borderColor: major.completed ? major.color : undefined,
                        background: major.completed ? major.color : undefined
                      }}
                    >
                      {major.completed && <Check size={10} strokeWidth={3} />}
                    </span>
                    <span className="color-dot" style={{ background: major.color }} />
                    <span className={`daily-hud-item-title${major.completed ? ' done' : ''}`}>
                      {major.title}
                    </span>
                  </button>
                ) : (
                  <>
                    <div className="daily-hud-group-head">
                      <span className="color-dot" style={{ background: major.color }} />
                      <span className="daily-hud-group-title">{major.title}</span>
                      <span className="daily-hud-group-ratio">
                        {mp.completed}/{mp.total}
                      </span>
                    </div>
                    <div className="daily-hud-sublist">
                      {major.subtasks.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          className="daily-hud-item"
                          onClick={() => toggleDailySubtaskCompleted(major.id, sub.id)}
                        >
                          <span
                            className={`task-checkbox${sub.completed ? ' checked' : ''}`}
                            style={{
                              width: 14,
                              height: 14,
                              borderColor: sub.completed ? major.color : undefined,
                              background: sub.completed ? major.color : undefined
                            }}
                          >
                            {sub.completed && <Check size={9} strokeWidth={3} />}
                          </span>
                          <span className={`daily-hud-item-title${sub.completed ? ' done' : ''}`}>
                            {sub.title}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
