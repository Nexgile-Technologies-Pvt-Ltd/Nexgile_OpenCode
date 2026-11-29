/**
 * `node:sqlite`, loaded when a cookie database is first opened and never when this folder is
 * imported (DSK-11, #405).
 *
 * The RPC handlers import this folder (handlers → browser-cookies → browser-cookie-import), so every
 * file that only registers handlers would fail to load on a runtime without the module: Bun before
 * 1.4 (CI pins 1.3.10) has no `node:sqlite`. The app's Electron (Node 22) and Node 22.13 or later
 * have it. `process.getBuiltinModule` loads it synchronously in all of them, in ES modules and in
 * the CommonJS main-process bundle alike, and answers `undefined` where it does not exist.
 */

import type { DatabaseSync } from 'node:sqlite'

export type SqliteModule = typeof import('node:sqlite')

export class SqliteUnavailableError extends Error {
  constructor() {
    super('This runtime has no node:sqlite, which reading cookie databases needs (Electron, Node 22.13 or later, Bun 1.4 or later)')
    this.name = 'SqliteUnavailableError'
  }
}

function loadNodeSqlite(): SqliteModule {
  const sqlite = process.getBuiltinModule('node:sqlite') as SqliteModule | undefined
  if (!sqlite?.DatabaseSync) throw new SqliteUnavailableError()
  return sqlite
}

let loader: () => SqliteModule = loadNodeSqlite
let loaded: SqliteModule | undefined

/** The `node:sqlite` module, loaded on the first call; throws `SqliteUnavailableError` where it does not exist. */
export function loadSqlite(): SqliteModule {
  loaded ??= loader()
  return loaded
}

/** Opens (or creates) the SQLite database at `path`. */
export function openSqliteDatabase(path: string): DatabaseSync {
  return new (loadSqlite().DatabaseSync)(path)
}

/** Whether this runtime can open SQLite databases (tests skip with a reason where it cannot). */
export function sqliteAvailable(): boolean {
  try {
    loadSqlite()
    return true
  } catch {
    return false
  }
}

/** Tests only: replace the loader (to count or refuse loads); `undefined` puts the real one back. */
export function setSqliteLoaderForTests(next: (() => SqliteModule) | undefined): void {
  loader = next ?? loadNodeSqlite
  loaded = undefined
}
