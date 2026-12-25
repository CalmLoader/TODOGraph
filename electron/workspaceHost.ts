import {
  executeDomainCommand,
  isWriteCommand,
  type CommandRequest
} from '../src/domain/commands';
import {
  type DomainError,
  type DomainErrorCode,
  type RefCandidate
} from '../src/domain/errors';
import { computeWorkspaceRevision } from '../src/domain/revision';
import type { WorkspaceData } from '../src/domain/types';
import {
  captureSnapshot,
  listSnapshots,
  loadSnapshot,
  planUndoSnapshot,
  restoreSnapshot,
  type SnapshotMeta
} from './snapshotManager';
import type { LocalStorageService } from './storage';

export type CommandMode = 'live' | 'offline';

export interface CommandErrorBody {
  code: DomainErrorCode;
  message: string;
  candidates?: RefCandidate[];
  preview?: unknown;
}

export interface CommandEnvelopeSuccess {
  ok: true;
  mode: CommandMode;
  revision: string;
  data: unknown;
  snapshotId?: string;
  dryRun?: boolean;
}

export interface CommandEnvelopeFailure {
  ok: false;
  mode: CommandMode;
  revision?: string;
  error: CommandErrorBody;
}

export type CommandEnvelope = CommandEnvelopeSuccess | CommandEnvelopeFailure;

export interface WorkspaceCommitUpdate {
  workspace: WorkspaceData;
  revision: string;
  snapshotId?: string;
  op: string;
}

