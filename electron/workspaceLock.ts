import { promises as fs } from 'fs';
import { readFileSync, unlinkSync } from 'fs';
import { dirname } from 'path';
import { randomUUID } from 'crypto';

export interface WorkspaceLockInfo {
  pid: number;
  createdAt: string;
  operation: string;
  token: string;
}

export interface WorkspaceLockOptions {
  /** Human readable operation recorded in the lock file. */
  operation?: string;
  /** Max time to wait for an existing lock (default 3000ms). */
  timeoutMs?: number;
  /** Age after which a malformed lock file is considered abandoned (default 30000ms). */
  staleMs?: number;
  /**
   * Max age of a lock owned by a live PID before it is treated as abandoned
   * (PID reuse or a stalled owner). Holders that keep a lock longer must call
   * `handle.renew()` periodically to refresh its mtime heartbeat.
   * Default: 60000ms.
   */
  liveOwnerStaleMs?: number;
  /** Base polling interval (default 50ms, with jitter). */
  pollMs?: number;
  /** Clock function for lock timestamps (tests may inject). */
  now?: () => Date;
  /** PID liveness probe; defaults to process.kill(pid, 0). */
  isPidAlive?: (pid: number) => boolean;
  /** PID recorded in the lock file (defaults to the current process). */
  pid?: number;
  /** Ownership token (defaults to a random UUID). */
  token?: string;
}

export interface WorkspaceLockHandle {
  lockPath: string;
  info: WorkspaceLockInfo;
  release: () => Promise<void>;
  /** Synchronous release for process-exit hooks. */
  releaseSync: () => void;
  /**
   * Refreshes the lock heartbeat (mtime) if this process still owns it.
   * Returns false if the lock was lost or already released.
   */
  renew: () => Promise<boolean>;
}

export class WorkspaceLockTimeoutError extends Error {
  readonly code = 'LOCK_TIMEOUT';
  readonly lockPath: string;

  constructor(lockPath: string, timeoutMs: number) {
    super(`Timed out after ${timeoutMs}ms waiting for workspace lock: ${lockPath}`);
    this.name = 'WorkspaceLockTimeoutError';
    this.lockPath = lockPath;
  }
}

/** Probes PID liveness without sending a real signal. */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but we cannot signal it.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

interface InspectedLock {
  raw: string;
  info: Partial<WorkspaceLockInfo> | null;
  mtimeMs: number | null;
}

async function inspectLock(lockPath: string): Promise<InspectedLock | null> {
  let raw: string;
  try {
    raw = await fs.readFile(lockPath, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }

  let info: Partial<WorkspaceLockInfo> | null = null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      info = parsed as Partial<WorkspaceLockInfo>;
    }
  } catch {
    info = null;
  }

  let mtimeMs: number | null = null;
  try {
    mtimeMs = (await fs.stat(lockPath)).mtimeMs;
  } catch {
    mtimeMs = null;
  }
  return { raw, info, mtimeMs };
}

function lockAgeMs(inspected: InspectedLock): number | null {
  if (inspected.mtimeMs !== null && Number.isFinite(inspected.mtimeMs)) {
    return Date.now() - inspected.mtimeMs;
  }
  const createdAt = inspected.info?.createdAt;
  if (typeof createdAt === 'string') {
    const parsed = Date.parse(createdAt);
    if (Number.isFinite(parsed)) {
      return Date.now() - parsed;
    }
  }
  return null;
}

function isLockStale(
  inspected: InspectedLock,
  staleMs: number,
  liveOwnerStaleMs: number,
  isPidAlive: (pid: number) => boolean
): boolean {
  const pid = inspected.info?.pid;
  const age = lockAgeMs(inspected);
  if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0) {
    if (!isPidAlive(pid)) return true;
    // A live PID may be a reused PID or a stalled owner; heartbeat renews
    // mtime while the real owner is active (desktop session locks call renew()).
    if (age !== null && age > liveOwnerStaleMs) return true;
    return false;
  }
  // Malformed/partially written lock without a usable PID: fall back to age.
  if (age === null) return false;
  return age > staleMs;
}

/**
 * Reclaims a stale lock safely without displacing a freshly acquired live lock:
 * serializes reclamation via a short-lived exclusive `*.reclaim.lock` file,
 * re-reads `lockPath` under that guard, and unlinks `lockPath` ONLY if its
 * content still matches the exact stale lock observed earlier.
 * Returns true only when the observed lock was actually removed.
 */
