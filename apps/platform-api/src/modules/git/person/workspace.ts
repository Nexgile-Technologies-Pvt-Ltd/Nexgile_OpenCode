/**
 * PRQ-6: what is done in the name of somebody who works in a Cowork workspace, and for which of its repositories.
 *
 * Every question comes from a runner, for a person whom it names. The platform believes it only for somebody who is there
 * (`worksHere`, the rule of CWK-1): on the workspace's access list now, and its owner, connected to it in the last 24 hours, or the
 * one who asked for a cloud run in it. What runs in a workspace can so not act for a colleague who has a place in it and is away.
 */
import type { OrgTx } from '@nexgile/db'
import { mayThere, PULL_REQUEST_HOSTS, type PullRequestHost } from '@nexgile/platform-client'
import type { PersonGitNeed, RunnerPersonGit, RunnerPersonGitServer } from '@nexgile/platform-client/internal'
import type { PlatformConfig } from '../../../config.ts'
import { worksHere } from '../../../cowork/access.ts'
import { relayedServerUrl } from '../../../relay/workspace-git.ts'
import { runnersApiBase } from '../../../specs/code-imports/token.ts'
import { inWorkspace } from '../../../specs/code-imports/workspaces.ts'
import { isByPerson } from '../../repository-rights/rule.ts'
import { placeFor } from '../../runners/access.ts'
import { gitHostOf } from '../../runners/deliveries.ts'
import { GIT_ACCOUNTS_PATH } from '../github/identity-link.ts'
import type { PersonGit } from './service.ts'

/** Below it is each repository as `<id>.git` for pushes, and as `read/<id>.git` for fetches (proxy.ts). */
export const PERSON_PUSH_PATH = '/api/v1/git-person'
export const personPushBase = (config: Pick<PlatformConfig, 'specsAgent'>): string => `${runnersApiBase(config)}/git-person`

export interface Place {
  orgId: string
  workspaceId: string
}

/** The person in the workspace that a runner speaks for. */
export interface Worker extends Place {
  userId: string
}

export interface PersonRepository {
  id: string
  provider: PullRequestHost
  fullName: string
  cloneUrl: string
  installationId: string
  defaultBranch: string | null
  /** The address of its Git server; for GitHub the deployment's. */
  baseUrl: string
  /** Only a customer's relay reaches the server (RPO-9), where nobody can sign in from here. */
  isRelayed: boolean
}

/** The repositories of a workspace at servers with pull requests; `id`: only this one. */
export async function repositoriesHere(tx: OrgTx, gitHubUrl: string, workspaceId: string, id: string | null = null): Promise<PersonRepository[]> {
  const rows = await tx.named('git.person.workspace_repositories')<PersonRepository>`
    select r.id, r.provider, r.full_name as "fullName", r.clone_url as "cloneUrl", r.installation_id as "installationId", r.default_branch as "defaultBranch",
      case when r.provider = 'github' then ${gitHubUrl} else regexp_replace(c.base_url, '/+$', '') end as "baseUrl", c.relay_source is not null as "isRelayed"
    from workspace_repositories wr
    join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id and w.state not in ('deleting', 'deleted')
    join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id and r.removed_at is null
    join git_installations i on i.org_id = r.org_id and i.id = r.installation_id and i.removed_at is null
    left join git_token_credentials c on c.org_id = r.org_id and c.installation_id = r.installation_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and (${id}::uuid is null or r.id = ${id}::uuid) and ${inWorkspace(tx)}
      and (r.provider = 'github' or c.base_url is not null)
    order by wr.position, r.id`
  return rows.filter((r) => (PULL_REQUEST_HOSTS as readonly string[]).includes(r.provider))
}

interface Deps {
  config: Pick<PlatformConfig, 'specsAgent' | 'publicUrl'>
  people: PersonGit
  now: number
  /** An address as the runner reaches it. */
  reachable(url: string): string
}

