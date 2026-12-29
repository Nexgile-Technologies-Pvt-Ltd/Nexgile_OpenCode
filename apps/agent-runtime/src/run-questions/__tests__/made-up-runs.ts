/** Runs with a reason that the test knows: written as they stand at last, many at once. */
import type { SQL } from 'bun'

/** Now, for the tests: a Monday, 16:00 in the area. */
export const NOW = new Date('2026-12-28T15:00:00Z')
const DAY_MS = 86_400_000

export interface MadeUse {
  kind?: 'read' | 'action' | 'model'
  ms: number
  times?: number
  /** Of a call of a model. */
  usd?: number
  /** Of its calls in a run that fails. */
  errors?: number
}
export interface MadeRuns {
  /** From so many days ago until so many days ago. `[3, 0]`: since Friday at 16:00. */
  days: [from: number, to: number]
  perDay: number
  workflow?: string
  version?: string
  start?: 'person' | 'api' | 'schedule' | 'event' | 'workflow'
  startedBy?: string
  uses?: Record<string, MadeUse>
  /** What it does beside its calls. */
  ownMs?: number
  /** Every so manieth run fails, with this error. */
  fails?: { each: number; error: string }
  keys?: string
}
export const USUAL: Record<string, MadeUse> = { 'list-invoices': { ms: 800 }, 'claude/large': { kind: 'model', ms: 3_000, times: 2, usd: 0.01 }, 'book-refund': { kind: 'action', ms: 500 } }

let made = 0
export async function makeRuns(owner: SQL, area: string, all: readonly MadeRuns[]): Promise<void> {
  const rows = all.flatMap(({ days: [from, to], perDay, workflow = 'refund', version = '1.7.2', start = 'event', startedBy = 'trigger-1', uses = USUAL, ownMs = 200, fails, keys = 'INV' }) =>
    Array.from({ length: Math.round((from - to) * perDay) }, (_, n) => {
      const isBad = fails !== undefined && n % fails.each === 0
      // each is a little faster or slower than the next one, and all together are as long as they are said to be
      const spread = 1 + ((n % 5) - 2) / 20
      const list = Object.entries(uses).map(([name, { kind = 'read', ms, times = 1, usd = 0, errors = 0 }]) => ({ kind, name, times, errors: isBad ? errors : 0, ms: Math.round(ms * times * spread), usd: usd * times }))
      return {
        id: `run-${++made}`, key: `${keys}-${made}`, at: new Date(NOW.getTime() - from * DAY_MS + ((n + 0.5) / perDay) * DAY_MS).toISOString(), workflow, release: `${area}-refunds-${version}`, state: isBad ? 'failed' : 'done', error: isBad ? fails.error : null,
        start, startedBy, ms: ownMs + list.reduce((sum, use) => sum + use.ms, 0), usd: list.reduce((sum, use) => sum + use.usd, 0), names: list.map(({ kind, name }) => `${kind === 'model' ? 'model' : 'tool'}:${name}`), uses: list,
      }
    }),
  )
  if (rows.length === 0) return
  await owner.begin(async (sql) => {
    // the rows are written as they stand at last, and triggers ask for the way to there
    await sql`set local session_replication_role = replica`
    const text = JSON.stringify(rows)
    const made = sql`jsonb_to_recordset(${text}::text::jsonb) r (id text, key text, at timestamptz, workflow text, release text, state text, error text, start text, "startedBy" text, ms bigint, usd numeric, names jsonb, uses jsonb)`
    await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select ${area}, id, 'refunds', workflow, key, id, at, at from ${made}`
    await sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, cost_usd, error, created_at, started_at, ended_at)
      select ${area}, id, id, release, 'refunds', workflow, state, start, "startedBy", '{}', usd, case when error is not null then jsonb_build_object('code', error, 'message', 'It did not work', 'step', 'read') end, at, at, at + ms * interval '1 millisecond' from ${made}`
    await sql`insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, error, cost_usd, worked_ms, uses)
      select ${area}, id, id, at, 'refunds', workflow, release, state, start, "startedBy", error, usd, ms, array(select jsonb_array_elements_text(names)) from ${made}`
    await sql`insert into run_uses (area_id, run_id, kind, name, times, errors, took_ms, cost_usd)
      select ${area}, id, u.kind, u.name, u.times, u.errors, u.ms, u.usd from ${made} cross join jsonb_to_recordset(uses) u (kind text, name text, times int, errors int, ms bigint, usd numeric)`
  })
}
