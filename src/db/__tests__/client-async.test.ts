const execLog: string[] = [];

jest.mock('expo-sqlite', () => {
  const primary = {
    execSync: jest.fn((sql: string) => {
      execLog.push(sql);
    }),
  };
  const read = {
    execSync: jest.fn((sql: string) => {
      execLog.push(`read:${sql}`);
    }),
    prepareAsync: jest.fn(async () => ({
      executeForRawResultAsync: jest.fn(async () => ({
        getAllAsync: jest.fn(async () => [[42]]),
        getFirstAsync: jest.fn(async () => [42]),
      })),
      finalizeAsync: jest.fn(async () => {}),
    })),
  };
  return {
    openDatabaseSync: jest.fn((_name: string, opts?: { useNewConnection?: boolean }) =>
      opts?.useNewConnection ? read : primary,
    ),
    __mockRead: read,
  };
});

jest.mock('drizzle-orm/expo-sqlite', () => ({
  drizzle: jest.fn(() => ({})),
}));

import { sql } from 'drizzle-orm';
import { getReadSqlite, withTransaction } from '../client';
import { asyncDb } from '../async-query';

const mockReadSqlite = (require('expo-sqlite') as {
  __mockRead: {
    prepareAsync: jest.Mock;
  };
}).__mockRead;

describe('client withTransaction & asyncDb', () => {
  beforeEach(() => {
    execLog.length = 0;
  });

  it('keeps BEGIN/COMMIT wrapped around async steps and rolls back on throw', async () => {
    await withTransaction(async () => {
      execLog.push('step1');
      await Promise.resolve();
      execLog.push('step2');
    });
    expect(execLog).toEqual(['BEGIN', 'step1', 'step2', 'COMMIT']);

    execLog.length = 0;
    await expect(
      withTransaction(async () => {
        execLog.push('step1');
        await Promise.resolve();
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(execLog).toEqual(['BEGIN', 'step1', 'ROLLBACK']);
  });

  it('serializes concurrent withTransaction calls', async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = withTransaction(async () => {
      execLog.push('tx1:start');
      await gate;
      execLog.push('tx1:end');
    });
    const p2 = withTransaction(async () => {
      execLog.push('tx2:start');
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(execLog).toEqual(['BEGIN', 'tx1:start']);

    releaseFirst();
    await Promise.all([p1, p2]);
    expect(execLog).toEqual([
      'BEGIN',
      'tx1:start',
      'tx1:end',
      'COMMIT',
      'BEGIN',
      'tx2:start',
      'COMMIT',
    ]);
  });

  it('executes asyncDb queries via read connection prepareAsync and finalizes statement', async () => {
    const readConn = getReadSqlite();
    expect(readConn).toBe(mockReadSqlite);
    expect(execLog).toContain('read:PRAGMA busy_timeout = 5000');
    expect(execLog).toContain('read:PRAGMA query_only = ON');

    mockReadSqlite.prepareAsync.mockClear();
    const rows = await asyncDb.all<{ n: number }>(sql`SELECT 42 AS n`);
    expect(mockReadSqlite.prepareAsync).toHaveBeenCalledTimes(1);
    const stmt = await mockReadSqlite.prepareAsync.mock.results[0]!.value;
    expect(stmt.executeForRawResultAsync).toHaveBeenCalledTimes(1);
    expect(stmt.finalizeAsync).toHaveBeenCalledTimes(1);
    expect(rows).toEqual([[42]]);
  });
});
