/**
 * USE-6 (#2470): a number of the company map that somebody watches starts the tasks that wait for it, when it is not as it should be (docs/cloud/company-map-watched-numbers.md).
 *
 * A start belongs to a watch of the same person: whoever adds it has made the watch, so the value that a run gets is one that they may see. That is looked at again here, when it starts. The
 * task has the limits that it always has (AUT-5), and one look starts it once.
 */
import type { OrgTx } from '@nexgile/db'
import type { TaskTriggerOf } from '@nexgile/platform-client'
import { hearingOf } from '../../company-map/watched-numbers/hearing.ts'
import { type LookRow, lookById, looksOf, watchById, type WatchRow } from '../../company-map/watched-numbers/store.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'
import { Access } from './access.ts'
import { type Happened, type Hit, startTasks } from './event.ts'
import { NUMBERS_JOB, type ToldNumber } from './numbers-queue.ts'
import { byMaker, listenersOf } from './store.ts'

/** What a look found, as whoever made the watch may read it. Null: they may not ask for the number any more. */
export async function happenedToNumber(tx: OrgTx, env: Pick<TaskStartsEnv, 'now' | 'publicUrl'>, watch: WatchRow, look: LookRow): Promise<Happened | null> {
  const hearing = await hearingOf(env, tx, watch.personId, watch.numberId)
  if (!hearing) return null
  const { title, unit } = hearing.offer
  const [org] = await tx.named('cowork.trigger_number_org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  const entry = `number/${watch.numberId}`
  return {
    key: `watched_number:${watch.id}:${look.id}`, type: 'number_watched', subject: `watched_number:${watch.id}`, title: `${title}: ${SAYS[watch.is]}`,
    fields: {
      title, entry, rule: watch.is, value: look.value, unit: unit && unit.slice(0, 200), limit: watch.limit, before: look.before, from: look.from, to: look.to, sources: look.sources.join(', ') || null,
      lookedAt: (look.endedAt ?? look.dueAt).toISOString(), link: `${env.publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(org!.slug)}/map/entries?entry=${encodeURIComponent(entry)}`,
    },
    chainDepth: 0, by: null,
  }
}
const SAYS: Readonly<Record<WatchRow['is'], string>> = { under: 'under its limit', over: 'over its limit', changes: 'changed a lot', no_value: 'no value' }

export async function runNumbersJob(env: TaskStartsEnv, orgId: string, { watchId, lookId }: ToldNumber): Promise<number> {
  const listeners = await env.db.withOrg(orgId, (tx) => listenersOf(tx, [watchId], ['number_watched']), { name: 'cowork.task_triggers_listening' })
  const hits: Hit[] = []
  for (const [userId, theirs] of byMaker(listeners)) {
    hits.push(...(await env.db.withOrg(orgId, async (tx) => {
      const access = new Access(tx, env, userId)
      const mine = []
      for (const listener of theirs) { const problem = await access.problem(listener.trigger); if (problem === null || problem === 'paused') mine.push(listener) }
      const [watch, look] = mine.length === 0 ? [] : [await watchById(tx, watchId), await lookById(tx, lookId)]
      const event = watch && look?.state === 'told' ? await happenedToNumber(tx, env, watch, look) : null
      return event ? mine.map((listener): Hit => ({ listener, event, why: [] })) : []
    }, { name: NUMBERS_JOB, userId })))
  }
  return startTasks(env, orgId, hits)
}

/** What the last look with a value found: for "Try with the last one". */
export async function lastNumber(tx: OrgTx, env: Pick<TaskStartsEnv, 'now' | 'publicUrl'>, trigger: TaskTriggerOf<'number_watched'>): Promise<{ at: Date; event: Happened } | null> {
  const watch = await watchById(tx, trigger.watchId)
  const look = (await looksOf(tx, [trigger.watchId], 20)).get(trigger.watchId)?.find(({ state }) => state === 'told')
  const event = watch && look ? await happenedToNumber(tx, env, watch, look) : null
  return event && { at: look!.endedAt ?? look!.dueAt, event }
}

const SAMPLE_ID = '01a2273d-97a2-7000-9e62-918f72541c98'
export function registerNumbersJob(registry: JobRegistry, envOf: () => TaskStartsEnv): void {
  registry.register(NUMBERS_JOB, {
    samplePayload: { watchId: SAMPLE_ID, lookId: SAMPLE_ID },
    maxAttempts: 5,
    async handler({ watchId, lookId }, ctx) {
      if (!ctx.orgId || typeof watchId !== 'string' || typeof lookId !== 'string') throw new Error(`${NUMBERS_JOB} needs the job's organisation, a watch and a look`)
      await runNumbersJob(envOf(), ctx.orgId, { watchId, lookId })
    },
  })
}
