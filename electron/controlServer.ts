import { promises as fs } from 'fs';
import { readFileSync, unlinkSync } from 'fs';
import { join, resolve } from 'path';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import net from 'net';
import type { CommandRequest } from '../src/domain/commands';
import type { DomainErrorCode } from '../src/domain/errors';
import type { WorkspaceData } from '../src/domain/types';
import { executeCommandWithPersistence, type CommandEnvelope } from './workspaceHost';
import type { LocalStorageService } from './storage';
import { atomicWriteJson } from './storage';
import { isProcessAlive } from './workspaceLock';

export interface RuntimeDescriptor {
  pid: number;
  pipePath: string;
  token: string;
  configRoot: string;
  dataDir: string;
  startedAt: string;
  appVersion: string;
}

export interface ControlRequestEnvelope {
  token: string;
  op: string;
  params?: Record<string, unknown>;
  ifRev?: string;
  dryRun?: boolean;
  confirm?: boolean;
}

export interface ControlServerOptions {
  configRoot: string;
  appVersion: string;
  getStorageService: () => LocalStorageService;
  getDataDir: () => string;
  /** Invoked after a live mutation committed (for tray/renderer push). */
  onWorkspaceCommitted?: (update: {
    workspace: WorkspaceData;
    revision: string;
    snapshotId?: string;
    op: string;
  }) => void | Promise<void>;
  /** Explicit pipe path override (tests). */
  pipePath?: string;
  /** Explicit session token override (tests). */
  token?: string;
  snapshotRetention?: number;
  now?: () => Date;
}

export function getRuntimeFilePath(configRoot: string): string {
  return join(resolve(configRoot), 'runtime.json');
}

