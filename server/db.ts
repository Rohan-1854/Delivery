import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, sealed_key TEXT NOT NULL, kind TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shipments (
  tenant TEXT NOT NULL, awb TEXT NOT NULL, ndr_id TEXT NOT NULL, brand TEXT NOT NULL, reason TEXT NOT NULL,
  data TEXT NOT NULL, phone_hash TEXT NOT NULL, fresh INTEGER NOT NULL DEFAULT 0, seen_at INTEGER NOT NULL,
  contact_state TEXT NOT NULL DEFAULT 'waiting',
  PRIMARY KEY (tenant, awb), UNIQUE (tenant, ndr_id));
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, tenant TEXT NOT NULL, awb TEXT NOT NULL, ndr_id TEXT NOT NULL,
  brand TEXT NOT NULL, reason TEXT NOT NULL, source TEXT NOT NULL, lang TEXT NOT NULL,
  state TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'agent', memory TEXT NOT NULL DEFAULT '{}',
  outcome TEXT, needs_ops TEXT, created_at INTEGER NOT NULL, first_reply_at INTEGER, last_in_at INTEGER,
  last_out_at INTEGER, reminded_at INTEGER, resolved_at INTEGER, updated_at INTEGER NOT NULL,
  UNIQUE (tenant, ndr_id));
CREATE INDEX IF NOT EXISTS conv_updated ON conversations (updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, conv_id TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS msg_conv ON messages (conv_id, id);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant TEXT NOT NULL, awb TEXT NOT NULL, ndr_id TEXT NOT NULL, conv_id TEXT NOT NULL,
  action TEXT NOT NULL, body TEXT NOT NULL, idem_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, notify INTEGER NOT NULL DEFAULT 0,
  response TEXT, error TEXT, actor TEXT NOT NULL, created_at INTEGER NOT NULL, done_at INTEGER,
  UNIQUE (tenant, idem_key));
-- The database itself refuses a second live write of the same kind, and refuses RTO and re-attempt together.
CREATE UNIQUE INDEX IF NOT EXISTS outbox_one_per_action ON outbox (tenant, ndr_id, action) WHERE status NOT IN ('rejected', 'cancelled');
CREATE UNIQUE INDEX IF NOT EXISTS outbox_one_final ON outbox (tenant, ndr_id)
  WHERE action IN ('reattempt', 'rto') AND status NOT IN ('rejected', 'cancelled');
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant TEXT NOT NULL, awb TEXT NOT NULL, type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ev_awb ON events (tenant, awb, id);
CREATE TABLE IF NOT EXISTS optouts (tenant TEXT NOT NULL, scope TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (tenant, scope));
CREATE TABLE IF NOT EXISTS pincodes (pincode TEXT PRIMARY KEY, serviceable INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS brands (brand TEXT PRIMARY KEY, config TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS llm_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, conv_id TEXT, masked_input TEXT NOT NULL, output TEXT, ok INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, inr REAL NOT NULL DEFAULT 0,
  ms INTEGER NOT NULL, at INTEGER NOT NULL);
`;

export class Db {
  readonly raw: DatabaseSync;
  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec(SCHEMA);
  }
  get<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...args) as T | undefined;
  }
  all<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...args) as T[];
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.raw.prepare(sql).run(...args);
  }
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }
  close() { this.raw.close(); }
}
