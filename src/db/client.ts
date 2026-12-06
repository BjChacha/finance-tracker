import { drizzle } from 'drizzle-orm/expo-sqlite';
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import * as schema from './schema';

const sqlite = openDatabaseSync('finance.db', { enableChangeListener: false });
sqlite.execSync('PRAGMA journal_mode = WAL');
sqlite.execSync('PRAGMA foreign_keys = ON');

let readSqlite: SQLiteDatabase | null = null;

/**
 * 独立只读连接（WAL 模式）：供后台异步查询使用，避免与主写入连接的事务状态冲突，
 * 也避免长统计查询阻塞 JS 线程。
 */
export function getReadSqlite(): SQLiteDatabase {
  if (!readSqlite) {
    readSqlite = openDatabaseSync('finance.db', {
      enableChangeListener: false,
      useNewConnection: true,
    });
    readSqlite.execSync('PRAGMA busy_timeout = 5000');
    readSqlite.execSync('PRAGMA query_only = ON');
  }
  return readSqlite;
}

export const db = drizzle(sqlite, { schema });
export { sqlite };

let txQueue: Promise<void> = Promise.resolve();

/**
 * 在单个事务中执行：当底层 expo-sqlite 可用时显式用 BEGIN/COMMIT/ROLLBACK
 * 包裹整个 async 回调并串行化并发事务（避免 drizzle 同步 transaction() 遇第一个
 * await 即提前 COMMIT 的问题）；单测桩环境回退到 db.transaction。
 */
export async function withTransaction<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof sqlite?.execSync !== 'function') {
    return db.transaction(async () => fn()) as Promise<T>;
  }
  let release!: () => void;
  const previous = txQueue;
  txQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    sqlite.execSync('BEGIN');
    try {
      const result = await fn();
      sqlite.execSync('COMMIT');
      return result;
    } catch (error) {
      try {
        sqlite.execSync('ROLLBACK');
      } catch {
        /* 已回滚或连接未处于事务中 */
      }
      throw error;
    }
  } finally {
    release();
  }
}
