/**
 * DFT-1: "A difference waits for you" (`specs.drift.differences_waiting`), sent by the job `drift.differences.tell`.
 *
 * What a check found is told a little later (`TELL_AFTER_MS`), so that all differences of one merge are one message with their
 * number. The job takes every difference of the project that waits and was not told yet (`told_at`), one message for each
 * person who looks after some of them; those that nobody looks after go to the project's Admins and Owners. A difference is
 * told about once, and again only after it was opened again. Whom somebody asks, or gives one to, hears of it at once
 * (`tellPerson`).
 */
import type { OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { findLiveProject, projectPeople, readOnlyRow } from '../../specs/authz.ts'
import { adminsOf } from '../../specs/urgent-fixes/pull-request.ts'
import type { DifferencesEnv } from './env.ts'
import { DIFFERENCES_TELL_JOB } from './queue.ts'
import { waitsSql } from './store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

async function liveProject(tx: OrgTx, projectId: string): Promise<{ key: string } | null> {
  const [project] = await tx.named('drift.differences.project')<{ key: string }>`
    select p.key from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId} and p.archived_at is null and not ${readOnlyRow(tx)}`
  return project ?? null
}

/** Tells one person about one difference: somebody asked them, or gave it to them. */
export async function tellPerson(env: Pick<DifferencesEnv, 'notifier'>, tx: OrgTx, difference: { id: string; projectId: string; number: number }, to: { userId: string; actorId: string; version: number }): Promise<void> {
  const project = to.userId === to.actorId ? null : await liveProject(tx, difference.projectId)
  if (!project) return
  await env.notifier.notify(tx, {
    type: 'specs.drift.differences_waiting',
    orgId: tx.orgId,
    recipients: [to.userId],
    actorId: to.actorId,
    payload: { projectId: difference.projectId, projectKey: project.key, differences: 1, number: difference.number },
    dedupeKey: `drift-difference:${difference.id}:${to.version}`,
  })
}

/** Tells the people of the project about the differences that wait and were not told yet; answers how many. */
export async function tellOfDifferences(env: DifferencesEnv, orgId: string, projectId: string): Promise<number> {
  if (!env.enabled(orgId)) return 0
  const now = new Date(env.now())
  const told = await env.db.withOrg(
    orgId,
    async (tx) => {
      const project = await liveProject(tx, projectId)
      if (!project) return 0
      const rows = await tx.named('drift.differences.untold')<{ id: string; number: number; person: string | null }>`
        select d.id, d.number, d.responsible_user_id::text as person
        from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.state = 'open' and d.told_at is null and ${waitsSql(tx, projectId)}
        order by d.id for update of d`
      if (rows.length === 0) return 0
      await tx.named('drift.differences.told')`
        update drift_differences set told_at = ${now} where org_id = ${tx.orgId} and id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: rows.map((r) => r.id) }}::jsonb) -> 'v') as v))`
      const ref = await findLiveProject(tx, projectId)
      const people = ref ? await projectPeople(tx, ref) : new Map()
      // whoever looks after it may have left the project since
      const personOf = (r: { person: string | null }) => (r.person !== null && people.has(r.person) ? r.person : null)
      const admins = rows.some((r) => personOf(r) === null) ? await adminsOf(tx, projectId) : []
      const numbers = new Map<string, number[]>()
      for (const r of rows) for (const person of personOf(r) === null ? admins : [r.person!]) numbers.set(person, [...(numbers.get(person) ?? []), r.number])
      for (const [person, own] of numbers) {
        await env.notifier.notify(tx, {
          type: 'specs.drift.differences_waiting',
          orgId: tx.orgId,
          recipients: [person],
          payload: { projectId, projectKey: project.key, differences: own.length, number: own.length === 1 ? own[0]! : null },
          dedupeKey: `drift-differences:${rows[0]!.id}:${now.getTime()}:${person}`,
        })
      }
      return rows.length
    },
    { name: 'drift.differences.tell' },
  )
  if (told > 0) env.logger.info('People were told about differences between code and documents', { event: 'drift.differences.told', org_id: orgId, project_id: projectId, differences: told })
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
