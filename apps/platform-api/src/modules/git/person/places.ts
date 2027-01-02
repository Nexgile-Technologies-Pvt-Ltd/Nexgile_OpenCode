/**
 * PRQ-6: what the pages show: the Git servers of a person's organisations with their account at each (Account, Git accounts), and
 * how many people have linked one (Settings, Git).
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { PULL_REQUEST_HOSTS, type CommitIdentity, type PersonGitOrganisation, type PersonGitPlace, type PullRequestHost } from '@nexgile/platform-client'
import { acrossOrganisations, memberMay } from '../../../authz/own-roles.ts'
import type { Notifier } from '../../../notifications/notify.ts'
import { GIT_ACCOUNTS_PATH } from '../github/identity-link.ts'
import { serverName } from './hosts.ts'
import type { CommitChoice, LinkEnd, PersonGit, Who } from './service.ts'
import { isByPerson } from '../../repository-rights/rule.ts'
import { keyPageOf } from '../signing/hosts.ts'
import type { CommitSigning } from '../signing/service.ts'

/** Where the browser goes from a Git server's sign-in page. `for=commits` tells the page that it was not for what agents read (BRN-4). */
export const linkEndLocation = (end: LinkEnd): string => `${GIT_ACCOUNTS_PATH}?${'linked' in end ? `linked=${end.linked}` : `error=${end.error}`}&for=commits`

/** A person who left an organisation, or whose organisation is gone, finds nothing there. */
export async function isMember(db: Db, who: Who): Promise<boolean> {
  const rows = await db.withUser(
    who.userId,
    (tx) => tx.named('git.person.is_member')`select 1 from memberships m join organizations o on o.id = m.org_id where m.org_id = ${who.orgId} and m.user_id = ${who.userId} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null`,
    { name: 'git.person.is_member' },
  )
  return rows.length > 0
}

/** The Git servers of the organisation that are reached from here, one for each address: several connections may be at one. */
export async function serversOf(tx: OrgTx, gitHubUrl: string): Promise<Array<{ provider: PullRequestHost; baseUrl: string }>> {
  const rows = await tx.named('git.person.servers')<{ provider: PullRequestHost; baseUrl: string }>`
    select distinct i.provider, case when i.provider = 'github' then ${gitHubUrl} else c.base_url end as "baseUrl"
    from git_installations i left join git_token_credentials c on c.org_id = i.org_id and c.installation_id = i.id
    where i.org_id = ${tx.orgId} and i.removed_at is null and (i.provider = 'github' or (c.base_url is not null and c.relay_source is null))
    order by 1, 2 limit 100`
  return rows.filter((r) => (PULL_REQUEST_HOSTS as readonly string[]).includes(r.provider)).map((r) => ({ provider: r.provider, baseUrl: r.baseUrl.replace(/\/+$/, '') }))
}

async function placesOf(tx: OrgTx, people: PersonGit, userId: string): Promise<PersonGitPlace[]> {
  const [accounts, signIns] = [await people.accountsOf(tx, userId), await people.signInsOf(tx)]
  const places: PersonGitPlace[] = []
  for (const { provider, baseUrl } of await serversOf(tx, people.gitHubUrl())) {
    const account = accounts.find((a) => a.baseUrl === baseUrl)
    const person = account ? { login: account.login, name: account.name, email: account.email } : await people.nameOf(tx, userId, baseUrl)
    places.push({
      provider, baseUrl, host: serverName(baseUrl), canSignIn: signIns.has(baseUrl), person,
      accountId: account?.rowId ?? null, state: account?.state ?? null, linkedAt: account?.linkedAt.toISOString() ?? null,
    })
  }
  return places
}

/** The person's organisations that put their people's names on commits, or show each of them what they may read at the Git host. */
export async function gitOrganisationsOf(db: Db, people: PersonGit, signing: CommitSigning, userId: string): Promise<PersonGitOrganisation[]> {
  const orgs = await db.withUser(
    userId,
    (tx) => tx.named('git.person.organisations')<{ id: string; slug: string; name: string; personal: boolean }>`
      select o.id, o.slug, o.name, o.personal from memberships m join organizations o on o.id = m.org_id where m.user_id = ${userId} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null order by o.name, o.id limit 1000`,
    { name: 'git.person.organisations' },
  )
  const out: PersonGitOrganisation[] = []
  for (const org of orgs) {
    const found = await db.withOrg(
      org.id,
      async (tx) => {
        const choice = await people.choiceOf(tx, userId)
        const byPerson = await isByPerson(tx)
        if (choice.identity === 'bot' && !byPerson) return null
        const signs = choice.identity === 'person' && signing.isOn({ orgId: org.id, userId })
        const own = signs ? await signing.keysOf(tx, userId) : null
        const places = await placesOf(tx, people, userId)
        return {
          ...org, ...choice, ...(byPerson ? { repositoriesByPerson: true as const } : {}), places: own ? places.map((p) => ({ ...p, signature: own.key?.checks[p.baseUrl] ?? null, keyPage: keyPageOf(p.provider, p.baseUrl) })) : places,
          ...(own ? { signing: signing.shown(own, await signing.commentFor(tx)) } : {}),
        }
      },
      { userId, name: 'git.person.places' },
    )
    if (found) out.push(found)
  }
  return out
}

