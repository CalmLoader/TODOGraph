import { contextBridge, ipcRenderer } from 'electron';
import type {
  AiSettings,
  BreakdownMajorTaskRequest,
  GenerateTasksRequest,
  PinMode,
  StorageConfig,
  TodographApi,
  UpdateStorageConfigRequest,
  WorkspaceData,
  WorkspaceExternalUpdate,
  WorkspaceSaveRequest
} from '../src/domain/types';

const api: TodographApi = {
  workspace: {
    load: () => ipcRenderer.invoke('workspace:load'),
    save: (request: WorkspaceSaveRequest) => ipcRenderer.invoke('workspace:save', request),
    exportBackup: (data: WorkspaceData) => ipcRenderer.invoke('workspace:exportBackup', data),
    importBackup: () => ipcRenderer.invoke('workspace:importBackup'),
    onExternalUpdated: (listener: (update: WorkspaceExternalUpdate) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, update: WorkspaceExternalUpdate) =>
        listener(update);
      ipcRenderer.on('workspace:externalUpdated', handler);
      return () => {
        ipcRenderer.removeListener('workspace:externalUpdated', handler);
      };
    }
  },
  ai: {
    getSettings: () => ipcRenderer.invoke('ai:getSettings'),
    saveSettings: (settings: AiSettings) => ipcRenderer.invoke('ai:saveSettings', settings),
    generateTasks: (request: GenerateTasksRequest) =>
      ipcRenderer.invoke('ai:generateTasks', request),
    breakdownMajorTask: (request: BreakdownMajorTaskRequest) =>
      ipcRenderer.invoke('ai:breakdownMajorTask', request)
  },
  window: {
    getPinMode: () => ipcRenderer.invoke('window:getPinMode'),
    setPinMode: (mode: PinMode) => ipcRenderer.invoke('window:setPinMode', mode),
    onPinModeChanged: (listener: (mode: PinMode) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, mode: PinMode) => listener(mode);
      ipcRenderer.on('window:pinModeChanged', handler);
      return () => {
        ipcRenderer.removeListener('window:pinModeChanged', handler);
      };
    }
  },
  storage: {
    getConfig: () => ipcRenderer.invoke('storage:getConfig'),
    updateConfig: (request: UpdateStorageConfigRequest) =>
      ipcRenderer.invoke('storage:updateConfig', request),
    pickDirectory: (defaultPath?: string) =>
      ipcRenderer.invoke('storage:pickDirectory', defaultPath),
    openDirectory: (dirPath: string) => ipcRenderer.invoke('storage:openDirectory', dirPath),
    runBackupNow: () => ipcRenderer.invoke('storage:runBackupNow'),
    onBackupCompleted: (listener: (config: StorageConfig) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, config: StorageConfig) =>
        listener(config);
      ipcRenderer.on('storage:backupCompleted', handler);
      return () => {
        ipcRenderer.removeListener('storage:backupCompleted', handler);
      };
    }
  },
  cli: {
    getInfo: () => ipcRenderer.invoke('cli:getInfo')
  }
};

contextBridge.exposeInMainWorld('todographApi', api);
