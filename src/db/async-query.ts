import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import * as dbClient from '@/db/client';
import * as schema from './schema';

type AsyncStatement = {
  executeForRawResultAsync: (params: unknown[]) => Promise<{
    getFirstAsync: () => Promise<unknown[] | null>;
    getAllAsync: () => Promise<unknown[][]>;
  }>;
  finalizeAsync: () => Promise<void>;
};

type AsyncCapableSqlite = {
  prepareAsync: (source: string) => Promise<AsyncStatement>;
};

let cachedAsyncDb: SqliteRemoteDatabase<typeof schema> | null = null;

function resolveAsyncDb(): SqliteRemoteDatabase<typeof schema> {
  if (cachedAsyncDb) return cachedAsyncDb;

  const clientModule = dbClient as typeof dbClient & {
    getReadSqlite?: () => unknown;
  };
  const target =
    typeof clientModule.getReadSqlite === 'function'
      ? (clientModule.getReadSqlite() as Partial<AsyncCapableSqlite>)
      : undefined;

  if (target && typeof target.prepareAsync === 'function') {
    const readSqlite = target as AsyncCapableSqlite;
    cachedAsyncDb = drizzle(
      async (query, params, method) => {
        const statement = await readSqlite.prepareAsync(query);
        try {
          const result = await statement.executeForRawResultAsync(params);
          if (method === 'run') {
            return { rows: [] };
          }
          if (method === 'get') {
            const first = await result.getFirstAsync();
            // drizzle sqlite-proxy 类型声明 rows 为 any[]，运行时 get 空结果需返回 undefined
            return { rows: (first ?? undefined) as unknown as unknown[] };
          }
          return { rows: await result.getAllAsync() };
        } finally {
          await statement.finalizeAsync();
        }
      },
      { schema },
    );
    return cachedAsyncDb;
  }

  // Jest 单测环境复用测试桩注入的 db（sqlite-proxy over node:sqlite 或链式 mock）
  return dbClient.db as unknown as SqliteRemoteDatabase<typeof schema>;
}

/**
 * 异步只读 Drizzle 实例：
 * - 真机运行时经独立 WAL 只读连接 + `prepareAsync`/`executeForRawResultAsync`
 *   在 expo-sqlite IO 线程池执行，不阻塞 JS 线程，也不与主连接写事务冲突；
 * - 单测环境自动回退到 `@/db/client` 的 `db`。
 */
export const asyncDb: SqliteRemoteDatabase<typeof schema> = new Proxy(
  {} as SqliteRemoteDatabase<typeof schema>,
  {
    get(_target, prop) {
      const instance = resolveAsyncDb();
      const value = Reflect.get(instance, prop, instance);
      return typeof value === 'function' ? value.bind(instance) : value;
    },
  },
);
