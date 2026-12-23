import { promises as fs } from 'fs';
import { join } from 'path';
import { randomBytes } from 'crypto';
import { domainError, type DomainError } from '../src/domain/errors';
import { computeWorkspaceRevision } from '../src/domain/revision';
import type { WorkspaceData } from '../src/domain/types';
import { validateWorkspaceData } from '../src/domain/validation';
import { atomicWriteJson } from './storage';

export const DEFAULT_SNAPSHOT_RETENTION = 30;
export const SNAPSHOTS_DIR_NAME = 'snapshots';
const SNAPSHOT_FILE_PREFIX = 'snap-';

export interface SnapshotRecord {
  id: string;
  createdAt: string;
  op: string;
  summary: string;
  baseRevision: string;
  /** Revision produced by the mutation this snapshot was captured for. */
  resultRevision?: string;
  /** Present on undo/restore safety snapshots to track which snapshot was restored. */
  restoredSnapshotId?: string;
  workspace: WorkspaceData;
}

export interface SnapshotMeta {
  id: string;
  createdAt: string;
  op: string;
  summary: string;
  baseRevision: string;
  resultRevision?: string;
  restoredSnapshotId?: string;
  fileName: string;
  filePath: string;
}

export interface CaptureSnapshotInput {
  dataDir: string;
  workspace: WorkspaceData;
  baseRevision: string;
  op: string;
  summary?: string;
  resultRevision?: string;
  restoredSnapshotId?: string;
  now?: Date;
  retention?: number;
}

export interface RestoreSnapshotInput {
  dataDir: string;
  mode: 'undo' | 'restore';
  /**
   * Required for mode "restore". For mode "undo" it is optional: when supplied
   * (for example by a caller that already verified the undo guard) the exact
   * snapshot is restored instead of re-selecting the newest undoable one.
   */
  snapshotId?: string;
  currentWorkspace: WorkspaceData;
  currentRevision: string;
  now?: Date;
  retention?: number;
}

export interface RestoreSnapshotData {
  restoredSnapshotId: string;
  restoredSnapshot: SnapshotMeta;
  /** Null when the target state already equals the current workspace. */
  safetySnapshotId: string | null;
  workspace: WorkspaceData;
  revision: string;
  changed: boolean;
}

export type RestoreSnapshotResult =
  | { ok: true; data: RestoreSnapshotData }
  | DomainError;

export function getSnapshotsDir(dataDir: string): string {
  return join(dataDir, SNAPSHOTS_DIR_NAME);
}

export function getWorkspaceFilePath(dataDir: string): string {
  return join(dataDir, 'workspace.json');
}

