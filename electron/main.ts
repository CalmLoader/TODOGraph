import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  screen,
  shell,
  Tray,
  type Rectangle
} from 'electron';
import { promises as fs } from 'fs';
import { join, resolve } from 'path';
import { computeBoardProgress } from '../src/domain/progress';
import type {
  AiSettings,
  BreakdownMajorTaskRequest,
  CliIntegrationInfo,
  ExportBackupResult,
  GenerateTasksRequest,
  ImportBackupResult,
  PickDirectoryResult,
  PinMode,
  RunBackupNowResult,
  ThemeMode,
  UpdateStorageConfigRequest,
  UpdateStorageConfigResult,
  WorkspaceData,
  WorkspaceExternalUpdate,
  WorkspaceSaveRequest,
  WorkspaceSaveResult
} from '../src/domain/types';
import { AiService } from './aiService';
import { ControlServer } from './controlServer';
import { StorageManager } from './storageManager';
import { createTrayIconPng } from './trayIcon';
import {
  acquireWorkspaceLock,
  WorkspaceLockTimeoutError,
  type WorkspaceLockHandle
} from './workspaceLock';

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
let controlServer: ControlServer | null = null;
let configRootPath = '';
let workspaceLock: WorkspaceLockHandle | null = null;
let workspaceLockHeartbeat: ReturnType<typeof setInterval> | null = null;
let pendingCorruptRecovery: { corruptBackupPath?: string } | null = null;
let dataDirSwitchInProgress = false;
let storageOperationQueue: Promise<unknown> = Promise.resolve();
let backupTimer: ReturnType<typeof setInterval> | null = null;
let startupBackupTimer: ReturnType<typeof setTimeout> | null = null;
let dailyRolloverInterval: ReturnType<typeof setInterval> | null = null;
let dailyMidnightTimeout: ReturnType<typeof setTimeout> | null = null;
const aiService = new AiService();

/**
 * Serializes main-process workspace reads/writes/imports/data-dir switches.
 * Live control-server commands are additionally serialized through
 * ControlServer.runExclusive; the desktop session lock excludes offline CLI
 * writers for the whole lifetime of the app.
 */
function runStorageExclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = storageOperationQueue.then(task, task);
  storageOperationQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function runHostExclusive<T>(task: () => Promise<T>): Promise<T> {
  return controlServer ? controlServer.runExclusive(task) : task();
}

/**
 * Enforces the single lock acquisition order across the main process:
 *   storageOperationQueue -> controlServer.hostQueue -> service.writeQueue
 * Never acquire `runHostExclusive` outside `runStorageExclusive`.
 */
function runMainExclusive<T>(task: () => Promise<T>): Promise<T> {
  return runStorageExclusive(() => runHostExclusive(task));
}

function normalizeForCompare(pathValue: string): string {
  const resolved = resolve(pathValue);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function acquireDesktopSessionLock(dataDir: string): Promise<WorkspaceLockHandle> {
  // Wait for any in-flight offline CLI write, then hold the lock for the
  // desktop session's lifetime (heartbeat refreshed below) so offline CLI
  // writers can never race the live host.
  for (;;) {
    try {
      return await acquireWorkspaceLock(join(dataDir, 'workspace.lock'), {
        operation: 'desktop-session',
        timeoutMs: 3000
      });
    } catch (error) {
      if (!(error instanceof WorkspaceLockTimeoutError)) throw error;
      console.warn('Waiting for workspace lock held by another process...');
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    }
  }
}

function startWorkspaceLockHeartbeat(): void {
  if (workspaceLockHeartbeat) return;
  workspaceLockHeartbeat = setInterval(() => {
    const current = workspaceLock;
    if (current) {
      void current.renew();
    }
  }, 10_000);
}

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

function clearDailyRolloverTimers(): void {
  if (dailyRolloverInterval) {
    clearInterval(dailyRolloverInterval);
    dailyRolloverInterval = null;
  }
  if (dailyMidnightTimeout) {
    clearTimeout(dailyMidnightTimeout);
    dailyMidnightTimeout = null;
  }
}

async function checkDailyRolloverAndNotify(): Promise<void> {
  if (!storageManager || dataDirSwitchInProgress) return;
  try {
    const result = await runMainExclusive(() =>
      storageManager.getService().rolloverDailyIfNeeded()
    );
    if (result.rolledOver) {
      updateTrayTooltip(result.workspace);
      if (mainWindow && !mainWindow.isDestroyed()) {
        const update: WorkspaceExternalUpdate = {
          workspace: result.workspace,
          revision: result.revision,
          source: 'daily-rollover',
          op: 'daily.rollover'
        };
        mainWindow.webContents.send('workspace:externalUpdated', update);
      }
    }
  } catch (error) {
    console.error('Daily rollover check failed:', error);
  }
}

function scheduleNextMidnightRollover(): void {
  if (dailyMidnightTimeout) {
    clearTimeout(dailyMidnightTimeout);
    dailyMidnightTimeout = null;
  }
  const now = new Date();
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0);
  const delayMs = Math.max(1000, nextMidnight.getTime() - now.getTime());
  dailyMidnightTimeout = setTimeout(() => {
    void checkDailyRolloverAndNotify().finally(() => {
      scheduleNextMidnightRollover();
    });
  }, delayMs);
}

