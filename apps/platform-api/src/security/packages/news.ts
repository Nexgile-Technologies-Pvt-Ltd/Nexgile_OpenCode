/**
 * A weakness became known and hits repositories of an organisation (SCN-4): its owners and admins hear of it once, in one message for everything of that
 * hour, each with the number of repositories that they may open. The message does not say which package it is: it stays in a mailbox after a right is gone.
 */
import { CODE_FINDING_SEVERITIES, type CodeFindingSeverity } from '@nexgile/platform-client'
import { peopleWho } from '../../authz/own-roles.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'
import { openOf } from '../findings/access.ts'

export type NewsDeps = PersonAccessDeps & Pick<AppDeps, 'notifier' | 'now'>
/** Told after so long although not every repository was looked at again, or a file of weaknesses is still to come. */
export const TOLD_AFTER_MS = 30 * 60_000

/** Tells what nobody was told yet; answers how many people. Throws while the Git host gives no answer, so that the job asks again. */
export async function tellNews(deps: NewsDeps, orgId: string, { isLast = false, key }: { isLast?: boolean; key: string }): Promise<number> {
  const now = new Date(deps.now())
  const about = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const isWaiting = tx.fragment`exists (select 1 from security_package_places p where p.org_id = ${orgId} and p.kind = 'main' and p.first_read_at is not null and p.advisories_at < (select max(changed_at) from advisory_reads))
        or exists (select 1 from advisory_reads where reading_until > ${now} or next_read_at <= ${now})`
      const [first] = await tx.named('security.packages_untold')<{ isReady: boolean }>`
        select min(found_at) <= ${new Date(now.getTime() - TOLD_AFTER_MS)} or not (${isWaiting}) as "isReady" from security_package_notices where org_id = ${orgId} and told_at is null having count(*) > 0`
      if (!first?.isReady) return null
      const hits = await tx.named('security.packages_hits')<{ id: string; severity: CodeFindingSeverity; repositoryId: string }>`
        select distinct n.advisory_id as id, n.severity, f.repository_id as "repositoryId"
        from security_package_notices n join security_finding_places s on s.org_id = n.org_id and s.source_kind = 'advisory' and s.source_rule = n.advisory_id and s.gone_at is null
          join security_findings f on f.org_id = s.org_id and f.id = s.finding_id and f.is_open join repositories r on r.org_id = f.org_id and r.id = f.repository_id and r.removed_at is null
        where n.org_id = ${orgId} and n.told_at is null`
      return { hits, people: await peopleWho(tx, 'security.manage') }
    },
    { name: 'security.packages_untold' },
  )
  if (!about) return 0
  const repositoryIds = [...new Set(about.hits.map(({ repositoryId }) => repositoryId))]
  const messages = new Map<string, { payload: { weaknesses: number; repositories: number; worst: CodeFindingSeverity }; recipients: string[] }>()
  for (const userId of repositoryIds.length > 0 ? about.people : []) {
    const { ids, problem } = await openOf(deps, { orgId, userId }, repositoryIds)
    if (problem === 'host_unavailable' && !isLast) throw new Error('the Git host does not say who may open the repositories')
    const mine = about.hits.filter(({ repositoryId }) => ids === null || ids.includes(repositoryId))
    if (mine.length === 0) continue
    const payload = {
      weaknesses: new Set(mine.map(({ id }) => id)).size, repositories: new Set(mine.map(({ repositoryId }) => repositoryId)).size,
      worst: mine.reduce<CodeFindingSeverity>((worst, { severity }) => (CODE_FINDING_SEVERITIES.indexOf(severity) < CODE_FINDING_SEVERITIES.indexOf(worst) ? severity : worst), 'low'),
    }
    const same = messages.get(JSON.stringify(payload)) ?? { payload, recipients: [] }
    messages.set(JSON.stringify(payload), { ...same, recipients: [...same.recipients, userId] })
  }
  await deps.db.withOrg(
    orgId,
    async (tx) => {
      for (const { payload, recipients } of messages.values()) await deps.notifier.notify(tx, { type: 'security.packages.hit', orgId, recipients, payload, dedupeKey: `security-packages-hit:${key}:${recipients[0]}` })
      await tx.named('security.packages_told')`
        update security_package_notices n set told_at = ${now} where n.org_id = ${orgId} and n.told_at is null and n.advisory_id = any(array(select jsonb_array_elements_text(${JSON.stringify([...new Set(about.hits.map(({ id }) => id))])}::text::jsonb)))`
      // What was repaired before anybody was told is no news any more
      await tx.named('security.packages_told_none')`delete from security_package_notices n where n.org_id = ${orgId} and n.told_at is null and n.found_at <= ${new Date(now.getTime() - TOLD_AFTER_MS)}`
    },
    { name: 'security.packages_told' },
  )
  return [...messages.values()].reduce((n, { recipients }) => n + recipients.length, 0)
}
