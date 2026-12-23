import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import net from 'net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ControlServer,
  clearStaleRuntimeDescriptor,
  getControlPipePath,
  getRuntimeFilePath,
  readRuntimeDescriptor,
  type RuntimeDescriptor
} from '../../electron/controlServer';
import { LocalStorageService } from '../../electron/storage';
import type { CommandEnvelope } from '../../electron/workspaceHost';
import { computeWorkspaceRevision } from '../../src/domain/revision';

const tempDirs: string[] = [];
const servers: ControlServer[] = [];

async function makeTempDir(prefix = 'todograph-ctl-'): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) await server.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

function sendControlRequest(
  pipePath: string,
  payload: unknown,
  timeoutMs = 5000
): Promise<CommandEnvelope> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(pipePath);
    let buffer = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('control request timed out'));
    }, timeoutMs);
    socket.setEncoding('utf-8');
    socket.on('connect', () => {
      socket.write(`${JSON.stringify(payload)}\n`);
    });
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      const idx = buffer.indexOf('\n');
      if (idx === -1) return;
      clearTimeout(timer);
      socket.end();
      try {
        resolve(JSON.parse(buffer.slice(0, idx)) as CommandEnvelope);
      } catch (error) {
        reject(error);
      }
    });
    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function startServer(options?: {
  now?: () => Date;
}): Promise<{
  configRoot: string;
  dataDirRef: { current: string };
  service: LocalStorageService;
  server: ControlServer;
  runtime: RuntimeDescriptor;
  committed: Array<{ workspaceRevision: string; snapshotId?: string; op: string; taskTitles: string[] }>;
}> {
  const configRoot = await makeTempDir('todograph-ctl-root-');
  const dataDirRef = { current: await makeTempDir('todograph-ctl-data-') };
  const service = new LocalStorageService(dataDirRef.current);
  const committed: Array<{
    workspaceRevision: string;
    snapshotId?: string;
    op: string;
    taskTitles: string[];
  }> = [];
    const server = new ControlServer({
    configRoot,
    appVersion: '1.0.0-test',
    getStorageService: () => service,
    getDataDir: () => dataDirRef.current,
    onWorkspaceCommitted: (update) => {
      // Committed payload must always carry a workspace matching its revision.
      expect(computeWorkspaceRevision(update.workspace)).toBe(update.revision);
      committed.push({
        workspaceRevision: update.revision,
        snapshotId: update.snapshotId,
        op: update.op,
        taskTitles: update.workspace.boards[0].majorTasks.map((task) => task.title)
      });
    },
    ...(options?.now ? { now: options.now } : {})
  });
  servers.push(server);
  const runtime = await server.start();
  return { configRoot, dataDirRef, service, server, runtime, committed };
}

