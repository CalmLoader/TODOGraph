import { useState } from 'react';
import { Check, Loader2, Plus, Sparkles, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export function AiQuickAddDock() {
  const addMajorTask = useAppStore((s) => s.addMajorTask);
  const requestFocusMajorTask = useAppStore((s) => s.requestFocusMajorTask);
  const requestAiGenerateTasks = useAppStore((s) => s.requestAiGenerateTasks);
  const aiLoading = useAppStore((s) => s.aiLoading);
  const aiLoadingMajorTaskId = useAppStore((s) => s.aiLoadingMajorTaskId);

  const [prompt, setPrompt] = useState('');
  const [manualAdding, setManualAdding] = useState(false);
  const [manualTitle, setManualTitle] = useState('');

  const isGlobalAiLoading = aiLoading && aiLoadingMajorTaskId === null;

  const handleAiGenerate = async () => {
    const cleaned = prompt.trim();
    if (!cleaned || aiLoading) return;
    await requestAiGenerateTasks(cleaned);
    setPrompt('');
  };

  const handleManualSubmit = () => {
    const cleaned = manualTitle.trim();
    if (!cleaned) {
      setManualAdding(false);
      return;
    }
    const id = addMajorTask(cleaned);
    setManualTitle('');
    setManualAdding(false);
    if (id) {
      requestFocusMajorTask(id);
    }
  };

  return (
    <section className="sidebar-dock" aria-label="AI 与手动添加入口">
      <textarea
        className="ai-prompt-box"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="输入目标让 AI 生成任务图，例如：准备一次周五产品发布会... (Ctrl+Enter 生成)"
        disabled={aiLoading}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            void handleAiGenerate();
          }
        }}
      />

      {manualAdding ? (
        <div className="manual-add-inline">
          <input
            className="manual-add-input"
            autoFocus
            value={manualTitle}
            placeholder="输入大任务名称，回车添加..."
            onChange={(e) => setManualTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleManualSubmit();
              if (e.key === 'Escape') {
                setManualAdding(false);
                setManualTitle('');
              }
            }}
          />
          <button
            type="button"
            className="icon-btn"
            onClick={handleManualSubmit}
            title="确认添加"
            aria-label="确认添加大任务"
          >
            <Check size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              setManualAdding(false);
              setManualTitle('');
            }}
            title="取消"
            aria-label="取消"
          >
            <X size={16} />
          </button>
        </div>
      ) : (
        <div className="dock-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setManualAdding(true)}
          >
            <Plus size={15} />
            <span>手动加任务</span>
          </button>

          <button
            type="button"
            className="btn btn-ai"
            disabled={!prompt.trim() || aiLoading}
            onClick={() => void handleAiGenerate()}
          >
            {isGlobalAiLoading ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <Sparkles size={15} />
            )}
            <span>{isGlobalAiLoading ? '生成中...' : 'AI 生成'}</span>
          </button>
        </div>
      )}
    </section>
  );
}
