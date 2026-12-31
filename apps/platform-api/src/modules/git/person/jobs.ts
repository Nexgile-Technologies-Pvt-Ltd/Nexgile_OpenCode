/**
 * PRQ-6: when a person's account at a Git server ends without them, and what a day brings:
 * - they leave the organisation (or are removed): the rows go with their membership, and the servers are told;
 * - the organisation is deleted: everybody's go;
 * - they are disabled: their accounts go from every organisation, as their API tokens do;
 * - `git.person_accounts.sweep`, daily: sign-ins that nobody came back from; accounts that the choice of the organisation has no use
 *   for (a sign-in that ended in the moment of the change); accounts at servers that the organisation has no connection to any more
 *   (GitHub's App was uninstalled at GitHub); and renewals that end within 14 days, so that somebody who was away for months finds
 *   their account as they left it. The commits that are shown with their names go here too (commits.ts).
 */
import type { AppDeps } from '../../../http/deps.ts'
import type { JobRegistry } from '../../../jobs/registry.ts'
import { registerOnUserDisabled } from '../../identity/hooks.ts'
import { auditActorOf, registerOnMemberLeaving, registerOnOrgDeleted } from '../../orgs/hooks.ts'
import { dropCommits } from './commits.ts'
import { HostAway } from './hosts.ts'
import { RENEW_AHEAD_MS, type PersonGit } from './service.ts'
import { leaveServers } from './sign-ins.ts'

export const PERSON_ACCOUNTS_SWEEP_JOB = 'git.person_accounts.sweep'
const EVERY_SECONDS = 86_400
const RENEWALS = 500
const NOBODY = { requestId: null, ip: null, userAgent: null }

export function registerPersonGitHooks(people: PersonGit): () => void {
  const removers = [
    // read while the membership is there, since the rows go with it
    registerOnMemberLeaving('git.person_accounts', async (tx, { userId }) => {
      const taken = await people.takeQuietly(tx, userId)
      if (taken.length === 0) return null
      return async (tx, event) => {
        for (const { provider } of taken) await people.recordGone(event.audit, tx, userId, provider, 'left', auditActorOf(event), event.actor)
        people.giveAllBack(taken.flatMap((t) => (t.back ? [t.back] : [])))
      }
    }),
    registerOnOrgDeleted('git.person_accounts', async (orgId, ctx) => {
      const taken = await ctx.db.withOrg(orgId, (tx) => people.take(tx, null, {}, 'org_deleted', { type: 'system', id: null }, NOBODY), { name: 'git.person.org_deleted' })
      people.giveAllBack(taken)
      await ctx.db.withOrg(orgId, (tx) => tx.named('git.person.apps_org_deleted')`delete from git_person_apps where org_id = ${tx.orgId}`, { name: 'git.person.org_deleted_apps' })
      if (taken.length > 0) ctx.log.info('Git accounts of a deleted organisation ended', { event: 'git.person_accounts_org_deleted', org_id: orgId, accounts: taken.length })
    }),
    registerOnUserDisabled('git.person_accounts', async (_tx, event) => async () => people.unlinkEverywhere(event.userId, null, NOBODY, 'disabled')),
  ]
  return () => {
    for (const remove of removers) remove()
  }
}

export function registerPersonGitJobs(registry: JobRegistry, deps: Pick<AppDeps, 'personGit' | 'auditSink'>): void {
  const people = deps.personGit
  if (registry.has(PERSON_ACCOUNTS_SWEEP_JOB)) return
  registry.register(PERSON_ACCOUNTS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const now = ctx.now()
      const { signIns, useless, left, due, commits } = await ctx.db.system(
        'git.person_accounts',
        async (tx) => {
          const signIns = await tx.named('git.person.sweep_sign_ins')`delete from person_git_sign_ins where expires_at <= ${now} returning 1`
          const useless = await tx.named('git.person.sweep_useless')<{ orgId: string; to: string }>`
            select distinct a.org_id as "orgId", coalesce(s.commit_identity, 'bot') as to from person_git_accounts a left join org_git_settings s on s.org_id = a.org_id
            where coalesce(s.repositories_by, 'list') <> 'person' and (coalesce(s.commit_identity, 'bot') = 'bot' or (s.commit_identity = 'bot_with_person' and a.state <> 'identity')) limit 1000`
          const left = await tx.named('git.person.sweep_left')<{ orgId: string }>`
            select distinct k.org_id as "orgId" from (select org_id, provider, base_url from person_git_accounts union select org_id, provider, base_url from git_person_apps) k
            where not exists (
              select 1 from git_installations i left join git_token_credentials c on c.org_id = i.org_id and c.installation_id = i.id
              where i.org_id = k.org_id and i.removed_at is null and i.provider = k.provider and (k.provider = 'github' or (regexp_replace(c.base_url, '/+$', '') = k.base_url and c.relay_source is null)))
            limit 1000`
          const due = await tx.named('git.person.sweep_due')<{ orgId: string; userId: string; baseUrl: string }>`
            select org_id as "orgId", user_id as "userId", base_url as "baseUrl" from person_git_accounts
            where state = 'valid' and renews_until < ${new Date(now.getTime() + RENEW_AHEAD_MS)} order by renews_until limit ${RENEWALS}`
          return { signIns: signIns.length, useless: [...useless], left: [...left], due: [...due], commits: await dropCommits(tx, now) }
        },
        { name: 'git.person.sweep' },
      )
      for (const { orgId, to } of useless) {
        people.giveAllBack(await ctx.db.withOrg(orgId, (tx) => (to === 'bot' ? people.take(tx, null, {}, 'setting', { type: 'system', id: null }, NOBODY) : people.forgetAccess(tx)), { name: 'git.person.sweep_take' }))
      }
      for (const { orgId } of left) people.giveAllBack(await ctx.db.withOrg(orgId, (tx) => leaveServers(deps, tx, { type: 'system', id: null }, NOBODY), { name: 'git.person.sweep_left' }))
      let renewed = 0
      for (const { orgId, userId, baseUrl } of due) {
        try {
          if ('token' in (await people.renewNow({ orgId, userId }, baseUrl, AbortSignal.timeout(30_000)))) renewed++
        } catch (err) {
          // the server does not answer: there are 13 days left to ask again
          if (!(err instanceof HostAway)) throw err
        }
      }
      ctx.log.info('Git accounts of people swept', { event: 'git.person_accounts_swept', sign_ins: signIns, organisations: useless.length, left: left.length, due: due.length, renewed, commits })
    },
  })
}
