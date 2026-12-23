import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acquireWorkspaceLock,
  isProcessAlive,
  withWorkspaceLock,
  WorkspaceLockTimeoutError
} from '../../electron/workspaceLock';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), 'todograph-lock-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readJson(filePath: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(filePath, 'utf-8')) as Record<string, unknown>;
}

describe('workspaceLock', () => {
  it('creates an exclusive lock file with pid, operation and token, then releases it', async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, 'workspace.lock');
    const lock = await acquireWorkspaceLock(lockPath, {
      operation: 'test-op',
      token: 'token-1'
    });

    const content = await readJson(lockPath);
    expect(content).toMatchObject({
      pid: process.pid,
      operation: 'test-op',
      token: 'token-1'
    });
    expect(typeof content.createdAt).toBe('string');
    expect(lock.info.token).toBe('token-1');

    await lock.release();
    await expect(fs.access(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
    // Releasing twice is harmless.
    await lock.release();
  });

  it('serializes contending acquisitions until the holder releases', async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, 'workspace.lock');
    const first = await acquireWorkspaceLock(lockPath, { token: 'first' });

    const secondPending = acquireWorkspaceLock(lockPath, {
      token: 'second',
      timeoutMs: 2000,
      pollMs: 10
    });

    await delay(60);
    expect((await readJson(lockPath)).token).toBe('first');
    await first.release();

    const second = await secondPending;
    expect(second.info.token).toBe('second');
    expect((await readJson(lockPath)).token).toBe('second');
    await second.release();
  });

  it('fails fast with LOCK_TIMEOUT when a live process keeps the lock', async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, 'workspace.lock');
    const holder = await acquireWorkspaceLock(lockPath, { token: 'held' });

    let caught: unknown = null;
    try {
      await acquireWorkspaceLock(lockPath, {
        token: 'waiter',
        timeoutMs: 80,
        pollMs: 10,
        // The holder PID is treated as alive.
        isPidAlive: () => true
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(WorkspaceLockTimeoutError);
    expect((caught as WorkspaceLockTimeoutError).code).toBe('LOCK_TIMEOUT');
    expect((await readJson(lockPath)).token).toBe('held');
    await holder.release();
  });

  it('reclaims a stale lock whose owner PID is no longer alive', async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, 'workspace.lock');
    await fs.writeFile(
      lockPath,
      JSON.stringify({
        pid: 424242,
        createdAt: new Date().toISOString(),
        operation: 'crashed-cli',
        token: 'dead-token'
      }),
      'utf-8'
    );

    const lock = await acquireWorkspaceLock(lockPath, {
      token: 'new-holder',
      timeoutMs: 500,
      pollMs: 10,
      isPidAlive: (pid) => pid === process.pid
    });
    expect(lock.info.token).toBe('new-holder');
    expect((await readJson(lockPath)).token).toBe('new-holder');
    await lock.release();
  });

  it('uses age-based recovery for malformed lock files only', async () => {
    const dir = await makeTempDir();
    const stalePath = join(dir, 'stale.lock');
    await fs.writeFile(stalePath, '{broken', 'utf-8');
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(stalePath, old, old);
    const reclaimed = await acquireWorkspaceLock(stalePath, {
      token: 'reclaimed',
      staleMs: 1000,
      timeoutMs: 300,
      pollMs: 10
    });
    expect(reclaimed.info.token).toBe('reclaimed');
    await reclaimed.release();

    const freshPath = join(dir, 'fresh.lock');
    await fs.writeFile(freshPath, '{broken', 'utf-8');
    await expect(
      acquireWorkspaceLock(freshPath, { staleMs: 60_000, timeoutMs: 60, pollMs: 10 })
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
  });

  it('does not let a stale holder release a newer owner lock', async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, 'workspace.lock');
    const first = await acquireWorkspaceLock(lockPath, { token: 'first' });
    await fs.writeFile(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        createdAt: new Date().toISOString(),
        operation: 'new-owner',
        token: 'new-owner-token'
      }),
      'utf-8'
    );
    await first.release();
    expect((await readJson(lockPath)).token).toBe('new-owner-token');
    await fs.unlink(lockPath);
  });

  it('releases the lock even when the guarded task throws', async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, 'workspace.lock');
    await expect(
      withWorkspaceLock(lockPath, { token: 'guarded', timeoutMs: 500 }, async () => {
        expect((await readJson(lockPath)).token).toBe('guarded');
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    await expect(fs.access(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('respects timeout when a stale lock reclaim guard is held, instead of spinning forever', async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, 'workspace.lock');
    await fs.writeFile(
      lockPath,
      JSON.stringify({
        pid: 424242,
        createdAt: new Date().toISOString(),
        operation: 'crashed-cli',
        token: 'dead-token'
      }),
      'utf-8'
    );
    const reclaimPath = `${lockPath}.reclaim.lock`;
    await fs.writeFile(
      reclaimPath,
      JSON.stringify({
        pid: 777777,
        createdAt: new Date().toISOString(),
        operation: 'reclaim-stale-lock',
        token: 'live-reclaimer'
      }),
      'utf-8'
    );

    const startedAt = Date.now();
    await expect(
      acquireWorkspaceLock(lockPath, {
        token: 'waiter',
        timeoutMs: 150,
        pollMs: 10,
        isPidAlive: (pid) => pid === process.pid || pid === 777777
      })
    ).rejects.toMatchObject({ code: 'LOCK_TIMEOUT' });
    expect(Date.now() - startedAt).toBeLessThan(1500);
    // The stale target lock and its live reclaim guard are left intact.
    expect((await readJson(lockPath)).token).toBe('dead-token');
    expect((await readJson(reclaimPath)).token).toBe('live-reclaimer');
  });

  it('reclaims a live-PID lock whose heartbeat expired and renews its own heartbeat', async () => {
    const dir = await makeTempDir();
    const lockPath = join(dir, 'workspace.lock');
    await fs.writeFile(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        createdAt: new Date().toISOString(),
        operation: 'desktop-session',
        token: 'old-live-owner'
      }),
      'utf-8'
    );
    const old = new Date(Date.now() - 120_000);
    await fs.utimes(lockPath, old, old);

    const acquired = await acquireWorkspaceLock(lockPath, {
      token: 'new-owner',
      timeoutMs: 500,
      pollMs: 10,
      liveOwnerStaleMs: 1000,
      isPidAlive: () => true
    });
    expect(acquired.info.token).toBe('new-owner');
    expect((await readJson(lockPath)).token).toBe('new-owner');

    const before = (await fs.stat(lockPath)).mtimeMs;
    await new Promise((resolve) => setTimeout(resolve, 30));
    await expect(acquired.renew()).resolves.toBe(true);
    const after = (await fs.stat(lockPath)).mtimeMs;
    expect(after).toBeGreaterThanOrEqual(before);

    acquired.releaseSync();
    await expect(fs.access(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(acquired.renew()).resolves.toBe(false);
  });

  it('detects the current process as alive and invalid PIDs as dead', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(-1)).toBe(false);
    expect(isProcessAlive(0)).toBe(false);
  });
});