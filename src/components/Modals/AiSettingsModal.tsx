import { useEffect, useState } from 'react';
import {
  Clock,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  LayoutList,
  Loader2,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  X
} from 'lucide-react';
import {
  DEFAULT_BACKUP_INTERVAL_MINUTES,
  DEFAULT_MAX_BACKUPS,
  DEFAULT_SUBTASK_CARD_WIDTH,
  MAX_BACKUP_INTERVAL_MINUTES,
  MAX_MAX_BACKUPS,
  MAX_SUBTASK_CARD_WIDTH,
  MIN_BACKUP_INTERVAL_MINUTES,
  MIN_MAX_BACKUPS,
  MIN_SUBTASK_CARD_WIDTH
} from '../../domain/types';
import { useAppStore } from '../../store/useAppStore';

const AI_PRESETS = [
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'Ollama 本地', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5' }
] as const;

const WIDTH_PRESETS = [
  { label: '紧凑', value: 280 },
  { label: '舒适', value: 360 },
  { label: '宽屏', value: 460 },
  { label: '超宽', value: 560 }
] as const;

const BACKUP_INTERVAL_PRESETS = [
  { label: '15 分钟', value: 15 },
  { label: '30 分钟', value: 30 },
  { label: '1 小时', value: 60 },
  { label: '6 小时', value: 360 },
  { label: '24 小时', value: 1440 }
] as const;

