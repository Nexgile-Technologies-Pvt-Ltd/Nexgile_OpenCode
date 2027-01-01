/**
 * DFT-1, DFT-5: "You were asked which is right" (`specs.drift.differences_waiting`): one message for each person and day at most, with all
 * that waits for them.
 *
 * The job `drift.differences.tell` runs a little after a check found some (`TELL_AFTER_MS`), so that all differences of one merge are
 * one message with their number, and at once when somebody asks a person or gives them one. It takes who was not told yet
 * (`told_at`) of the differences that wait: who looks after one or was asked, and who was asked too. Whoever had their message of the day
 * already hears of the others on the next working morning (remind.ts); until then the message in the app says how many there are, without a
 * second email, and the list has them. The day is that of the project's time zone. A person is told about a difference once, and again only when its days begin again (who.ts, `beginDays`).
 */
import type { OrgTx } from '@nexgile/db'
import { dateInTimeZone, DRIFT_SETTING_DEFAULTS } from '@nexgile/platform-client'
import { onSpecsActivity } from '../../specs/activity.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { readOnlyRow } from '../../specs/authz.ts'
import type { DifferencesEnv } from './env.ts'
import { replaceWhoLeft } from './people.ts'
import { DIFFERENCES_TELL_JOB } from './queue.ts'
import { firstSql, lockDifferences, waitsForSql, waitsSql } from './store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export interface ToldProject {
  id: string
  key: string
  timeZone: string
}

/** The project while people work in it: neither archived nor closed to every change. */
export async function liveProject(tx: OrgTx, projectId: string): Promise<ToldProject | null> {
  const [project] = await tx.named('drift.differences.project')<ToldProject>`
    select p.id, p.key, coalesce(p.time_zone, ${DRIFT_SETTING_DEFAULTS.timeZone}) as "timeZone" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId} and p.archived_at is null and not ${readOnlyRow(tx)}`
  return project ?? null
}

/** One message counts what waits in all projects of the organisation, so that two of them do not tell at the same time. */
export const lockTelling = (tx: OrgTx) => tx.named('drift.differences.tell_lock')`select pg_advisory_xact_lock(hashtextextended(${`drift_differences_tell:${tx.orgId}`}, 0))`

/** What waits for a person in the other projects of the organisation. */
async function elsewhere(tx: OrgTx, person: string, projectId: string): Promise<string[]> {
  const projects = await tx.named('drift.differences.other_projects')<{ id: string }>`
    select distinct d.project_id as id from drift_differences d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    where d.org_id = ${tx.orgId} and d.project_id <> ${projectId} and d.state in ('open', 'asked') and not d.before_merge and ${waitsForSql(tx, [person])} and p.archived_at is null and not ${readOnlyRow(tx)}`
  const ids: string[] = []
  for (const { id } of projects) {
    const rows = await tx.named('drift.differences.elsewhere')<{ id: string }>`
      select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${id} and ${waitsForSql(tx, [person])} and ${waitsSql(tx, id)}`
    ids.push(...rows.map((r) => r.id))
  }
  return ids
}

/**
 * Before a message, and before those who left are replaced: an answer that is on its way comes first. All rows at once, in the order of their ids,
 * and after the project's lock: whoever chooses another person for a page has the page first and its differences next, and here it is the other way round.
 */
export async function lockAnswers(tx: OrgTx, projectId: string): Promise<void> {
  await lockDifferences(tx, projectId)
  await tx.named('drift.differences.tell_rows')`
    select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${projectId}
      and (d.state in ('open', 'asked', 'code_wrong', 'text_wrong') or exists (select 1 from drift_difference_asks a where a.org_id = d.org_id and a.difference_id = d.id))
    order by d.id for no key update`
}

