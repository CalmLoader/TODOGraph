import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray,
  type Rectangle
} from 'electron';
import { promises as fs } from 'fs';
import { join } from 'path';
import { computeBoardProgress } from '../src/domain/progress';
import type {
  AiSettings,
  BreakdownMajorTaskRequest,
  ExportBackupResult,
  GenerateTasksRequest,
  ImportBackupResult,
  PickDirectoryResult,
  PinMode,
  RunBackupNowResult,
  ThemeMode,
  UpdateStorageConfigRequest,
  UpdateStorageConfigResult,
  WorkspaceData
} from '../src/domain/types';
import { AiService } from './aiService';
import { StorageManager } from './storageManager';
import { createTrayIconPng } from './trayIcon';

const NORMAL_MIN_SIZE = { width: 980, height: 640 };
const MINI_MIN_SIZE = { width: 280, height: 320 };
const DEFAULT_MINI_SIZE = { width: 332, height: 470 };

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let isCloseDialogOpen = false;
let pinMode: PinMode = 'off';
let normalBounds: Rectangle | null = null;
let miniBounds: Rectangle | null = null;
let storageManager: StorageManager;
let backupTimer: ReturnType<typeof setInterval> | null = null;
let startupBackupTimer: ReturnType<typeof setTimeout> | null = null;
const aiService = new AiService();

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

function getAppIcon() {
  return nativeImage.createFromBuffer(createTrayIconPng(64));
}

function clearBackupTimers(): void {
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
  if (startupBackupTimer) {
    clearTimeout(startupBackupTimer);
    startupBackupTimer = null;
  }
}

async function runScheduledBackup(): Promise<void> {
  if (!storageManager) return;
  const result = await storageManager.runAutoBackup();
  if (result.ok && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('storage:backupCompleted', result.config);
  }
}

function rescheduleBackupTimer(checkImmediateDue = false): void {
  clearBackupTimers();
  if (!storageManager) return;

  const config = storageManager.getConfig();
  if (!config.backup.enabled) return;

  const intervalMs = Math.max(60_000, config.backup.intervalMinutes * 60_000);

  if (checkImmediateDue && storageManager.isBackupDue()) {
    startupBackupTimer = setTimeout(() => {
      startupBackupTimer = null;
      void runScheduledBackup();
    }, 3000);
  }

  backupTimer = setInterval(() => {
    void runScheduledBackup();
  }, intervalMs);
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

function computeDefaultMiniBounds(win: BrowserWindow): Rectangle {
  const display = screen.getDisplayMatching(win.getBounds());
  const area = display.workArea;
  const width = Math.min(DEFAULT_MINI_SIZE.width, area.width - 32);
  const height = Math.min(DEFAULT_MINI_SIZE.height, area.height - 48);
  return {
    x: Math.round(area.x + area.width - width - 24),
    y: Math.round(area.y + 24),
    width,
    height
  };
}

function applyPinMode(nextMode: PinMode): PinMode {
  const validMode: PinMode =
    nextMode === 'normal' || nextMode === 'mini' ? nextMode : 'off';

  if (!mainWindow || mainWindow.isDestroyed()) {
    pinMode = validMode;
    refreshTrayMenu();
    return pinMode;
  }

  const prevMode = pinMode;

  if (validMode === 'mini' && prevMode !== 'mini') {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }
    normalBounds = mainWindow.getBounds();
    mainWindow.setMinimumSize(MINI_MIN_SIZE.width, MINI_MIN_SIZE.height);
    const target = miniBounds ?? computeDefaultMiniBounds(mainWindow);
    mainWindow.setBounds(target, true);
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    showFromTray();
  } else if (validMode !== 'mini' && prevMode === 'mini') {
    miniBounds = mainWindow.getBounds();
    mainWindow.setMinimumSize(NORMAL_MIN_SIZE.width, NORMAL_MIN_SIZE.height);
    if (normalBounds) {
      mainWindow.setBounds(normalBounds, true);
    }
    mainWindow.setAlwaysOnTop(validMode === 'normal', 'screen-saver');
    showFromTray();
  } else {
    mainWindow.setAlwaysOnTop(validMode !== 'off', 'screen-saver');
    if (validMode !== 'off') {
      showFromTray();
    }
  }

  pinMode = validMode;
  refreshTrayMenu();
  if (!mainWindow.isDestroyed()) {
    mainWindow.webContents.send('window:pinModeChanged', pinMode);
  }
  return pinMode;
}