export function getControlPipePath(configRoot: string): string {
  const normalized =
    process.platform === 'win32' ? resolve(configRoot).toLowerCase() : resolve(configRoot);
  const hash = createHash('sha256').update(normalized).digest('hex').slice(0, 12);
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\todograph-ctl-${hash}`;
  }
  return join(resolve(configRoot), `.todograph-ctl-${hash}.sock`);
}

function parseRuntimeDescriptor(raw: string): RuntimeDescriptor | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.pid !== 'number' ||
      !Number.isInteger(record.pid) ||
      record.pid <= 0 ||
      typeof record.pipePath !== 'string' ||
      !record.pipePath ||
      typeof record.token !== 'string' ||
      !record.token ||
      typeof record.configRoot !== 'string' ||
      typeof record.dataDir !== 'string' ||
      !record.dataDir ||
      typeof record.startedAt !== 'string' ||
      typeof record.appVersion !== 'string'
    ) {
      return null;
    }
    return {
      pid: record.pid,
      pipePath: record.pipePath,
      token: record.token,
      configRoot: record.configRoot,
      dataDir: record.dataDir,
      startedAt: record.startedAt,
      appVersion: record.appVersion
    };
  } catch {
    return null;
  }
}

/** Reads and validates `<configRoot>/runtime.json` (null if absent/invalid). */
export async function readRuntimeDescriptor(
  configRoot: string
): Promise<RuntimeDescriptor | null> {
  try {
    const raw = await fs.readFile(getRuntimeFilePath(configRoot), 'utf-8');
    return parseRuntimeDescriptor(raw);
  } catch {
    return null;
  }
}

/**
 * Removes a runtime descriptor whose process is no longer alive. Only removes
 * the file if it still contains the exact observed content (CAS-like check).
 */
export async function clearStaleRuntimeDescriptor(
  configRoot: string,
  options: { isPidAlive?: (pid: number) => boolean } = {}
): Promise<boolean> {
  const filePath = getRuntimeFilePath(configRoot);
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf-8');
  } catch {
    return false;
  }
  const descriptor = parseRuntimeDescriptor(raw);
  if (!descriptor) return false;
  const alive = (options.isPidAlive ?? isProcessAlive)(descriptor.pid);
  if (alive) return false;
  try {
    const current = await fs.readFile(filePath, 'utf-8');
    if (current !== raw) return false;
    await fs.unlink(filePath);
    return true;
  } catch {
    return false;
  }
}

function unauthorized(): CommandEnvelope {
  return {
    ok: false,
    mode: 'live',
    error: {
      code: 'UNAUTHORIZED',
      message: 'Invalid or missing control token.'
    }
  };
}

function invalidArgument(message: string): CommandEnvelope {
  return {
    ok: false,
    mode: 'live',
    error: { code: 'INVALID_ARGUMENT', message }
  };
}

function normalizePathForCompare(pathValue: string): string {
  const resolved = resolve(pathValue);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export class ControlServer {
  private readonly configRoot: string;
  private readonly token: string;
  private readonly runtimeFile: string;
  private server: net.Server | null = null;
  private runtime: RuntimeDescriptor | null = null;
  private readonly sockets = new Set<net.Socket>();
  private hostQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: ControlServerOptions) {
    this.configRoot = resolve(options.configRoot);
    this.token = options.token ?? randomBytes(24).toString('hex');
    this.runtimeFile = getRuntimeFilePath(this.configRoot);
  }

  isRunning(): boolean {
    return this.server !== null && Boolean(this.server.listening);
  }

  /**
   * Serializes a host-level operation (for example a data-directory switch
   * with migration) against all live command execution. Commands submitted
   * while the task runs queue behind it and therefore read the storage
   * service and dataDir that are active when they actually execute.
   */
  runExclusive<T>(task: () => Promise<T> | T): Promise<T> {
    const run = this.hostQueue.then(
      () => Promise.resolve().then(task),
      () => Promise.resolve().then(task)
    );
    this.hostQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  getRuntimeDescriptor(): RuntimeDescriptor | null {
    return this.runtime ? { ...this.runtime } : null;
  }

  async start(): Promise<RuntimeDescriptor> {
    if (this.server && this.runtime) {
      return { ...this.runtime };
    }

    const pipePath = this.options.pipePath ?? getControlPipePath(this.configRoot);
    if (process.platform !== 'win32') {
      try {
        await fs.unlink(pipePath);
      } catch {
        // Stale socket may not exist.
      }
    }

    const server = net.createServer((socket) => this.handleConnection(socket));
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const onError = (error: Error) => {
        server.removeListener('listening', onListening);
        rejectPromise(error);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolvePromise();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(pipePath);
    });
    server.on('error', () => {
      // Keep the desktop app alive even if a later accept error occurs.
    });

    const runtime: RuntimeDescriptor = {
      pid: process.pid,
      pipePath,
      token: this.token,
      configRoot: this.configRoot,
      dataDir: resolve(this.options.getDataDir()),
      startedAt: (this.options.now ? this.options.now() : new Date()).toISOString(),
      appVersion: this.options.appVersion
    };
    try {
      await atomicWriteJson(this.runtimeFile, runtime);
      if (process.platform !== 'win32') {
        await fs.chmod(this.runtimeFile, 0o600).catch(() => undefined);
      }
    } catch (error) {
      await new Promise<void>((resolvePromise) => {
        try {
          server.close(() => resolvePromise());
        } catch {
          resolvePromise();
        }
      });
      throw error;
    }
    this.server = server;
    this.runtime = runtime;
    return { ...runtime };
  }

  /** Rewrites runtime.json after the active dataDir changes. */
  async updateRuntime(): Promise<RuntimeDescriptor | null> {
    if (!this.runtime) return null;
    const next: RuntimeDescriptor = {
      ...this.runtime,
      dataDir: resolve(this.options.getDataDir())
    };
    await atomicWriteJson(this.runtimeFile, next);
    if (process.platform !== 'win32') {
      await fs.chmod(this.runtimeFile, 0o600).catch(() => undefined);
    }
    this.runtime = next;
    return { ...next };
  }

  private async handleConnection(socket: net.Socket): Promise<void> {
    this.sockets.add(socket);
    socket.setEncoding('utf-8');
    let buffer = '';
    let finished = false;
    let processing = false;

    // Idle connections that never send a request are cleaned up, but once a
    // request is accepted the server waits for the serialized command to
    // finish instead of destroying the socket mid-write (which would leave
    // the client unsure whether a mutation committed).
    socket.setTimeout(15_000, () => {
      if (!processing) socket.destroy();
    });

    const cleanup = () => {
      this.sockets.delete(socket);
    };
    socket.on('close', cleanup);
    socket.on('error', () => socket.destroy());

    const respond = async (response: CommandEnvelope) => {
      if (finished) return;
      finished = true;
      try {
        socket.write(`${JSON.stringify(response)}\n`);
        socket.end();
      } catch {
        socket.destroy();
      }
    };

    socket.on('data', (chunk: string | Buffer) => {
      if (finished || processing) return;
      buffer += chunk.toString();
      if (buffer.length > 2_000_000) {
        processing = true;
        socket.setTimeout(0);
        void respond(invalidArgument('Control request is too large.'));
        return;
      }
      const newlineIndex = buffer.indexOf('\n');
      if (newlineIndex === -1) return;
      processing = true;
      socket.setTimeout(0);
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = '';
      void this.processLine(line).then(respond).catch(() => {
        void respond({
          ok: false,
          mode: 'live',
          error: { code: 'INTERNAL_ERROR', message: 'Failed to process control request.' }
        });
      });
    });
  }

  private async processLine(line: string): Promise<CommandEnvelope> {
    if (!line) return invalidArgument('Empty control request.');
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return invalidArgument('Control request is not valid JSON.');
    }
    return this.processRequest(parsed);
  }

  /**
   * Authenticates and executes a parsed control request. Authentication is
   * checked before anything touches the workspace (no reads or writes).
   */
  async processRequest(raw: unknown): Promise<CommandEnvelope> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return invalidArgument('Control request must be a JSON object.');
    }
    const envelope = raw as Record<string, unknown>;
    if (typeof envelope.token !== 'string' || !this.tokenMatches(envelope.token)) {
      return unauthorized();
    }
    if (typeof envelope.op !== 'string' || envelope.op.trim().length === 0) {
      return invalidArgument('Control request requires an op.');
    }
    if (
      envelope.params !== undefined &&
      (typeof envelope.params !== 'object' ||
        envelope.params === null ||
        Array.isArray(envelope.params))
    ) {
      return invalidArgument('Control request params must be an object.');
    }
    if (envelope.ifRev !== undefined && typeof envelope.ifRev !== 'string') {
      return invalidArgument('ifRev must be a string.');
    }
    if (envelope.dryRun !== undefined && typeof envelope.dryRun !== 'boolean') {
      return invalidArgument('dryRun must be a boolean.');
    }
    if (envelope.confirm !== undefined && typeof envelope.confirm !== 'boolean') {
      return invalidArgument('confirm must be a boolean.');
    }

    const request: CommandRequest = {
      op: envelope.op,
      ...(envelope.params ? { params: envelope.params as Record<string, unknown> } : {}),
      ...(envelope.ifRev !== undefined ? { ifRev: envelope.ifRev as string } : {}),
      ...(envelope.dryRun !== undefined ? { dryRun: envelope.dryRun as boolean } : {}),
      ...(envelope.confirm !== undefined ? { confirm: envelope.confirm as boolean } : {})
    };

    // Capture the data directory the client believed it was talking to when
    // it sent the request (as advertised in runtime.json). If a queued
    // data-directory switch changes the active workspace before this command
    // executes, reject it instead of applying it to the wrong directory.
    const requestDataDir = this.runtime
      ? resolve(this.runtime.dataDir)
      : resolve(this.options.getDataDir());
    return this.runExclusive(() => {
      const currentDataDir = resolve(this.options.getDataDir());
      if (
        normalizePathForCompare(requestDataDir) !== normalizePathForCompare(currentDataDir)
      ) {
        return Promise.resolve({
          ok: false as const,
          mode: 'live' as const,
          error: {
            code: 'REVISION_CONFLICT' as const,
            message:
              'Workspace data directory changed while the command was queued; re-read runtime.json and retry.',
            preview: { requestDataDir, currentDataDir }
          }
        }) as Promise<CommandEnvelope>;
      }
      return executeCommandWithPersistence(this.options.getStorageService(), {
        dataDir: currentDataDir,
        mode: 'live',
        request,
        snapshotRetention: this.options.snapshotRetention,
        now: this.options.now,
        onCommitted: this.options.onWorkspaceCommitted
      });
    });
  }

  private tokenMatches(provided: string): boolean {
    const expectedBuf = Buffer.from(this.token, 'utf-8');
    const providedBuf = Buffer.from(provided, 'utf-8');
    if (expectedBuf.length !== providedBuf.length) return false;
    try {
      return timingSafeEqual(expectedBuf, providedBuf);
    } catch {
      return false;
    }
  }

  private async removeRuntimeIfOwned(runtime: RuntimeDescriptor): Promise<void> {
    try {
      const raw = await fs.readFile(this.runtimeFile, 'utf-8');
      const current = parseRuntimeDescriptor(raw);
      if (current && current.token === runtime.token) {
        await fs.unlink(this.runtimeFile);
      }
    } catch {
      // Missing runtime file is fine during shutdown.
    }
  }

  async close(): Promise<void> {
    const server = this.server;
    const runtime = this.runtime;
    this.server = null;
    this.runtime = null;
    for (const socket of this.sockets) {
      socket.destroy();
    }
    this.sockets.clear();

    if (server) {
      await new Promise<void>((resolvePromise) => {
        try {
          server.close(() => resolvePromise());
        } catch {
          resolvePromise();
        }
      });
    }
    if (runtime) {
      await this.removeRuntimeIfOwned(runtime);
    }
  }

  /** Synchronous cleanup for Electron's before-quit hook. */
  closeSync(): void {
    const server = this.server;
    const runtime = this.runtime;
    this.server = null;
    this.runtime = null;
    for (const socket of this.sockets) {
      socket.destroy();
    }
    this.sockets.clear();

    if (server) {
      try {
        server.close();
      } catch {
        // Ignore shutdown errors.
      }
    }
    if (runtime) {
      try {
        const raw = readFileSync(this.runtimeFile, 'utf-8');
        const current = parseRuntimeDescriptor(raw);
        if (current && current.token === runtime.token) {
          unlinkSync(this.runtimeFile);
        }
      } catch {
        // Missing runtime file is fine during shutdown.
      }
    }
  }
}

export type { DomainErrorCode };