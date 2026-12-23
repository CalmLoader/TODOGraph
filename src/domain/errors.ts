/**
 * Shared domain error shape used by pure domain operations, the command
 * dispatcher, the live control server and the offline CLI.
 */

export type DomainErrorCode =
  | 'INVALID_ARGUMENT'
  | 'VALIDATION_ERROR'
  | 'BOARD_NOT_FOUND'
  | 'MAJOR_TASK_NOT_FOUND'
  | 'SUBTASK_NOT_FOUND'
  | 'IDEA_NOT_FOUND'
  | 'AMBIGUOUS_TARGET'
  | 'GUARD_BLOCKED'
  | 'CONFIRM_REQUIRED'
  | 'REVISION_CONFLICT'
  | 'LOCK_TIMEOUT'
  | 'SNAPSHOT_NOT_FOUND'
  | 'SNAPSHOT_INVALID'
  | 'IO_ERROR'
  | 'INTERNAL_ERROR'
  | 'UNAUTHORIZED'
  | 'CONTROL_UNAVAILABLE'
  | 'OUTCOME_UNKNOWN';

export type EntityKind = 'board' | 'major' | 'sub' | 'idea';

export interface RefCandidate {
  id: string;
  title: string;
  kind?: EntityKind;
  boardId?: string;
}

export interface DomainError {
  ok: false;
  code: DomainErrorCode;
  message: string;
  candidates?: RefCandidate[];
  preview?: unknown;
}

export function domainError(
  code: DomainErrorCode,
  message: string,
  extra?: { candidates?: RefCandidate[]; preview?: unknown }
): DomainError {
  return {
    ok: false,
    code,
    message,
    ...(extra?.candidates ? { candidates: extra.candidates } : {}),
    ...(extra?.preview !== undefined ? { preview: extra.preview } : {})
  };
}

export function isDomainError(value: unknown): value is DomainError {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { ok?: unknown }).ok === false &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  );
}