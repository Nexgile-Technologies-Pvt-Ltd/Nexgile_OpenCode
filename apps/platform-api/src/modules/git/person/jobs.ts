/**
 * PRQ-6: when a person's account at a Git server ends without them, and what a day brings:
 * - they leave the organisation (or are removed): the rows go with their membership, and the servers are told;
 * - the organisation is deleted: everybody's go;
 * - they are disabled: their accounts go from every organisation, as their API tokens do;
 * - `git.person_accounts.sweep`, daily: sign-ins that nobody came back from; accounts that the choice of the organisation has no use
 *   for (a sign-in that ended in the moment of the change); and renewals that end within 14 days, so that somebody who was away
 *   for months finds their account as they left it.
 */
import type { JobRegistry } from '../../../jobs/registry.ts'
import { registerOnUserDisabled } from '../../identity/hooks.ts'
import { auditActorOf, registerOnMemberLeaving, registerOnOrgDeleted } from '../../orgs/hooks.ts'
import { HostAway } from './hosts.ts'
import { RENEW_AHEAD_MS, type PersonGit } from './service.ts'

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
      if (taken.length > 0) ctx.log.info('Git accounts of a deleted organisation ended', { event: 'git.person_accounts_org_deleted', org_id: orgId, accounts: taken.length })
    }),
    registerOnUserDisabled('git.person_accounts', async (_tx, event) => async () => people.unlinkEverywhere(event.userId, null, NOBODY, 'disabled')),
  ]
  return () => {
    for (const remove of removers) remove()
  }
}

export function registerPersonGitJobs(registry: JobRegistry, people: PersonGit): void {
  if (registry.has(PERSON_ACCOUNTS_SWEEP_JOB)) return
  registry.register(PERSON_ACCOUNTS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const now = ctx.now()
      const { signIns, useless, due } = await ctx.db.system(
        'git.person_accounts',
        async (tx) => {
          const signIns = await tx.named('git.person.sweep_sign_ins')`delete from person_git_sign_ins where expires_at <= ${now} returning 1`
          const useless = await tx.named('git.person.sweep_useless')<{ orgId: string; to: string }>`
            select distinct a.org_id as "orgId", coalesce(s.commit_identity, 'bot') as to from person_git_accounts a left join org_git_settings s on s.org_id = a.org_id
            where coalesce(s.commit_identity, 'bot') = 'bot' or (s.commit_identity = 'bot_with_person' and a.state <> 'identity') limit 1000`
          const due = await tx.named('git.person.sweep_due')<{ orgId: string; userId: string; baseUrl: string }>`
            select org_id as "orgId", user_id as "userId", base_url as "baseUrl" from person_git_accounts
            where state = 'valid' and renews_until < ${new Date(now.getTime() + RENEW_AHEAD_MS)} order by renews_until limit ${RENEWALS}`
          return { signIns: signIns.length, useless: [...useless], due: [...due] }
        },
        { name: 'git.person.sweep' },
      )
      for (const { orgId, to } of useless) {
        people.giveAllBack(await ctx.db.withOrg(orgId, (tx) => (to === 'bot' ? people.take(tx, null, {}, 'setting', { type: 'system', id: null }, NOBODY) : people.forgetAccess(tx)), { name: 'git.person.sweep_take' }))
      }
      let renewed = 0
      for (const { orgId, userId, baseUrl } of due) {
        try {
          if ('token' in (await people.renewNow({ orgId, userId }, baseUrl, AbortSignal.timeout(30_000)))) renewed++
        } catch (err) {
          // the server does not answer: there are 13 days left to ask again
          if (!(err instanceof HostAway)) throw err
        }
      }
      ctx.log.info('Git accounts of people swept', { event: 'git.person_accounts_swept', sign_ins: signIns, organisations: useless.length, due: due.length, renewed })
    },
  })
}