/** Whose name counts in a workspace for the person who works in a session, and what is missing for it at each Git server. */
export async function personGitOf({ config, people, now, reachable }: Deps, tx: OrgTx, workspaceId: string, userId: string | null): Promise<RunnerPersonGit> {
  const choice = await people.choiceOf(tx, userId ?? undefined)
  // CTL-5: our bot pushes only what the people whose work it is may push themselves
  const checksPushes = await isByPerson(tx)
  const answer: RunnerPersonGit = { ...choice, isHere: false, pushBase: reachable(personPushBase(config)), accountsPage: `${config.publicUrl.replace(/\/+$/, '')}${GIT_ACCOUNTS_PATH}`, servers: [], takesByChat: true }
  if (choice.identity === 'bot' && !checksPushes) return answer
  answer.isHere = userId !== null && (await worksHere(tx, workspaceId, userId, new Date(now)))
  const who = answer.isHere ? userId : null
  const accounts = who ? await people.accountsOf(tx, who) : []
  const signIns = await people.signInsOf(tx)
  const servers = new Map<string, RunnerPersonGitServer>()
  for (const repository of await repositoriesHere(tx, people.gitHubUrl(), workspaceId)) {
    const { provider, baseUrl, id, fullName, isRelayed } = repository
    // a runner finds a server behind a relay at an address of ours, one for each connection
    const here = isRelayed ? relayedServerUrl(config, repository.installationId) : baseUrl
    let server = servers.get(here)
    if (!server) {
      const person = who && !isRelayed ? await people.nameOf(tx, who, baseUrl) : null
      const state = accounts.find((a) => a.baseUrl === baseUrl)?.state
      const canSignIn = !isRelayed && signIns.has(baseUrl)
      const isChecked = checksPushes && canSignIn
      let needs: PersonGitNeed | null = null
      if (choice.identity === 'bot' && !isChecked) needs = null
      else if (!canSignIn) needs = 'no_sign_in'
      else if (choice.identity === 'bot_with_person' && !isChecked) needs = person ? null : 'not_linked'
      else if (state !== 'valid') needs = state === 'ended' || state === 'sso' ? state : 'not_linked'
      server = { provider, host: gitHostOf(reachable(here)), baseUrl: reachable(here), readsHere: readsHere(repository) && !people.isSwitchedOff(tx.orgId, provider), ...(isChecked ? { checksPushes: true } : {}), repositories: [], person, needs: who ? needs : null }
      servers.set(here, server)
    }
    if (server.repositories.length < 100) server.repositories.push({ id, fullName, cloneUrl: reachable(isRelayed ? `${here}${repository.cloneUrl.slice(baseUrl.length)}` : repository.cloneUrl) })
  }
  answer.servers = [...servers.values()].slice(0, 20)
  return answer
}

/** One repository that the workspace fetches through us: at a server whose accesses cannot be limited to reading. */
export async function repositoryToRead(people: PersonGit, tx: OrgTx, { orgId, workspaceId }: Place, repositoryId: string): Promise<PersonRepository | null> {
  if (!people.isOn({ orgId }) && !(await isByPerson(tx))) return null
  const [repository] = await repositoriesHere(tx, people.gitHubUrl(), workspaceId, repositoryId)
  return repository && readsHere(repository) && !people.isSwitchedOff(orgId, repository.provider) ? repository : null
}

/** GitHub makes an access that only reads, so its repositories are fetched there. */
const readsHere = ({ provider, isRelayed }: Pick<PersonRepository, 'provider' | 'isRelayed'>): boolean => provider !== 'github' && !isRelayed

/** Whether the person may merge in this workspace: a push to the main branch is a merge (docs/cloud/roles.md). */
export const mayMergeHere = async (tx: OrgTx, { workspaceId, userId }: Worker): Promise<boolean> => mayThere(await placeFor(tx, workspaceId, userId), 'cowork.merge')

/** The branches that count as the main one: the runner's rule for what an agent does (`mergesChange`). */
export const isMainBranch = ({ defaultBranch }: Pick<PersonRepository, 'defaultBranch'>, branch: string): boolean => branch === 'main' || branch === 'master' || branch === defaultBranch

/** One repository for the person, or why they do nothing there: it is not in the workspace, or they are not, or may do no work there. */
export async function repositoryFor(people: PersonGit, tx: OrgTx, who: Worker, repositoryId: string, now: number): Promise<PersonRepository | null> {
  if (!(await placeFor(tx, who.workspaceId, who.userId))?.rights.length) return null
  if ((await people.choiceOf(tx, who.userId)).identity !== 'person' || !(await worksHere(tx, who.workspaceId, who.userId, new Date(now)))) return null
  const [repository] = await repositoriesHere(tx, people.gitHubUrl(), who.workspaceId, repositoryId)
  return repository && !repository.isRelayed ? repository : null
}