export function formatSnapshotTimestamp(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${yyyy}${mm}${dd}-${hh}${mi}${ss}-${ms}`;
}

function normalizeSnapshotId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const base = trimmed.endsWith('.json') ? trimmed.slice(0, -'.json'.length) : trimmed;
  if (!/^snap-[A-Za-z0-9-]+$/.test(base)) return null;
  return base;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Captures a validated pre-mutation snapshot under `<dataDir>/snapshots/`
 * and prunes older snapshots beyond the retention limit.
 */
export async function captureSnapshot(input: CaptureSnapshotInput): Promise<SnapshotMeta> {
  const validated = validateWorkspaceData(input.workspace);
  if (!validated.ok) {
    throw new Error(`Cannot capture snapshot: ${validated.error}`);
  }
  const now = input.now ?? new Date();
  const dir = getSnapshotsDir(input.dataDir);
  await fs.mkdir(dir, { recursive: true });

  const stamp = formatSnapshotTimestamp(now);
  let id = '';
  for (let attempt = 0; attempt < 32; attempt++) {
    const rand = randomBytes(2).toString('hex');
    const candidate = `snap-${stamp}-${rand}`;
    if (!(await fileExists(join(dir, `${candidate}.json`)))) {
      id = candidate;
      break;
    }
  }
  if (!id) {
    throw new Error('Unable to allocate a unique snapshot id');
  }

  const createdAt = now.toISOString();
  const record: SnapshotRecord = {
    id,
    createdAt,
    op: input.op,
    summary: input.summary ?? '',
    baseRevision: input.baseRevision,
    ...(input.resultRevision ? { resultRevision: input.resultRevision } : {}),
    ...(input.restoredSnapshotId ? { restoredSnapshotId: input.restoredSnapshotId } : {}),
    workspace: validated.data
  };
  const filePath = join(dir, `${id}.json`);
  await atomicWriteJson(filePath, record);
  await pruneSnapshots(input.dataDir, input.retention ?? DEFAULT_SNAPSHOT_RETENTION);

  return {
    id,
    createdAt,
    op: record.op,
    summary: record.summary,
    baseRevision: record.baseRevision,
    ...(record.resultRevision ? { resultRevision: record.resultRevision } : {}),
    ...(record.restoredSnapshotId ? { restoredSnapshotId: record.restoredSnapshotId } : {}),
    fileName: `${id}.json`,
    filePath
  };
}

/**
 * Lists snapshots newest-first. Corrupt/unreadable files are skipped so a
 * single bad snapshot never blocks listing or recovery.
 */
export async function listSnapshots(dataDir: string): Promise<SnapshotMeta[]> {
  const dir = getSnapshotsDir(dataDir);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }

  const metas: SnapshotMeta[] = [];
  for (const name of names) {
    if (!name.startsWith(SNAPSHOT_FILE_PREFIX) || !name.endsWith('.json')) continue;
    const filePath = join(dir, name);
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SnapshotRecord>;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.id !== 'string' ||
        !parsed.id ||
        !parsed.workspace ||
        typeof parsed.workspace !== 'object'
      ) {
        continue;
      }
      metas.push({
        id: parsed.id,
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
        op: typeof parsed.op === 'string' ? parsed.op : '',
        summary: typeof parsed.summary === 'string' ? parsed.summary : '',
        baseRevision: typeof parsed.baseRevision === 'string' ? parsed.baseRevision : '',
        ...(typeof parsed.resultRevision === 'string' && parsed.resultRevision
          ? { resultRevision: parsed.resultRevision }
          : {}),
        ...(typeof parsed.restoredSnapshotId === 'string' && parsed.restoredSnapshotId
          ? { restoredSnapshotId: parsed.restoredSnapshotId }
          : {}),
        fileName: name,
        filePath
      });
    } catch {
      continue;
    }
  }

  metas.sort((a, b) => {
    const byDate = b.createdAt.localeCompare(a.createdAt);
    return byDate !== 0 ? byDate : b.fileName.localeCompare(a.fileName);
  });
  return metas;
}

/**
 * Deletes snapshots beyond the retention limit, keeping the newest valid ones.
 * Avoids parsing snapshot files when the directory is already within the limit,
 * and cleans up corrupt `snap-*.json` files first once the directory exceeds it.
 */
export async function pruneSnapshots(
  dataDir: string,
  maxSnapshots: number = DEFAULT_SNAPSHOT_RETENTION
): Promise<string[]> {
  const limit = Math.max(0, Math.floor(maxSnapshots));
  const dir = getSnapshotsDir(dataDir);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }

  const snapNames = names.filter(
    (name) => name.startsWith(SNAPSHOT_FILE_PREFIX) && name.endsWith('.json')
  );
  if (snapNames.length <= limit) return [];

  const valid: Array<{ id: string; createdAt: string; fileName: string; filePath: string }> = [];
  const corrupt: Array<{ id: string; fileName: string; filePath: string }> = [];

  for (const name of snapNames) {
    const filePath = join(dir, name);
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SnapshotRecord>;
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.id === 'string' &&
        parsed.id &&
        parsed.workspace &&
        typeof parsed.workspace === 'object'
      ) {
        valid.push({
          id: parsed.id,
          createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
          fileName: name,
          filePath
        });
        continue;
      }
    } catch {
      // Fall through to corrupt list.
    }
    corrupt.push({
      id: name.slice(0, -'.json'.length),
      fileName: name,
      filePath
    });
  }

  valid.sort((a, b) => {
    const byDate = b.createdAt.localeCompare(a.createdAt);
    return byDate !== 0 ? byDate : b.fileName.localeCompare(a.fileName);
  });
  corrupt.sort((a, b) => b.fileName.localeCompare(a.fileName));

  const ordered = [...valid, ...corrupt];
  const toDelete = ordered.slice(limit);
  const deleted: string[] = [];
  for (const entry of toDelete) {
    try {
      await fs.unlink(entry.filePath);
      deleted.push(entry.id);
    } catch {
      // Best-effort cleanup
    }
  }
  return deleted;
}

export async function loadSnapshot(
  dataDir: string,
  snapshotId: string
): Promise<{ ok: true; meta: SnapshotMeta; record: SnapshotRecord } | DomainError> {
  const id = normalizeSnapshotId(snapshotId);
  if (!id) {
    return domainError('INVALID_ARGUMENT', `Invalid snapshot id: ${snapshotId}`);
  }
  const dir = getSnapshotsDir(dataDir);
  const filePath = join(dir, `${id}.json`);
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return domainError('SNAPSHOT_NOT_FOUND', `Snapshot not found: ${id}`);
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return domainError('SNAPSHOT_INVALID', `Snapshot is not valid JSON: ${id}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return domainError('SNAPSHOT_INVALID', `Snapshot structure is invalid: ${id}`);
  }
  const rawRecord = parsed as Partial<SnapshotRecord>;
  if (typeof rawRecord.id !== 'string' || !rawRecord.id) {
    return domainError('SNAPSHOT_INVALID', `Snapshot is missing its id: ${id}`);
  }
  const validated = validateWorkspaceData(rawRecord.workspace);
  if (!validated.ok) {
    return domainError(
      'SNAPSHOT_INVALID',
      `Snapshot workspace validation failed (${id}): ${validated.error}`
    );
  }

  const resultRevision =
    typeof rawRecord.resultRevision === 'string' && rawRecord.resultRevision
      ? rawRecord.resultRevision
      : undefined;
  const restoredSnapshotId =
    typeof rawRecord.restoredSnapshotId === 'string' && rawRecord.restoredSnapshotId
      ? rawRecord.restoredSnapshotId
      : undefined;
  const record: SnapshotRecord = {
    id: rawRecord.id,
    createdAt: typeof rawRecord.createdAt === 'string' ? rawRecord.createdAt : '',
    op: typeof rawRecord.op === 'string' ? rawRecord.op : '',
    summary: typeof rawRecord.summary === 'string' ? rawRecord.summary : '',
    baseRevision: typeof rawRecord.baseRevision === 'string' ? rawRecord.baseRevision : '',
    ...(resultRevision ? { resultRevision } : {}),
    ...(restoredSnapshotId ? { restoredSnapshotId } : {}),
    workspace: validated.data
  };
  return {
    ok: true,
    meta: {
      id: record.id,
      createdAt: record.createdAt,
      op: record.op,
      summary: record.summary,
      baseRevision: record.baseRevision,
      ...(resultRevision ? { resultRevision } : {}),
      ...(restoredSnapshotId ? { restoredSnapshotId } : {}),
      fileName: `${id}.json`,
      filePath
    },
    record
  };
}

