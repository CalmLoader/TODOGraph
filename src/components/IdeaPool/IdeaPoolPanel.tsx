import { useState } from 'react';
import {
  ArrowRightCircle,
  Check,
  Lightbulb,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { AutoResizeTextarea } from '../Common/AutoResizeTextarea';

function formatIdeaTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${month}-${day} ${hours}:${minutes}`;
}

export function IdeaPoolPanel() {
  const ideas = useAppStore((s) => s.workspace.ideas ?? []);
  const addIdea = useAppStore((s) => s.addIdea);
  const updateIdea = useAppStore((s) => s.updateIdea);
  const requestDeleteIdea = useAppStore((s) => s.requestDeleteIdea);
  const promoteIdeaToMajorTask = useAppStore((s) => s.promoteIdeaToMajorTask);
  const requestAiGenerateTasks = useAppStore((s) => s.requestAiGenerateTasks);
  const aiLoading = useAppStore((s) => s.aiLoading);
  const setIdeaPoolOpen = useAppStore((s) => s.setIdeaPoolOpen);

  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const handleAdd = () => {
    const cleaned = draft.trim();
    if (!cleaned) return;
    addIdea(cleaned);
    setDraft('');
  };

  const startEdit = (id: string, content: string) => {
    setEditingId(id);
    setEditDraft(content);
  };

  const commitEdit = () => {
    if (!editingId) return;
    const cleaned = editDraft.trim();
    if (cleaned) {
      updateIdea(editingId, cleaned);
    }
    setEditingId(null);
    setEditDraft('');
  };

  return (
    <aside className="idea-panel" aria-label="灵感池记录编辑区">
      <div className="idea-panel-header">
        <div className="idea-panel-title">
          <Lightbulb size={16} style={{ color: 'var(--warning)' }} />
          <span>灵感池</span>
          <span className="major-ratio-badge">{ideas.length}</span>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setIdeaPoolOpen(false)}
          title="收起灵感池"
          aria-label="收起灵感池"
        >
          <X size={16} />
        </button>
      </div>

      <div className="idea-composer">
        <textarea
          className="idea-textarea"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="随时记下零散想法、待验证点子或需求草稿... (Ctrl+Enter 快速记录)"
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
        />
        <div className="idea-composer-footer">
          <span className="idea-hint">自动本地保存，支持一键转任务</span>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 30, padding: '0 11px', fontSize: 12 }}
            disabled={!draft.trim()}
            onClick={handleAdd}
          >
            <Plus size={14} />
            <span>记录灵感</span>
          </button>
        </div>
      </div>

      <div className="idea-list">
        {ideas.length === 0 ? (
          <div className="major-list-empty">
            灵感池还是空的。
            <br />
            在上方输入任何想法，随时编辑或转为任务图节点。
          </div>
        ) : (
          ideas.map((idea) => {
            const isEditing = editingId === idea.id;
            return (
              <div key={idea.id} className="idea-card">
                {isEditing ? (
                  <div className="idea-edit-box">
                    <AutoResizeTextarea
                      className="idea-textarea"
                      minHeight={74}
                      style={{ maxHeight: 280, overflowY: 'auto' }}
                      autoFocus
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault();
                          commitEdit();
                        }
                        if (e.key === 'Escape') {
                          setEditingId(null);
                          setEditDraft('');
                        }
                      }}
                    />
                    <div className="idea-edit-actions">
                      <button
                        type="button"
                        className="node-chip"
                        onClick={() => {
                          setEditingId(null);
                          setEditDraft('');
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="node-chip primary"
                        disabled={!editDraft.trim()}
                        onClick={commitEdit}
                      >
                        <Check size={12} />
                        <span>保存</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div
                      className="idea-content"
                      onDoubleClick={() => startEdit(idea.id, idea.content)}
                      title="双击编辑灵感"
                    >
                      {idea.content}
                    </div>
                    <div className="idea-card-footer">
                      <span className="idea-time">{formatIdeaTime(idea.updatedAt)}</span>
                      <div className="node-chip-group">
                        <button
                          type="button"
                          className="node-chip"
                          onClick={() => promoteIdeaToMajorTask(idea.id)}
                          title="转为当前看板的大任务"
                        >
                          <ArrowRightCircle size={12} />
                          <span>转大任务</span>
                        </button>
                        <button
                          type="button"
                          className="node-chip ai"
                          disabled={aiLoading}
                          onClick={() => void requestAiGenerateTasks(idea.content)}
                          title="用 AI 将此灵感拆解成任务图"
                        >
                          <Sparkles size={12} />
                          <span>AI 拆解</span>
                        </button>
                        <button
                          type="button"
                          className="node-mini-icon"
                          onClick={() => startEdit(idea.id, idea.content)}
                          title="编辑灵感"
                          aria-label="编辑灵感"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="node-mini-icon danger"
                          onClick={() => requestDeleteIdea(idea.id)}
                          title="删除灵感"
                          aria-label="删除灵感"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
