import { contextBridge, ipcRenderer } from 'electron';
import type {
  AiSettings,
  BreakdownMajorTaskRequest,
  GenerateTasksRequest,
  PinMode,
  TodographApi,
  WorkspaceData
} from '../src/domain/types';

const api: TodographApi = {
  workspace: {
    load: () => ipcRenderer.invoke('workspace:load'),
    save: (data: WorkspaceData) => ipcRenderer.invoke('workspace:save', data),
    exportBackup: (data: WorkspaceData) => ipcRenderer.invoke('workspace:exportBackup', data),
    importBackup: () => ipcRenderer.invoke('workspace:importBackup')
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
  }
};

contextBridge.exposeInMainWorld('todographApi', api);
