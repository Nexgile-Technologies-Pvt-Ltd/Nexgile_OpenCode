/**
 * SOU-3: has an agent say which places of a changed value mean the same (kind.ts), without a person who starts it. The job
 * `specs.value_changes.work` starts one agent job as the person who decided the change, and another one while places are left. Rules that a
 * meeting decided anew and that wait at the same time are one job (kind.ts).
 *
 * When no model can say it (no AI connection, the limit of the day, no answer), the places are "not sure if it means the same" (`silent`):
 * nothing is ticked, and a person reads them. Nothing here writes into a page.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { FlagKey } from '@nexgile/platform-client'
import { RULE_MEANING_LIMITS } from '@nexgile/spec-model/rule-meaning'
import { VALUE_MEANING_LIMITS } from '@nexgile/spec-model/value-meaning'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import type { ValueChangesEnv } from './env.ts'
import { FULL_DEPTH_FLAG, said } from './events.ts'
import { codeQuery, hasCode } from './find.ts'
import { SAME_VALUE_KIND } from './kind.ts'
import { changesOfJob, changesToAsk, dropPlaces, isAsked, isExample, isForPeople, nowOf, placesOfChanges, readChange, readPlaces, statusOf, waitsForReading, writeChange, writePlaces, type ChangeRow, type PlaceRow } from './store.ts'

export const VALUE_CHANGES_WORK_JOB = 'specs.value_changes.work'
export const VALUE_CHANGES_FINISHED_SUBSCRIBER = 'value_changes.job_finished'
/** Jobs without any answer before the places are left to people. */
const TRIES = 2
/** What one job may cost, in US dollars: 60 places are a page or two to read. */
const JOB_USD = 0.05
/** What a job about rules may cost: many sentences, and the new words of each that no longer fits. */
const RULES_USD = 0.1
/** How long people wait for a machine or an answer before the list says that nobody could say it. */
export const ASKED_FOR_MS = 10 * 60_000
/** When a rule that has no room in a job is looked at again. */
const NEXT_MS = 5_000
const SWITCHES = [FULL_DEPTH_FLAG, 'specs.agent_drafting'] as const satisfies readonly FlagKey[]
/** Ends after which another try can go better. */
const AGAIN: ReadonlySet<string> = new Set(['runner_unavailable', 'lost', 'turn_failed', 'no_verdict', 'timeout'])

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the work on a changed value is queued in the transaction of the change only')
    },
  }),
)
export async function queueWork(tx: OrgTx, changeId: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: VALUE_CHANGES_WORK_JOB, payload: { changeId }, maxAttempts: 5, ...(at ? { runAt: at } : {}) }, tx)
}

const usd = (n: number) => Math.round(n * 1e6) / 1e6