export interface ExecuteCommandOptions {
  dataDir: string;
  mode: CommandMode;
  request: CommandRequest;
  /** Snapshot retention override (tests). */
  snapshotRetention?: number;
  /** Clock override for deterministic timestamps (tests). */
  now?: () => Date;
  /**
   * Whether load-time persistence (initial starter, legacy upgrade, daily
   * rollover) may write to disk. Defaults to `true`; lock-free offline reads
   * pass `false` so disk writes never occur without `workspace.lock`.
   */
  allowLoadWrite?: boolean;
  /**
   * Invoked inside the storage exclusive queue right after a write/restore
   * commits to disk, ensuring listeners receive exact `(workspace, revision)`
   * pairs in strict commit order.
   */
  onCommitted?: (update: WorkspaceCommitUpdate) => void | Promise<void>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failure(
  mode: CommandMode,
  revision: string | undefined,
  error: CommandErrorBody
): CommandEnvelopeFailure {
  return {
    ok: false,
    mode,
    ...(revision !== undefined ? { revision } : {}),
    error
  };
}

function failureFromDomain(
  mode: CommandMode,
  revision: string | undefined,
  error: DomainError
): CommandEnvelopeFailure {
  return failure(mode, revision, {
    code: error.code,
    message: error.message,
    ...(error.candidates ? { candidates: error.candidates } : {}),
    ...(error.preview !== undefined ? { preview: error.preview } : {})
  });
}

function success(
  mode: CommandMode,
  revision: string,
  data: unknown,
  extra?: { snapshotId?: string; dryRun?: boolean }
): CommandEnvelopeSuccess {
  return {
    ok: true,
    mode,
    revision,
    data,
    ...(extra?.snapshotId ? { snapshotId: extra.snapshotId } : {}),
    ...(extra?.dryRun ? { dryRun: true } : {})
  };
}

/**
 * Executes a semantic command against the persisted workspace with the full
 * safety pipeline shared by the live control server and the offline CLI:
 * serialized execution, optimistic revision check, dry-run support, pre-
 * mutation snapshots, revision-checked atomic write, and snapshot restore/undo.
 */
export async function executeCommandWithPersistence(
  service: LocalStorageService,
  options: ExecuteCommandOptions
): Promise<CommandEnvelope> {
  const mode = options.mode;
  try {
    return await service.runExclusive(async () => {
      const nowDate = options.now ? options.now() : new Date();
      const allowLoadWrite = options.allowLoadWrite ?? true;
      let loaded: Awaited<ReturnType<LocalStorageService['loadWorkspaceExclusive']>>;
      try {
        loaded = await service.loadWorkspaceExclusive(nowDate, {
          persistMutations: allowLoadWrite
        });
      } catch (error) {
        return failure(mode, undefined, {
          code: 'IO_ERROR',
          message: `Failed to load workspace: ${messageOf(error)}`
        });
      }

      const currentWorkspace = loaded.workspace;
      const currentRevision = loaded.revision;
      const rolledOverOnLoad = Boolean(loaded.rolledOver && allowLoadWrite);
      let committedNotified = false;
      const request = options.request;
      const op = request.op === 'info' ? 'status' : request.op;
      const params: Record<string, unknown> =
        request.params && typeof request.params === 'object' ? request.params : {};
      const nowIso = nowDate.toISOString();

      try {
      if (op === 'snapshot.list') {
        try {
          const snapshots = await listSnapshots(options.dataDir);
          return success(mode, currentRevision, { snapshots });
        } catch (error) {
          return failure(mode, currentRevision, {
            code: 'IO_ERROR',
            message: `Failed to list snapshots: ${messageOf(error)}`
          });
        }
      }

      if (op === 'snapshot.restore' || op === 'undo') {
        if (
          request.ifRev !== undefined &&
          request.ifRev !== currentRevision
        ) {
          return failure(mode, currentRevision, {
            code: 'REVISION_CONFLICT',
            message: `Workspace revision mismatch: expected ${request.ifRev}, current is ${currentRevision}. Re-read the workspace and retry.`,
            preview: { expectedRevision: request.ifRev, currentRevision }
          });
        }

        let undoTargetId: string | undefined;
        if (op === 'undo') {
          try {
            const planResult = await planUndoSnapshot(options.dataDir, currentWorkspace);
            if (!planResult.ok) {
              return failureFromDomain(mode, currentRevision, planResult);
            }
            if (!planResult.plan.canUndoWithoutDiscard && request.confirm !== true) {
              return failure(mode, currentRevision, {
                code: 'CONFIRM_REQUIRED',
                message:
                  'Undo would replace workspace changes saved after the latest CLI write. Re-run with --confirm to proceed; the current state is snapshotted first.',
                preview: {
                  kind: 'undo',
                  targetSnapshotId: planResult.plan.targetSnapshotId,
                  latestSnapshotId: planResult.plan.latestSnapshotId,
                  expectedRevision: planResult.plan.expectedRevision,
                  currentRevision: planResult.plan.currentRevision
                }
              });
            }
            undoTargetId = planResult.plan.targetSnapshotId;
          } catch (error) {
            return failure(mode, currentRevision, {
              code: 'IO_ERROR',
              message: `Failed to resolve undo target: ${messageOf(error)}`
            });
          }
        }

        if (request.dryRun === true) {
          let target:
            | { ok: true; meta: SnapshotMeta; record: { workspace: WorkspaceData } }
            | DomainError;
          if (op === 'undo') {
            target = await loadSnapshot(options.dataDir, undoTargetId as string);
          } else if (typeof params.id === 'string' && params.id.trim().length > 0) {
            target = await loadSnapshot(options.dataDir, params.id);
          } else {
            return failure(mode, currentRevision, {
              code: 'INVALID_ARGUMENT',
              message: 'snapshot restore requires a snapshot id.'
            });
          }
          if (!target.ok) return failureFromDomain(mode, currentRevision, target);
          const targetRevision = computeWorkspaceRevision(target.record.workspace);
          return success(
            mode,
            currentRevision,
            {
              restoredSnapshotId: target.meta.id,
              restoredSnapshot: target.meta,
              changed: targetRevision !== currentRevision,
              currentRevision,
              targetRevision
            },
            { dryRun: true }
          );
        }

        let restoreResult;
        try {
          restoreResult = await restoreSnapshot({
            dataDir: options.dataDir,
            mode: op === 'undo' ? 'undo' : 'restore',
            snapshotId:
              op === 'undo'
                ? undoTargetId
                : typeof params.id === 'string'
                  ? params.id
                  : undefined,
            currentWorkspace,
            currentRevision,
            now: nowDate,
            retention: options.snapshotRetention
          });
        } catch (error) {
          return failure(mode, currentRevision, {
            code: 'IO_ERROR',
            message: `Failed to restore snapshot: ${messageOf(error)}`
          });
        }
        if (!restoreResult.ok) return failureFromDomain(mode, currentRevision, restoreResult);

        const data = restoreResult.data;
        if (data.changed && options.onCommitted) {
          committedNotified = true;
          try {
            await options.onCommitted({
              workspace: data.workspace,
              revision: data.revision,
              ...(data.safetySnapshotId ? { snapshotId: data.safetySnapshotId } : {}),
              op
            });
          } catch {
            // A push failure must not fail the already-committed restore.
          }
        }
        return success(
          mode,
          data.revision,
          {
            restoredSnapshotId: data.restoredSnapshotId,
            restoredSnapshot: data.restoredSnapshot,
            safetySnapshotId: data.safetySnapshotId,
            changed: data.changed,
            previousRevision: currentRevision
          },
          data.safetySnapshotId ? { snapshotId: data.safetySnapshotId } : undefined
        );
      }

      const write = isWriteCommand(op);
      if (write && request.ifRev !== undefined && request.ifRev !== currentRevision) {
        return failure(mode, currentRevision, {
          code: 'REVISION_CONFLICT',
          message: `Workspace revision mismatch: expected ${request.ifRev}, current is ${currentRevision}. Re-read the workspace and retry.`,
          preview: { expectedRevision: request.ifRev, currentRevision }
        });
      }

      let outcome;
      try {
        outcome = executeDomainCommand(currentWorkspace, request, { now: nowIso });
      } catch (error) {
        return failure(mode, currentRevision, {
          code: 'INTERNAL_ERROR',
          message: messageOf(error)
        });
      }
      if (!outcome.ok) return failureFromDomain(mode, currentRevision, outcome);

      if (!outcome.write) {
        return success(mode, currentRevision, outcome.data);
      }

      let nextRevision: string;
      try {
        nextRevision = computeWorkspaceRevision(outcome.workspace);
      } catch (error) {
        return failure(mode, currentRevision, {
          code: 'VALIDATION_ERROR',
          message: messageOf(error)
        });
      }

      if (request.dryRun === true) {
        return success(mode, currentRevision, outcome.data, { dryRun: true });
      }

      if (nextRevision === currentRevision) {
        return success(mode, currentRevision, outcome.data);
      }

      let snapshotId: string;
      try {
        const snapshot = await captureSnapshot({
          dataDir: options.dataDir,
          workspace: currentWorkspace,
          baseRevision: currentRevision,
          op,
          summary: outcome.summary,
          resultRevision: nextRevision,
          now: nowDate,
          retention: options.snapshotRetention
        });
        snapshotId = snapshot.id;
      } catch (error) {
        return failure(mode, currentRevision, {
          code: 'IO_ERROR',
          message: `Failed to capture pre-mutation snapshot: ${messageOf(error)}`
        });
      }

      let saveResult;
      try {
        saveResult = await service.saveWorkspaceExclusive(outcome.workspace, {
          baseRevision: currentRevision
        });
      } catch (error) {
        return failure(mode, currentRevision, {
          code: 'IO_ERROR',
          message: `Failed to write workspace: ${messageOf(error)}`
        });
      }
      if (!saveResult.ok) {
        if (saveResult.conflict === true) {
          return failure(mode, saveResult.latestRevision, {
            code: 'REVISION_CONFLICT',
            message: saveResult.error,
            preview: { currentRevision: saveResult.latestRevision }
          });
        }
        return failure(mode, currentRevision, {
          code: 'VALIDATION_ERROR',
          message: saveResult.error
        });
      }

      if (options.onCommitted) {
        committedNotified = true;
        try {
          await options.onCommitted({
            workspace: outcome.workspace,
            revision: saveResult.revision,
            snapshotId,
            op
          });
        } catch {
          // A push failure must not fail the already-committed command.
        }
      }

      return success(mode, saveResult.revision, outcome.data, { snapshotId });
      } finally {
        if (rolledOverOnLoad && !committedNotified && options.onCommitted) {
          try {
            await options.onCommitted({
              workspace: currentWorkspace,
              revision: currentRevision,
              op: 'daily.rollover'
            });
          } catch {
            // A push failure must not fail the already-committed rollover.
          }
        }
      }
    });
  } catch (error) {
    return failure(mode, undefined, {
      code: 'INTERNAL_ERROR',
      message: messageOf(error)
    });
  }
}

/** Computes the revision of a workspace using the shared deterministic hashing. */
export function revisionOf(workspace: WorkspaceData): string {
  return computeWorkspaceRevision(workspace);
}