function formatDateTime(iso: string | null): string {
  if (!iso) return '尚未执行过自动备份';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

export function AiSettingsModal() {
  const isOpen = useAppStore((s) => s.isAiSettingsOpen);
  const settingsTab = useAppStore((s) => s.settingsTab);
  const setSettingsTab = useAppStore((s) => s.setSettingsTab);
  const aiSettings = useAppStore((s) => s.aiSettings);
  const storageConfig = useAppStore((s) => s.storageConfig);
  const subtaskCardWidth = useAppStore((s) => s.workspace.subtaskCardWidth);
  const closeAiSettings = useAppStore((s) => s.closeAiSettings);
  const saveAiSettings = useAppStore((s) => s.saveAiSettings);
  const saveStorageConfig = useAppStore((s) => s.saveStorageConfig);
  const runBackupNow = useAppStore((s) => s.runBackupNow);
  const setSubtaskCardWidth = useAppStore((s) => s.setSubtaskCardWidth);
  const showNotice = useAppStore((s) => s.showNotice);

  // Display state
  const [cardWidth, setCardWidth] = useState(subtaskCardWidth || DEFAULT_SUBTASK_CARD_WIDTH);

  // Storage & auto-backup state
  const [dataDir, setDataDir] = useState('');
  const [backupEnabled, setBackupEnabled] = useState(false);
  const [backupInterval, setBackupInterval] = useState<number>(DEFAULT_BACKUP_INTERVAL_MINUTES);
  const [backupDir, setBackupDir] = useState('');
  const [maxBackups, setMaxBackups] = useState<number>(DEFAULT_MAX_BACKUPS);
  const [backingUp, setBackingUp] = useState(false);

  // AI state
  const [baseUrl, setBaseUrl] = useState(aiSettings.baseUrl);
  const [apiKey, setApiKey] = useState(aiSettings.apiKey);
  const [model, setModel] = useState(aiSettings.model);
  const [showKey, setShowKey] = useState(false);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setCardWidth(subtaskCardWidth || DEFAULT_SUBTASK_CARD_WIDTH);
      setDataDir(storageConfig?.dataDir ?? '');
      setBackupEnabled(storageConfig?.backup.enabled ?? false);
      setBackupInterval(storageConfig?.backup.intervalMinutes ?? DEFAULT_BACKUP_INTERVAL_MINUTES);
      setBackupDir(storageConfig?.backup.backupDir ?? '');
      setMaxBackups(storageConfig?.backup.maxBackups ?? DEFAULT_MAX_BACKUPS);
      setBaseUrl(aiSettings.baseUrl);
      setApiKey(aiSettings.apiKey);
      setModel(aiSettings.model);
      setShowKey(false);
      setValidationError(null);
    }
  }, [isOpen, aiSettings, subtaskCardWidth, storageConfig]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAiSettings();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeAiSettings]);

  if (!isOpen) return null;

  const handlePickDataDir = async () => {
    const res = await window.todographApi?.storage?.pickDirectory(dataDir || undefined);
    if (res && !res.canceled) {
      setDataDir(res.path);
      setValidationError(null);
    }
  };

  const handlePickBackupDir = async () => {
    const fallback = backupDir || storageConfig?.resolvedBackupDir || dataDir || undefined;
    const res = await window.todographApi?.storage?.pickDirectory(fallback);
    if (res && !res.canceled) {
      setBackupDir(res.path);
      setValidationError(null);
    }
  };

  const handleOpenFolder = async (pathToOpen: string) => {
    const res = await window.todographApi?.storage?.openDirectory(pathToOpen);
    if (res && !res.ok) {
      showNotice('error', `无法打开目录：${res.error}`);
    }
  };

  const handleBackupNow = async () => {
    setBackingUp(true);
    try {
      await runBackupNow();
    } finally {
      setBackingUp(false);
    }
  };

  const handleSave = async () => {
    const cleanUrl = baseUrl.trim();
    const cleanKey = apiKey.trim();
    const cleanModel = model.trim();
    const hasAnyAiInput = Boolean(cleanUrl || cleanKey || cleanModel);
    const aiChanged =
      cleanUrl !== aiSettings.baseUrl ||
      cleanKey !== aiSettings.apiKey ||
      cleanModel !== aiSettings.model;

    if (hasAnyAiInput) {
      if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
        setSettingsTab('ai');
        setValidationError(
          '请填写以 http:// 或 https:// 开头的合法 API Base URL（若暂不使用 AI 可全部留空）。'
        );
        return;
      }
      if (!cleanModel) {
        setSettingsTab('ai');
        setValidationError('请填写模型名称（Model Name）。');
        return;
      }
    }

    if (
      !Number.isFinite(backupInterval) ||
      backupInterval < MIN_BACKUP_INTERVAL_MINUTES ||
      backupInterval > MAX_BACKUP_INTERVAL_MINUTES
    ) {
      setSettingsTab('storage');
      setValidationError(
        `定时备份间隔需在 ${MIN_BACKUP_INTERVAL_MINUTES} 到 ${MAX_BACKUP_INTERVAL_MINUTES} 分钟之间。`
      );
      return;
    }

    if (!Number.isFinite(maxBackups) || maxBackups < MIN_MAX_BACKUPS || maxBackups > MAX_MAX_BACKUPS) {
      setSettingsTab('storage');
      setValidationError(`最多保留份数需在 ${MIN_MAX_BACKUPS} 到 ${MAX_MAX_BACKUPS} 之间。`);
      return;
    }

    const storageChanged = Boolean(
      storageConfig &&
        (dataDir.trim() !== storageConfig.dataDir ||
          backupEnabled !== storageConfig.backup.enabled ||
          Math.round(backupInterval) !== storageConfig.backup.intervalMinutes ||
          backupDir.trim() !== storageConfig.backup.backupDir ||
          Math.round(maxBackups) !== storageConfig.backup.maxBackups)
    );

    setValidationError(null);
    setSaving(true);
    try {
      const notes: string[] = [];

      if (storageChanged) {
        const storageRes = await saveStorageConfig({
          dataDir: dataDir.trim(),
          backup: {
            enabled: backupEnabled,
            intervalMinutes: Math.round(backupInterval),
            backupDir: backupDir.trim(),
            maxBackups: Math.round(maxBackups)
          }
        });
        if (!storageRes.ok) {
          setSettingsTab('storage');
          setValidationError(storageRes.error);
          return;
        }
        if (storageRes.migrated === 'migrated') {
          notes.push('已将数据迁移至新目录');
        } else if (storageRes.migrated === 'loaded_existing') {
          notes.push('已切换数据目录并加载该目录已有数据');
        } else {
          notes.push(
            backupEnabled
              ? `定时备份已更新（每 ${Math.round(backupInterval)} 分钟）`
              : '存储与备份设置已保存'
          );
        }
      }

      const widthChanged = cardWidth !== subtaskCardWidth;
      if (widthChanged) {
        setSubtaskCardWidth(cardWidth);
        notes.push(`子任务宽度 ${cardWidth}px`);
      }

      if (aiChanged) {
        const ok = await saveAiSettings({
          baseUrl: cleanUrl,
          apiKey: cleanKey,
          model: cleanModel
        });
        if (!ok) return;
        notes.push('AI 接口已保存');
      } else {
        closeAiSettings();
      }

      if (notes.length > 0) {
        showNotice('success', `设置已保存：${notes.join('，')}。`);
      }
    } finally {
      setSaving(false);
    }
  };

  const effectiveBackupPreview =
    backupDir.trim() ||
    (dataDir.trim() ? `${dataDir.trim()}\\backups` : storageConfig?.resolvedBackupDir ?? '');

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="AI 接口设置"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeAiSettings();
      }}
    >
      <div className="modal-card" style={{ maxWidth: 580 }}>
        <div className="modal-header">
          <h2 className="modal-title">
            <Settings2 size={17} />
            <span>应用设置</span>
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={closeAiSettings}
            aria-label="关闭设置"
          >
            <X size={17} />
          </button>
        </div>

        <div className="settings-tabs" role="tablist" aria-label="设置分类">
          <button
            type="button"
            role="tab"
            aria-selected={settingsTab === 'storage'}
            className={`settings-tab${settingsTab === 'storage' ? ' active' : ''}`}
            onClick={() => {
              setSettingsTab('storage');
              setValidationError(null);
            }}
          >
            <HardDrive size={14} />
            <span>存储与定时备份</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={settingsTab === 'display'}
            className={`settings-tab${settingsTab === 'display' ? ' active' : ''}`}
            onClick={() => {
              setSettingsTab('display');
              setValidationError(null);
            }}
          >
            <LayoutList size={14} />
            <span>显示与阅读</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={settingsTab === 'ai'}
            className={`settings-tab${settingsTab === 'ai' ? ' active' : ''}`}
            onClick={() => {
              setSettingsTab('ai');
              setValidationError(null);
            }}
          >
            <Sparkles size={14} />
            <span>AI 接口</span>
          </button>
        </div>

        <div className="modal-body">
          {settingsTab === 'storage' && (
            <div className="settings-section">
              <div className="form-field">
                <label className="form-label" htmlFor="storage-data-dir">
                  数据存放目录（保存 workspace.json 与 settings.json）
                </label>
                <div className="path-row">
                  <input
                    id="storage-data-dir"
                    className="form-input"
                    style={{ flex: 1 }}
                    value={dataDir}
                    onChange={(e) => setDataDir(e.target.value)}
                    placeholder={storageConfig?.defaultDataDir || '选择数据存放文件夹路径...'}
                  />
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 38 }}
                    onClick={() => void handlePickDataDir()}
                  >
                    选择文件夹
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="node-chip"
                    onClick={() =>
                      void handleOpenFolder(dataDir || storageConfig?.dataDir || '')
                    }
                  >
                    <FolderOpen size={12} />
                    <span>在资源管理器中打开</span>
                  </button>
                  {storageConfig && dataDir.trim() !== storageConfig.defaultDataDir && (
                    <button
                      type="button"
                      className="node-chip"
                      onClick={() => setDataDir(storageConfig.defaultDataDir)}
                    >
                      <RotateCcw size={12} />
                      <span>恢复默认路径</span>
                    </button>
                  )}
                </div>
                <span className="form-hint">
                  修改为新空目录时会自动迁移当前数据；若目标目录已有 TODOGraph 数据则自动加载，不会覆盖。
                </span>
              </div>

              <div className="settings-divider" />

              <div className="settings-section-title">
                <Clock size={14} style={{ color: 'var(--accent)' }} />
                <span>定时自动备份</span>
              </div>

              <label className="toggle-row">
                <input
                  id="backup-enabled"
                  type="checkbox"
                  checked={backupEnabled}
                  onChange={(e) => setBackupEnabled(e.target.checked)}
                />
                <span>启用定时自动备份（程序运行及托盘驻留期间按间隔自动保存 JSON 快照）</span>
              </label>

              <div className="form-field">
                <label className="form-label" htmlFor="backup-interval">
                  备份间隔时间（分钟）
                </label>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {BACKUP_INTERVAL_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      className={`node-chip${backupInterval === preset.value ? ' primary' : ''}`}
                      onClick={() => setBackupInterval(preset.value)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="path-row" style={{ marginTop: 4 }}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>每隔</span>
                  <input
                    id="backup-interval"
                    type="number"
                    min={MIN_BACKUP_INTERVAL_MINUTES}
                    max={MAX_BACKUP_INTERVAL_MINUTES}
                    className="form-input"
                    style={{ width: 96, height: 34 }}
                    value={backupInterval}
                    onChange={(e) => setBackupInterval(Number(e.target.value))}
                  />
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    分钟备份一次，最多保留
                  </span>
                  <input
                    id="backup-max-count"
                    type="number"
                    min={MIN_MAX_BACKUPS}
                    max={MAX_MAX_BACKUPS}
                    className="form-input"
                    style={{ width: 76, height: 34 }}
                    value={maxBackups}
                    onChange={(e) => setMaxBackups(Number(e.target.value))}
                  />
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>份</span>
                </div>
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="storage-backup-dir">
                  定时备份存放目录（留空则默认存放在数据目录下的 backups 文件夹）
                </label>
                <div className="path-row">
                  <input
                    id="storage-backup-dir"
                    className="form-input"
                    style={{ flex: 1 }}
                    value={backupDir}
                    onChange={(e) => setBackupDir(e.target.value)}
                    placeholder={effectiveBackupPreview || '默认：<数据目录>\\backups'}
                  />
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 38 }}
                    onClick={() => void handlePickBackupDir()}
                  >
                    选择文件夹
                  </button>
                </div>
              </div>

              <div className="backup-status-card">
                <div className="backup-status-info">
                  <div className="backup-status-line">
                    <strong>上次备份：</strong>
                    <span>{formatDateTime(storageConfig?.backup.lastBackupAt ?? null)}</span>
                  </div>
                  <div className="backup-status-path" title={effectiveBackupPreview}>
                    目标目录：{effectiveBackupPreview || '未初始化'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                    onClick={() => void handleOpenFolder(effectiveBackupPreview)}
                  >
                    <FolderOpen size={13} />
                    <span>打开</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                    disabled={backingUp}
                    onClick={() => void handleBackupNow()}
                  >
                    {backingUp ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
                    <span>{backingUp ? '备份中' : '立即备份'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'display' && (
            <div className="settings-section">
              <div className="form-field">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8
                  }}
                >
                  <label className="form-label" htmlFor="subtask-card-width">
                    子任务卡片宽度（一行可显示更多文字）
                  </label>
                  <span className="major-ratio-badge">{cardWidth} px</span>
                </div>

                <input
                  id="subtask-card-width"
                  type="range"
                  min={MIN_SUBTASK_CARD_WIDTH}
                  max={MAX_SUBTASK_CARD_WIDTH}
                  step={20}
                  value={cardWidth}
                  onChange={(e) => setCardWidth(Number(e.target.value))}
                  className="settings-slider"
                />

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {WIDTH_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      className={`node-chip${cardWidth === preset.value ? ' primary' : ''}`}
                      onClick={() => setCardWidth(preset.value)}
                    >
                      {preset.label} ({preset.value}px)
                    </button>
                  ))}
                </div>

                <div className="width-preview-shell">
                  <div
                    className="width-preview-card"
                    style={{ width: `min(100%, ${cardWidth}px)` }}
                  >
                    预览：在右侧任务图中一行尽量完整展示较长的子任务说明，减少换行阅读负担
                  </div>
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'ai' && (
            <div className="settings-section">
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {AI_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="node-chip"
                    onClick={() => {
                      setBaseUrl(preset.baseUrl);
                      setModel(preset.model);
                      setValidationError(null);
                    }}
                  >
                    快速填入 {preset.label}
                  </button>
                ))}
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="ai-base-url">
                  API Base URL
                </label>
                <input
                  id="ai-base-url"
                  className="form-input"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="例如：https://api.deepseek.com/v1"
                />
                <span className="form-hint">
                  请求将由桌面主进程直接发往 {'<Base URL>/chat/completions'}，不受浏览器跨域限制。
                </span>
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="ai-api-key">
                  API Key（本地模型如 Ollama 可留空）
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="ai-api-key"
                    type={showKey ? 'text' : 'password'}
                    className="form-input"
                    style={{ flex: 1 }}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-..."
                  />
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 38, padding: '0 10px' }}
                    onClick={() => setShowKey((prev) => !prev)}
                    title={showKey ? '隐藏 API Key' : '显示 API Key'}
                    aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                  >
                    {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <span className="form-hint">
                  仅保存在本机独立配置文件中，手动和定时备份均不会包含 API Key。
                </span>
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="ai-model">
                  模型名称（Model Name）
                </label>
                <input
                  id="ai-model"
                  className="form-input"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="例如：deepseek-chat / gpt-4o-mini / qwen2.5"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSave();
                  }}
                />
              </div>
            </div>
          )}

          {validationError && (
            <div style={{ fontSize: 12.5, color: 'var(--danger)' }}>{validationError}</div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={closeAiSettings}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            {saving ? '保存中...' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  );
}
