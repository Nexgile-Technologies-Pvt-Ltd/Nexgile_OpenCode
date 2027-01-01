/**
 * PRV-4 (#2479): what the worker looks at once a minute for whoever runs the platform: how the last check found each database that somebody connected, and whether answers by the clock and drafts
 * of the company map come in time (docs/runbooks/company-map.md). Only for organisations in which it is on. Nothing is asked of a source for it.
 */
import type { DataSystem } from '@nexgile/platform-client'
import type { AppDeps } from '../http/deps.ts'
import { uuidList } from '../studio/lists.ts'
import { type DataEnv, isThere, switchesOf } from './env.ts'
import { createDataMetrics } from './metrics.ts'
import { isOnTheWay } from './reasons.ts'
import type { ConnectionRow } from './store.ts'
import { isSlowNow } from './turns.ts'
import { stateOf } from './views.ts'

export const HEALTH_EVERY_MS = 60_000

export interface DataHealth {
  sources: Array<{ system: DataSystem; state: SourceState; count: number }>
  /** Those that get fewer questions at once from us, because they answer slower than usual (ACR-9). */
  slow: Array<{ system: DataSystem; count: number }>
  clockLateSeconds: number
  drafts: { waiting: number; asking: number }
  draftLateSeconds: number
}
type SourceState = Exclude<ReturnType<typeof stateOf>, 'failing'> | 'away' | 'refused'

/** One that does not answer is for whoever looks after the network, and one that refuses us for whoever looks after the account. */
function stateForOperator(row: Parameters<typeof stateOf>[0]): SourceState {
  const state = stateOf(row)
  if (state !== 'failing') return state
  return row.proof?.steps.some(({ name, state: step, code }) => step === 'no' && (name === 'reached' || name === 'certificate' || (name === 'sign_in' && isOnTheWay(code)))) ? 'away' : 'refused'
}

type Looked = Pick<ConnectionRow, 'system' | 'isPaused' | 'provenAt' | 'proof' | 'confirmed' | 'seen'> & { orgId: string; slowSince: Date | null; lookedAt: Date | null; clock: Date }

type HealthEnv = Pick<DataEnv, 'db' | 'now' | 'log' | 'metrics' | 'isOn' | 'mapIsOn'>
/** Not `dataEnv`: this begins while the program starts, and that one needs parts that come later. */
const healthEnv = (deps: AppDeps): HealthEnv => ({ db: deps.db, now: deps.now, log: deps.logger, metrics: createDataMetrics(deps.metrics.registry), ...switchesOf(deps) })

export async function lookAtHealth({ db, now, isOn, mapIsOn }: Pick<DataEnv, 'db' | 'now' | 'isOn' | 'mapIsOn'>): Promise<DataHealth> {
  const at = new Date(now())
  return db.system('data.due', async (tx) => {
    const rows = (await tx.named('data.health_sources')<Looked>`
      select c.org_id as "orgId", c.system, c.is_paused as "isPaused", c.proven_at as "provenAt", c.proof, c.seen, case when c.reading_confirmed_at is null then null else jsonb_build_object('at', c.reading_confirmed_at, 'by', null) end as confirmed,
        l.slow_since as "slowSince", l.looked_at as "lookedAt", clock_timestamp() as clock
      from data_connections c join organizations o on o.id = c.org_id left join data_source_load l on l.org_id = c.org_id and l.connection_id = c.id where o.deleted_at is null and o.suspended_at is null`).filter((row) => isOn(row.orgId) && isThere({ mapIsOn }, row.orgId, row))
    const counted = Map.groupBy(rows.map((row) => `${row.system} ${stateForOperator(row)}`), (key) => key)
    const slow = Map.groupBy(rows.filter(({ orgId, slowSince, lookedAt, clock }) => mapIsOn(orgId) && isSlowNow({ slowSince: slowSince && slowSince.getTime(), lookedAt: lookedAt && lookedAt.getTime(), now: clock.getTime() })), ({ system }) => system)
    const on = [...new Set(rows.map(({ orgId }) => orgId))]
    const withMap = on.filter(mapIsOn)
    const [clock] = await tx.named('data.health_clock')<{ late: number | null }>`
      select extract(epoch from ${at}::timestamptz - min(due))::float8 as late from (
        select min(r.next_try_at) as due from data_schedule_runs r where r.state = 'waiting' and r.next_try_at <= ${at} and (r.held_until is null or r.held_until < ${at}) and r.org_id = any(${uuidList(tx, on)})
        union all select min(s.next_at) from data_schedules s where s.paused is null and s.next_at <= ${at} and s.org_id = any(${uuidList(tx, on)})
      ) waits`
    const [drafts] = await tx.named('data.health_drafts')<{ waiting: number; asking: number; late: number | null }>`
      select count(*) filter (where state = 'waiting')::int as waiting, count(*) filter (where state = 'asking')::int as asking,
        extract(epoch from ${at}::timestamptz - min(greatest(next_try_at, held_until)) filter (where state = 'waiting' and next_try_at <= ${at} and (held_until is null or held_until < ${at})))::float8 as late
      from company_draft_runs where state in ('waiting', 'asking') and org_id = any(${uuidList(tx, withMap)})`
    return {
      sources: [...counted].map(([key, all]) => { const [system, state] = key.split(' ') as [DataSystem, SourceState]; return { system, state, count: all.length } }),
      slow: [...slow].map(([system, all]) => ({ system, count: all.length })),
      clockLateSeconds: Math.max(0, clock?.late ?? 0), drafts: { waiting: drafts!.waiting, asking: drafts!.asking }, draftLateSeconds: Math.max(0, drafts!.late ?? 0),
    }
  }, { name: 'data.health' })
}

/** At the start and then every minute, in a worker. A look that fails keeps the last values. */
export function startDataHealth(deps: AppDeps, everyMs = HEALTH_EVERY_MS): { sample: () => Promise<void> } {
  const env = healthEnv(deps)
  const { metrics } = env
  /** Each series that was there, so that one that is gone stands at 0. */
  const seen = new Map<string, { system: string; state: string }>()
  const slowSeen = new Set<string>()
  let running: Promise<void> | null = null
  const sample = (): Promise<void> => (running ??= lookAtHealth(env).then(({ sources, slow, clockLateSeconds, drafts, draftLateSeconds }) => {
    for (const labels of seen.values()) metrics.sources.set(0, labels)
    for (const { system, state, count } of sources) { seen.set(`${system} ${state}`, { system, state }); metrics.sources.set(count, { system, state }) }
    for (const system of slowSeen) metrics.slowSources.set(0, { system })
    for (const { system, count } of slow) { slowSeen.add(system); metrics.slowSources.set(count, { system }) }
    metrics.clockLate.set(clockLateSeconds)
    for (const state of ['waiting', 'asking'] as const) metrics.drafts.set(drafts[state], { state })
    metrics.draftLate.set(draftLateSeconds)
  }).catch((err: unknown) => env.log.warn('The numbers about databases and the company map could not be read', { event: 'data.health_failed', err })).finally(() => { running = null }))
  const timer = setInterval(() => void sample(), everyMs)
  timer.unref()
  void sample()
  deps.lifecycle.onShutdown('data.health', async () => clearInterval(timer))
  return { sample }
}
