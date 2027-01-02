/**
 * CTL-5 (#2385): what our bot writes for people, where each of them goes by their own rights at the Git host (docs/cloud/repository-rights.md, "Pushes").
 *
 * The bot of an organisation may often write where the person who works in a session may not. So with that rule a session holds nothing that could push:
 * its pushes come through the platform (proxy.ts) as those in a person's name do, and go on with the bot's access once every person whose work it is may push
 * there themselves. The Git server is asked each time, with their own account, and nothing of its answer is kept.
 *
 * - **Whose work it is** the runner says: everybody who wrote what the session works on. Nobody known (a schedule, an event): the owner of the workspace,
 *   in whose name it was set up. Each of them has to be in the workspace with a right to work there.
 * - **A server that can say nothing about a person** (one behind a relay, or without a way to sign in) is left out: there an Owner let people in by name.
 */
import type { OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../../http/deps.ts'
import { isByPerson } from '../../repository-rights/rule.ts'
import { placeFor } from '../../runners/access.ts'
import { mayPersonPush } from './may-push.ts'
import type { PersonGit } from './service.ts'
import { HOST_NAMES, hostName, PersonRefusal } from './words.ts'
import { mayMergeHere, repositoriesHere, type PersonRepository, type Place } from './workspace.ts'

/** The servers that say whether a person may push there; null: nobody asks them here. */
export async function asksServers(people: PersonGit, tx: OrgTx): Promise<ReadonlySet<string> | null> {
  return (await isByPerson(tx)) ? people.signInsOf(tx) : null
}

/** One repository of the workspace at a server that is asked. */
export async function repositoryOfBot(people: PersonGit, tx: OrgTx, { workspaceId }: Place, repositoryId: string): Promise<PersonRepository | null> {
  const servers = await asksServers(people, tx)
  if (!servers) return null
  const [repository] = await repositoriesHere(tx, people.gitHubUrl(), workspaceId, repositoryId)
  return repository && !repository.isRelayed && servers.has(repository.baseUrl) ? repository : null
}

/** Whose right to write counts; null: one of them does no work in this workspace, or it has no owner who does. */
export async function writersOf(tx: OrgTx, { workspaceId }: Place, asked: readonly string[]): Promise<string[] | null> {
  const ids = [...new Set(asked)]
  if (ids.length === 0) {
    const [row] = await tx.named('git.bot.owner')<{ id: string | null }>`select owner_user_id as id from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
    if (!row?.id) return null
    ids.push(row.id)
  }
  for (const id of ids) if (!(await placeFor(tx, workspaceId, id))?.rights.length) return null
  return ids
}

/** Whether all of them may merge here: a push to the main branch is a merge. */
export async function mayAllMerge(tx: OrgTx, place: Place, writers: readonly string[]): Promise<boolean> {
  for (const userId of writers) if (!(await mayMergeHere(tx, { ...place, userId }))) return false
  return true
}

/** Asks the Git server about each of them. Throws a `PersonRefusal` with what to do, or `HostAway`. */
export async function mustMayWrite(deps: AppDeps, orgId: string, writers: readonly string[], repository: PersonRepository, asked: readonly string[] = writers): Promise<void> {
  const answers = await Promise.all(writers.map(async (userId) => ({ userId, may: await mayPersonPush(deps, { orgId, userId }, repository, 'rights') })))
  const host = hostName(repository)
  for (const { userId, may } of answers) {
    if (may === true) continue
    const isAsker = asked.length === 1 && asked[0] === userId
    const who = isAsker ? null : await nameOf(deps, orgId, userId)
    if (may === false) {
      throw new PersonRefusal(403, `${who ?? 'You'} may not push to ${repository.fullName} at ${host}, and in this organisation everybody does only what they may do there. Nothing was pushed. Somebody who manages the repository there can change that.`)
    }
    throw new PersonRefusal(403, `${accountWords(may.needs, HOST_NAMES[repository.provider], who)} Nothing was pushed.`, isAsker ? may.needs : null)
  }
}

function accountWords(needs: 'not_linked' | 'ended' | 'sso', host: string, who: string | null): string {
  const why = 'in this organisation everybody does only what they may do at the Git host'
  if (who !== null) return `${who} has to link their ${host} account${needs === 'not_linked' ? '' : ' again'} (Account, Git accounts): ${why}.`
  if (needs === 'not_linked') return `Link your ${host} account (Account, Git accounts): ${why}.`
  if (needs === 'ended') return `Link your ${host} account again (Account, Git accounts): ${host} does not take the access that you allowed any more.`
  return `Link your ${host} account again (Account, Git accounts): your organisation at ${host} wants you to sign in through its own provider first.`
}

async function nameOf(deps: AppDeps, orgId: string, userId: string): Promise<string> {
  const [row] = await deps.db.withOrg(orgId, (tx) => tx.named('git.bot.writer_name')<{ name: string }>`
    select coalesce(nullif(u.display_name, ''), u.primary_email::text) as name from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${userId}`, { name: 'git.bot.writer_name' })
  return row?.name ?? 'Somebody who wrote this'
}
