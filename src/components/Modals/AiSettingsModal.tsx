import { useEffect, useState } from 'react';
import { Eye, EyeOff, Settings2, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

const PRESETS = [
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'Ollama 本地', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5' }
] as const;

export function AiSettingsModal() {
  const isOpen = useAppStore((s) => s.isAiSettingsOpen);
  const aiSettings = useAppStore((s) => s.aiSettings);
  const closeAiSettings = useAppStore((s) => s.closeAiSettings);
  const saveAiSettings = useAppStore((s) => s.saveAiSettings);

  const [baseUrl, setBaseUrl] = useState(aiSettings.baseUrl);
  const [apiKey, setApiKey] = useState(aiSettings.apiKey);
  const [model, setModel] = useState(aiSettings.model);
  const [showKey, setShowKey] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setBaseUrl(aiSettings.baseUrl);
      setApiKey(aiSettings.apiKey);
      setModel(aiSettings.model);
      setShowKey(false);
      setValidationError(null);
    }
  }, [isOpen, aiSettings]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAiSettings();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeAiSettings]);

  if (!isOpen) return null;

  const handleSave = async () => {
    const cleanUrl = baseUrl.trim();
    const cleanModel = model.trim();
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
      setValidationError('请填写以 http:// 或 https:// 开头的合法 Base URL。');
      return;
    }
    if (!cleanModel) {
      setValidationError('请填写模型名称（Model Name）。');
      return;
    }
    setValidationError(null);
    setSaving(true);
    try {
      await saveAiSettings({
        baseUrl: cleanUrl,
        apiKey: apiKey.trim(),
        model: cleanModel
      });
    } finally {
      setSaving(false);
    }
  };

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
      <div className="modal-card">
        <div className="modal-header">
          <h2 className="modal-title">
            <Settings2 size={17} />
            <span>AI 接口配置（OpenAI 兼容）</span>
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

        <div className="modal-body">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {PRESETS.map((preset) => (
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
              仅保存在本机独立配置文件中，导出任务备份时不会包含 API Key。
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
            {saving ? '保存中...' : '保存配置'}
          </button>
        </div>
      </div>
    </div>
  );
}