/**
 * Undo picks the newest non-undo snapshot whose workspace differs from the
 * current state. Snapshots already restored by a previous `undo` (recorded as
 * `restoredSnapshotId` on its safety snapshot) are skipped permanently, so
 * repeated undos continue walking backward even if unrelated GUI edits
 * happened in between.
 */
export async function findUndoSnapshot(
  dataDir: string,
  currentWorkspace: WorkspaceData
): Promise<{ ok: true; meta: SnapshotMeta; record: SnapshotRecord } | DomainError> {
  const currentRevision = computeWorkspaceRevision(currentWorkspace);
  const metas = await listSnapshots(dataDir);
  const consumedSnapshotIds = new Set<string>();
  for (const meta of metas) {
    if (meta.op === 'undo' && meta.restoredSnapshotId) {
      consumedSnapshotIds.add(meta.restoredSnapshotId);
    }
  }

  for (const meta of metas) {
    if (meta.op === 'undo' || consumedSnapshotIds.has(meta.id)) continue;
    const loaded = await loadSnapshot(dataDir, meta.id);
    if (!loaded.ok) continue;
    if (computeWorkspaceRevision(loaded.record.workspace) !== currentRevision) {
      return loaded;
    }
  }
  return domainError(
    'SNAPSHOT_NOT_FOUND',
    'No undoable snapshot differs from the current workspace.'
  );
}

