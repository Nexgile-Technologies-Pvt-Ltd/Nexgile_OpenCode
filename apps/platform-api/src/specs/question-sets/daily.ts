/**
 * The worker's `specs.question_sets.daily` job (SCP-6), every hour: sets whose last day is over are closed, and answers
 * that differ in them become open points; from 06:00 UTC on, whoever still has questions hears of them on the last
 * working day before the last day and on the day itself. Somebody outside the organisation who has not opened their link
 * gets a new one. Nobody is reminded twice on one day, also not after a person reminded them.
 *
 * The sets are found across organisations with the system role (`specs.question_sets`, ids only). Each is then locked and
 * read again inside its own organisation, where the kill switch is checked.
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject, readOnlyRow } from '../authz.ts'
import { dayOf } from '../guests/store.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { QuestionSetsEnv } from './env.ts'
import { keysOfSet, raiseDifferences } from './settle.ts'
import { closeLocked, remindOne } from './sets.ts'
import { lockSet, peopleOfSet } from './store.ts'

export const QUESTION_SETS_JOB = 'specs.question_sets.daily'
export const QUESTION_SETS_EVERY_SECONDS = 3600
/** The hour (UTC) the reminders of a day start at. */
export const QUESTION_SETS_FROM_HOUR = 6
const BATCH = 200
const DAY_MS = 86_400_000

/** The last working day before a day; that a person can still act on. */
export function workingDayBefore(day: string): string {
  let at = Date.parse(`${day}T00:00:00Z`) - DAY_MS
  while ([0, 6].includes(new Date(at).getUTCDay())) at -= DAY_MS
  return dayOf(at)
}

/** Which reminder is due today for a last day: 2 on it, 1 from the working day before on. Zero: none. */
export const reminderDue = (dueOn: string, today: string): 0 | 1 | 2 => (today === dueOn ? 2 : today >= workingDayBefore(dueOn) && today < dueOn ? 1 : 0)

export interface DailyResult {
  closed: number
  reminded: number
  points: number
  failed: number
}

export async function runQuestionSets(env: QuestionSetsEnv, opts: { batch?: number } = {}): Promise<DailyResult> {
  const out: DailyResult = { closed: 0, reminded: 0, points: 0, failed: 0 }
  const batch = opts.batch ?? BATCH
  const now = new Date(env.now())
  const today = dayOf(now.getTime())
  // a last day on a Monday is reminded of on the Friday before
  const until = dayOf(now.getTime() + 3 * DAY_MS)
  let after: string | null = null
  for (;;) {
    const rows: Array<{ id: string; orgId: string }> = await env.db.system(
      'specs.question_sets',
      (tx) => tx.named('specs.question_sets.due')<{ id: string; orgId: string }>`
        select s.id::text as id, s.org_id::text as "orgId" from question_sets s join spec_projects p on p.org_id = s.org_id and p.id = s.project_id
        where s.state = 'open' and s.due_on <= ${until}::date and not ${readOnlyRow(tx)} and (${after}::uuid is null or s.id > ${after}::uuid) order by s.id limit ${batch}`,
      { name: 'specs.question_sets.due' },
    )
    for (const { id, orgId } of rows) {
      if (!env.isOn({ orgId })) continue
      try {
        await oneSet(env, orgId, id, now, today, out)
      } catch (err) {
        // one set never keeps the others waiting; the next hour reads it again
        out.failed++
        env.logger.warn('The daily work on a question set failed', { event: 'specs.question_sets.daily_failed', org_id: orgId, set_id: id, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!.id
  }
}

async function oneSet(env: QuestionSetsEnv, orgId: string, setId: string, now: Date, today: string, out: DailyResult): Promise<void> {
  const closed = await env.db.withOrg(
    orgId,
    async (tx) => {
      const set = await lockSet(tx, setId, undefined, { guests: true })
      if (!set || set.state !== 'open' || set.dueOn === null || set.dueOn >= today) return null
      await closeLocked(tx, env, set, null, now)
      return { projectId: set.projectId, keys: await keysOfSet(tx, setId) }
    },
    { name: 'specs.question_sets.close' },
  )
  if (closed) {
    out.closed++
    out.points += await raiseDifferences(env, orgId, closed.projectId, closed.keys)
    return
  }
  if (now.getUTCHours() < QUESTION_SETS_FROM_HOUR) return
  const waiting = await env.db.withOrg(orgId, async (tx) => (await peopleOfSet(tx, setId, now)).filter((p) => p.able && p.answered < p.asked).map((p) => p.id), { name: 'specs.question_sets.waiting' })
  // each person by themselves: an address that gets no email today keeps nobody else from theirs
  for (const personId of waiting) if (await remindDue(env, orgId, setId, personId, now, today)) out.reminded++
}

async function remindDue(env: QuestionSetsEnv, orgId: string, setId: string, personId: string, now: Date, today: string): Promise<boolean> {
  const mark = (reminder: 1 | 2) => (tx: Parameters<Parameters<Db['withOrg']>[1]>[0]) => tx.named('specs.question_sets.reminder')`update question_set_people set reminders = ${reminder} where org_id = ${tx.orgId} and id = ${personId}`
  try {
    return await env.db.withOrg(
      orgId,
      async (tx) => {
        const set = await lockSet(tx, setId, undefined, { guests: true })
        if (!set || set.state !== 'open' || set.dueOn === null) return false
        const due = reminderDue(set.dueOn, today)
        const person = (await peopleOfSet(tx, setId, now)).find((p) => p.id === personId)
        if (due === 0 || !person || !person.able || person.answered === person.asked || person.reminders >= due) return false
        const project = await findLiveProject(tx, set.projectId)
        if (!project) return false
        await mark(due)(tx)
        // somebody reminded them today, or asked them only today
        if ((person.remindedAt && dayOf(person.remindedAt.getTime()) === today) || dayOf(person.askedAt.getTime()) === today) return false
        const sender = set.sentBy ?? set.createdBy
        if (sender === null) return false
        const actor: SpecsChangeActor = { userId: sender, source: 'person' }
        // a new link is an invitation, which whoever sent the questions must still be allowed to give
        if (person.outside && person.invited && !(await allowedSpecsActions(tx, actor, project)).allowed.includes('members.manage')) return false
        await remindOne(tx, env, actor, set, person, now)
        return true
      },
      { name: 'specs.question_sets.remind' },
    )
  } catch (err) {
    // the organisation takes no guests any more, or has sent as many invitations as it may today
    if (!(err instanceof ApiError)) throw err
    return false
  }
}

/** main.ts: the job of the worker role. */
export function registerQuestionSetsJob(registry: JobRegistry, env: () => QuestionSetsEnv): void {
  if (registry.has(QUESTION_SETS_JOB)) return
  registry.register(QUESTION_SETS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: QUESTION_SETS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await runQuestionSets({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Question sets were closed and reminded of', { event: 'specs.question_sets.daily', ...done })
    },
  })
}
