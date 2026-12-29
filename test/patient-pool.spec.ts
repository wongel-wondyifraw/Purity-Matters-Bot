import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { DatabaseFullError, PatientPool } from '../src/database/patient-pool.js';

/** Stands in for a PostgreSQL server with a fixed number of free connection slots. */
let freeSlots = 0;
let attempts = 0;

class FakeClient extends EventEmitter {
  _queryable = true;
  _ending = false;

  connect(done: (error?: Error) => void) {
    attempts += 1;
    const full = freeSlots <= 0;
    if (!full) freeSlots -= 1;
    setTimeout(() => done(full ? Object.assign(new Error('no slots'), { code: '53300' }) : undefined), 5);
  }

  end(done?: () => void) {
    freeSlots += 1;
    done?.();
  }

  isConnected() {
    return true;
  }
}

const createPool = () => new PatientPool({ max: 3, min: 1, Client: FakeClient } as never);

describe('PatientPool', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    freeSlots = 0;
    attempts = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('waits for a slot instead of failing', async () => {
    const connection = createPool().connect();
    await vi.advanceTimersByTimeAsync(1000);
    freeSlots = 1;
    await vi.advanceTimersByTimeAsync(2000);
    await expect(connection).resolves.toBeInstanceOf(FakeClient);
  });

  it('gives up with a 503 when no slot ever becomes free', async () => {
    const result = createPool().connect().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(10_000);
    const error = await result;
    expect(error).toBeInstanceOf(DatabaseFullError);
    expect((error as DatabaseFullError).getStatus()).toBe(503);
  });

  it('shares the one connection it holds between many requests', async () => {
    freeSlots = 1;
    const pool = createPool();
    let served = 0;
    const request = async () => {
      const client = await pool.connect();
      await new Promise((resolve) => setTimeout(resolve, 10));
      served += 1;
      client.release();
    };
    const requests = Promise.all(Array.from({ length: 30 }, request));
    await vi.advanceTimersByTimeAsync(1000);
    await requests;
    expect(served).toBe(30);
    expect(attempts).toBeLessThanOrEqual(4);
  });

  it('keeps one connection open while idle and uses more again later', async () => {
    freeSlots = 1;
    const pool = createPool();
    const [first, second] = [pool.connect(), pool.connect()];
    await vi.advanceTimersByTimeAsync(50);
    (await first).release();
    (await second.then((client) => client)).release();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pool.totalCount).toBe(1);

    freeSlots = 5;
    const both = [pool.connect(), pool.connect()];
    await vi.advanceTimersByTimeAsync(50);
    await Promise.all(both);
    expect(pool.totalCount).toBe(2);
  });

  it('supports the callback form TypeORM uses', async () => {
    freeSlots = 1;
    const callback = vi.fn();
    createPool().connect(callback);
    await vi.advanceTimersByTimeAsync(50);
    expect(callback).toHaveBeenCalledWith(undefined, expect.any(FakeClient), expect.any(Function));
  });

  it('does not hide other connection errors', async () => {
    vi.spyOn(FakeClient.prototype, 'connect').mockImplementation((done) => {
      setTimeout(() => done(Object.assign(new Error('bad password'), { code: '28P01' })), 5);
    });
    const result = createPool().connect().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(50);
    expect(await result).toMatchObject({ code: '28P01' });
  });
});
