import { SQL } from 'bun'
import { postgresTable, type TableName } from './postgres-table.ts'
import type { Queue } from './queue.ts'
import type { Router } from './router.ts'
import { setting } from './settings.ts'
import type { Kept, Table } from './table.ts'
import { valkeyQueue } from './valkey-queue.ts'

export interface Connected {
  queue: Queue
  table<T extends Kept>(name: TableName): Table<T>
}

/** The database and the queue of a running service. */
export function connected(): Connected {
  const sql = new SQL(setting('DATABASE_URL'))
  return { queue: valkeyQueue(setting('QUEUE_URL')), table: name => postgresTable(sql, name) }
}

export function serve(name: string, router: Router): void {
  const port = Number(setting('PORT'))
  router.on('GET', '/healthz', () => ({ service: name, ok: true }))
  Bun.serve({ port, fetch: request => router.handle(request) })
  console.log(`${name} listens on ${port}`)
}
