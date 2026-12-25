import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  CalendarCheck2,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Flame,
  History,
  Trash2,
  X
} from 'lucide-react';
import {
  computeArchivedTaskTimeline,
  computeDailyStats,
  type DailyStatsRange
} from '../../domain/analytics';
import { computeBoardProgress } from '../../domain/progress';
import {
  getArchivedBoards,
  isDailyBoard,
  useAppStore
} from '../../store/useAppStore';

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
  const archiveCenterTab = useAppStore((s) => s.archiveCenterTab);
  const archiveTimelineBoardId = useAppStore((s) => s.archiveTimelineBoardId);
  const setArchiveCenterTab = useAppStore((s) => s.setArchiveCenterTab);
  const setArchiveTimelineBoardId = useAppStore((s) => s.setArchiveTimelineBoardId);
  const closeArchivedBoards = useAppStore((s) => s.closeArchivedBoards);
  const unarchiveBoard = useAppStore((s) => s.unarchiveBoard);
  const requestDeleteBoard = useAppStore((s) => s.requestDeleteBoard);
  const unarchiveMajorTask = useAppStore((s) => s.unarchiveMajorTask);
  const requestDeleteArchivedMajorTask = useAppStore((s) => s.requestDeleteArchivedMajorTask);

  const [dailyRange, setDailyRange] = useState<DailyStatsRange>('30d');
  const [selectedDailyDate, setSelectedDailyDate] = useState<string | null>(null);
  const [expandedTimelineIds, setExpandedTimelineIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (useAppStore.getState().pendingDelete) return;
        closeArchivedBoards();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeArchivedBoards]);

  const archivedBoards = useMemo(() => getArchivedBoards(workspace), [workspace]);
  const normalBoards = useMemo(
    () => workspace.boards.filter((b) => !isDailyBoard(b)),
    [workspace.boards]
  );

  const effectiveTimelineBoardId = useMemo(
    () =>
      archiveTimelineBoardId === 'all' ||
      normalBoards.some((b) => b.id === archiveTimelineBoardId)
        ? archiveTimelineBoardId
        : 'all',
    [archiveTimelineBoardId, normalBoards]
  );

  const dailyStats = useMemo(
    () => computeDailyStats(workspace, { range: dailyRange }),
    [workspace, dailyRange]
  );

  const timeline = useMemo(
    () => computeArchivedTaskTimeline(workspace, { boardId: effectiveTimelineBoardId }),
    [workspace, effectiveTimelineBoardId]
  );

  const allTimelineCount = useMemo(
    () => computeArchivedTaskTimeline(workspace, { boardId: 'all' }).totalCount,
    [workspace]
  );

  if (!isOpen) return null;

  const selectedDayRecord = selectedDailyDate
    ? dailyStats.trend.find((t) => t.date === selectedDailyDate)?.record ?? null
    : null;

  const toggleTimelineExpand = (key: string) => {
    setExpandedTimelineIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="归档与统计中心"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeArchivedBoards();
      }}
    >
      <div className="modal-card archive-center-modal">
        <div className="modal-header">
          <h2 className="modal-title">
            <BarChart3 size={18} style={{ color: 'var(--accent)' }} />
            <span>归档与统计中心</span>
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={closeArchivedBoards}
            aria-label="关闭归档与统计中心"
          >
            <X size={17} />
          </button>
        </div>

        <div className="archive-tabs-bar" role="tablist" aria-label="归档与统计视图">
          <button
            type="button"
            role="tab"
            aria-selected={archiveCenterTab === 'daily'}
            className={`archive-tab-btn${archiveCenterTab === 'daily' ? ' active' : ''}`}
            onClick={() => setArchiveCenterTab('daily')}
          >
            <CalendarCheck2 size={14} />
            <span>每日看板统计</span>
            <span className="major-ratio-badge">{workspace.daily?.records.length ?? 0} 天</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={archiveCenterTab === 'timeline'}
            className={`archive-tab-btn${archiveCenterTab === 'timeline' ? ' active' : ''}`}
            onClick={() => setArchiveCenterTab('timeline')}
          >
            <History size={14} />
            <span>看板归档时间线</span>
            <span className="major-ratio-badge">{allTimelineCount}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={archiveCenterTab === 'boards'}
            className={`archive-tab-btn${archiveCenterTab === 'boards' ? ' active' : ''}`}
            onClick={() => setArchiveCenterTab('boards')}
          >
            <Archive size={14} />
            <span>已归档看板</span>
            <span className="major-ratio-badge">{archivedBoards.length}</span>
          </button>
        </div>

        <div className="modal-body archive-center-body">
          {/* Tab 1: Daily Board Statistics */}
          {archiveCenterTab === 'daily' && (
            <div className="stats-panel">
              <div className="stats-toolbar">
                <div className="stats-today-pill">
                  <CalendarCheck2 size={14} style={{ color: 'var(--accent)' }} />
                  <span>今日 ({dailyStats.today.date})</span>
                  <strong>
                    {dailyStats.today.completed}/{dailyStats.today.total} (
                    {dailyStats.today.percentage}%)
                  </strong>
                </div>

                <div className="stats-range-group" role="group" aria-label="统计时间范围">
                  {(
                    [
                      ['7d', '近 7 天'],
                      ['30d', '近 30 天'],
                      ['all', '全部']
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`stats-range-btn${dailyRange === value ? ' active' : ''}`}
                      onClick={() => {
                        setDailyRange(value);
                        setSelectedDailyDate(null);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="stats-kpi-grid">
                <div className="stats-kpi-card">
                  <span className="stats-kpi-label">平均完成率</span>
                  <strong className="stats-kpi-value">{dailyStats.averagePercentage}%</strong>
                </div>
                <div className="stats-kpi-card">
                  <span className="stats-kpi-label">已记录天数</span>
                  <strong className="stats-kpi-value">{dailyStats.recordedDays} 天</strong>
                </div>
                <div className="stats-kpi-card">
                  <span className="stats-kpi-label">满勤天数 (100%)</span>
                  <strong className="stats-kpi-value" style={{ color: 'var(--success)' }}>
                    {dailyStats.fullCompletionDays} 天
                  </strong>
                </div>
                <div className="stats-kpi-card">
                  <span className="stats-kpi-label">
                    <Flame size={12} style={{ color: 'var(--warning)', marginRight: 3 }} />
                    连续打卡
                  </span>
                  <strong className="stats-kpi-value" style={{ color: 'var(--warning)' }}>
                    {dailyStats.currentStreak} 天
                  </strong>
                </div>
              </div>

              {dailyStats.recordedDays === 0 ? (
                <div className="major-list-empty">
                  当前时间范围内暂无历史每日归档记录。
                  <br />
                  每天本地 00:00 跨日（或次日打开软件时）会自动归档前一天的每日看板并开始统计趋势。
                </div>
              ) : (
                <>
                  <div className="stats-section">
                    <div className="stats-section-head">
                      <span>每日完成趋势（点击日期可展开当日明细）</span>
                      <span className="form-hint">最近 {dailyStats.trend.length} 个活跃日</span>
                    </div>

                    <div className="daily-trend-list">
                      {[...dailyStats.trend].reverse().map((day) => {
                        const isSelected = selectedDailyDate === day.date;
                        return (
                          <div key={day.date} className="daily-trend-item-wrap">
                            <button
                              type="button"
                              className={`daily-trend-row${isSelected ? ' selected' : ''}`}
                              onClick={() =>
                                setSelectedDailyDate(isSelected ? null : day.date)
                              }
                            >
                              <span className="daily-trend-date">{day.date}</span>
                              <div className="daily-trend-bar-track">
                                <div
                                  className="daily-trend-bar-fill"
                                  style={{
                                    width: `${day.percentage}%`,
                                    background:
                                      day.percentage === 100
                                        ? 'var(--success)'
                                        : 'var(--accent)'
                                  }}
                                />
                              </div>
                              <span className="daily-trend-metric">
                                {day.completed}/{day.total} ({day.percentage}%)
                              </span>
                              {isSelected ? (
                                <ChevronDown size={13} />
                              ) : (
                                <ChevronRight size={13} />
                              )}
                            </button>

                            {isSelected && selectedDayRecord && (
                              <div className="daily-day-snapshot">
                                {selectedDayRecord.majorTasks.map((mt) => (
                                  <div key={mt.id} className="daily-snapshot-group">
                                    <div className="daily-snapshot-major">
                                      <span
                                        className="color-dot"
                                        style={{ background: mt.color }}
                                      />
                                      <span className="daily-snapshot-major-title">
                                        {mt.title}
                                      </span>
                                      {mt.subtasks.length === 0 && (
                                        <span
                                          className={`daily-snapshot-status${
                                            mt.completed ? ' done' : ''
                                          }`}
                                        >
                                          {mt.completed ? '已完成' : '未完成'}
                                        </span>
                                      )}
                                    </div>
                                    {mt.subtasks.length > 0 && (
                                      <div className="daily-snapshot-subs">
                                        {mt.subtasks.map((st) => (
                                          <span
                                            key={st.id}
                                            className={`daily-snapshot-chip${
                                              st.completed ? ' done' : ''
                                            }`}
                                          >
                                            {st.completed ? <Check size={10} /> : null}
                                            <span>{st.title}</span>
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="stats-section">
                    <div className="stats-section-head">
                      <span>按日常任务项统计（按稳定 ID 追踪，改名不断档）</span>
                      <span className="form-hint">点阵展示最近 {dailyStats.recentDates.length} 天</span>
                    </div>

                    <div className="daily-task-stats-list">
                      {dailyStats.taskStats.map((mt) => (
                        <div key={mt.id} className="daily-task-stat-card">
                          <div className="daily-task-stat-head">
                            <span className="color-dot" style={{ background: mt.color }} />
                            <span className="daily-task-stat-title">{mt.title}</span>
                            {mt.removedFromTemplate && (
                              <span className="removed-tag">已移出模板</span>
                            )}
                            <div className="dot-matrix" aria-label="近期打卡点阵">
                              {mt.recentDots.map((dot) => (
                                <span
                                  key={dot.date}
                                  className={`dot-cell ${dot.status}`}
                                  title={`${dot.date}: ${
                                    dot.status === 'done'
                                      ? '全部完成'
                                      : dot.status === 'partial'
                                        ? '部分完成'
                                        : dot.status === 'missed'
                                          ? '未完成'
                                          : '当日无此项'
                                  }`}
                                />
                              ))}
                            </div>
                            <span className="major-ratio-badge">
                              {mt.percentage}% · {mt.completedDays}/{mt.totalDays}天
                            </span>
                          </div>

                          {mt.subtasks.length > 0 && (
                            <div className="daily-sub-stats-list">
                              {mt.subtasks.map((st) => (
                                <div key={st.id} className="daily-sub-stat-row">
                                  <span className="daily-sub-stat-title">
                                    {st.title}
                                    {st.removedFromTemplate && (
                                      <span className="removed-tag" style={{ marginLeft: 6 }}>
                                        已移出
                                      </span>
                                    )}
                                  </span>
                                  <div className="dot-matrix">
                                    {st.recentDots.map((dot) => (
                                      <span
                                        key={dot.date}
                                        className={`dot-cell ${dot.status}`}
                                        title={`${dot.date}: ${
                                          dot.status === 'done'
                                            ? '已完成'
                                            : dot.status === 'missed'
                                              ? '未完成'
                                              : '当日无此项'
                                        }`}
                                      />
                                    ))}
                                  </div>
                                  <span className="daily-sub-stat-ratio">
                                    {st.percentage}% ({st.completedDays}/{st.totalDays})
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Tab 2: Board Archived Major-Task Timeline */}
          {archiveCenterTab === 'timeline' && (
            <div className="timeline-panel">
              <div className="stats-toolbar">
                <label className="timeline-scope-label">
                  <span>查看范围：</span>
                  <select
                    className="board-select"
                    style={{ maxWidth: 260 }}
                    value={effectiveTimelineBoardId}
                    onChange={(e) => setArchiveTimelineBoardId(e.target.value)}
                    aria-label="选择时间线看板范围"
                  >
                    <option value="all">全部项目看板 ({allTimelineCount})</option>
                    {normalBoards.map((board) => (
                      <option key={board.id} value={board.id}>
                        {board.name}
                        {board.archived ? ' [已归档]' : ''} (
                        {(board.archivedMajorTasks ?? []).length})
                      </option>
                    ))}
                  </select>
                </label>

                <span className="form-hint">共 {timeline.totalCount} 个已归档大任务</span>
              </div>

              {timeline.months.length === 0 ? (
                <div className="major-list-empty">
                  该范围内暂无已归档的大任务。
                  <br />
                  在普通看板中将大任务完成至 100% 后，点击卡片底部的归档图标即可收纳到时间线。
                </div>
              ) : (
                <div className="timeline-groups">
                  {timeline.months.map((group) => (
                    <div key={group.monthKey} className="timeline-month-group">
                      <div className="timeline-month-header">{group.monthKey}</div>
                      <div className="timeline-list">
                        {group.items.map((entry) => {
                          const key = `${entry.boardId}:${entry.task.id}`;
                          const isExpanded = Boolean(expandedTimelineIds[key]);
                          return (
                            <div key={key} className="timeline-entry">
                              <span
                                className="timeline-dot"
                                style={{ background: entry.task.color }}
                              />
                              <div className="timeline-card">
                                <div className="timeline-card-top">
                                  <span
                                    className="major-accent-bar"
                                    style={{ background: entry.task.color, height: 16 }}
                                  />
                                  <span className="timeline-card-title">{entry.task.title}</span>
                                  {effectiveTimelineBoardId === 'all' && (
                                    <span className="timeline-board-badge">
                                      {entry.boardName}
                                    </span>
                                  )}
                                  <span
                                    className="major-ratio-badge"
                                    style={{
                                      color:
                                        entry.percentage === 100
                                          ? 'var(--success)'
                                          : 'var(--text-muted)'
                                    }}
                                  >
                                    {entry.subtaskTotal > 0
                                      ? `${entry.subtaskCompleted}/${entry.subtaskTotal} · ${entry.percentage}%`
                                      : `已完成 · ${entry.percentage}%`}
                                  </span>
                                </div>

                                <div className="timeline-card-footer">
                                  <div className="archived-board-meta">
                                    <span>归档于 {formatArchiveTime(entry.task.archivedAt)}</span>
                                    {entry.task.createdAt && (
                                      <>
                                        <span>·</span>
                                        <span>创建于 {formatArchiveTime(entry.task.createdAt)}</span>
                                      </>
                                    )}
                                  </div>

                                  <div className="node-chip-group">
                                    {entry.task.subtasks.length > 0 && (
                                      <button
                                        type="button"
                                        className="node-chip"
                                        onClick={() => toggleTimelineExpand(key)}
                                      >
                                        {isExpanded ? (
                                          <ChevronDown size={12} />
                                        ) : (
                                          <ChevronRight size={12} />
                                        )}
                                        <span>
                                          {isExpanded
                                            ? '收起子任务'
                                            : `子任务 (${entry.task.subtasks.length})`}
                                        </span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="node-chip primary"
                                      disabled={entry.boardArchived}
                                      onClick={() =>
                                        unarchiveMajorTask(entry.boardId, entry.task.id)
                                      }
                                      title={
                                        entry.boardArchived
                                          ? '所属看板已整体归档，请先在「已归档看板」恢复该看板'
                                          : '恢复此大任务回原看板画布'
                                      }
                                    >
                                      <ArchiveRestore size={12} />
                                      <span>恢复到画布</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="node-mini-icon danger"
                                      disabled={entry.boardArchived}
                                      onClick={() =>
                                        requestDeleteArchivedMajorTask(
                                          entry.boardId,
                                          entry.task.id
                                        )
                                      }
                                      title={
                                        entry.boardArchived
                                          ? '所属看板已归档，请先恢复看板'
                                          : '永久删除此归档大任务'
                                      }
                                      aria-label={`永久删除归档大任务 ${entry.task.title}`}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                </div>

                                {isExpanded && entry.task.subtasks.length > 0 && (
                                  <div className="timeline-subtasks">
                                    {entry.task.subtasks.map((sub) => (
                                      <div key={sub.id} className="timeline-subtask-row">
                                        {sub.completed ? (
                                          <Check
                                            size={12}
                                            style={{ color: 'var(--success)', flexShrink: 0 }}
                                          />
                                        ) : (
                                          <Circle
                                            size={12}
                                            style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                                          />
                                        )}
                                        <span>{sub.title}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Whole Archived Boards */}
          {archiveCenterTab === 'boards' && (
            <>
              {archivedBoards.length === 0 ? (
                <div className="major-list-empty">
                  暂无已归档的看板。
                  <br />
                  完成阶段性项目后，点击看板旁的归档图标即可收纳到这里。
                </div>
              ) : (
                archivedBoards.map((board) => {
                  const progress = computeBoardProgress(board.majorTasks);
                  const archivedTasksCount = (board.archivedMajorTasks ?? []).length;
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
                            活跃大任务 {progress.completedMajorTaskCount}/{progress.majorTaskCount}
                          </span>
                          {archivedTasksCount > 0 && (
                            <>
                              <span>·</span>
                              <span>已归档大任务 {archivedTasksCount}</span>
                            </>
                          )}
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
            </>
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