function refreshTrayMenu(): void {
  if (!tray || tray.isDestroyed()) return;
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
      label: '取消置顶',
      type: 'radio',
      checked: pinMode === 'off',
      click: () => {
        applyPinMode('off');
      }
    },
    {
      label: '置顶（保持当前样式）',
      type: 'radio',
      checked: pinMode === 'normal',
      click: () => {
        applyPinMode('normal');
      }
    },
    {
      label: '置顶（缩略图模式）',
      type: 'radio',
      checked: pinMode === 'mini',
      click: () => {
        applyPinMode('mini');
      }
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
}

function createTray(): void {
  if (tray && !tray.isDestroyed()) return;
  const icon = getAppIcon().resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('TODOGraph');
  refreshTrayMenu();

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
    const result = await storageManager.getService().loadWorkspace();
    updateTrayTooltip(result.workspace);
    return result;
  });

  ipcMain.handle('workspace:save', async (_event, data: WorkspaceData) => {
    try {
      await storageManager.getService().saveWorkspace(data);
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
        await storageManager.getService().exportBackupToFile(result.filePath, data);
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
          const current = await storageManager.getService().loadWorkspace();
          resolvedTheme = current.workspace.theme;
        } catch {
          resolvedTheme = 'dark';
        }
      }
      const imported = await storageManager
        .getService()
        .importBackupFromFile(filePath, resolvedTheme);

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
    return storageManager.getService().loadAiSettings();
  });

  ipcMain.handle('ai:saveSettings', async (_event, settings: AiSettings) => {
    try {
      await storageManager.getService().saveAiSettings(settings);
      return { ok: true as const };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  });

  ipcMain.handle('ai:generateTasks', async (_event, request: GenerateTasksRequest) => {
    const settings = await storageManager.getService().loadAiSettings();
    return aiService.generateTasks(settings, request);
  });

  ipcMain.handle('ai:breakdownMajorTask', async (_event, request: BreakdownMajorTaskRequest) => {
    const settings = await storageManager.getService().loadAiSettings();
    return aiService.breakdownMajorTask(settings, request);
  });

  ipcMain.handle('window:getPinMode', async () => {
    return pinMode;
  });

  ipcMain.handle('window:setPinMode', async (_event, mode: PinMode) => {
    return applyPinMode(mode);
  });

  ipcMain.handle('storage:getConfig', async () => {
    return storageManager.getConfig();
  });

  ipcMain.handle(
    'storage:updateConfig',
    async (_event, request: UpdateStorageConfigRequest): Promise<UpdateStorageConfigResult> => {
      const result = await storageManager.updateConfig(request);
      if (result.ok) {
        if (result.workspace) {
          updateTrayTooltip(result.workspace);
        }
        rescheduleBackupTimer(false);
      }
      return result;
    }
  );

  ipcMain.handle(
    'storage:pickDirectory',
    async (_event, defaultPath?: string): Promise<PickDirectoryResult> => {
      const targetWindow = mainWindow ?? BrowserWindow.getFocusedWindow() ?? undefined;
      const options: Electron.OpenDialogOptions = {
        title: '选择文件夹',
        defaultPath: defaultPath || storageManager.getActiveDataDir(),
        properties: ['openDirectory', 'createDirectory']
      };
      const result = targetWindow
        ? await dialog.showOpenDialog(targetWindow, options)
        : await dialog.showOpenDialog(options);

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }
      return { canceled: false, path: result.filePaths[0] };
    }
  );

  ipcMain.handle(
    'storage:openDirectory',
    async (_event, dirPath: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      const target = dirPath.trim() || storageManager.getActiveDataDir();
      try {
        await fs.mkdir(target, { recursive: true });
        const errMsg = await shell.openPath(target);
        if (errMsg) {
          return { ok: false, error: errMsg };
        }
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    }
  );

  ipcMain.handle('storage:runBackupNow', async (): Promise<RunBackupNowResult> => {
    const result = await storageManager.runAutoBackup();
    if (result.ok && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('storage:backupCompleted', result.config);
    }
    return result;
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: NORMAL_MIN_SIZE.width,
    minHeight: NORMAL_MIN_SIZE.height,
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

  app.whenReady().then(async () => {
    const configRoot = process.env.TODOGRAPH_USER_DATA_DIR || app.getPath('userData');
    storageManager = new StorageManager(configRoot);
    await storageManager.init();
    Menu.setApplicationMenu(null);
    registerIpcHandlers();
    createTray();
    createWindow();
    rescheduleBackupTimer(true);

    app.on('activate', () => {
      showFromTray();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    clearBackupTimers();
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
