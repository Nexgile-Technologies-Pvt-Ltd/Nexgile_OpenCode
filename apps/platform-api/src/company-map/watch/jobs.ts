/**
 * CMP-8 (#2440): `company_map.watch_due`, once a minute: looks at each source whose tables were read since the last look, or whose entries changed (look.ts), and has one read again where a second
 * look has to decide. It asks no database itself. `company_map.count_keys` counts for one entry which keys find their partner in another source (count.ts), and for an object how many rows have the words by which numbers choose them (count-words.ts). With `cloud.company_map` off for an
 * organisation nothing is looked at, nothing is counted and nothing is stopped. With the sources it looks at the documents of Knowledge on which entries rest (../papers/changes, DRF-3).
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { SECOND_LOOK_MS } from '@nexgile/agent-ontology/watch'
import { unlessHalted } from '../../authz/halted.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { beginCheck } from '../../data-connections/check.ts'
import { connectionById, lockConnection } from '../../data-connections/store.ts'
import { orderFields, registerFieldJobs } from '../leads/jobs.ts'
import { lookAtPapersDue } from '../papers/changes/jobs.ts'
import type { SourceWay } from '../sources/ways.ts'
import type { WatchEnv } from './env.ts'
import { type Looked, lookAtSource, wayToLookAt } from './look.ts'
import { countEntry } from './count.ts'
import { countWords } from './count-words.ts'
import { countsDue, lockWatch, organisationsWithMaps, readLook, setNextLook, sourceOfConnection, sourcesDue, takeCount } from './store.ts'

export const WATCH_DUE_JOB = 'company_map.watch_due'
export const COUNT_JOB = 'company_map.count_keys'
const EVERY_SECONDS = 60
const IN_A_LOOK = 200
/** An order to count that nobody has finished by then is given once more. */
const COUNTED_WITHIN_MS = 60 * 60_000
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

/** Only of organisations that have a map and its switch on. */
const dueOf = <T>(env: Pick<WatchEnv, 'db' | 'isOn'>, read: (tx: Tx, orgIds: readonly string[]) => Promise<T[]>): Promise<T[]> => env.db.system('company_map.watch_due', async (tx) => {
  const on = (await organisationsWithMaps(tx)).filter(env.isOn)
  return on.length === 0 ? [] : read(tx, on)
}, { name: WATCH_DUE_JOB })

/** Gives the orders to count the keys of what is due, each to one program. */
export async function orderCounts(env: WatchEnv): Promise<number> {
  const at = new Date(env.now())
  let ordered = 0
  for (const { orgId, key } of await dueOf(env, (tx, orgIds) => countsDue(tx, orgIds, { at, most: IN_A_LOOK }))) {
    ordered += await env.db.withOrg(orgId, async (tx) => {
      if (!(await takeCount(tx, key, at, new Date(at.getTime() + COUNTED_WITHIN_MS)))) return 0
      await env.queue.enqueue({ kind: COUNT_JOB, orgId, payload: { kind: key.kind, id: key.id }, dedupeKey: `${COUNT_JOB}:${orgId}:${key.kind}/${key.id}:${at.getTime()}` }, tx)
      return 1
    }, { name: 'company_map.take_count' })
  }
  return ordered
}

export async function lookAtWhatIsDue(env: WatchEnv, signal?: AbortSignal): Promise<{ looked: number; stopped: number }> {
  const at = env.now()
  const due = await dueOf(env, (tx, orgIds) => sourcesDue(tx, orgIds, { at: new Date(at), mapSince: new Date(at - MAP_SETTLES_MS), most: IN_A_LOOK }))
  let [looked, stopped] = [0, 0]
  for (const { orgId, sourceId } of due) {
    if (signal?.aborted) break
    const found = await look(env, orgId, () => sourceId)
    if (found) looked += 1
    stopped += found?.stopped ?? 0
  }
  return { looked, stopped }
}

/** The sources first, and then the documents on which entries rest: both are read already, and nobody waits for the other. */
export async function lookAtAll(env: WatchEnv, signal?: AbortSignal): Promise<{ looked: number; stopped: number }> {
  const sources = await lookAtWhatIsDue(env, signal)
  const papers = await lookAtPapersDue(env, (read) => dueOf(env, read), signal)
  return { looked: sources.looked + papers.looked, stopped: sources.stopped + papers.stopped }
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
      const { looked, stopped } = await lookAtAll(envOf(), ctx.signal)
      const ordered = (await orderCounts(envOf())) + (await orderFields(envOf(), (read) => dueOf(envOf(), read)))
      if (looked + stopped + ordered > 0) ctx.log.info('Sources of the company map were looked at', { event: WATCH_DUE_JOB, looked, stopped, ordered })
    },
  })
  registry.register(COUNT_JOB, {
    samplePayload: { kind: 'thing', id: 'customer' },
    maxAttempts: 3,
    // each one asks two or more databases of the organisation, and nobody waits for it
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 8)) },
    handler: unlessHalted(async ({ kind, id }, ctx) => {
      const env = envOf()
      if (!ctx.orgId || (kind !== 'thing' && kind !== 'link' && kind !== 'match' && kind !== 'object') || typeof id !== 'string' || !env.isOn(ctx.orgId)) return
      const outcome = kind === 'object' ? await countWords(env, ctx.orgId, id, ctx.signal) : await countEntry(env, ctx.orgId, { kind, id }, ctx.signal)
      ctx.log.info(kind === 'object' ? 'The words of an object of the company map were counted' : 'The keys of an entry of the company map were counted', { event: COUNT_JOB, outcome })
    }),
  })
  registerFieldJobs(registry, envOf)
}