/** What people's accounts are for: whose name stands on commits, and whether each of them sees what they may read at the Git host (CTL-5). */
export interface AccountsFor {
  name: CommitIdentity
  rights: boolean
}

/**
 * `m` (a membership) has linked an account that is enough: with the person's name, or to ask what they may read, one whose access works, else any. The GitHub
 * account that somebody linked for what agents read (BRN-4) is enough for all but the name. `at`: at this server, not only at some.
 */
const isLinked = (tx: Tx, use: AccountsFor, at: string | null = null) => tx.fragment`(
  exists (select 1 from person_git_accounts a where a.org_id = m.org_id and a.user_id = m.user_id and (a.state = 'valid' or ${use.name !== 'person' && !use.rights}) and (${at}::text is null or a.base_url = ${at}::text))
  or (${use.name !== 'person' && at === null} and exists (select 1 from user_git_identities i where i.user_id = m.user_id)))`

/** `m` works with code in a workspace: what they do there becomes commits. */
const worksWithCode = (tx: Tx, orgId: string) => memberMay({ fragment: tx.fragment, orgId }, ['cowork.threads.start', 'cowork.approve', 'cowork.files.change', 'cowork.terminal'])
/** Whoever needs an account for it: everybody sees repositories. */
const needsOne = (tx: Tx, orgId: string, use: AccountsFor) => (use.rights ? tx.fragment`true` : worksWithCode(tx, orgId))

/**
 * How many of those who need an account have linked one. Whom a person linked for BRN-4 is theirs alone to see, so
 * this counts across people, and says no name.
 */
export async function peopleLinked(db: Db, orgId: string, use: AccountsFor): Promise<{ linked: number; total: number }> {
  const [row] = await db.system(
    'git.person_accounts',
    async (tx) => {
      await acrossOrganisations(tx, [orgId])
      return tx.named('git.person.count')<{ linked: number; total: number }>`
        select count(*)::int as total, count(*) filter (where ${isLinked(tx, use)})::int as linked from memberships m where m.org_id = ${orgId} and ${needsOne(tx, orgId, use)}`
    },
    { name: 'git.person.count' },
  )
  return row ?? { linked: 0, total: 0 }
}

const ASKED_AT_ONCE = 100

/**
 * Asks the others to link an account, in the app and by email: after the organisation chose the name of the person, when an Owner or
 * Admin reminds them, and (`at`) when people can sign in at one more server. Nobody is asked twice in a day for the same. Answers how
 * many were asked now.
 */
export async function askTheOthers(deps: { db: Db; notifier: Notifier; now(): number }, people: PersonGit, who: Who, use: AccountsFor, at: string | null = null): Promise<number> {
  const { db, notifier, now } = deps
  const servers = await db.withOrg(
    who.orgId,
    async (tx) => {
      const signIns = await people.signInsOf(tx)
      return (await serversOf(tx, people.gitHubUrl())).filter(({ baseUrl }) => signIns.has(baseUrl) && (at === null || baseUrl === at)).map(({ baseUrl }) => serverName(baseUrl))
    },
    { userId: who.userId, name: 'git.person.servers' },
  )
  if (servers.length === 0) return 0
  const others = await db.system(
    'git.person_accounts',
    async (tx) => {
      await acrossOrganisations(tx, [who.orgId])
      return tx.named('git.person.others')<{ userId: string }>`
        select m.user_id as "userId" from memberships m where m.org_id = ${who.orgId} and ${needsOne(tx, who.orgId, use)} and not ${isLinked(tx, use, at)} order by m.user_id`
    },
    { name: 'git.person.others' },
  )
  const day = new Date(now()).toISOString().slice(0, 10)
  let asked = 0
  for (let from = 0; from < others.length; from += ASKED_AT_ONCE) {
    const told = await db.withOrg(
      who.orgId,
      (tx) => notifier.notify(tx, {
        type: 'git.account_needed', orgId: tx.orgId, recipients: others.slice(from, from + ASKED_AT_ONCE).map((o) => o.userId),
        payload: { why: 'asked', host: servers[0]!, ...(servers.length > 1 ? { several: true as const } : {}), ...(use.rights ? { rights: true as const } : {}) }, dedupeKey: `git.account_needed:${tx.orgId}:${day}${at === null ? '' : `:${at}`}`,
      }),
      { userId: who.userId, name: 'git.person.ask' },
    )
    asked += Math.max(told.created, told.queuedEmails)
  }
  return asked
}
