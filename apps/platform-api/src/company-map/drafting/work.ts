/**
 * DRF-1 (#2446): who does the work on a draft of the company map, and what becomes of it when something fails (docs/cloud/company-map-drafts.md).
 *
 * - `company_map.draft` does one run, as far as it comes now. One worker has it at a time: it says every ten seconds that it is still there, and another one takes the run when it was silent for
 *   a minute. Everything that was found or said is kept, so the next worker goes on where the last one stopped.
 * - `company_map.draft_due`, once a minute, hands on what was left behind, what waited for a source, and what nobody answered for two weeks. It takes runs away whose time is over.
 *
 * A source that is away makes the run wait, longer each time, for about eight hours. One that has answered as much as it may for one day makes it wait until the next one.
 */
import { randomUUID } from 'node:crypto'
import { type OrgTx, throughOutage } from '@nexgile/db'
import type { CompanyMapDraftWhy } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { isAway } from '../across/source.ts'
import { agentFor } from './agent.ts'
import { DRAFT_JOB, type DraftEnv, enqueueDraft } from './env.ts'
import { readyModel } from './model.ts'
import { DraftNumbers } from './numbers/numbers.ts'
import { SaidNumbers } from './numbers/said.ts'
import { DraftPapers } from './papers.ts'
import { ANSWER_MS, DraftWork, HELD_MS, Lost, NoDraft } from './run.ts'
import * as store from './store.ts'

export const DRAFT_DUE_JOB = 'company_map.draft_due'
/** A run that ended its program so often without getting further is not tried again. */
const MOST_TRIES = 5
/** Mistakes of ours in one run. */
const MOST_BROKEN = 4
const BROKEN_AGAIN_MS = 30_000
/** When a source is asked again that was away, in minutes, and after that every hour. */
const PAUSES_MIN = [1, 2, 5, 10, 20, 30, 60] as const
const MOST_PAUSES = 14
/** One that has given all that it gives in one day is asked again when the next one begins, at midnight UTC, and every hour until then: somebody may raise its limit. */
const DAY_PAUSE_MS = 3_600_000
const DAY_MS = 86_400_000
export const afterDayPause = (now: number): Date => new Date(Math.min(now + DAY_PAUSE_MS, (Math.floor(now / DAY_MS) + 1) * DAY_MS))
const MOST_DAY_PAUSES = 30
export const RUNS_KEPT_MS = 90 * 86_400_000
const OUTAGE_MS = 60_000
const IN_A_LOOK = 200

type Taken = { run: store.DraftRun; userId: string; holder: string }
async function take(env: DraftEnv, orgId: string, runId: string): Promise<Taken | CompanyMapDraftWhy | null> {
  return env.db.withOrg(orgId, async (tx) => {
    const run = await store.runById(tx, runId, { lock: true })
    const at = new Date(env.now())
    if (!run || run.state !== 'waiting' || run.nextTryAt! > at || (run.heldUntil !== null && run.heldUntil > at)) return null
    const over = async (why: CompanyMapDraftWhy) => { await store.ends(tx, runId, { state: 'failed', why }, at); return why }
    if (run.tries >= MOST_TRIES && run.heldBy !== null) return over('lost')
    // the account was deleted, or a source is not connected any more
    if (run.person.id === null || run.sources.length < run.about.sources.length) return over('no_right')
    const holder = `draft:${randomUUID()}`
    await store.holdRun(tx, runId, holder, new Date(at.getTime() + (env.heldMs ?? HELD_MS)), at)
    return { run, userId: run.person.id, holder }
  }, { name: 'company_map.draft_take' })
}

