import { useEffect } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export function NoticeBanner() {
  const notice = useAppStore((s) => s.notice);
  const dismissNotice = useAppStore((s) => s.dismissNotice);

  useEffect(() => {
    if (!notice) return;
    if (notice.kind === 'error' || notice.kind === 'warning') return;
    const timer = setTimeout(() => dismissNotice(), 4500);
    return () => clearTimeout(timer);
  }, [notice, dismissNotice]);

  if (!notice) return null;

  const Icon =
    notice.kind === 'error'
      ? AlertCircle
      : notice.kind === 'warning'
        ? AlertTriangle
        : notice.kind === 'success'
          ? CheckCircle2
          : Info;

  const iconColor =
    notice.kind === 'error'
      ? 'var(--danger)'
      : notice.kind === 'warning'
        ? 'var(--warning)'
        : notice.kind === 'success'
          ? 'var(--success)'
          : 'var(--accent)';

  return (
    <div className={`toast-banner ${notice.kind}`} role="status" aria-live="polite">
      <Icon size={17} style={{ color: iconColor, flexShrink: 0, marginTop: 1 }} />
      <div className="toast-message">{notice.message}</div>
      <button
        type="button"
        className="node-mini-icon"
        onClick={dismissNotice}
        aria-label="关闭提示"
      >
        <X size={14} />
      </button>
    </div>
  );
}
