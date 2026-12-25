import { join } from 'path';
import { LocalStorageService } from '../electron/storage';
import { withWorkspaceLock } from '../electron/workspaceLock';
import {
  executeCommandWithPersistence,
  type CommandEnvelope
} from '../electron/workspaceHost';
import type { DomainErrorCode } from '../src/domain/errors';
import { isWriteCommand } from '../src/domain/commands';
import { resolveCliConfig } from './configResolver';
import { CliParseError, getCliUsage, parseCliArgs } from './parser';
import { tryLiveCommand } from './transport';

export interface CliIo {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  connectTimeoutMs?: number;
  responseTimeoutMs?: number;
  lockTimeoutMs?: number;
}

export function exitCodeForErrorCode(code: string): number {
  switch (code) {
    case 'INVALID_ARGUMENT':
    case 'AMBIGUOUS_TARGET':
      return 2;
    case 'BOARD_NOT_FOUND':
    case 'MAJOR_TASK_NOT_FOUND':
    case 'SUBTASK_NOT_FOUND':
    case 'IDEA_NOT_FOUND':
    case 'SNAPSHOT_NOT_FOUND':
      return 3;
    case 'CONFIRM_REQUIRED':
    case 'GUARD_BLOCKED':
      return 4;
    case 'REVISION_CONFLICT':
    case 'LOCK_TIMEOUT':
      return 5;
    default:
      return 1;
  }
}

function failureEnvelope(
  mode: 'live' | 'offline',
  code: DomainErrorCode,
  message: string
): CommandEnvelope {
  return { ok: false, mode, error: { code, message } };
}

function formatHumanSuccess(response: CommandEnvelope): string {
  if (!response.ok) return '';
  const meta: string[] = [response.mode];
  if (response.revision) meta.push(`revision ${response.revision}`);
  if (response.snapshotId) meta.push(`snapshot ${response.snapshotId}`);
  if (response.dryRun) meta.push('dry-run');
  const dataText =
    response.data === undefined ? '' : `${JSON.stringify(response.data, null, 2)}\n`;
  return `${meta.join(' · ')}\n${dataText}`;
}

export async function runCli(argv: string[], io: CliIo = {}): Promise<number> {
  const stdout = io.stdout ?? ((text: string) => void process.stdout.write(text));
  const stderr = io.stderr ?? ((text: string) => void process.stderr.write(text));
  const jsonRequested =
    argv.includes('--json') || argv.some((arg) => arg.startsWith('--json='));
  const env = io.env ?? process.env;
  const cwd = io.cwd ?? process.cwd();

  let parsed;
  try {
    parsed = parseCliArgs(argv);
  } catch (error) {
    const message =
      error instanceof CliParseError || error instanceof Error
        ? error.message
        : String(error);
    if (jsonRequested) {
      stdout(`${JSON.stringify(failureEnvelope('offline', 'INVALID_ARGUMENT', message))}\n`);
    } else {
      stderr(`Error [INVALID_ARGUMENT]: ${message}\n`);
    }
    return 2;
  }

  if (parsed.help) {
    stdout(getCliUsage());
    return 0;
  }
  const request = parsed.command;
  if (!request) {
    const envelope = failureEnvelope(
      'offline',
      'INVALID_ARGUMENT',
      'No command specified. Run with --help to see usage.'
    );
    if (parsed.json) stdout(`${JSON.stringify(envelope)}\n`);
    else stderr(`Error [INVALID_ARGUMENT]: ${envelope.ok ? '' : envelope.error.message}\n`);
    return 2;
  }
  const json = parsed.json;

  let config;
  try {
    config = await resolveCliConfig({ dataDirFlag: parsed.dataDir, env, cwd });
  } catch (error) {
    const envelope = failureEnvelope(
      'offline',
      'INTERNAL_ERROR',
      `Failed to resolve CLI configuration: ${error instanceof Error ? error.message : String(error)}`
    );
    if (json) stdout(`${JSON.stringify(envelope)}\n`);
    else stderr(`Error [INTERNAL_ERROR]: ${envelope.ok ? '' : envelope.error.message}\n`);
    return 1;
  }

  const emit = (response: CommandEnvelope): number => {
    if (json) {
      stdout(`${JSON.stringify(response)}\n`);
    } else if (!response.ok) {
      stderr(`Error [${response.error.code}]: ${response.error.message}\n`);
    } else {
      stdout(formatHumanSuccess(response));
    }
    return response.ok ? 0 : exitCodeForErrorCode(response.error.code);
  };

  const runLiveAttempt = async (): Promise<CommandEnvelope | null> => {
    for (let attemptIndex = 0; attemptIndex < 2; attemptIndex++) {
      const live = await tryLiveCommand({
        configRoot: config.configRoot,
        dataDir: config.dataDir,
        request,
        connectTimeoutMs: io.connectTimeoutMs,
        responseTimeoutMs: io.responseTimeoutMs
      });
      if (live.kind === 'unavailable') return null;
      if (live.kind === 'error') {
        return failureEnvelope('live', live.error.code, live.error.message);
      }
      const response = live.response;
      if (
        !response.ok &&
        response.error.code === 'UNAUTHORIZED' &&
        attemptIndex === 0
      ) {
        // Runtime token may have rotated between reading runtime.json and connecting.
        continue;
      }
      return response;
    }
    return null;
  };

  let response: CommandEnvelope;
  try {
    const liveResponse = await runLiveAttempt();
    if (liveResponse) {
      response = liveResponse;
    } else {
      const runOffline = async (allowLoadWrite: boolean): Promise<CommandEnvelope> => {
        // The desktop app may have just started while we were checking.
        const retriedLive = await runLiveAttempt();
        if (retriedLive) return retriedLive;
        const service = new LocalStorageService(config.dataDir);
        return executeCommandWithPersistence(service, {
          dataDir: config.dataDir,
          mode: 'offline',
          request,
          allowLoadWrite
        });
      };

      const needsLock =
        isWriteCommand(request.op) ||
        (await new LocalStorageService(config.dataDir).needsPersistenceOnLoad());

      if (needsLock) {
        response = await withWorkspaceLock(
          join(config.dataDir, 'workspace.lock'),
          { operation: `cli:${request.op}`, timeoutMs: io.lockTimeoutMs ?? 3000 },
          () => runOffline(true)
        );
      } else {
        // Read-only commands without load-time mutations do not take the
        // workspace write lock; `allowLoadWrite: false` guarantees no disk
        // write can occur if the file changes concurrently.
        response = await runOffline(false);
      }
    }
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    const errorCode: DomainErrorCode = code === 'LOCK_TIMEOUT' ? 'LOCK_TIMEOUT' : 'INTERNAL_ERROR';
    response = failureEnvelope(
      'offline',
      errorCode,
      error instanceof Error ? error.message : String(error)
    );
  }

  if (
    response.ok &&
    (request.op === 'status' || request.op === 'info') &&
    response.data &&
    typeof response.data === 'object' &&
    !Array.isArray(response.data)
  ) {
    response = {
      ...response,
      data: {
        ...(response.data as Record<string, unknown>),
        mode: response.mode,
        configRoot: config.configRoot,
        dataDir: config.dataDir,
        dataDirSource: config.dataDirSource,
        runtimeFile: config.runtimePath
      }
    };
  }

  return emit(response);
}

const isMainModule = (() => {
  try {
    return (
      typeof require !== 'undefined' &&
      typeof module !== 'undefined' &&
      require.main === module
    );
  } catch {
    return false;
  }
})();

if (isMainModule) {
  void runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}