export interface UndoPlan {
  targetSnapshotId: string;
  target: SnapshotMeta;
  currentRevision: string;
  latestSnapshotId: string | null;
  /** Revision expected after the latest CLI write; null for legacy snapshots. */
  expectedRevision: string | null;
  /**
   * False when the workspace changed after the latest CLI write (for example
   * through saved GUI edits). Undo then needs explicit confirmation because it
   * replaces those newer changes.
   */
  canUndoWithoutDiscard: boolean;
}

export type UndoPlanResult = { ok: true; plan: UndoPlan } | DomainError;

/**
 * Computes the concrete snapshot `undo` would restore and whether overwriting
 * newer (non-CLI) saved changes requires explicit confirmation.
 */
export async function planUndoSnapshot(
  dataDir: string,
  currentWorkspace: WorkspaceData
): Promise<UndoPlanResult> {
  const currentRevision = computeWorkspaceRevision(currentWorkspace);
  const target = await findUndoSnapshot(dataDir, currentWorkspace);
  if (!target.ok) return target;
  const metas = await listSnapshots(dataDir);
  const latest = metas[0];
  const expectedRevision = latest?.resultRevision ?? null;
  return {
    ok: true,
    plan: {
      targetSnapshotId: target.meta.id,
      target: target.meta,
      currentRevision,
      latestSnapshotId: latest?.id ?? null,
      expectedRevision,
      canUndoWithoutDiscard:
        expectedRevision === null || expectedRevision === currentRevision
    }
  };
}

/**
 * Validates a target snapshot, captures a safety snapshot of the current
 * state, then atomically replaces `workspace.json` with the restored workspace.
 */
export async function restoreSnapshot(
  input: RestoreSnapshotInput
): Promise<RestoreSnapshotResult> {
  const currentValidated = validateWorkspaceData(input.currentWorkspace);
  if (!currentValidated.ok) {
    return domainError('VALIDATION_ERROR', currentValidated.error);
  }

  let target:
    | { ok: true; meta: SnapshotMeta; record: SnapshotRecord }
    | DomainError;
  if (input.mode === 'undo') {
    target =
      typeof input.snapshotId === 'string' && input.snapshotId.trim()
        ? await loadSnapshot(input.dataDir, input.snapshotId)
        : await findUndoSnapshot(input.dataDir, currentValidated.data);
  } else {
    if (typeof input.snapshotId !== 'string' || !input.snapshotId.trim()) {
      return domainError('INVALID_ARGUMENT', 'snapshotId is required for snapshot restore.');
    }
    target = await loadSnapshot(input.dataDir, input.snapshotId);
  }
  if (!target.ok) return target;

  const targetWorkspace = target.record.workspace;
  const targetRevision = computeWorkspaceRevision(targetWorkspace);
  const currentRevision = computeWorkspaceRevision(currentValidated.data);

  if (targetRevision === currentRevision) {
    return {
      ok: true,
      data: {
        restoredSnapshotId: target.meta.id,
        restoredSnapshot: target.meta,
        safetySnapshotId: null,
        workspace: currentValidated.data,
        revision: currentRevision,
        changed: false
      }
    };
  }

  const safetySnapshot = await captureSnapshot({
    dataDir: input.dataDir,
    workspace: currentValidated.data,
    baseRevision: input.currentRevision,
    op: input.mode,
    summary:
      input.mode === 'undo'
        ? `Safety snapshot before undo (restoring ${target.meta.id})`
        : `Safety snapshot before restoring ${target.meta.id}`,
    resultRevision: targetRevision,
    restoredSnapshotId: target.meta.id,
    now: input.now,
    retention: input.retention
  });

  try {
    await atomicWriteJson(getWorkspaceFilePath(input.dataDir), targetWorkspace);
  } catch (error) {
    // The workspace was not restored; remove the safety snapshot that records
    // the target as consumed so a retry can still undo to it.
    await fs.unlink(safetySnapshot.filePath).catch(() => undefined);
    throw error;
  }

  return {
    ok: true,
    data: {
      restoredSnapshotId: target.meta.id,
      restoredSnapshot: target.meta,
      safetySnapshotId: safetySnapshot.id,
      workspace: targetWorkspace,
      revision: targetRevision,
      changed: true
    }
  };
}