export async function workChange(env: ValueChangesEnv, orgId: string, changeId: string): Promise<void> {
  const change = await env.whole(orgId, 'specs.value_changes.work_read', (tx) => readChange(tx, changeId))
  if (!change || change.state !== 'open') return
  if (change.meaning === 'asked') return giveUpLate(env, orgId, changeId)
  if (change.meaning !== 'waiting') return
  const userId = change.decidedBy
  const why = !userId ? 'no_person' : SWITCHES.every((key) => env.switchOn(key, { orgId, userId })) ? null : 'feature_disabled'
  if (why) return void (await env.whole(orgId, 'specs.value_changes.silent', (tx) => nobodySays(env, tx, changeId, why)))
  try {
    await env.whole(orgId, 'specs.value_changes.start', async (tx) => {
      const together = await changesToAsk(tx, change, RULE_MEANING_LIMITS.rules)
      const held = together.find((c) => c.id === changeId)
      // more of them than one job holds: the first ones begin
      if (!held) return together.length > 0 ? queueWork(tx, changeId, new Date((await nowOf(tx)).getTime() + NEXT_MS)) : undefined
      const waiting = (await placesOfChanges(tx, together.map((c) => c.id))).filter(isAsked)
      const at = await nowOf(tx)
      // an agent of the project's own workspace looks through the code, also when no page is left to ask about, and finds who tells an old rule in other words
      if (waiting.length === 0 && !waitsForReading(held) && (held.codeLooked || codeQuery(held) === null || !(await hasCode(tx, held.projectId)))) return ends(env, tx, held, at)
      const jobs = env.jobs()
      await refuseWhenNotReady(tx, held.projectId, env.hostedModel)
      const job = await createAgentJobWith(jobs, tx, {
        projectId: held.projectId,
        kind: SAME_VALUE_KIND,
        requestedBy: userId!,
        source: 'automation',
        maxCostUsd: Math.min(jobs.config.jobMaxCostUsd, waitsForReading(held) ? RULES_USD : JOB_USD),
        valueChange: { changeId, places: Math.min(waiting.length, VALUE_MEANING_LIMITS.places) },
      })
      for (const c of together) {
        await writeChange(tx, { ...c, meaning: 'asked', agentJobId: job.id }, at)
        // whoever waits for a machine that never comes is told so
        await queueWork(tx, c.id, new Date(at.getTime() + ASKED_FOR_MS))
      }
    })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    // who has a role on a part of the project only: no agent reads the rest in their name
    const code = err.code === 'agent_not_ready' ? 'agent_not_ready' : err.code === 'not_found' ? 'no_role' : reasonOfRefusal(err)
    await env.whole(orgId, 'specs.value_changes.silent', (tx) => nobodySays(env, tx, changeId, code))
  }
}

/** An agent that was asked long ago: its answer still counts when it comes. */
async function giveUpLate(env: ValueChangesEnv, orgId: string, changeId: string): Promise<void> {
  await env.whole(orgId, 'specs.value_changes.late', async (tx) => {
    const change = await readChange(tx, changeId, { lock: true })
    if (!change || change.state !== 'open' || change.meaning !== 'asked' || !change.agentJobId) return
    const [job] = await tx.named('specs.value_changes.job_state')<{ late: boolean }>`
      select created_at < clock_timestamp() - make_interval(secs => ${ASKED_FOR_MS / 1000 - 5}) and status in ('queued', 'dispatched', 'running') as late from agent_jobs where org_id = ${tx.orgId} and id = ${change.agentJobId}`
    if (job && !job.late) return
    await nobodySays(env, tx, changeId, 'no_answer', { keepsJob: true })
  })
}

/** No agent says it: people read the places themselves. */
async function nobodySays(env: ValueChangesEnv, tx: OrgTx, changeId: string, error: string, { keepsJob = false }: { keepsJob?: boolean } = {}): Promise<void> {
  const change = await readChange(tx, changeId, { lock: true })
  if (!change || change.state !== 'open') return
  const at = await nowOf(tx)
  const all = await readPlaces(tx, changeId)
  // an example that nobody read is only a guess of the program
  const unread = all.filter((p) => isAsked(p) && isExample(p, change.facts))
  const places = all.filter((p) => !unread.includes(p))
  // a late answer may still come: then they go on waiting in their rows, and the page says that nobody could tell
  if (!keepsJob) {
    await writePlaces(tx, places.filter(isAsked).map((p) => ({ ...p, means: 'unsure' as const })), at)
    await dropPlaces(tx, unread.map((p) => p.id))
  }
  // nothing but the code was left to look at, and nobody could
  const isOver = places.length === 0 && !keepsJob
  await writeChange(tx, { ...change, meaning: places.some((p) => p.judgedBy === 'agent') ? 'said' : 'silent', meaningError: error, ...(keepsJob ? {} : { agentJobId: null }), state: isOver ? 'over' : stateRead(change, places) }, at)
  await said(tx, env.events, null, change, isOver ? 'over' : 'judged', countsOf(places))
  env.logger.info('Changed value: no agent said what its places mean', { event: 'specs.value_changes.silent', change_id: changeId, reason: error })
}

const countsOf = (places: readonly PlaceRow[]) => ({ places: places.length, same: places.filter((p) => p.means === 'same').length, other: places.filter((p) => p.means === 'other').length })

