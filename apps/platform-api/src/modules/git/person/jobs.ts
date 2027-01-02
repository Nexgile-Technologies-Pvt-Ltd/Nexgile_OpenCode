/**
 * PRQ-6: when a person's account at a Git server ends without them, and what a day brings:
 * - they leave the organisation (or are removed): the rows go with their membership, and the servers are told;
 * - the organisation is deleted: everybody's go;
 * - they are disabled: their accounts go from every organisation, as their API tokens do;
 * - `git.person_accounts.sweep`, daily: sign-ins that nobody came back from, and the commits that are shown with their names
 *   (commits.ts). It orders `git.person_accounts.look_after` for each organisation that has something to do, and does none of it
 *   itself: an organisation whose own key is away, or whose server says nothing, holds up no other one (LST);
 * - `git.person_accounts.look_after`, of one organisation: accounts that its choice has no use for (a sign-in that ended in the
 *   moment of the change); accounts at servers that it has no connection to any more (GitHub's App was uninstalled at GitHub); and
 *   renewals that end within 14 days, so that somebody who was away for months finds their account as they left it.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { isOpenOrg, unlessHalted } from '../../../authz/halted.ts'
import type { AppDeps } from '../../../http/deps.ts'
import type { JobPlaces, JobRegistry } from '../../../jobs/registry.ts'
import { registerOnUserDisabled } from '../../identity/hooks.ts'
import { isOwnKeyAway } from '../../keys/provider.ts'
import { auditActorOf, registerOnMemberLeaving, registerOnOrgDeleted } from '../../orgs/hooks.ts'
import { inTurns } from '../../repository-rights/ask.ts'
import { dropCommits } from './commits.ts'
import { HostAway } from './hosts.ts'
import { type PersonGit, RENEW_AHEAD_MS, type Taken } from './service.ts'
import { leaveServers } from './sign-ins.ts'

export const PERSON_ACCOUNTS_SWEEP_JOB = 'git.person_accounts.sweep'
export const PERSON_ACCOUNTS_ORG_JOB = 'git.person_accounts.look_after'
const EVERY_SECONDS = 86_400
/** Of one organisation in a day. Who is left has 13 more days. */
const RENEWALS = 2_000
const SERVERS_AT_ONCE = 8
const PEOPLE_AT_ONCE = 4
/** So long one server of an organisation is asked in a day. One that says nothing takes half a minute for each of its people. */
const ASKS_MS = 120_000
const ONE_MS = 30_000
const AT_SERVERS: JobPlaces = { most: (concurrency) => Math.max(1, Math.ceil(concurrency / 4)), isWaiting: true }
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

/** In a question over `person_git_accounts a` with its organisation's `org_git_settings s`: the choice has no use for the account, or none for its access. */
const isUseless = (tx: Pick<Tx, 'fragment'>): SqlFragment =>
  tx.fragment`coalesce(s.repositories_by, 'list') <> 'person' and (coalesce(s.commit_identity, 'bot') = 'bot' or (s.commit_identity = 'bot_with_person' and a.state <> 'identity'))`
const isDue = (tx: Pick<Tx, 'fragment'>, now: Date): SqlFragment => tx.fragment`a.state = 'valid' and a.renews_until < ${new Date(now.getTime() + RENEW_AHEAD_MS)}`

/** What the organisation's choice has no use for, to be given back at its servers. */
async function takeUseless(people: PersonGit, tx: OrgTx): Promise<Taken[]> {
  const [useless] = await tx.named('git.person.useless_of')<{ to: string }>`
    select coalesce(s.commit_identity, 'bot') as to from person_git_accounts a left join org_git_settings s on s.org_id = a.org_id where a.org_id = ${tx.orgId} and ${isUseless(tx)} limit 1`
  if (!useless) return []
  return useless.to === 'bot' ? people.take(tx, null, {}, 'setting', { type: 'system', id: null }, NOBODY) : people.forgetAccess(tx)
}

