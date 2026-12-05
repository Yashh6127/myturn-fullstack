import fs from 'node:fs'
import path from 'node:path'

function toPgSql(sql) {
  let idx = 0
  return sql.replace(/\?/g, () => `$${++idx}`)
}

function getSchemaStatements(dialect) {
  const idCol = dialect === 'pg' ? 'BIGSERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT'
  const bigInt = dialect === 'pg' ? 'BIGINT' : 'INTEGER'

  return [
    `CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id ${idCol},
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      cur TEXT NOT NULL DEFAULT '₹',
      lang TEXT NOT NULL DEFAULT 'English',
      notify INTEGER NOT NULL DEFAULT 1,
      cur_group_id ${bigInt},
      created_at TEXT NOT NULL
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email))`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_name_lower ON users (LOWER(name))`,
    `CREATE TABLE IF NOT EXISTS groups (
      id ${idCol},
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'Trip',
      cur TEXT NOT NULL DEFAULT '₹',
      icon TEXT NOT NULL DEFAULT '🏖️',
      owner_user_id ${bigInt},
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS group_members (
      id ${idCol},
      group_id ${bigInt} NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      UNIQUE(group_id, name)
    )`,
    `CREATE TABLE IF NOT EXISTS expenses (
      id ${idCol},
      group_id ${bigInt} NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      amt ${bigInt} NOT NULL,
      payer TEXT NOT NULL,
      split_json TEXT NOT NULL,
      date TEXT NOT NULL,
      cat TEXT NOT NULL DEFAULT 'Other',
      by_name TEXT NOT NULL,
      receipt TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS settles (
      id ${idCol},
      group_id ${bigInt} NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      from_member TEXT NOT NULL,
      to_member TEXT NOT NULL,
      amt ${bigInt} NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      date TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS notifications (
      id ${idCol},
      user_id ${bigInt} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      date TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_group_members_group_id ON group_members(group_id)`,
    `CREATE INDEX IF NOT EXISTS idx_group_members_name ON group_members(LOWER(name))`,
    `CREATE INDEX IF NOT EXISTS idx_expenses_group_id ON expenses(group_id)`,
    `CREATE INDEX IF NOT EXISTS idx_settles_group_id ON settles(group_id)`,
    `CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id)`,
  ]
}

export function createDatabaseAdapter(options = {}) {
  const connectionString =
    options.connectionString ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    ''

  if (connectionString) {
    return createPostgresAdapter(connectionString)
  }
  return createSqliteAdapter(options.dbPath || ':memory:')
}

function createSqliteAdapter(dbPath) {
  let sqliteDb = null

  async function ensureOpen() {
    if (sqliteDb) return sqliteDb
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    }
    const { DatabaseSync } = await import('node:sqlite')
    sqliteDb = new DatabaseSync(dbPath)
    sqliteDb.exec('PRAGMA foreign_keys = ON;')
    if (dbPath !== ':memory:') {
      sqliteDb.exec('PRAGMA journal_mode = WAL;')
    }
    return sqliteDb
  }

  function makeExecutor(conn) {
    return {
      dialect: 'sqlite',
      async get(sql, params = []) {
        return conn.prepare(sql).get(...params) || null
      },
      async all(sql, params = []) {
        return conn.prepare(sql).all(...params)
      },
      async run(sql, params = []) {
        const res = conn.prepare(sql).run(...params)
        return { changes: Number(res.changes || 0), lastInsertRowid: Number(res.lastInsertRowid || 0) }
      },
      async insert(sql, params = []) {
        const res = conn.prepare(sql).run(...params)
        return Number(res.lastInsertRowid)
      },
    }
  }

  return {
    dialect: 'sqlite',
    async init() {
      const conn = await ensureOpen()
      for (const stmt of getSchemaStatements('sqlite')) {
        conn.exec(stmt)
      }
    },
    async get(sql, params = []) {
      const conn = await ensureOpen()
      return makeExecutor(conn).get(sql, params)
    },
    async all(sql, params = []) {
      const conn = await ensureOpen()
      return makeExecutor(conn).all(sql, params)
    },
    async run(sql, params = []) {
      const conn = await ensureOpen()
      return makeExecutor(conn).run(sql, params)
    },
    async insert(sql, params = []) {
      const conn = await ensureOpen()
      return makeExecutor(conn).insert(sql, params)
    },
    async transaction(fn) {
      const conn = await ensureOpen()
      conn.exec('BEGIN')
      try {
        const result = await fn(makeExecutor(conn))
        conn.exec('COMMIT')
        return result
      } catch (err) {
        try {
          conn.exec('ROLLBACK')
        } catch {
          // Ignore rollback failure
        }
        throw err
      }
    },
    async close() {
      if (sqliteDb) {
        sqliteDb.close()
        sqliteDb = null
      }
    },
  }
}

function createPostgresAdapter(connectionString) {
  let pool = null

  async function ensurePool() {
    if (pool) return pool
    const { Pool } = await import('pg')
    const needsSsl =
      !/localhost|127\.0\.0\.1/i.test(connectionString) && !/sslmode=disable/i.test(connectionString)
    pool = new Pool({
      connectionString,
      ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    })
    return pool
  }

  function makeExecutor(queryable) {
    return {
      dialect: 'pg',
      async get(sql, params = []) {
        const res = await queryable.query(toPgSql(sql), params)
        return res.rows[0] || null
      },
      async all(sql, params = []) {
        const res = await queryable.query(toPgSql(sql), params)
        return res.rows
      },
      async run(sql, params = []) {
        const res = await queryable.query(toPgSql(sql), params)
        return { changes: res.rowCount || 0, lastInsertRowid: 0 }
      },
      async insert(sql, params = []) {
        const pgSql = /\breturning\b/i.test(sql) ? toPgSql(sql) : `${toPgSql(sql)} RETURNING id`
        const res = await queryable.query(pgSql, params)
        return Number(res.rows[0]?.id)
      },
    }
  }

  return {
    dialect: 'pg',
    async init() {
      const p = await ensurePool()
      for (const stmt of getSchemaStatements('pg')) {
        await p.query(stmt)
      }
    },
    async get(sql, params = []) {
      const p = await ensurePool()
      return makeExecutor(p).get(sql, params)
    },
    async all(sql, params = []) {
      const p = await ensurePool()
      return makeExecutor(p).all(sql, params)
    },
    async run(sql, params = []) {
      const p = await ensurePool()
      return makeExecutor(p).run(sql, params)
    },
    async insert(sql, params = []) {
      const p = await ensurePool()
      return makeExecutor(p).insert(sql, params)
    },
    async transaction(fn) {
      const p = await ensurePool()
      const client = await p.connect()
      try {
        await client.query('BEGIN')
        const result = await fn(makeExecutor(client))
        await client.query('COMMIT')
        return result
      } catch (err) {
        try {
          await client.query('ROLLBACK')
        } catch {
          // Ignore rollback failure
        }
        throw err
      } finally {
        client.release()
      }
    },
    async close() {
      if (pool) {
        await pool.end()
        pool = null
      }
    },
  }
}
