/** What the steps do: each execution of a step writes a row when it begins and marks it when it ends. */
import { randomUUID } from 'node:crypto'
import pg from 'pg'

export const PG = process.env.TRIAL_PG ?? 'postgres://postgres@127.0.0.1:5433'
export const effectsPool = new pg.Pool({ connectionString: `${PG}/trial_effects`, max: 20 })
effectsPool.on('error', () => {})
const WORKER = process.env.WORKER_ID ?? 'w1'

export async function prepareEffects(): Promise<void> {
  const admin = new pg.Client({ connectionString: `${PG}/postgres` })
  await admin.connect()
  if ((await admin.query(`select 1 from pg_database where datname='trial_effects'`)).rowCount === 0) await admin.query('create database trial_effects')
  await admin.end()
  await effectsPool.query(`create table if not exists effects (
    exec uuid primary key, run_id text not null, step text not null, worker text not null,
    started_at timestamptz not null default clock_timestamp(), finished_at timestamptz);
    create index if not exists effects_run on effects (run_id, step)`)
}

export interface StepCall { runId: string; key: string; input: any; signal?: AbortSignal }

export const stepFunctions: Record<string, (call: StepCall) => Promise<any>> = {
  async record({ runId, key, input }) {
    const exec = randomUUID()
    // The log of the trial has to survive the test that takes the database away: it tries until it is written.
    await persist('insert into effects (exec, run_id, step, worker) values ($1,$2,$3,$4) on conflict do nothing', [exec, runId, key, WORKER])
    await new Promise((r) => setTimeout(r, (input as any).ms))
    await persist('update effects set finished_at = clock_timestamp() where exec=$1', [exec])
    return { key, exec }
  },
  async nothing() { return null },
  async returns({ input }) {
    switch ((input as any).what) {
      case '1MB': return 'x'.repeat(1024 * 1024)
      case '3MB': return 'x'.repeat(3 * 1024 * 1024)
      case '20MB': return 'x'.repeat(20 * 1024 * 1024)
      case 'undefined': return undefined
      case 'date': return new Date(0)
      case 'nan': return Number.NaN
      case 'map': return new Map([['a', 1]])
      case 'bigint': return 10n
      case 'function': return () => 1
      case 'object-with-function': return { a: 1, f: () => 1 }
      case 'cycle': { const a: any = {}; a.a = a; return a }
      case 'throws-text': throw 'a text and not an error'
      default: return null
    }
  },
}

async function persist(sql: string, values: unknown[]): Promise<void> {
  for (;;) {
    try { await effectsPool.query(sql, values); return } catch { await new Promise((r) => setTimeout(r, 200)) }
  }
}

export interface Verdict {
  runs: number; notFinished: number; steps: number; executions: number
  /** Stopped in the middle of the work: the step ran again. Allowed. */
  stoppedWhileRunning: number
  /** The work was done, but the process died before the engine had stored the result. Allowed ("at least once"). */
  resultLost: number
  /** A step ran again although the engine had its result. Not allowed. */
  finishedStepRanAgain: number
  /** Two executions of one step at the same time. */
  atTheSameTime: number
  /** A run whose result misses a step or has one twice. */
  wrongResult: number
}

/** `results`: the result of each run, with the execution of every step that the engine believed. */
export async function judge(results: Map<string, { steps: { key: string; exec: string }[] } | null>, expected: string[]): Promise<Verdict> {
  const v: Verdict = { runs: results.size, notFinished: 0, steps: 0, executions: 0, stoppedWhileRunning: 0, resultLost: 0, finishedStepRanAgain: 0, atTheSameTime: 0, wrongResult: 0 }
  const rows = (await effectsPool.query('select exec, run_id, step, started_at, finished_at from effects where run_id = any($1)', [[...results.keys()]])).rows
  const byStep = new Map<string, any[]>()
  for (const r of rows) { const k = `${r.run_id}|${r.step}`; (byStep.get(k) ?? byStep.set(k, []).get(k)!).push(r) }
  v.executions = rows.length
  for (const [runId, result] of results) {
    if (!result) { v.notFinished++; continue }
    const keys = result.steps.map((s) => s.key).sort()
    if (JSON.stringify(keys) !== JSON.stringify([...expected].sort())) v.wrongResult++
    for (const { key, exec } of result.steps) {
      v.steps++
      const all = byStep.get(`${runId}|${key}`) ?? []
      const believed = all.find((r) => r.exec === exec)
      if (!believed) { v.wrongResult++; continue }
      for (const r of all) {
        if (r === believed) continue
        if (r.started_at > believed.finished_at) v.finishedStepRanAgain++
        else if (r.finished_at === null && r.started_at < believed.started_at) v.stoppedWhileRunning++
        else if (r.finished_at !== null && r.finished_at <= believed.started_at) v.resultLost++
        else v.atTheSameTime++
      }
    }
  }
  return v
}