/** Where it stands once nobody reads on: some of its places may have been written already. */
const stateRead = (change: ChangeRow, places: readonly PlaceRow[]): ChangeRow['state'] => (places.every((p) => p.state === 'open') ? change.state : statusOf({ ...change, meaning: 'said' }, places))

/** Every place has its meaning: over when none of them is about the same thing. */
async function ends(env: ValueChangesEnv, tx: OrgTx, change: ChangeRow, at: Date): Promise<void> {
  const places = await readPlaces(tx, change.id)
  const open = places.filter((p) => p.state === 'open' && isForPeople(p))
  const isOver = open.every((p) => p.means === 'other') && places.every((p) => p.state === 'open')
  await writeChange(tx, { ...change, meaning: 'said', meaningError: null, tries: 0, agentJobId: null, state: isOver ? 'over' : stateRead(change, places) }, at)
  await said(tx, env.events, null, change, isOver ? 'over' : 'judged', countsOf(places))
}

/** An agent job that ended: what it cost, and what is left. */
export async function onJobFinished(env: ValueChangesEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string }
  if (data.kind !== SAME_VALUE_KIND || !entry.objectId) return
  const jobId = entry.objectId
  await env.whole(entry.orgId, 'specs.value_changes.job_finished', async (tx) => {
    const changes = await changesOfJob(tx, jobId)
    // delivered twice, or the changes went on without it
    if (changes.length === 0) return
    const at = await nowOf(tx)
    const [job] = await tx.named('specs.value_changes.agent_job_end')<JobEnd>`
      select status, error_code as error, cost_usd::float8 as "costUsd", started_at is not null as started, max_cost_usd::float8 as "maxCostUsd", coalesce((result -> 'counts' ->> 'answered')::int, 0) as answered, coalesce((result -> 'counts' ->> 'places')::int, 0) as asked
      from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
    // a runner that went away with the work says nothing about its cost: then its limit counts, never nothing
    const cost = job?.costUsd ?? (job?.started && job.status === 'failed' ? job.maxCostUsd : 0)
    for (const change of changes) await afterJob(env, tx, { ...change, costUsd: usd(change.costUsd + cost / changes.length), agentJobId: null }, job, at)
  })
}

interface JobEnd {
  status: string
  error: string | null
  costUsd: number | null
  started: boolean
  maxCostUsd: number
  answered: number
  asked: number
}
async function afterJob(env: ValueChangesEnv, tx: OrgTx, next: ChangeRow, job: JobEnd | undefined, at: Date): Promise<void> {
  if (next.state !== 'open') return writeChange(tx, next, at)
  const places = await readPlaces(tx, next.id)
  const left = places.filter(isAsked)
  if (left.length === 0 && !waitsForReading(next)) return ends(env, tx, next, at)
  const tries = (job?.answered ?? 0) > 0 ? 0 : next.tries + 1
  // the next ones, or what an answer left out; one that says hardly anything is not asked again and again
  const isWorth = job && job.answered > 0 ? job.answered * 2 >= job.asked : tries < TRIES && AGAIN.has(job?.error ?? 'no_verdict')
  if (isWorth && job?.status !== 'canceled' && job?.status !== 'refused') {
    await writeChange(tx, { ...next, meaning: 'waiting', tries }, at)
    await queueWork(tx, next.id)
    return
  }
  await writeChange(tx, { ...next, tries }, at)
  await nobodySays(env, tx, next.id, job?.error ?? (job?.status === 'canceled' ? 'canceled' : 'no_verdict'))
}

/** Follows the end of agent jobs. Returns the function that ends it. */
export const watchJobs = (envOf: () => ValueChangesEnv): (() => void) => onSpecsActivity(VALUE_CHANGES_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onJobFinished(envOf(), entry))

export function registerWork(registry: JobRegistry, envOf: () => ValueChangesEnv): void {
  if (registry.has(VALUE_CHANGES_WORK_JOB)) return
  registry.register(VALUE_CHANGES_WORK_JOB, {
    samplePayload: { changeId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.changeId === 'string') await workChange(envOf(), ctx.orgId, payload.changeId)
    },
  })
}
