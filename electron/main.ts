import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Tray } from 'electron';
import { join } from 'path';
import { computeBoardProgress } from '../src/domain/progress';
import type {
  AiSettings,
  BreakdownMajorTaskRequest,
  ExportBackupResult,
  GenerateTasksRequest,
  ImportBackupResult,
  ThemeMode,
  WorkspaceData
} from '../src/domain/types';
import { AiService } from './aiService';
import { LocalStorageService } from './storage';
import { createTrayIconPng } from './trayIcon';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let isCloseDialogOpen = false;
let storageService: LocalStorageService;
const aiService = new AiService();

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function getAppIcon() {
  return nativeImage.createFromBuffer(createTrayIconPng(64));
}

function updateTrayTooltip(workspace: WorkspaceData): void {
  if (!tray || tray.isDestroyed()) return;
  const activeBoard =
    workspace.boards.find((b) => b.id === workspace.activeBoardId) ?? workspace.boards[0];
  if (!activeBoard) {
    tray.setToolTip('TODOGraph');
    return;
  }
  const progress = computeBoardProgress(activeBoard.majorTasks);
  tray.setToolTip(
    `TODOGraph · ${activeBoard.name} (${progress.percentage}% · ${progress.completed}/${progress.total})`
  );
}

function hideToTray(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setSkipTaskbar(true);
  mainWindow.hide();
}

function showFromTray(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  mainWindow.setSkipTaskbar(false);
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

function createTray(): void {
  if (tray && !tray.isDestroyed()) return;
  const icon = getAppIcon().resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('TODOGraph');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示主窗口',
      click: () => showFromTray()
    },
    {
      label: '最小化到托盘',
      click: () => hideToTray()
    },
    { type: 'separator' },
    {
      label: '退出 TODOGraph',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(contextMenu);

  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
      return;
    }
    if (!mainWindow.isVisible() || mainWindow.isMinimized()) {
      showFromTray();
    } else if (!mainWindow.isFocused()) {
      mainWindow.show();
      mainWindow.focus();
    } else {
      hideToTray();
    }
  });

  tray.on('double-click', () => {
    showFromTray();
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('workspace:load', async () => {
    const result = await storageService.loadWorkspace();
    updateTrayTooltip(result.workspace);
    return result;
  });

  ipcMain.handle('workspace:save', async (_event, data: WorkspaceData) => {
    try {
      await storageService.saveWorkspace(data);
      updateTrayTooltip(data);
      return { ok: true as const };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });

  ipcMain.handle(
    'workspace:exportBackup',
    async (_event, data: WorkspaceData): Promise<ExportBackupResult> => {
      const targetWindow = mainWindow ?? BrowserWindow.getFocusedWindow() ?? undefined;
      const defaultName = `todograph-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const result = targetWindow
        ? await dialog.showSaveDialog(targetWindow, {
            title: '导出 TODOGraph 备份',
            defaultPath: defaultName,
            filters: [{ name: 'JSON Backup', extensions: ['json'] }]
          })
        : await dialog.showSaveDialog({
            title: '导出 TODOGraph 备份',
            defaultPath: defaultName,
            filters: [{ name: 'JSON Backup', extensions: ['json'] }]
          });

      if (result.canceled || !result.filePath) {
        return { canceled: true };
      }

      try {
        await storageService.exportBackupToFile(result.filePath, data);
        return { canceled: false, ok: true, filePath: result.filePath };
      } catch (error) {
        return {
          canceled: false,
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    }
  );

  ipcMain.handle(
    'workspace:importBackup',
    async (_event, fallbackTheme?: ThemeMode): Promise<ImportBackupResult> => {
      const targetWindow = mainWindow ?? BrowserWindow.getFocusedWindow() ?? undefined;
      const result = targetWindow
        ? await dialog.showOpenDialog(targetWindow, {
            title: '导入 TODOGraph 备份',
            properties: ['openFile'],
            filters: [{ name: 'JSON Backup', extensions: ['json'] }]
          })
        : await dialog.showOpenDialog({
            title: '导入 TODOGraph 备份',
            properties: ['openFile'],
            filters: [{ name: 'JSON Backup', extensions: ['json'] }]
          });

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }

      const filePath = result.filePaths[0];
      let resolvedTheme: ThemeMode = fallbackTheme ?? 'dark';
      if (!fallbackTheme) {
        try {
          const current = await storageService.loadWorkspace();
          resolvedTheme = current.workspace.theme;
        } catch {
          resolvedTheme = 'dark';
        }
      }
      const imported = await storageService.importBackupFromFile(filePath, resolvedTheme);

      if (!imported.ok) {
        return { canceled: false, ok: false, error: imported.error };
      }

      updateTrayTooltip(imported.workspace);

      return {
        canceled: false,
        ok: true,
        filePath,
        workspace: imported.workspace
      };
    }
  );

  ipcMain.handle('ai:getSettings', async () => {
    return storageService.loadAiSettings();
  });

  ipcMain.handle('ai:saveSettings', async (_event, settings: AiSettings) => {
    try {
      await storageService.saveAiSettings(settings);
      return { ok: true as const };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });

  ipcMain.handle('ai:generateTasks', async (_event, request: GenerateTasksRequest) => {
    const settings = await storageService.loadAiSettings();
    return aiService.generateTasks(settings, request);
  });

  ipcMain.handle('ai:breakdownMajorTask', async (_event, request: BreakdownMajorTaskRequest) => {
    const settings = await storageService.loadAiSettings();
    return aiService.breakdownMajorTask(settings, request);
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    title: 'TODOGraph',
    icon: getAppIcon(),
    backgroundColor: '#0b1120',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('minimize', () => {
    hideToTray();
  });

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    if (isCloseDialogOpen || !mainWindow || mainWindow.isDestroyed()) return;

    isCloseDialogOpen = true;
    void dialog
      .showMessageBox(mainWindow, {
        type: 'question',
        title: '关闭 TODOGraph',
        message: '请选择关闭窗口后的操作',
        detail: '隐藏到托盘后可在右下角系统托盘点击图标随时恢复窗口。',
        buttons: ['隐藏到托盘', '直接退出', '取消'],
        defaultId: 0,
        cancelId: 2,
        noLink: true
      })
      .then(({ response }) => {
        isCloseDialogOpen = false;
        if (response === 0) {
          hideToTray();
        } else if (response === 1) {
          isQuitting = true;
          app.quit();
        }
      })
      .catch(() => {
        isCloseDialogOpen = false;
      });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    showFromTray();
  });

  app.whenReady().then(() => {
    const dataDir = process.env.TODOGRAPH_USER_DATA_DIR || app.getPath('userData');
    storageService = new LocalStorageService(dataDir);
    Menu.setApplicationMenu(null);
    registerIpcHandlers();
    createTray();
    createWindow();

    app.on('activate', () => {
      showFromTray();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (tray && !tray.isDestroyed()) {
      tray.destroy();
      tray = null;
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