export function registerPersonGitJobs(registry: JobRegistry, deps: Pick<AppDeps, 'personGit' | 'auditSink'>, { asksMs = ASKS_MS } = {}): void {
  const people = deps.personGit
  if (registry.has(PERSON_ACCOUNTS_SWEEP_JOB)) return
  registry.register(PERSON_ACCOUNTS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const now = ctx.now()
      const { signIns, organisations, commits } = await ctx.db.system(
        'git.person_accounts',
        async (tx) => {
          const signIns = await tx.named('git.person.sweep_sign_ins')`delete from person_git_sign_ins where expires_at <= ${now} returning 1`
          const organisations = await tx.named('git.person.sweep_orgs')<{ orgId: string }>`
            select k.org_id as "orgId" from (
              select a.org_id from person_git_accounts a left join org_git_settings s on s.org_id = a.org_id where (${isUseless(tx)}) or (${isDue(tx, now)})
              union
              select k.org_id from (select org_id, provider, base_url from person_git_accounts union select org_id, provider, base_url from git_person_apps) k
              where not exists (
                select 1 from git_installations i left join git_token_credentials c on c.org_id = i.org_id and c.installation_id = i.id
                where i.org_id = k.org_id and i.removed_at is null and i.provider = k.provider and (k.provider = 'github' or (regexp_replace(c.base_url, '/+$', '') = k.base_url and c.relay_source is null)))
            ) k where ${isOpenOrg(tx, tx.fragment`k.org_id`)}`
          return { signIns: signIns.length, organisations: [...organisations], commits: await dropCommits(tx, now) }
        },
        { name: 'git.person.sweep' },
      )
      const day = now.toISOString().slice(0, 10)
      for (const { orgId } of organisations) await ctx.queue.enqueue({ kind: PERSON_ACCOUNTS_ORG_JOB, orgId, payload: {}, maxAttempts: 3, dedupeKey: `${PERSON_ACCOUNTS_ORG_JOB}:${orgId}:${day}` })
      ctx.log.info('Git accounts of people swept', { event: 'git.person_accounts_swept', sign_ins: signIns, organisations: organisations.length, commits })
    },
  })
  registry.register(PERSON_ACCOUNTS_ORG_JOB, {
    samplePayload: {},
    places: AT_SERVERS,
    maxAttempts: 3,
    handler: unlessHalted(async (_payload, ctx) => {
      const orgId = ctx.orgId!
      people.giveAllBack(await ctx.db.withOrg(orgId, (tx) => takeUseless(people, tx), { name: 'git.person.sweep_take' }))
      people.giveAllBack(await ctx.db.withOrg(orgId, (tx) => leaveServers(deps, tx, { type: 'system', id: null }, NOBODY), { name: 'git.person.sweep_left' }))
      const due = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('git.person.due_of')<{ userId: string; baseUrl: string }>`
          select a.user_id as "userId", a.base_url as "baseUrl" from person_git_accounts a where a.org_id = ${tx.orgId} and ${isDue(tx, ctx.now())} order by a.renews_until limit ${RENEWALS}`,
        { name: 'git.person.due_of' },
      )
      const count = { renewed: 0, away: 0, failed: 0 }
      let keyAway: unknown = null
      await inTurns([...Map.groupBy(due, (one) => one.baseUrl)], SERVERS_AT_ONCE, async ([baseUrl, those]) => {
        const until = performance.now() + asksMs
        await inTurns(those, PEOPLE_AT_ONCE, async ({ userId }) => {
          if (keyAway || ctx.signal.aborted || performance.now() > until) return
          try {
            if ('token' in (await people.renewNow({ orgId, userId }, baseUrl, AbortSignal.timeout(ONE_MS)))) count.renewed++
          } catch (err) {
            // nobody's account opens without the organisation's key
            if (isOwnKeyAway(err)) return void (keyAway = err)
            // the server does not answer: there are 13 days left to ask again
            if (err instanceof HostAway) return void count.away++
            count.failed++
            ctx.log.error('A Git account of a person could not be renewed', { event: 'git.person_account_not_renewed', org_id: orgId, user_id: userId, err })
          }
        })
      })
      // the worker comes back when the key is there
      if (keyAway) throw keyAway
      ctx.log.info('Git accounts of an organisation looked after', { event: 'git.person_accounts_looked_after', org_id: orgId, due: due.length, ...count })
    }),
  })
}
