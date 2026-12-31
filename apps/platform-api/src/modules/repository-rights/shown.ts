/** CTL-5: what the page Settings, Git says of the rule: which one, whom it closes something for, and which Git servers cannot say what a person may read. */
import { withEveryRepository, type Db, type OrgTx } from '@nexgile/db'
import { GIT_PROVIDERS, type GitProvider, type OrgGitSettings } from '@nexgile/platform-client'
import { serverName } from '../git/person/hosts.ts'
import { peopleLinked } from '../git/person/places.ts'
import type { PersonGit } from '../git/person/service.ts'
import { closedWorkspaces } from './places.ts'
import { chosenRule } from './rule.ts'
import { canBeAsked, serverOf, withServer } from './store.ts'

type Shown = NonNullable<OrgGitSettings['repositories']>

/** Servers with private repositories where nobody can sign in from here: an owner or admin can enter how (`no_sign_in`), or it is no kind of server that says so (`no_rights`). */
async function silentServers(tx: OrgTx, people: PersonGit): Promise<NonNullable<Shown['silent']>> {
  const signIns = await people.signInsOf(tx)
  const rows = await tx.named('repository_rights.servers')<{ provider: GitProvider; baseUrl: string; canBeAsked: boolean; repositories: number }>`
    select provider, "baseUrl", "canBeAsked", count(*)::int as repositories from (
      select r.provider, ${serverOf(tx, people.gitHubUrl())} as "baseUrl", ${canBeAsked(tx)} as "canBeAsked"
      from repositories r ${withServer(tx)} where r.org_id = ${tx.orgId} and r.private and r.removed_at is null and r.provider = any(${`{${GIT_PROVIDERS.join(',')}}`}::text[])) s
    group by 1, 2, 3 order by 2, 1 limit 1000`
  return rows
    .filter((r) => !r.canBeAsked || !signIns.has(r.baseUrl))
    .slice(0, 100)
    .map(({ provider, baseUrl, canBeAsked: can, repositories }) => ({ provider, host: serverName(baseUrl), repositories, why: can ? ('no_sign_in' as const) : ('no_rights' as const) }))
}

/** `counts`: with the numbers for whoever may change the rule: of all repositories, also those that they may not read themselves. */
export async function rightsShown({ db, personGit }: { db: Db; personGit: PersonGit }, orgId: string, counts: boolean): Promise<Shown> {
  const shown = await withEveryRepository(() => db.withOrg(
    orgId,
    async (tx): Promise<Omit<Shown, 'people'>> => ({ by: await chosenRule(tx), closedWorkspaces: counts ? await closedWorkspaces(tx) : null, silent: counts ? await silentServers(tx, personGit) : null }),
    { name: 'repository_rights.shown' },
  ))
  return { ...shown, people: counts ? await peopleLinked(db, orgId, { name: 'bot', rights: true }) : null }
}
