import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";

const { Pool } = pg;

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
}

function ensureColumn(db, table, name, definition) {
  if (!columnNames(db, table).includes(name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

const SQLITE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS owned (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_type TEXT NOT NULL,
    item_no TEXT NOT NULL,
    name TEXT NOT NULL,
    theme TEXT,
    year INTEGER,
    piece_count INTEGER,
    condition TEXT NOT NULL,
    has_box INTEGER,
    has_instructions INTEGER,
    price_paid REAL,
    purchase_date TEXT,
    image_url TEXT,
    notes TEXT,
    retail_price_cad REAL,
    is_retired INTEGER,
    retired_year TEXT,
    lego_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(item_type, item_no)
  );

  CREATE TABLE IF NOT EXISTS wishlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_type TEXT NOT NULL,
    item_no TEXT NOT NULL,
    name TEXT NOT NULL,
    theme TEXT,
    year INTEGER,
    piece_count INTEGER,
    priority TEXT NOT NULL DEFAULT 'medium',
    target_price REAL,
    price_new REAL,
    price_used_complete REAL,
    price_used_incomplete REAL,
    price_new_source TEXT,
    price_used_complete_source TEXT,
    price_used_incomplete_source TEXT,
    price_new_checked_at TEXT,
    price_used_complete_checked_at TEXT,
    price_used_incomplete_checked_at TEXT,
    last_price_check_at TEXT,
    last_price_check_status TEXT,
    last_price_check_message TEXT,
    image_url TEXT,
    notes TEXT,
    retail_price_cad REAL,
    is_retired INTEGER,
    retired_year TEXT,
    lego_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(item_type, item_no)
  );

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

const POSTGRES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS owned (
    id SERIAL PRIMARY KEY,
    item_type TEXT NOT NULL,
    item_no TEXT NOT NULL,
    name TEXT NOT NULL,
    theme TEXT,
    year INTEGER,
    piece_count INTEGER,
    condition TEXT NOT NULL,
    has_box INTEGER,
    has_instructions INTEGER,
    price_paid DOUBLE PRECISION,
    purchase_date TEXT,
    image_url TEXT,
    notes TEXT,
    retail_price_cad DOUBLE PRECISION,
    is_retired INTEGER,
    retired_year TEXT,
    lego_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(item_type, item_no)
  );

  CREATE TABLE IF NOT EXISTS wishlist (
    id SERIAL PRIMARY KEY,
    item_type TEXT NOT NULL,
    item_no TEXT NOT NULL,
    name TEXT NOT NULL,
    theme TEXT,
    year INTEGER,
    piece_count INTEGER,
    priority TEXT NOT NULL DEFAULT 'medium',
    target_price DOUBLE PRECISION,
    price_new DOUBLE PRECISION,
    price_used_complete DOUBLE PRECISION,
    price_used_incomplete DOUBLE PRECISION,
    price_new_source TEXT,
    price_used_complete_source TEXT,
    price_used_incomplete_source TEXT,
    price_new_checked_at TEXT,
    price_used_complete_checked_at TEXT,
    price_used_incomplete_checked_at TEXT,
    last_price_check_at TEXT,
    last_price_check_status TEXT,
    last_price_check_message TEXT,
    image_url TEXT,
    notes TEXT,
    retail_price_cad DOUBLE PRECISION,
    is_retired INTEGER,
    retired_year TEXT,
    lego_url TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(item_type, item_no)
  );

  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

function toPostgresPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

export function postgresSslConfig(databaseUrl) {
  if (!databaseUrl) return false;
  if (process.env.DATABASE_SSL === "false" || process.env.PGSSLMODE === "disable") return false;
  try {
    const parsed = new URL(databaseUrl);
    if (["localhost", "127.0.0.1", "::1"].includes(parsed.hostname)) return false;
    if (parsed.searchParams.get("sslmode") === "disable") return false;
  } catch {
    // Fall through and enable SSL for hosted Postgres URLs.
  }
  return { rejectUnauthorized: false };
}

export function createSqliteAdapter(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SQLITE_SCHEMA);
  for (const table of ["owned", "wishlist"]) {
    ensureColumn(db, table, "retail_price_cad", "REAL");
    ensureColumn(db, table, "is_retired", "INTEGER");
    ensureColumn(db, table, "retired_year", "TEXT");
    ensureColumn(db, table, "lego_url", "TEXT");
  }

  return {
    dialect: "sqlite",
    async all(sql, params = []) {
      return db.prepare(sql).all(...params);
    },
    async get(sql, params = []) {
      return db.prepare(sql).get(...params) || null;
    },
    async run(sql, params = []) {
      const result = db.prepare(sql).run(...params);
      return {
        changes: Number(result.changes || 0),
        lastInsertRowid: result.lastInsertRowid == null ? null : Number(result.lastInsertRowid),
      };
    },
    async exec(sql) {
      db.exec(sql);
    },
    async close() {
      db.close();
    },
  };
}

export async function createPostgresAdapter(databaseUrl) {
  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: postgresSslConfig(databaseUrl),
  });
  await pool.query(POSTGRES_SCHEMA);

  return {
    dialect: "postgres",
    async all(sql, params = []) {
      const result = await pool.query(toPostgresPlaceholders(sql), params);
      return result.rows;
    },
    async get(sql, params = []) {
      const result = await pool.query(toPostgresPlaceholders(sql), params);
      return result.rows[0] || null;
    },
    async run(sql, params = []) {
      const result = await pool.query(toPostgresPlaceholders(sql), params);
      return {
        changes: Number(result.rowCount || 0),
        lastInsertRowid: result.rows[0]?.id == null ? null : Number(result.rows[0].id),
      };
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

export async function openDatabase({ databaseUrl = process.env.DATABASE_URL, dbPath } = {}) {
  if (databaseUrl) {
    return createPostgresAdapter(databaseUrl);
  }
  if (!dbPath) {
    throw new Error("SQLite fallback requires dbPath when DATABASE_URL is not set.");
  }
  return createSqliteAdapter(dbPath);
}
