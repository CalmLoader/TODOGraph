import net from 'net';
import { resolve } from 'path';
import type { CommandRequest } from '../src/domain/commands';
import type { DomainErrorCode } from '../src/domain/errors';
import {
  clearStaleRuntimeDescriptor,
  readRuntimeDescriptor,
  type RuntimeDescriptor
} from '../electron/controlServer';
import type { CommandEnvelope } from '../electron/workspaceHost';
import { isProcessAlive } from '../electron/workspaceLock';

export type LiveAttempt =
  | { kind: 'response'; response: CommandEnvelope }
  | { kind: 'unavailable'; reason: string; staleDescriptorRemoved?: boolean }
  | { kind: 'error'; error: { code: DomainErrorCode; message: string } };

export interface LiveCommandOptions {
  configRoot: string;
  dataDir: string;
  request: CommandRequest;
  connectTimeoutMs?: number;
  responseTimeoutMs?: number;
  isPidAlive?: (pid: number) => boolean;
}

type PipeAttempt =
  | { kind: 'response'; response: CommandEnvelope }
  | { kind: 'connect-failed'; reason: string }
  | { kind: 'protocol-error'; message: string };

function comparablePath(input: string): string {
  const resolved = resolve(input);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function descriptorMatchesDataDir(
  descriptor: RuntimeDescriptor,
  dataDir: string
): boolean {
  return comparablePath(descriptor.dataDir) === comparablePath(dataDir);
}

function sendRequestToPipe(
  pipePath: string,
  payload: unknown,
  connectTimeoutMs: number,
  responseTimeoutMs: number
): Promise<PipeAttempt> {
  return new Promise((resolvePromise) => {
    let settled = false;
    let connected = false;
    let buffer = '';
    let connectTimer: ReturnType<typeof setTimeout> | null = null;
    let responseTimer: ReturnType<typeof setTimeout> | null = null;
    const socket = net.createConnection(pipePath);

    const finish = (result: PipeAttempt) => {
      if (settled) return;
      settled = true;
      if (connectTimer) clearTimeout(connectTimer);
      if (responseTimer) clearTimeout(responseTimer);
      socket.destroy();
      resolvePromise(result);
    };

    connectTimer = setTimeout(() => {
      if (!connected) {
        finish({ kind: 'connect-failed', reason: 'connection timed out' });
      }
    }, connectTimeoutMs);
    (connectTimer as unknown as { unref?: () => void }).unref?.();

    socket.setEncoding('utf-8');
    socket.on('connect', () => {
      if (settled) return;
      connected = true;
      if (connectTimer) clearTimeout(connectTimer);
      responseTimer = setTimeout(() => {
        finish({ kind: 'protocol-error', message: 'control server response timed out' });
      }, responseTimeoutMs);
      (responseTimer as unknown as { unref?: () => void }).unref?.();
      try {
        socket.write(`${JSON.stringify(payload)}\n`);
      } catch (error) {
        finish({
          kind: 'protocol-error',
          message: error instanceof Error ? error.message : String(error)
        });
      }
    });
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      const newlineIndex = buffer.indexOf('\n');
      if (newlineIndex === -1) return;
      const line = buffer.slice(0, newlineIndex).trim();
      try {
        const parsed: unknown = JSON.parse(line);
        if (
          parsed &&
          typeof parsed === 'object' &&
          typeof (parsed as { ok?: unknown }).ok === 'boolean'
        ) {
          finish({ kind: 'response', response: parsed as CommandEnvelope });
        } else {
          finish({
            kind: 'protocol-error',
            message: 'control server returned an invalid response envelope'
          });
        }
      } catch {
        finish({ kind: 'protocol-error', message: 'control server returned invalid JSON' });
      }
    });
    socket.on('error', (error) => {
      if (!connected) {
        finish({ kind: 'connect-failed', reason: error.message });
      } else {
        finish({ kind: 'protocol-error', message: error.message });
      }
    });
    socket.on('close', () => {
      if (settled) return;
      if (!connected) {
        finish({ kind: 'connect-failed', reason: 'connection closed before connect' });
      } else {
        finish({
          kind: 'protocol-error',
          message: 'control server closed the connection before responding'
        });
      }
    });
  });
}

/**
 * Attempts to execute a command through the running desktop control channel.
 * Returns `unavailable` only when it is safe to fall back to locked offline
 * mode (no descriptor, dead PID, data-dir mismatch, or connect failure before
 * sending). Once a request was sent, protocol failures are reported as errors
 * so a possibly-committed mutation is never replayed offline.
 */
export async function tryLiveCommand(options: LiveCommandOptions): Promise<LiveAttempt> {
  const descriptor = await readRuntimeDescriptor(options.configRoot);
  if (!descriptor) {
    return { kind: 'unavailable', reason: 'no runtime descriptor' };
  }

  const alive = options.isPidAlive ?? isProcessAlive;
  if (!alive(descriptor.pid)) {
    const removed = await clearStaleRuntimeDescriptor(options.configRoot, {
      isPidAlive: alive
    });
    return {
      kind: 'unavailable',
      reason: 'desktop application is not running (stale runtime descriptor)',
      staleDescriptorRemoved: removed
    };
  }

  if (!descriptorMatchesDataDir(descriptor, options.dataDir)) {
    return {
      kind: 'unavailable',
      reason: 'desktop application is using a different data directory'
    };
  }

  const payload = {
    token: descriptor.token,
    ...options.request
  };
  const attempt = await sendRequestToPipe(
    descriptor.pipePath,
    payload,
    options.connectTimeoutMs ?? 500,
    options.responseTimeoutMs ?? 120_000
  );

  if (attempt.kind === 'response') {
    return { kind: 'response', response: attempt.response };
  }
  if (attempt.kind === 'connect-failed') {
    // The runtime descriptor advertises a live desktop process owning this
    // dataDir. Refusing to fall back to offline writes prevents two live
    // writers from racing each other; retry shortly or restart the desktop app.
    return {
      kind: 'error',
      error: {
        code: 'CONTROL_UNAVAILABLE',
        message: `A live TODOGraph desktop process owns this data directory, but its control channel is unreachable (${attempt.reason}). Refusing to fall back to offline mode; retry shortly, or restart the desktop app.`
      }
    };
  }
  return {
    kind: 'error',
    error: {
      code: 'OUTCOME_UNKNOWN',
      message: `${attempt.message}. The request may already have been applied; run "todograph.exe status --json" to inspect the current state before retrying.`
    }
  };
}