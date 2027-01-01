/**
 * CMP-8 (#2440): `company_map.watch_due`, once a minute: looks at each source whose tables were read since the last look, or whose entries changed (look.ts), and has one read again where a second
 * look has to decide. It asks no database itself. With `cloud.company_map` off for an organisation nothing is looked at and nothing is stopped.
 */
import type { OrgTx } from '@nexgile/db'
import { SECOND_LOOK_MS } from '@nexgile/agent-ontology/watch'
import type { JobRegistry } from '../../jobs/registry.ts'
import { beginCheck } from '../../data-connections/check.ts'
import { connectionById, lockConnection } from '../../data-connections/store.ts'
import type { SourceWay } from '../sources/ways.ts'
import type { WatchEnv } from './env.ts'
import { type Looked, lookAtSource, wayToLookAt } from './look.ts'
import { lockWatch, readLook, setNextLook, sourceOfConnection, sourcesDue } from './store.ts'

export const WATCH_DUE_JOB = 'company_map.watch_due'
const EVERY_SECONDS = 60
const IN_A_LOOK = 200
/** Somebody who writes ten entries in a row does not need a look after each of them: a source that has not changed is no hurry. */
const MAP_SETTLES_MS = 5 * 60_000

/** Has the tables of a source read again before their turn. False: nobody can read them now, or somebody does already. */
export async function readAgain(env: Pick<WatchEnv, 'queue' | 'now'>, tx: OrgTx, way: SourceWay): Promise<boolean> {
  const at = new Date(env.now())
  if (way.kind === 'runtime') {
    // the Runtime is told with its next message (sources/from-runtime.ts)
    await tx.named('company_map.want_tables')`
      update studio_runtime_sources set wanted_at = coalesce(wanted_at, ${at}) where org_id = ${tx.orgId} and runtime_id = ${way.runtimeId} and area = ${way.area} and name = ${way.connection}`
    return true
  }
  await lockConnection(tx, way.connectionId!)
  const row = await connectionById(tx, way.connectionId!)
  if (!row || row.isPaused || (row.checkUntil !== null && row.checkUntil > at)) return false
  await beginCheck(env, tx, row.id)
  return true
}

export async function lookAtWhatIsDue(env: WatchEnv, signal?: AbortSignal): Promise<{ looked: number; stopped: number }> {
  const at = env.now()
  const due = (await env.db.system('company_map.watch_due', (tx) => sourcesDue(tx, { at: new Date(at), mapSince: new Date(at - MAP_SETTLES_MS), most: IN_A_LOOK }), { name: WATCH_DUE_JOB })).filter(({ orgId }) => env.isOn(orgId))
  let [looked, stopped] = [0, 0]
  for (const { orgId, sourceId } of due) {
    if (signal?.aborted) break
    const found = await look(env, orgId, () => sourceId)
    if (found) looked += 1
    stopped += found?.stopped ?? 0
  }
  return { looked, stopped }
}

/** One source that cannot be looked at is no reason to leave the others alone, or to check its database again. The next look by the clock tries it once more. */
async function look(env: WatchEnv, orgId: string, which: (tx: OrgTx) => string | null | Promise<string | null>): Promise<Looked | null> {
  let sourceId: string | null = null
  try {
    return await env.db.withOrg(orgId, async (tx) => {
      sourceId = await which(tx)
      if (sourceId === null) return null
      const found = await lookAtSource(env, tx, sourceId)
      await haveItRead(env, tx, sourceId)
      return found
    }, { name: 'company_map.watch' })
  } catch (error) {
    env.log.error('A source of the company map could not be looked at', { event: 'company_map.watch_failed', org_id: orgId, source_id: sourceId, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/** A database of Cowork was read, in its turn or because somebody waits for it: what that means for the map is said now, and not with the next look by the clock. */
export async function lookAfterRead(env: WatchEnv, orgId: string, connectionId: string): Promise<Looked | null> {
  return env.isOn(orgId) ? look(env, orgId, (tx) => sourceOfConnection(tx, connectionId)) : null
}

/** A second look needs a list that was read after the time was over. Nobody waits for it in a hurry: it is asked for once in half an hour, as long as the source does not answer. */
async function haveItRead(env: WatchEnv, tx: OrgTx, sourceId: string): Promise<void> {
  await lockWatch(tx)
  const look = await readLook(tx, sourceId)
  const at = env.now()
  if (!look || look.nextAt === null || look.nextAt.getTime() > at || look.readAt >= look.nextAt) return
  const way = await wayToLookAt(env, tx, sourceId, look)
  if (way) await readAgain(env, tx, way)
  await setNextLook(tx, sourceId, new Date(at + SECOND_LOOK_MS))
}

export function registerMapWatchJobs(registry: JobRegistry, envOf: () => WatchEnv): void {
  if (registry.has(WATCH_DUE_JOB)) return
  registry.register(WATCH_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { looked, stopped } = await lookAtWhatIsDue(envOf(), ctx.signal)
      if (looked + stopped > 0) ctx.log.info('Sources of the company map were looked at', { event: WATCH_DUE_JOB, looked, stopped })
    },
  })
}
