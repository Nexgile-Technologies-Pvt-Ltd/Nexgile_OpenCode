/**
 * CTL-5: `git.repository_rights.sweep`, every minute, for the organisations whose people see what they may read at the Git host:
 *
 * - asks the hosts again for whoever has a place in a workspace, before an answer is an hour old: a right that is lost there closes the workspace within the hour,
 *   also for somebody who keeps it open the whole day;
 * - closes what no answer holds open any more, and opens what is allowed again;
 * - where an organisation goes by its list again, or the operator switched the feature off, opens every place that was closed.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { inTurns } from './ask.ts'
import { chosenRule, repositoryRightsOn } from './rule.ts'
import { ASK_AGAIN_MS, type RepositoryRights } from './service.ts'
import { canBeAsked, serverOf, withServer } from './store.ts'

export const REPOSITORY_RIGHTS_JOB = 'git.repository_rights.sweep'
const EVERY_SECONDS = 60
const PEOPLE = 500
const AT_ONCE = 8
/** So much of a minute goes into asking; who is left comes first in the next one. */
const ASKS_MS = 40_000

/** Who has a place in a workspace whose repositories were not asked for in the last 45 minutes, those whose answer is the oldest first. Whoever has to link an account first waits as long. */
async function peopleToAsk(tx: OrgTx, gitHubUrl: string, now: Date): Promise<Array<{ userId: string; repositories: string[] }>> {
  const since = new Date(now.getTime() - ASK_AGAIN_MS)
  // One step after the other. After somebody made a thousand workspaces in one go the database believes for a minute that there are a handful. Asked in one
  // step it then held every place against every workspace, repository and use of one, and ran into its limit of 15 seconds.
  return tx.named('repository_rights.to_ask')<{ userId: string; repositories: string[] }>`
    with places as materialized (
      select user_id, workspace_id from workspace_access where org_id = ${tx.orgId} union select user_id, workspace_id from workspace_access_held where org_id = ${tx.orgId}
    ), people as materialized (
      select p.user_id, w.id as workspace_id from places p join workspaces w on w.id = p.workspace_id
      where w.kind = 'interactive' and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'
    ), works as materialized (
      select distinct p.user_id, wr.repository_id from people p join workspace_repositories wr on wr.org_id = ${tx.orgId} and wr.workspace_id = p.workspace_id
    )
    select p.user_id as "userId", array_agg(distinct r.id::text) as repositories
    from works p join repositories r on r.org_id = ${tx.orgId} and r.id = p.repository_id and r.private ${withServer(tx)}
    left join repository_rights x on x.org_id = r.org_id and x.user_id = p.user_id and x.repository_id = r.id
    left join repository_rights_looks l on l.org_id = r.org_id and l.user_id = p.user_id and l.base_url = ${serverOf(tx, gitHubUrl)}
    where ${canBeAsked(tx)} and coalesce(greatest(x.asked_at, l.asked_at), 'epoch') <= ${since} and not coalesce(l.problem in ('not_linked', 'ended', 'sso', 'no_sign_in') and l.tried_at > ${since}, false)
    group by p.user_id order by min(coalesce(greatest(x.asked_at, l.asked_at), 'epoch')), p.user_id limit ${PEOPLE}`
}

/** One organisation, now: also right after it chose the rights of each person. */
export async function sweepOrganisation(db: Db, rights: RepositoryRights, orgId: string, now: () => Date): Promise<{ asked: number; held: number; back: number }> {
  const isByPerson = repositoryRightsOn(orgId) && (await db.withOrg(orgId, chosenRule, { name: 'repository_rights.sweep_rule' })) === 'person'
  let asked = 0
  if (isByPerson) {
    const until = now().getTime() + ASKS_MS
    const people = await db.withOrg(orgId, (tx) => peopleToAsk(tx, rights.gitHubUrl(), now()), { name: 'repository_rights.sweep_people' })
    await inTurns(people, AT_ONCE, async ({ userId, repositories }) => {
      if (now().getTime() > until) return
      await rights.look({ orgId, userId }, repositories, 'now')
      asked++
    })
  }
  return { asked, ...(await rights.settle(orgId)) }
}

export function registerRepositoryRightsJobs(registry: JobRegistry, rights: RepositoryRights): void {
  if (registry.has(REPOSITORY_RIGHTS_JOB)) return
  registry.register(REPOSITORY_RIGHTS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const organisations = await ctx.db.system(
        'git.repository_rights',
        (tx) => tx.named('repository_rights.organisations')<{ id: string }>`
          select o.id from organizations o where o.deleted_at is null
            and (exists (select 1 from org_git_settings s where s.org_id = o.id and s.repositories_by = 'person') or exists (select 1 from workspace_access_held h where h.org_id = o.id)) order by o.id`,
        { name: 'repository_rights.organisations' },
      )
      const total = { asked: 0, held: 0, back: 0 }
      await inTurns(organisations, 4, async ({ id }) => {
        try {
          const done = await sweepOrganisation(ctx.db, rights, id, ctx.now)
          total.asked += done.asked
          total.held += done.held
          total.back += done.back
        } catch (err) {
          // the others are looked at all the same, and this one in a minute
          ctx.log.error('The repository rights of an organisation were not looked at', { event: 'repository_rights.sweep_failed', org_id: id, detail: err instanceof Error ? err.name : 'error' })
        }
      })
      if (total.asked + total.held + total.back > 0) ctx.log.info('Repository rights looked at', { event: 'repository_rights.swept', organisations: organisations.length, asked: total.asked, places_held: total.held, places_given_back: total.back })
    },
  })
}