describe('ControlServer', () => {
  it('writes a runtime descriptor and rejects unauthenticated requests before touching workspace data', async () => {
    const { configRoot, dataDirRef, runtime, server } = await startServer();
    const descriptor = await readRuntimeDescriptor(configRoot);
    expect(descriptor).toEqual(runtime);
    expect(descriptor?.pid).toBe(process.pid);
    expect(descriptor?.dataDir).toBe(dataDirRef.current);
    expect(descriptor?.pipePath).toBe(getControlPipePath(configRoot));
    expect(descriptor && descriptor.token.length).toBeGreaterThan(16);

    const response = await sendControlRequest(runtime.pipePath, {
      token: 'wrong-token',
      op: 'task.add',
      params: { title: 'Should Not Exist' }
    });
    expect(response.ok).toBe(false);
    if (!response.ok) {
      expect(response.mode).toBe('live');
      expect(response.error.code).toBe('UNAUTHORIZED');
    }
    // Authentication failure happened before loading/creating workspace.json.
    await expect(fs.access(join(dataDirRef.current, 'workspace.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    });

    const missingToken = await sendControlRequest(runtime.pipePath, {
      op: 'status'
    });
    expect(missingToken.ok).toBe(false);
    if (!missingToken.ok) expect(missingToken.error.code).toBe('UNAUTHORIZED');

    await server.close();
    servers.splice(servers.indexOf(server), 1);
    await expect(fs.access(getRuntimeFilePath(configRoot))).rejects.toMatchObject({
      code: 'ENOENT'
    });
    expect(server.isRunning()).toBe(false);
  });

  it('serializes concurrent live writes and invokes commit hooks with snapshots', async () => {
    const { runtime, service, committed, dataDirRef } = await startServer();

    const [first, second] = await Promise.all([
      sendControlRequest(runtime.pipePath, {
        token: runtime.token,
        op: 'task.add',
        params: { title: 'Live A' }
      }),
      sendControlRequest(runtime.pipePath, {
        token: runtime.token,
        op: 'task.add',
        params: { title: 'Live B' }
      })
    ]);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.mode).toBe('live');
    expect(second.mode).toBe('live');
    expect(first.revision).toMatch(/^[0-9a-f]{16}$/);
    expect(second.revision).not.toBe(first.revision);
    expect(first.snapshotId).toBeTruthy();
    expect(second.snapshotId).toBeTruthy();
    expect(first.snapshotId).not.toBe(second.snapshotId);

    const loaded = await service.loadWorkspace();
    const titles = loaded.workspace.boards[0].majorTasks.map((task) => task.title);
    expect(titles).toContain('Live A');
    expect(titles).toContain('Live B');
    expect(loaded.revision).toBe(second.revision);
    expect(committed).toHaveLength(2);
    expect(committed.every((entry) => Boolean(entry.snapshotId))).toBe(true);
    expect(committed.every((entry) => entry.workspaceRevision.length === 16)).toBe(true);
    const lastCommit = committed[committed.length - 1];
    expect(lastCommit.taskTitles).toContain('Live A');
    expect(lastCommit.taskTitles).toContain('Live B');

    const status = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'status'
    });
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(status.mode).toBe('live');
      expect((status.data as { boardCount: number }).boardCount).toBeGreaterThan(0);
    }
    // Reads do not invoke the commit hook.
    expect(committed).toHaveLength(2);

    // Each live write captured a pre-mutation snapshot under <dataDir>/snapshots.
    const snapshotFiles = await fs.readdir(join(dataDirRef.current, 'snapshots'));
    expect(snapshotFiles).toHaveLength(2);
  });

  it('enforces --if-rev optimistic concurrency on live mutations', async () => {
    const { runtime } = await startServer();
    const status = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'status'
    });
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    const initialRevision = status.revision;

    const first = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.add',
      params: { title: 'Revision Check' },
      ifRev: initialRevision
    });
    expect(first.ok).toBe(true);

    const stale = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.add',
      params: { title: 'Stale Write' },
      ifRev: initialRevision
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe('REVISION_CONFLICT');
      expect(stale.revision).not.toBe(initialRevision);
    }
  });

  it('supports dry-run without persisting and delete confirmation previews', async () => {
    const { runtime, service } = await startServer();
    const before = await service.loadWorkspace();

    const dryAdd = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.add',
      params: { title: 'Dry Run Task' },
      dryRun: true
    });
    expect(dryAdd.ok).toBe(true);
    if (dryAdd.ok) {
      expect(dryAdd.dryRun).toBe(true);
      expect(dryAdd.snapshotId).toBeUndefined();
      expect(dryAdd.revision).toBe(before.revision);
    }
    const afterDry = await service.loadWorkspace();
    expect(afterDry.revision).toBe(before.revision);
    expect(afterDry.workspace.boards[0].majorTasks.map((t) => t.title)).not.toContain(
      'Dry Run Task'
    );

    const targetTask = before.workspace.boards[0].majorTasks[0];
    const deletePreview = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.delete',
      params: { task: targetTask.id }
    });
    expect(deletePreview.ok).toBe(false);
    if (!deletePreview.ok) {
      expect(deletePreview.error.code).toBe('CONFIRM_REQUIRED');
      expect(deletePreview.error.preview).toMatchObject({
        kind: 'major',
        id: targetTask.id,
        title: targetTask.title
      });
    }
    const afterPreview = await service.loadWorkspace();
    expect(afterPreview.workspace.boards[0].majorTasks).toHaveLength(
      before.workspace.boards[0].majorTasks.length
    );

    const confirmed = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.delete',
      params: { task: targetTask.id },
      confirm: true
    });
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) expect(confirmed.snapshotId).toBeTruthy();
  });

  it('removes stale runtime descriptors for dead PIDs but keeps descriptors of live processes', async () => {
    const configRoot = await makeTempDir('todograph-ctl-stale-');
    const runtimePath = getRuntimeFilePath(configRoot);
    const base = {
      pipePath: getControlPipePath(configRoot),
      token: 'stale-token',
      configRoot,
      dataDir: configRoot,
      startedAt: new Date().toISOString(),
      appVersion: '1.0.0'
    };
    await fs.writeFile(runtimePath, JSON.stringify({ ...base, pid: 999999 }), 'utf-8');
    const removed = await clearStaleRuntimeDescriptor(configRoot, {
      isPidAlive: () => false
    });
    expect(removed).toBe(true);
    await expect(fs.access(runtimePath)).rejects.toMatchObject({ code: 'ENOENT' });

    await fs.writeFile(runtimePath, JSON.stringify({ ...base, pid: process.pid }), 'utf-8');
    const kept = await clearStaleRuntimeDescriptor(configRoot, {
      isPidAlive: () => true
    });
    expect(kept).toBe(false);
    expect(await readRuntimeDescriptor(configRoot)).not.toBeNull();

    await fs.writeFile(runtimePath, '{ broken', 'utf-8');
    expect(await readRuntimeDescriptor(configRoot)).toBeNull();
    expect(await clearStaleRuntimeDescriptor(configRoot)).toBe(false);
  });

  it('updates runtime.json dataDir on data-dir switch and cleans up on close', async () => {
    const { configRoot, dataDirRef, server, runtime } = await startServer();
    const nextDir = await makeTempDir('todograph-ctl-next-');
    dataDirRef.current = nextDir;

    const updated = await server.updateRuntime();
    expect(updated?.dataDir).toBe(nextDir);
    expect(updated?.token).toBe(runtime.token);
    expect(updated?.startedAt).toBe(runtime.startedAt);
    const onDisk = await readRuntimeDescriptor(configRoot);
    expect(onDisk?.dataDir).toBe(nextDir);

    await server.close();
    servers.splice(servers.indexOf(server), 1);
    await expect(fs.access(getRuntimeFilePath(configRoot))).rejects.toMatchObject({
      code: 'ENOENT'
    });
  });

  it('executes a request at most once even if multiple chunks or pipelined lines arrive on one socket', async () => {
    const { runtime, service, committed } = await startServer();

    const response = await new Promise<CommandEnvelope>((resolve, reject) => {
      const socket = net.createConnection(runtime.pipePath);
      let buffer = '';
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error('timed out waiting for control response'));
      }, 5000);
      socket.setEncoding('utf-8');
      socket.on('connect', () => {
        const line = JSON.stringify({
          token: runtime.token,
          op: 'task.add',
          params: { title: 'Single Exec Task' }
        });
        // Send first line + an extra trailing chunk immediately while processLine awaits I/O.
        socket.write(`${line}\n`);
        socket.write(`${line}\n`);
      });
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        const idx = buffer.indexOf('\n');
        if (idx === -1) return;
        clearTimeout(timer);
        socket.end();
        resolve(JSON.parse(buffer.slice(0, idx)) as CommandEnvelope);
      });
      socket.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });

    expect(response.ok).toBe(true);
    // Give any hypothetical duplicate execution time to settle before checking disk.
    await new Promise((r) => setTimeout(r, 80));
    const loaded = await service.loadWorkspace();
    const matches = loaded.workspace.boards[0].majorTasks.filter(
      (task) => task.title === 'Single Exec Task'
    );
    expect(matches).toHaveLength(1);
    expect(committed).toHaveLength(1);
  });

  it('supports live undo and snapshot.restore with in-order commit notifications', async () => {
    const { runtime, service, committed } = await startServer();
    const initial = await service.loadWorkspace();

    const add1 = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.add',
      params: { title: 'Undoable One' }
    });
    expect(add1.ok).toBe(true);
    if (!add1.ok) return;
    const snapBeforeAdd1 = add1.snapshotId!;

    const add2 = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.add',
      params: { title: 'Undoable Two' }
    });
    expect(add2.ok).toBe(true);

    const undone = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'undo'
    });
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.revision).toBe(add1.revision);
    expect(committed[committed.length - 1].op).toBe('undo');
    expect(committed[committed.length - 1].workspaceRevision).toBe(add1.revision);

    const restored = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'snapshot.restore',
      params: { id: snapBeforeAdd1 }
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.revision).toBe(initial.revision);
    expect(committed[committed.length - 1].op).toBe('snapshot.restore');
    expect(committed[committed.length - 1].workspaceRevision).toBe(initial.revision);
  });

  it('serializes exclusive host tasks with queued live commands and resolves service/dataDir at execution time', async () => {
    const configRoot = await makeTempDir('todograph-ctl-exclusive-root-');
    const oldDir = await makeTempDir('todograph-ctl-old-');
    const newDir = await makeTempDir('todograph-ctl-new-');
    const oldService = new LocalStorageService(oldDir);
    const newService = new LocalStorageService(newDir);
    const current = { service: oldService, dataDir: oldDir };
    const committed: Array<{ workspaceRevision: string; snapshotId?: string; op: string }> = [];
    const server = new ControlServer({
      configRoot,
      appVersion: '1.0.0-test',
      getStorageService: () => current.service,
      getDataDir: () => current.dataDir,
      onWorkspaceCommitted: (update) => {
        committed.push({
          workspaceRevision: update.revision,
          snapshotId: update.snapshotId,
          op: update.op
        });
      }
    });
    servers.push(server);
    const runtime = await server.start();

    let enteredResolve!: () => void;
    const entered = new Promise<void>((resolve) => {
      enteredResolve = resolve;
    });
    let releaseResolve!: () => void;
    const release = new Promise<void>((resolve) => {
      releaseResolve = resolve;
    });

    const switchTask = server.runExclusive(async () => {
      enteredResolve();
      await release;
      current.service = newService;
      current.dataDir = newDir;
      await server.updateRuntime();
    });
    await entered;

    const commandPromise = sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.add',
      params: { title: 'After Switch' }
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    // The command queued behind the exclusive task and has touched neither dir.
    await expect(fs.access(join(oldDir, 'workspace.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    });
    await expect(fs.access(join(newDir, 'workspace.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    });

    releaseResolve();
    await switchTask;
    const response = await commandPromise;
    // The command was queued for the old data directory; it is rejected rather
    // than applied to the newly active workspace.
    expect(response.ok).toBe(false);
    if (!response.ok) {
      expect(response.error.code).toBe('REVISION_CONFLICT');
      expect(response.error.preview).toMatchObject({
        requestDataDir: oldDir,
        currentDataDir: newDir
      });
    }
    await expect(fs.access(join(oldDir, 'workspace.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    });
    await expect(fs.access(join(newDir, 'workspace.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    });
    expect(committed).toHaveLength(0);

    // A command sent after the switch sees the new data directory at receipt.
    const afterSwitch = await sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.add',
      params: { title: 'After Switch' }
    });
    expect(afterSwitch.ok).toBe(true);
    if (!afterSwitch.ok) return;
    expect(afterSwitch.mode).toBe('live');
    const newLoaded = await newService.loadWorkspace();
    expect(
      newLoaded.workspace.boards[0].majorTasks.some((task) => task.title === 'After Switch')
    ).toBe(true);
    await expect(fs.access(join(oldDir, 'workspace.json'))).rejects.toMatchObject({
      code: 'ENOENT'
    });
    expect(committed).toHaveLength(1);
    expect(committed[0].workspaceRevision).toBe(afterSwitch.revision);
  });

  it('waits for an in-flight live command to commit before running an exclusive switch task', async () => {
    const configRoot = await makeTempDir('todograph-ctl-inflight-root-');
    const oldDir = await makeTempDir('todograph-ctl-inflight-old-');
    const newDir = await makeTempDir('todograph-ctl-inflight-new-');
    const oldService = new LocalStorageService(oldDir);
    const newService = new LocalStorageService(newDir);
    const current = { service: oldService, dataDir: oldDir };

    let commitEnteredResolve!: () => void;
    const commitEntered = new Promise<void>((resolve) => {
      commitEnteredResolve = resolve;
    });
    let releaseCommitResolve!: () => void;
    const releaseCommit = new Promise<void>((resolve) => {
      releaseCommitResolve = resolve;
    });

    const server = new ControlServer({
      configRoot,
      appVersion: '1.0.0-test',
      getStorageService: () => current.service,
      getDataDir: () => current.dataDir,
      onWorkspaceCommitted: async () => {
        commitEnteredResolve();
        await releaseCommit;
      }
    });
    servers.push(server);
    const runtime = await server.start();

    const addPromise = sendControlRequest(runtime.pipePath, {
      token: runtime.token,
      op: 'task.add',
      params: { title: 'In Flight Task' }
    });
    await commitEntered;

    let exclusiveRan = false;
    const switchTask = server.runExclusive(async () => {
      exclusiveRan = true;
      current.service = newService;
      current.dataDir = newDir;
      await server.updateRuntime();
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(exclusiveRan).toBe(false);

    releaseCommitResolve();
    const response = await addPromise;
    expect(response.ok).toBe(true);
    await switchTask;
    expect(exclusiveRan).toBe(true);
    expect(current.dataDir).toBe(newDir);

    // The acknowledged mutation was committed to the old workspace and the
    // switch/copy logic that runs next would therefore include it.
    const oldLoaded = await oldService.loadWorkspace();
    expect(
      oldLoaded.workspace.boards[0].majorTasks.some((task) => task.title === 'In Flight Task')
    ).toBe(true);
    const newLoaded = await newService.loadWorkspace();
    expect(
      newLoaded.workspace.boards[0].majorTasks.some((task) => task.title === 'In Flight Task')
    ).toBe(false);
  });

  it('closes the pipe server if writing runtime.json fails during start', async () => {
    const configRoot = await makeTempDir('todograph-ctl-startfail-');
    const dataDir = await makeTempDir('todograph-ctl-startfail-data-');
    await fs.mkdir(join(configRoot, 'runtime.json'));
    const service = new LocalStorageService(dataDir);
    const failingServer = new ControlServer({
      configRoot,
      appVersion: '1.0.0-test',
      getStorageService: () => service,
      getDataDir: () => dataDir
    });
    servers.push(failingServer);
    await expect(failingServer.start()).rejects.toBeTruthy();
    expect(failingServer.isRunning()).toBe(false);

    // Remove the obstruction and verify the pipe is reusable (server was closed).
    await fs.rm(join(configRoot, 'runtime.json'), { recursive: true, force: true });
    const secondServer = new ControlServer({
      configRoot,
      appVersion: '1.0.0-test',
      getStorageService: () => service,
      getDataDir: () => dataDir
    });
    servers.push(secondServer);
    const runtime = await secondServer.start();
    expect(runtime.pipePath).toBe(getControlPipePath(configRoot));
    await secondServer.close();
  });

  it('produces deterministic pipe paths per config root', () => {
    const first = getControlPipePath('C:\\Users\\example\\AppData\\Roaming\\TODOGraph');
    const second = getControlPipePath('C:\\Users\\example\\AppData\\Roaming\\TODOGraph');
    const other = getControlPipePath('D:\\Another\\Profile');
    expect(first).toBe(second);
    expect(first).not.toBe(other);
    if (process.platform === 'win32') {
      expect(first.startsWith('\\\\.\\pipe\\todograph-ctl-')).toBe(true);
      expect(
        getControlPipePath('c:\\users\\example\\appdata\\roaming\\todograph')
      ).toBe(first);
    }
  });
});