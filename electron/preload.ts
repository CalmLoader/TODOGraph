import { contextBridge, ipcRenderer } from 'electron';
import type {
  AiSettings,
  BreakdownMajorTaskRequest,
  GenerateTasksRequest,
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
  }
};

contextBridge.exposeInMainWorld('todographApi', api);