function startDailyRolloverScheduler(): void {
  clearDailyRolloverTimers();
  scheduleNextMidnightRollover();
  dailyRolloverInterval = setInterval(() => {
    void checkDailyRolloverAndNotify();
  }, 60_000);
}

async function runScheduledBackup(): Promise<void> {
  if (!storageManager) return;
  const result = await runStorageExclusive(() => storageManager.runAutoBackup());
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
    return runStorageExclusive(async () => {
      const result = await storageManager.getService().loadWorkspace();
      updateTrayTooltip(result.workspace);
      if (pendingCorruptRecovery) {
        const recovery = pendingCorruptRecovery;
        pendingCorruptRecovery = null;
        return {
          ...result,
          recoveredFromCorrupt: true,
          ...(recovery.corruptBackupPath
            ? { corruptBackupPath: recovery.corruptBackupPath }
            : {})
        };
      }
      return result;
    });
  });

  ipcMain.handle(
    'workspace:save',
    async (_event, request: WorkspaceSaveRequest): Promise<WorkspaceSaveResult> => {
      try {
        if (
          !request ||
          typeof request !== 'object' ||
          !('workspace' in request) ||
          typeof request.baseRevision !== 'string'
        ) {
          return { ok: false, error: 'Invalid save request.' };
        }
        const serviceAtReceipt = storageManager.getService();
        const switchInProgressAtReceipt = dataDirSwitchInProgress;
        return await runStorageExclusive(async () => {
          const currentService = storageManager.getService();
          if (switchInProgressAtReceipt || currentService !== serviceAtReceipt) {
            // The data directory switched (or is switching) while this renderer
            // save was queued. Applying the old workspace to the new directory
            // would clobber data, so return a conflict with the latest state.
            try {
              const latest = await currentService.loadWorkspace();
              return {
                ok: false as const,
                conflict: true as const,
                error:
                  'Workspace data directory changed while saving; the latest workspace was reloaded instead.',
                latestWorkspace: latest.workspace,
                latestRevision: latest.revision
              };
            } catch (error) {
              return {
                ok: false as const,
                error: error instanceof Error ? error.message : String(error)
              };
            }
          }
          const result = await currentService.saveWorkspace(request.workspace, {
            baseRevision: request.baseRevision
          });
          if (result.ok) {
            updateTrayTooltip(request.workspace);
          } else if (result.conflict === true) {
            updateTrayTooltip(result.latestWorkspace);
          }
          return result;
        });
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    }
  );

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
      return runStorageExclusive(async (): Promise<ImportBackupResult> => {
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
          workspace: imported.workspace,
          revision: imported.revision
        };
      });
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
      return runMainExclusive(async () => {
          const rawDir = request.dataDir.trim();
          const targetDataDir = rawDir ? resolve(rawDir) : resolve(configRootPath);
          const currentDataDir = storageManager.getActiveDataDir();
          const targetChanged =
            normalizeForCompare(targetDataDir) !== normalizeForCompare(currentDataDir);

          if (targetChanged) {
            // Renderer saves received during the switch are rejected instead of
            // letting an old workspace overwrite the newly active directory.
            dataDirSwitchInProgress = true;
          }

          try {
            let targetLock: WorkspaceLockHandle | null = null;
            if (targetChanged) {
              try {
                targetLock = await acquireWorkspaceLock(
                  join(targetDataDir, 'workspace.lock'),
                  { operation: 'desktop-session', timeoutMs: 10_000 }
                );
              } catch (error) {
                if (error instanceof WorkspaceLockTimeoutError) {
                  return {
                    ok: false,
                    error: '目标数据目录正在被其他进程（如 CLI）写入，请稍后重试。'
                  };
                }
                return {
                  ok: false,
                  error: error instanceof Error ? error.message : String(error)
                };
              }
            }

            let result: UpdateStorageConfigResult;
            try {
              result = await storageManager.updateConfig(request, {
                lockTarget: false
              });
            } catch (error) {
              await targetLock?.release().catch(() => undefined);
              console.error('Failed to switch workspace data directory:', error);
              return {
                ok: false,
                error: error instanceof Error ? error.message : String(error)
              };
            }

            if (!result.ok) {
              await targetLock?.release();
              return result;
            }

            if (targetLock) {
              // The source lock is held for the session; swap to the new
              // directory's session lock only after the migration succeeded.
              workspaceLock?.releaseSync();
              workspaceLock = targetLock;
              targetLock = null;
            }

            try {
              if (result.workspace) {
                updateTrayTooltip(result.workspace);
              }
            } catch {
              // Tray may already be destroyed during shutdown.
            }

            try {
              await controlServer?.updateRuntime();
            } catch (error) {
              console.error('Failed to update control runtime descriptor:', error);
              // Fail safe: stop advertising a channel whose dataDir may be stale.
              try {
                await controlServer?.close();
              } catch {
                // Ignore close failures.
              }
              controlServer = null;
            }
            try {
              rescheduleBackupTimer(false);
            } catch (error) {
              console.error('Failed to reschedule backup timer:', error);
            }
            return result;
          } finally {
            if (targetChanged) {
              dataDirSwitchInProgress = false;
            }
          }
      });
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
    const result = await runStorageExclusive(() => storageManager.runAutoBackup());
    if (result.ok && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('storage:backupCompleted', result.config);
    }
    return result;
  });

  ipcMain.handle('cli:getInfo', async (): Promise<CliIntegrationInfo> => {
    return {
      channelActive: Boolean(controlServer?.isRunning()),
      dataDir: storageManager.getActiveDataDir(),
      configRoot: configRootPath,
      appVersion: app.getVersion(),
      runtimeFile: join(configRootPath, 'runtime.json'),
      commands: [
        'todograph.exe status --json',
        'todograph.exe daily show --json',
        'todograph.exe daily stats --range 30d --json',
        'todograph.exe board list --json',
        'todograph.exe task list --board "看板名" --json',
        'todograph.exe task add "新任务" --board "看板名" --json',
        'todograph.exe task archive "任务名" --board "看板名" --json',
        'todograph.exe task copy "任务名" --new-board "副本看板" --json',
        'todograph.exe undo --json'
      ]
    };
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

  mainWindow.on('focus', () => {
    void checkDailyRolloverAndNotify();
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
    configRootPath = configRoot;
    storageManager = new StorageManager(configRoot);
    await storageManager.init();

    // Wait for any in-flight offline CLI write, then hold the session lock for
    // the entire lifetime of the desktop app (heartbeat refreshed while alive).
    try {
      workspaceLock = await acquireDesktopSessionLock(storageManager.getActiveDataDir());
    } catch (error) {
      console.error('Failed to acquire workspace lock on startup:', error);
      dialog.showErrorBox(
        'TODOGraph 启动失败',
        `无法锁定工作区：${error instanceof Error ? error.message : String(error)}`
      );
      app.quit();
      return;
    }
    startWorkspaceLockHeartbeat();

    try {
      const preload = await storageManager.getService().loadWorkspace();
      if (preload.recoveredFromCorrupt) {
        pendingCorruptRecovery = {
          ...(preload.corruptBackupPath
            ? { corruptBackupPath: preload.corruptBackupPath }
            : {})
        };
      }
    } catch (error) {
      console.error('Failed to preload workspace during startup:', error);
    }

    controlServer = new ControlServer({
      configRoot,
      appVersion: app.getVersion(),
      getStorageService: () => storageManager.getService(),
      getDataDir: () => storageManager.getActiveDataDir(),
      onWorkspaceCommitted: ({ workspace, revision, op }) => {
        updateTrayTooltip(workspace);
        if (mainWindow && !mainWindow.isDestroyed()) {
          const update: WorkspaceExternalUpdate = {
            workspace,
            revision,
            source: op === 'daily.rollover' ? 'daily-rollover' : 'cli',
            ...(op ? { op } : {})
          };
          mainWindow.webContents.send('workspace:externalUpdated', update);
        }
      }
    });
    try {
      await controlServer.start();
    } catch (error) {
      console.error('Failed to start control server:', error);
      controlServer = null;
    }

    Menu.setApplicationMenu(null);
    registerIpcHandlers();
    createTray();
    createWindow();
    rescheduleBackupTimer(true);
    startDailyRolloverScheduler();

    powerMonitor.on('resume', () => {
      void checkDailyRolloverAndNotify();
      scheduleNextMidnightRollover();
    });

    app.on('activate', () => {
      showFromTray();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    clearBackupTimers();
    clearDailyRolloverTimers();
    if (workspaceLockHeartbeat) {
      clearInterval(workspaceLockHeartbeat);
      workspaceLockHeartbeat = null;
    }
    controlServer?.closeSync();
    controlServer = null;
    workspaceLock?.releaseSync();
    workspaceLock = null;
    if (tray && !tray.isDestroyed()) {
      tray.destroy();
      tray = null;
    }
  });

  process.on('exit', () => {
    try {
      workspaceLock?.releaseSync();
    } catch {
      // Best-effort lock cleanup on process exit.
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
