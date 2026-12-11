import type { BoardProgress } from '../../domain/progress';
import { useAppStore } from '../../store/useAppStore';

interface CircularProgressRingProps {
  progress: BoardProgress;
  compact?: boolean;
}

const CX = 100;
const CY = 100;
const RADIUS = 76;
const BASE_STROKE = 14;
const HOVER_STROKE = 17;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad)
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string {
  const span = endDeg - startDeg;
  if (span <= 0.01) return '';
  const clampedEnd = span >= 359.9 ? startDeg + 359.9 : endDeg;
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, clampedEnd);
  const largeArcFlag = clampedEnd - startDeg > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function CircularProgressRing({ progress, compact = false }: CircularProgressRingProps) {
  const hoveredMajorTaskId = useAppStore((s) => s.hoveredMajorTaskId);
  const setHoveredMajorTaskId = useAppStore((s) => s.setHoveredMajorTaskId);
  const requestFocusMajorTask = useAppStore((s) => s.requestFocusMajorTask);

  const hoveredSegment = hoveredMajorTaskId
    ? progress.segments.find((seg) => seg.majorTaskId === hoveredMajorTaskId) ?? null
    : null;

  const gapDeg = progress.segments.length > 1 ? 3.2 : 0;

  return (
    <section
      className={`ring-section${compact ? ' compact' : ''}`}
      aria-label="总完成进度"
    >
      <div className="ring-wrapper">
        <svg className="ring-svg" viewBox="0 0 200 200">
          {/* Base background track */}
          <circle
            cx={CX}
            cy={CY}
            r={RADIUS}
            fill="none"
            stroke="var(--ring-track)"
            strokeWidth={BASE_STROKE}
          />

          {progress.segments.map((seg) => {
            const rawStart = seg.startFraction * 360;
            const rawEnd = seg.endFraction * 360;
            const rawCompEnd = seg.completedEndFraction * 360;

            const segSpan = rawEnd - rawStart;
            const effectiveGap = Math.min(gapDeg, Math.max(0, segSpan - 2));
            const startDeg = rawStart + effectiveGap / 2;
            const endDeg = rawEnd - effectiveGap / 2;
            const completedSpan =
              seg.total > 0 ? ((endDeg - startDeg) * seg.completed) / seg.total : 0;
            const completedEndDeg = startDeg + completedSpan;

            const isHovered = hoveredMajorTaskId === seg.majorTaskId;
            const isDimmed = hoveredMajorTaskId !== null && !isHovered;
            const strokeWidth = isHovered ? HOVER_STROKE : BASE_STROKE;
            const isSingleFull =
              progress.segments.length === 1 && seg.completed === seg.total && seg.total > 0;

            const trackPath =
              progress.segments.length === 1
                ? ''
                : describeArc(CX, CY, RADIUS, startDeg, endDeg);
            const fillPath =
              !isSingleFull && rawCompEnd > rawStart
                ? describeArc(CX, CY, RADIUS, startDeg, completedEndDeg)
                : '';

            return (
              <g
                key={seg.majorTaskId}
                onMouseEnter={() => setHoveredMajorTaskId(seg.majorTaskId)}
                onMouseLeave={() => setHoveredMajorTaskId(null)}
                onClick={() => requestFocusMajorTask(seg.majorTaskId)}
              >
                {trackPath ? (
                  <path
                    className="ring-segment"
                    d={trackPath}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={strokeWidth}
                    strokeLinecap="round"
                    opacity={isDimmed ? 0.1 : 0.22}
                  />
                ) : (
                  <circle
                    className="ring-segment"
                    cx={CX}
                    cy={CY}
                    r={RADIUS}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={strokeWidth}
                    opacity={isDimmed ? 0.1 : 0.22}
                  />
                )}

                {isSingleFull ? (
                  <circle
                    className="ring-segment"
                    cx={CX}
                    cy={CY}
                    r={RADIUS}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={strokeWidth}
                    opacity={isDimmed ? 0.28 : 1}
                    style={{
                      filter: isHovered ? `drop-shadow(0 0 8px ${seg.color})` : undefined
                    }}
                  />
                ) : (
                  fillPath && (
                    <path
                      className="ring-segment"
                      d={fillPath}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth={strokeWidth}
                      strokeLinecap="round"
                      opacity={isDimmed ? 0.28 : 1}
                      style={{
                        filter: isHovered ? `drop-shadow(0 0 8px ${seg.color})` : undefined
                      }}
                    />
                  )
                )}
              </g>
            );
          })}
        </svg>

        <div className="ring-center">
          <div className="ring-percent">{progress.percentage}%</div>
          <div className="ring-ratio">
            {progress.completed} / {progress.total}
          </div>
          <div
            className="ring-subtitle"
            style={{ color: hoveredSegment ? hoveredSegment.color : undefined }}
            title={
              hoveredSegment
                ? `${hoveredSegment.title} (${hoveredSegment.completed}/${hoveredSegment.total}, ${hoveredSegment.percentage}%)`
                : undefined
            }
          >
            {hoveredSegment
              ? `${hoveredSegment.title} · ${hoveredSegment.percentage}%`
              : progress.total === 0
                ? '暂无任务'
                : '总完成进度'}
          </div>
        </div>
      </div>

      <div className="stats-strip">
        <div className="stat-pill">
          <div className="stat-value done">{progress.completed}</div>
          <div className="stat-label">已完成</div>
        </div>
        <div className="stat-pill">
          <div className="stat-value">{progress.remaining}</div>
          <div className="stat-label">待完成</div>
        </div>
        <div className="stat-pill" title="已完成大任务数 / 总大任务数">
          <div
            className={`stat-value${progress.majorTaskCount > 0 && progress.completedMajorTaskCount === progress.majorTaskCount ? ' done' : ''}`}
          >
            {progress.completedMajorTaskCount}/{progress.majorTaskCount}
          </div>
          <div className="stat-label">大任务</div>
        </div>
      </div>
    </section>
  );
}
