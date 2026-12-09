import { useEffect } from 'react';
import { TaskGraphCanvas } from './components/GraphCanvas/TaskGraphCanvas';
import { LeftSidebar } from './components/LeftSidebar/LeftSidebar';
import { AiPreviewModal } from './components/Modals/AiPreviewModal';
import { AiSettingsModal } from './components/Modals/AiSettingsModal';
import { ConfirmDeleteModal } from './components/Modals/ConfirmDeleteModal';
import { NoticeBanner } from './components/Modals/NoticeBanner';
import { useAppStore } from './store/useAppStore';

export function App() {
  const theme = useAppStore((s) => s.workspace.theme);
  const hydrate = useAppStore((s) => s.hydrate);
  const flushSave = useAppStore((s) => s.flushSave);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      void flushSave();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [flushSave]);

  return (
    <div className="app-shell" data-theme={theme}>
      <LeftSidebar />
      <TaskGraphCanvas />
      <AiSettingsModal />
      <AiPreviewModal />
      <ConfirmDeleteModal />
      <NoticeBanner />
    </div>
  );
}