async function reclaimStaleLock(
  lockPath: string,
  observed: InspectedLock,
  staleMs: number,
  liveOwnerStaleMs: number,
  isPidAlive: (pid: number) => boolean
): Promise<boolean> {
  const reclaimLockPath = `${lockPath}.reclaim.lock`;
  const reclaimToken = randomUUID();
  const reclaimInfo: WorkspaceLockInfo = {
    pid: process.pid,
    createdAt: new Date().toISOString(),
    operation: 'reclaim-stale-lock',
    token: reclaimToken
  };

  let handle: fs.FileHandle;
  try {
    handle = await fs.open(reclaimLockPath, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      const existingReclaim = await inspectLock(reclaimLockPath);
      if (
        existingReclaim &&
        isLockStale(existingReclaim, staleMs, liveOwnerStaleMs, isPidAlive)
      ) {
        await fs.unlink(reclaimLockPath).catch(() => undefined);
      }
    }
    return false;
  }

  let reclaimed = false;
  try {
    try {
      await handle.writeFile(JSON.stringify(reclaimInfo), 'utf-8');
    } finally {
      await handle.close();
    }

    const current = await inspectLock(lockPath);
    if (current && current.raw === observed.raw) {
      await fs.unlink(lockPath).catch(() => undefined);
      reclaimed = true;
    }
  } finally {
    try {
      const raw = await fs.readFile(reclaimLockPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<WorkspaceLockInfo>;
      if (parsed && parsed.token === reclaimToken) {
        await fs.unlink(reclaimLockPath);
      }
    } catch {
      // Already removed or unreadable.
    }
  }
  return reclaimed;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tokenOfRaw(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceLockInfo>;
    return typeof parsed.token === 'string' ? parsed.token : null;
  } catch {
    return null;
  }
}

/**
 * Acquires an exclusive cross-process lock file using atomic `wx` creation.
 * Stale locks whose owner PID is dead, stale malformed locks, or live-PID
 * locks whose heartbeat expired are reclaimed automatically. Contention is
 * serialized with short jittered polling until timeoutMs, after which
 * WorkspaceLockTimeoutError is thrown.
 */
export async function acquireWorkspaceLock(
  lockPath: string,
  options: WorkspaceLockOptions = {}
): Promise<WorkspaceLockHandle> {
  const timeoutMs = Math.max(0, options.timeoutMs ?? 3000);
  const staleMs = Math.max(0, options.staleMs ?? 30_000);
  const liveOwnerStaleMs = Math.max(0, options.liveOwnerStaleMs ?? 60_000);
  const pollMs = Math.max(1, options.pollMs ?? 50);
  const nowFn = options.now ?? (() => new Date());
  const pidAlive = options.isPidAlive ?? isProcessAlive;
  const pid = options.pid ?? process.pid;
  const token = options.token ?? randomUUID();
  const operation = options.operation ?? 'workspace-write';
  const info: WorkspaceLockInfo = {
    pid,
    createdAt: nowFn().toISOString(),
    operation,
    token
  };

  await fs.mkdir(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    try {
      const handle = await fs.open(lockPath, 'wx');
      try {
        await handle.writeFile(JSON.stringify(info, null, 2), 'utf-8');
        await handle.sync().catch(() => undefined);
      } finally {
        await handle.close();
      }

      let released = false;

      const release = async (): Promise<void> => {
        if (released) return;
        released = true;
        try {
          const raw = await fs.readFile(lockPath, 'utf-8');
          if (tokenOfRaw(raw) === token) {
            await fs.unlink(lockPath);
          }
        } catch {
          // Best-effort release; the process is exiting anyway.
        }
      };

      const releaseSync = (): void => {
        if (released) return;
        released = true;
        try {
          const raw = readFileSync(lockPath, 'utf-8');
          if (tokenOfRaw(raw) === token) {
            unlinkSync(lockPath);
          }
        } catch {
          // Best-effort release.
        }
      };

      const renew = async (): Promise<boolean> => {
        if (released) return false;
        try {
          const raw = await fs.readFile(lockPath, 'utf-8');
          if (tokenOfRaw(raw) !== token) return false;
          const now = new Date();
          await fs.utimes(lockPath, now, now);
          return true;
        } catch {
          return false;
        }
      };

      return { lockPath, info, release, releaseSync, renew };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }

    // Always bound the wait, regardless of whether a stale lock could be
    // reclaimed or a reclaim guard is currently held.
    if (Date.now() >= deadline) {
      throw new WorkspaceLockTimeoutError(lockPath, timeoutMs);
    }

    const inspected = await inspectLock(lockPath);
    if (!inspected) {
      // The lock vanished between contention and inspection; retry immediately.
      continue;
    }

    if (isLockStale(inspected, staleMs, liveOwnerStaleMs, pidAlive)) {
      const reclaimed = await reclaimStaleLock(
        lockPath,
        inspected,
        staleMs,
        liveOwnerStaleMs,
        pidAlive
      );
      if (!reclaimed) {
        // Another reclaimer holds the guard or the lock changed; avoid spinning.
        const jitter = Math.floor(Math.random() * pollMs);
        await sleep(pollMs + jitter);
      }
      continue;
    }

    const jitter = Math.floor(Math.random() * pollMs);
    await sleep(pollMs + jitter);
  }
}

export async function withWorkspaceLock<T>(
  lockPath: string,
  options: WorkspaceLockOptions | undefined,
  task: (lock: WorkspaceLockHandle) => Promise<T> | T
): Promise<T> {
  const lock = await acquireWorkspaceLock(lockPath, options);
  try {
    return await task(lock);
  } finally {
    await lock.release();
  }
}