/** As far as it comes now. `waiting`: it goes on later, or another worker has it. */
export async function workOnDraft(env: DraftEnv, orgId: string, runId: string, signal: AbortSignal): Promise<'nothing' | store.DraftState> {
  const taken = await take(env, orgId, runId)
  if (taken === null) return 'nothing'
  if (typeof taken === 'string') return 'failed'
  const { run, userId, holder } = taken
  const work = new DraftWork(env, orgId, run, userId, holder, signal)
  try {
    const ready = run.model === null ? null : await readyModel(work)
    const papers = run.about.papers?.length ? new DraftPapers(work, ready) : null
    return await work.go({ numbers: (own) => new DraftNumbers(own, new SaidNumbers(own, ready, papers)), agent: run.model === null || run.sources.length === 0 ? null : await agentFor(work, ready), papers })
  } catch (error) {
    const reason: unknown = work.isLost ? new Lost() : work.signal.aborted && !signal.aborted ? work.signal.reason : error
    if (reason instanceof Lost) return 'waiting'
    return await throughOutage(() => env.db.withOrg(orgId, async (tx) => {
      const now = await store.runById(tx, runId, { lock: true })
      // somebody stopped it, or another worker goes on
      if (now?.state !== 'waiting' || now.heldBy !== holder) return now?.state ?? 'nothing'
      return stops(env, tx, now, reason, { isStopped: signal.aborted, awayOf: work.awayOf })
    }, { name: 'company_map.draft_stops' }), { forMs: OUTAGE_MS })
  } finally {
    work.close()
  }
}

async function stops(env: DraftEnv, tx: OrgTx, run: store.DraftRun, error: unknown, { isStopped, awayOf }: { isStopped: boolean; awayOf: DraftWork['awayOf'] }): Promise<store.DraftState> {
  const at = new Date(env.now())
  const later = (ms: number) => new Date(at.getTime() + ms)
  const fails = async (why: CompanyMapDraftWhy): Promise<'failed'> => { await store.ends(tx, run.id, { state: 'failed', why }, at); return 'failed' }
  // the program ends: the next one begins at once
  if (isStopped) { await store.waits(tx, run.id, at); return 'waiting' }
  const isOfDay = error instanceof NoDraft && error.why === 'day'
  if (isOfDay || (isAway(error) && awayOf)) {
    const source = (error instanceof NoDraft ? error.source : null) ?? awayOf!.source
    if (run.pauses >= (isOfDay ? MOST_DAY_PAUSES : MOST_PAUSES)) return fails(isOfDay ? 'day' : 'source')
    await store.waits(tx, run.id, isOfDay ? afterDayPause(at.getTime()) : later(PAUSES_MIN[Math.min(run.pauses, PAUSES_MIN.length - 1)]! * 60_000), { why: isOfDay ? 'day' : 'source', source })
    return 'waiting'
  }
  if (error instanceof NoDraft) return fails(error.why)
  if (error instanceof ApiError) {
    if (error.code === 'limit_reached') return fails('full')
    // somebody took a right away between two steps
    if (error.code === 'not_found' || error.code === 'forbidden') return fails('no_right')
  }
  env.log.error('A draft of the company map failed', { event: DRAFT_JOB, run_id: run.id, err: error instanceof Error ? error : new Error(String(error)) })
  const broken = ((await store.workOf<number>(tx, run.id, 'broken')) ?? 0) + 1
  if (broken >= MOST_BROKEN) return fails('broken')
  await store.putWork(tx, run.id, 'broken', broken)
  await store.triesAgain(tx, run.id, later(BROKEN_AGAIN_MS * broken))
  return 'waiting'
}

/** Once a minute, for every organisation in which the map is on. */
export async function lookForDrafts(env: DraftEnv): Promise<{ due: number; unanswered: number; dropped: number }> {
  const at = new Date(env.now())
  const { due, unanswered, dropped } = await env.db.system('company_map.draft_due', async (tx) => {
    const orgIds = (await store.organisationsWithRuns(tx)).filter((orgId) => env.isOn(orgId) && env.mapIsOn(orgId))
    return {
      due: await store.dueRuns(tx, orgIds, at, IN_A_LOOK), unanswered: await store.unansweredRuns(tx, orgIds, new Date(at.getTime() - ANSWER_MS), IN_A_LOOK),
      dropped: await store.dropRuns(tx, new Date(at.getTime() - RUNS_KEPT_MS), IN_A_LOOK),
    }
  })
  for (const { orgId, id } of unanswered) {
    await env.db.withOrg(orgId, async (tx) => {
      const run = await store.runById(tx, id, { lock: true })
      if (run?.state === 'asking') await store.waits(tx, id, at)
    }, { name: 'company_map.draft_unanswered' })
  }
  for (const { orgId, id } of [...due, ...unanswered]) await env.db.withOrg(orgId, (tx) => enqueueDraft(env, tx, id, `look:${at.getTime()}`), { name: 'company_map.draft_again' })
  return { due: due.length, unanswered: unanswered.length, dropped }
}
