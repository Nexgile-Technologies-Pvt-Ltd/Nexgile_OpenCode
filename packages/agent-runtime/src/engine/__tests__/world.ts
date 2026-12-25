/** A database with the tables of the Runtime and of the engine, and workers as processes of their own. */
import { SQL } from 'bun'
import { join } from 'node:path'
import { createTestStore } from '../../store/testing/index.ts'
import { migrateEngine, PostgresEngine, type EngineSettings } from '../index.ts'
import { createTrialTable } from './trial.ts'
import type { WorkerSettings } from './worker.ts'

/** Quick beats, so that a test does not wait long for a worker that is gone. */
export const QUICK = { beatEveryMs: 50, deadAfterMs: 300, lookEveryMs: 50 } satisfies Partial<EngineSettings>

export interface World {
  url: string
  folder: string
  sql: SQL
  engine(settings?: Partial<EngineSettings>): PostgresEngine
  worker(settings: Pick<WorkerSettings, 'workerId'> & Partial<WorkerSettings>): Worker
  /** Runs by what the library says about them. */
  counts(): Promise<Record<string, number>>
  /** Deletes every run and every worker. */
  empty(): Promise<void>
  drop(): Promise<void>
}

export interface Worker {
  process: Bun.Subprocess<'ignore', 'pipe', 'inherit'>
  /** Resolves when the engine of the worker is open. */
  open: Promise<void>
  /** What it wrote so far, line by line. */
  lines: string[]
  /** The machine loses its power. */
  kill(): Promise<void>
  /** It is asked to end. */
  end(): Promise<void>
}

export async function createWorld(): Promise<World> {
  const { store, ownerUrl, folder, drop } = await createTestStore()
  await migrateEngine({ databaseUrl: ownerUrl })
  const sql = new SQL(ownerUrl, { max: 3 })
  await createTrialTable(sql)
  const workers = new Set<Worker>()
  return {
    url: ownerUrl,
    folder,
    sql,
    engine: (settings) => new PostgresEngine({ databaseUrl: ownerUrl, objects: store.objects, ...QUICK, ...settings }),
    worker(settings) {
      const complete: WorkerSettings = { url: ownerUrl, folder, version: '1', start: null, answer: true, answerAfterMs: [0, 0], putAsideAfterMs: 60_000, deadAfterMs: QUICK.deadAfterMs, memory: false, ...settings }
      const process = Bun.spawn([globalThis.process.execPath, join(import.meta.dir, 'worker.ts'), JSON.stringify(complete)], { stdin: 'ignore', stdout: 'pipe', stderr: 'inherit' })
      const lines: string[] = []
      let opened = () => {}
      const reading = (async () => {
        const decoder = new TextDecoder()
        let rest = ''
        for await (const chunk of process.stdout) {
          const parts = (rest + decoder.decode(chunk, { stream: true })).split('\n')
          rest = parts.pop()!
          lines.push(...parts)
          if (parts.includes('open')) opened()
        }
      })()
      const worker: Worker = {
        process,
        lines,
        open: new Promise((resolve, reject) => {
          opened = resolve
          void process.exited.then((code) => reject(new Error(`The worker ended with ${code} before it was open:\n${lines.join('\n')}`)))
        }),
        async kill() {
          process.kill('SIGKILL')
          await process.exited
          await reading
          workers.delete(worker)
        },
        async end() {
          process.kill('SIGTERM')
          await process.exited
          await reading
          workers.delete(worker)
        },
      }
      worker.open.catch(() => {})
      workers.add(worker)
      return worker
    },
    async counts() {
      const rows = (await sql`select status, count(*)::int as runs from agent_engine_dbos.workflow_status group by status`) as Array<{ status: string; runs: number }>
      return Object.fromEntries(rows.map((r) => [r.status, r.runs]))
    },
    async empty() {
      const tables = (await sql`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname like 'agent_engine%' and tablename not like '%migrations%'`) as Array<{ name: string }>
      await sql.unsafe(`truncate ${tables.map((t) => t.name).join(', ')} cascade`)
    },
    async drop() {
      await Promise.all([...workers].map((w) => w.kill()))
      await sql.close()
      await drop()
    },
  }
}

/** Waits until `ready` says so, and fails with what it said last. */
export async function until<T>(ready: () => Promise<T | false | null | undefined> | T | false | null | undefined, options: { withinMs?: number; what?: () => unknown } = {}): Promise<T> {
  const end = performance.now() + (options.withinMs ?? 10_000)
  for (;;) {
    const value = await ready()
    if (value) return value
    if (performance.now() > end) throw new Error(`It did not come in time. ${JSON.stringify((await options.what?.()) ?? '')}`)
    await Bun.sleep(10)
  }
}
