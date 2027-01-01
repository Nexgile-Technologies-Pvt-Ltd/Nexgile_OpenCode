/**
 * Who hears of new findings (SCN-1). The owners and admins of the organisation, from the severity on that it chose, one message for everything
 * that came at once; and whoever is given one to look after. Only people who may open the repository, and never what the weakness is: a message
 * lies in mailboxes and stays there when a right is gone.
 *
 * Whether somebody may open a repository is asked at the Git host. That is no work for the transaction of a take-in, so a job does it.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { CODE_FINDING_SEVERITIES, type CodeFindingSeverity } from '@nexgile/platform-client'
import { isQualityArea } from '@nexgile/shared/security-scan/quality-kinds'
import { z } from 'zod'
import { peopleWho } from '../../authz/own-roles.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'
import { openOf } from './access.ts'
import { endLostRepairs, endWithoutChange, REPAIR_OVER_JOB } from './repair.ts'
import { endAccepted } from './service.ts'
import { readSettings } from './store.ts'
import type { FindingsEnv, NewFindings } from './take.ts'

export const TELL_JOB = 'security.tell'
export const OVER_JOB = 'security.accepted_over'
const OVER_EVERY_SECONDS = 3600
const ATTEMPTS = 6

const Payload = z.strictObject({
  repositoryId: z.uuid(), why: z.enum(['taken', 'accepted_over']), by: z.uuid().nullable(), count: z.number().int().positive(), worst: z.enum(CODE_FINDING_SEVERITIES), findingId: z.uuid().nullable(),
})
export type TellPayload = z.infer<typeof Payload>
const RepairOver = z.strictObject({ repairId: z.uuid() })

const RANK = (severity: CodeFindingSeverity): number => CODE_FINDING_SEVERITIES.indexOf(severity)

/** What of the news the organisation wants to hear, or null. */
export function worthTelling(news: NewFindings, from: CodeFindingSeverity | 'nothing'): TellPayload | null {
  if (from === 'nothing') return null
  // the message says "security findings": what the other searches find (SCN-5) waits in its own view
  const serious = news.findings.filter(({ severity, area }) => RANK(severity) <= RANK(from) && !isQualityArea(area))
  if (serious.length === 0) return null
  const worst = serious.reduce((a, b) => (RANK(b.severity) < RANK(a.severity) ? b : a)).severity
  return { repositoryId: news.repository.id, why: news.why, by: news.by, count: serious.length, worst, findingId: serious.length === 1 ? serious[0]!.id : null }
}

/** `FindingsEnv.tell`: asks for the message in the transaction of the change. */
export const tellBy = (db: Db): FindingsEnv['tell'] => async (tx, news) => {
  const payload = worthTelling(news, (await readSettings(tx)).tellFrom)
  if (payload) await createJobQueue(db).enqueue({ kind: TELL_JOB, orgId: tx.orgId, payload, maxAttempts: ATTEMPTS }, tx)
}

/** Tells them; answers how many. Throws while the Git host gives no answer, so that the job asks again. */
export async function tellManagers(deps: PersonAccessDeps & Pick<AppDeps, 'notifier'>, orgId: string, payload: TellPayload, key: string, isLast: boolean): Promise<number> {
  const about = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const [repository] = await tx.named('security.tell_repository')<{ fullName: string }>`select full_name as "fullName" from repositories where org_id = ${tx.orgId} and id = ${payload.repositoryId} and removed_at is null`
      return { repository, people: (await peopleWho(tx, 'security.manage')).filter((id) => id !== payload.by) }
    },
    { name: 'security.tell_about' },
  )
  const { repository } = about
  if (!repository) return 0
  const recipients: string[] = []
  for (const userId of about.people) {
    const { ids, problem } = await openOf(deps, { orgId, userId }, [payload.repositoryId])
    if (problem === 'host_unavailable' && !isLast) throw new Error('the Git host does not say who may open the repository')
    if (ids === null || ids.length > 0) recipients.push(userId)
  }
  if (recipients.length === 0) return 0
  const { why, count, worst, findingId, repositoryId } = payload
  await deps.db.withOrg(
    orgId,
    (tx) => deps.notifier.notify(tx, { type: 'security.findings.new', orgId, recipients, payload: { repositoryId, repository: repository.fullName.slice(0, 200), why, count, worst, findingId }, dedupeKey: `security-findings-new:${key}` }),
    { name: 'security.tell_notify' },
  )
  return recipients.length
}

/** Whoever looks after a finding now is told, in the transaction of the change; the route has asked whether they may open its repository. */
export async function tellAssignee(deps: Pick<AppDeps, 'notifier'>, tx: OrgTx, about: { findingId: string; repositoryName: string; version: number }, userId: string, actorId: string | null): Promise<void> {
  await deps.notifier.notify(tx, {
    type: 'security.finding.assigned', orgId: tx.orgId, recipients: [userId], actorId, payload: { findingId: about.findingId, repository: about.repositoryName.slice(0, 200) },
    dedupeKey: `security-finding-assigned:${about.findingId}:${about.version}`,
  })
}

export function registerSecurityFindingJobs(registry: JobRegistry, deps: AppDeps, env: FindingsEnv): void {
  if (registry.has(TELL_JOB)) return
  registry.register(TELL_JOB, {
    samplePayload: { repositoryId: '01934f5e-7a1b-7c3d-8e9f-0000000000d1', why: 'taken', by: null, count: 3, worst: 'high', findingId: null },
    maxAttempts: ATTEMPTS,
    async handler(payload, ctx) {
      if (ctx.orgId && env.isOn(ctx.orgId)) await tellManagers(deps, ctx.orgId, Payload.parse(payload), ctx.jobId, ctx.attempt >= ATTEMPTS)
    },
  })
  registry.register(REPAIR_OVER_JOB, {
    samplePayload: { repairId: '01934f5e-7a1b-7c3d-8e9f-0000000000d2' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { repairId } = RepairOver.parse(payload)
      if (ctx.orgId) await deps.db.withOrg(ctx.orgId, (tx) => endWithoutChange(tx, new Date(env.now()), repairId), { name: REPAIR_OVER_JOB })
    },
  })
  registry.register(OVER_JOB, {
    samplePayload: {},
    schedule: { everySeconds: OVER_EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const orgs = await deps.db.system(
        'security.findings',
        (tx) => tx.named('security.accepted_over_orgs')<{ orgId: string }>`
          select org_id as "orgId" from security_findings where state = 'accepted' and accepted_ends_at <= ${new Date(env.now())}
          union select org_id from security_repairs where ended_at is null and thread_id is null and pr_number is null order by 1 limit 1000`,
        { name: 'security.accepted_over_orgs' },
      )
      let [ended, left] = [0, 0]
      for (const { orgId } of orgs) {
        if (!env.isOn(orgId)) continue
        ended += await deps.db.withOrg(orgId, (tx) => endAccepted(tx, env), { name: 'security.accepted_over' })
        left += await deps.db.withOrg(orgId, (tx) => endLostRepairs(tx, new Date(env.now())), { name: 'security.repairs_lost' })
      }
      if (ended > 0) ctx.log.info('Findings are not accepted any more', { event: OVER_JOB, findings: ended })
      if (left > 0) ctx.log.info('The threads that repaired findings are gone', { event: OVER_JOB, findings: left })
    },
  })
}
