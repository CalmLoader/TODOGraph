import { useEffect, type CSSProperties } from 'react';
import { TaskGraphCanvas } from './components/GraphCanvas/TaskGraphCanvas';
import { IdeaPoolPanel } from './components/IdeaPool/IdeaPoolPanel';
import { LeftSidebar } from './components/LeftSidebar/LeftSidebar';
import { MiniPinnedView } from './components/MiniView/MiniPinnedView';
import { AiPreviewModal } from './components/Modals/AiPreviewModal';
import { AiSettingsModal } from './components/Modals/AiSettingsModal';
import { ArchivedBoardsModal } from './components/Modals/ArchivedBoardsModal';
import { ConfirmDeleteModal } from './components/Modals/ConfirmDeleteModal';
import { NoticeBanner } from './components/Modals/NoticeBanner';
import { DEFAULT_SUBTASK_CARD_WIDTH } from './domain/types';
import { useAppStore } from './store/useAppStore';

export function App() {
  const theme = useAppStore((s) => s.workspace.theme);
  const subtaskCardWidth = useAppStore(
    (s) => s.workspace.subtaskCardWidth ?? DEFAULT_SUBTASK_CARD_WIDTH
  );
  const pinMode = useAppStore((s) => s.pinMode);
  const isIdeaPoolOpen = useAppStore((s) => s.isIdeaPoolOpen);
  const hydrate = useAppStore((s) => s.hydrate);
  const flushSave = useAppStore((s) => s.flushSave);
  const syncPinMode = useAppStore((s) => s.syncPinMode);
  const syncStorageConfig = useAppStore((s) => s.syncStorageConfig);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const unsubPin = window.todographApi?.window?.onPinModeChanged((mode) => {
      syncPinMode(mode);
    });
    const unsubBackup = window.todographApi?.storage?.onBackupCompleted((config) => {
      syncStorageConfig(config);
    });
    return () => {
      unsubPin?.();
      unsubBackup?.();
    };
  }, [syncPinMode, syncStorageConfig]);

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

  const shellStyle = {
    '--subtask-card-width': `${subtaskCardWidth}px`
  } as CSSProperties;

  return (
    <div
      className={`app-shell${pinMode === 'mini' ? ' is-mini' : ''}`}
      data-theme={theme}
      style={shellStyle}
    >
      {pinMode === 'mini' ? (
        <MiniPinnedView />
      ) : (
        <>
          <LeftSidebar />
          <TaskGraphCanvas />
          {isIdeaPoolOpen && <IdeaPoolPanel />}
        </>
      )}
      <AiSettingsModal />
      <AiPreviewModal />
      <ArchivedBoardsModal />
      <ConfirmDeleteModal />
      <NoticeBanner />
    </div>
  );
}