/** Tells everybody of the project who has something new and no message today; answers how many. The caller holds `lockTelling` and `lockAnswers`. */
export async function tellPeople(tx: OrgTx, env: Pick<DifferencesEnv, 'notifier'>, project: ToldProject, now: Date): Promise<number> {
  const waiting = await tx.named('drift.differences.untold')<{ number: number; person: string; isNew: boolean; id: string; from: Date | null }>`
    with w as materialized (select d.id, d.number, d.told_at, d.waits_since, ${firstSql(tx)} as first from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${project.id} and ${waitsSql(tx, project.id)})
    select w.id, w.number, w.first::text as person, w.told_at is null as "isNew", w.waits_since as "from" from w where w.first is not null
    union all
    select w.id, w.number, a.user_id::text, a.told_at is null, a.asked_at from w join drift_difference_asks a on a.org_id = ${tx.orgId} and a.difference_id = w.id and a.user_id is distinct from w.first
    order by 3, 2`
  // over all projects: also when the days of two of them are not the same, a person has one message of the day
  const key = `drift-differences:${tx.orgId}:${dateInTimeZone(now.getTime(), project.timeZone)}`
  let told = 0
  for (const [person, own] of Map.groupBy(waiting, (r) => r.person)) {
    if (!own.some((r) => r.isNew)) continue
    const [today] = await tx.named('drift.differences.told_today')<{ inApp: Date | null; byEmail: boolean }>`
      select (select created_at from notifications where org_id = ${tx.orgId} and user_id = ${person} and dedupe_key = ${key}) as "inApp",
        exists (select 1 from email_outbox where org_id = ${tx.orgId} and user_id = ${person} and dedupe_key = ${key}) as "byEmail"`
    const { inApp, byEmail } = today!
    const isRenewed = inApp !== null || byEmail
    // what came after today's message: the one in the app says it now, and nothing else does before the next working morning
    if (isRenewed && !own.some((r) => r.isNew && inApp !== null && r.from !== null && r.from > inApp)) continue
    const others = await elsewhere(tx, person, project.id)
    const ids = uuidArray([...own.map((r) => r.id), ...others])
    // whoever gets emails is told of these in tomorrow's
    if (!isRenewed || !byEmail) {
      await tx.named('drift.differences.told')`
        update drift_differences d set told_at = ${now} where d.org_id = ${tx.orgId} and d.id = any(${ids}::uuid[]) and d.told_at is null and ${firstSql(tx)} = ${person}::uuid`
      await tx.named('drift.differences.told_too')`
        update drift_difference_asks set told_at = ${now} where org_id = ${tx.orgId} and difference_id = any(${ids}::uuid[]) and told_at is null and user_id = ${person}`
    }
    await env.notifier.notify(tx, {
      type: 'specs.drift.differences_waiting',
      orgId: tx.orgId,
      recipients: [person],
      payload: { projectId: project.id, projectKey: project.key, differences: own.length, number: own.length === 1 ? own[0]!.number : null, ...(others.length > 0 ? { elsewhere: others.length } : {}) },
      dedupeKey: key,
      ...(isRenewed ? { renews: true } : {}),
    })
    told++
  }
  return told
}

/** Tells the people of a project what waits for them and was not told yet; answers how many people. */
export async function tellOfDifferences(env: DifferencesEnv, orgId: string, projectId: string): Promise<number> {
  if (!env.enabled(orgId)) return 0
  const now = new Date(env.now())
  const told = await env.db.withOrg(
    orgId,
    async (tx) => {
      const project = await liveProject(tx, projectId)
      if (!project) return 0
      await lockTelling(tx)
      await lockAnswers(tx, project.id)
      await replaceWhoLeft(tx, env, project, now)
      return tellPeople(tx, env, project, now)
    },
    { name: 'drift.differences.tell' },
  )
  if (told > 0) env.logger.info('People were told about differences between code and documents', { event: 'drift.differences.told', org_id: orgId, project_id: projectId, people: told })
  return told
}

export function registerDifferenceNotices(registry: JobRegistry, envOf: () => DifferencesEnv): void {
  if (registry.has(DIFFERENCES_TELL_JOB)) return
  registry.register(DIFFERENCES_TELL_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { projectId } = payload
      if (!ctx.orgId || typeof projectId !== 'string' || !UUID.test(projectId)) return
      await tellOfDifferences({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime() }, ctx.orgId, projectId)
    },
  })
}

export const DIFFERENCES_PEOPLE_SUBSCRIBER = 'drift.differences.people'

/** Somebody left a project, or has another role on it: whoever fits next has their differences at once. */
export const followPeople = (envOf: () => DifferencesEnv): (() => void) =>
  onSpecsActivity(DIFFERENCES_PEOPLE_SUBSCRIBER, ['specs.member.removed', 'specs.member.role_changed'], async (entry) => {
    await tellOfDifferences(envOf(), entry.orgId, entry.projectId)
  })
