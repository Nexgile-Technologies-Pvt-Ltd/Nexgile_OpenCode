/**
 * PRQ-7: which commits of a workspace are signed, and with whose key: what a runner sets up for Git, and what is asked again before each
 * signature. The runner's word counts for nothing here but for the text of the commit and the person whom it names, who is believed
 * only while they work there (`worksHere`).
 *
 * A signature is made for a commit whose committer is the one of the key: that is what a Git server compares. In the name of a person it
 * is made with their own key, when they have one and their account at that server is linked; else with the organisation's, whose
 * account is then the committer, and the person stays the author.
 */
import type { OrgTx } from '@nexgile/db'
import type { GitProvider } from '@nexgile/platform-client'
import { KNOWN_SIGNERS_MAX, type RunnerCommitSigning, type RunnerSigningServer, type SignRefusal } from '@nexgile/platform-client/internal'
import { readCommit } from '@nexgile/shared/git/commit-text'
import type { PlatformConfig } from '../../../config.ts'
import { worksHere } from '../../../cowork/access.ts'
import { relayedServerUrl } from '../../../relay/workspace-git.ts'
import { inWorkspace } from '../../../specs/code-imports/workspaces.ts'
import { gitHostOf } from '../../runners/deliveries.ts'
import type { PersonGit } from '../person/service.ts'
import type { Place } from '../person/workspace.ts'
import { SIGNS_ON_MS, type CommitSigning, type KeyRow } from './service.ts'

export interface SignedRepository {
  id: string
  provider: GitProvider
  fullName: string
  cloneUrl: string
  installationId: string
  baseUrl: string
  isRelayed: boolean
}

/** Every repository of a workspace that has a Git server, also one that nobody signs in at. `id`: only this one. */
export async function signedRepositories(tx: OrgTx, gitHubUrl: string, workspaceId: string, id: string | null = null): Promise<SignedRepository[]> {
  return [
    ...(await tx.named('git.signing.repositories')<SignedRepository>`
      select r.id, r.provider, r.full_name as "fullName", r.clone_url as "cloneUrl", r.installation_id as "installationId",
        case when r.provider = 'github' then ${gitHubUrl} else regexp_replace(coalesce(c.base_url, substring(r.clone_url from '^https?://[^/]+')), '/+$', '') end as "baseUrl", c.relay_source is not null as "isRelayed"
      from workspace_repositories wr
      join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id and w.state not in ('deleting', 'deleted')
      join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id and r.removed_at is null
      join git_installations i on i.org_id = r.org_id and i.id = r.installation_id and i.removed_at is null
      left join git_token_credentials c on c.org_id = r.org_id and c.installation_id = r.installation_id
      where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and (${id}::uuid is null or r.id = ${id}::uuid) and ${inWorkspace(tx)} and r.clone_url ~ '^https?://'
      order by wr.position, r.id`),
  ]
}

/** One repository of the organisation, whichever workspace it is in. */
export async function signedRepository(tx: OrgTx, gitHubUrl: string, id: string): Promise<SignedRepository | null> {
  const [row] = await tx.named('git.signing.repository')<SignedRepository>`
    select r.id, r.provider, r.full_name as "fullName", r.clone_url as "cloneUrl", r.installation_id as "installationId",
      case when r.provider = 'github' then ${gitHubUrl} else regexp_replace(c.base_url, '/+$', '') end as "baseUrl", c.relay_source is not null as "isRelayed"
    from repositories r join git_installations i on i.org_id = r.org_id and i.id = r.installation_id and i.removed_at is null and i.suspended_at is null
    left join git_token_credentials c on c.org_id = r.org_id and c.installation_id = r.installation_id
    where r.org_id = ${tx.orgId} and r.id = ${id} and r.removed_at is null and not r.archived and r.clone_url ~ '^https?://' and (r.provider = 'github' or c.base_url is not null)`
  return row ? { ...row } : null
}

interface Deps {
  config: Pick<PlatformConfig, 'specsAgent'>
  people: PersonGit
  signing: CommitSigning
  now: number
  /** An address as the runner reaches it. */
  reachable(url: string): string
}

/** The person's own key and whether it signs what is in their name now: the organisation chose that, and they are in the workspace. */
async function ownKey({ people, signing, now }: Pick<Deps, 'people' | 'signing' | 'now'>, tx: OrgTx, workspaceId: string, userId: string | null): Promise<KeyRow | null> {
  if (userId === null || (await people.choiceOf(tx, userId)).identity !== 'person') return null
  const key = await signing.keyFor(tx, userId, null)
  return key && (await worksHere(tx, workspaceId, userId, new Date(now))) ? key : null
}

/** The person's account at a server, while commits are made in their name there. */
async function accountAt(people: PersonGit, tx: OrgTx, userId: string, repository: Pick<SignedRepository, 'baseUrl' | 'isRelayed'>) {
  if (repository.isRelayed) return null
  const account = (await people.accountsOf(tx, userId)).find((a) => a.baseUrl === repository.baseUrl)
  return account?.state === 'valid' ? { name: account.name, email: account.email } : null
}

export async function commitSigningOf({ config, people, signing, now, reachable }: Deps, tx: OrgTx, workspaceId: string, userId: string | null): Promise<RunnerCommitSigning> {
  const nothing: RunnerCommitSigning = { organisation: null, person: null, servers: [], signers: [] }
  if (!signing.isOn({ orgId: tx.orgId })) return nothing
  const { key } = await signing.keysOf(tx, null)
  const own = await ownKey({ people, signing, now }, tx, workspaceId, userId)
  const servers = new Map<string, RunnerSigningServer>()
  for (const repository of key || own ? await signedRepositories(tx, people.gitHubUrl(), workspaceId) : []) {
    const { provider, baseUrl, id, fullName, cloneUrl, isRelayed } = repository
    // a runner finds a server behind a relay at an address of ours, one for each connection
    const here = isRelayed ? relayedServerUrl(config, repository.installationId) : baseUrl
    let server = servers.get(here)
    if (!server) {
      server = { provider, host: gitHostOf(reachable(here)), baseUrl: reachable(here), repositories: [], person: own ? await accountAt(people, tx, userId!, repository) : null }
      servers.set(here, server)
    }
    if (server.repositories.length < 100) server.repositories.push({ id, fullName, cloneUrl: reachable(isRelayed ? `${here}${cloneUrl.slice(baseUrl.length)}` : cloneUrl) })
  }
  return {
    organisation: key ? { name: key.signerName!, email: key.signerEmail!, publicKey: key.publicKey } : null,
    person: own ? { publicKey: own.publicKey } : null,
    servers: [...servers.values()].slice(0, 20),
    signers: await signersOf(tx, workspaceId, now),
  }
}

/** Whose signatures a workspace knows as good: the organisation's keys, also those of before, and the own keys of who may open the workspace. */
async function signersOf(tx: OrgTx, workspaceId: string, now: number): Promise<RunnerCommitSigning['signers']> {
  const rows = await tx.named('git.signing.signers')<{ email: string; publicKey: string; endsAt: Date | null }>`
    select coalesce(k.signer_email, (select min(a.commit_email) from person_git_accounts a where a.org_id = k.org_id and a.user_id = k.user_id), 'no-account') as email, k.public_key as "publicKey", k.ends_at as "endsAt"
    from commit_signing_keys k
    where k.org_id = ${tx.orgId} and k.signs_from <= ${new Date(now)} and (k.user_id is null or exists (select 1 from workspace_access a where a.org_id = k.org_id and a.workspace_id = ${workspaceId} and a.user_id = k.user_id))
    order by k.user_id nulls first, k.signs_from desc limit ${KNOWN_SIGNERS_MAX}`
  // what was begun under a key is signed with it for some minutes more
  return rows.map(({ email, publicKey, endsAt }) => ({ email, publicKey, until: endsAt ? new Date(new Date(endsAt).getTime() + 2 * SIGNS_ON_MS).toISOString() : null }))
}

export type Signed = { signature: string; key: KeyRow } | { refused: SignRefusal }

/** The signature of one commit, or why there is none. */
export async function signCommit({ people, signing, now }: Pick<Deps, 'people' | 'signing' | 'now'>, tx: OrgTx, { workspaceId }: Place, ask: { userId: string | null; repositoryId: string; commit: Uint8Array }): Promise<Signed> {
  if (!signing.isOn({ orgId: tx.orgId })) return { refused: 'no_key' }
  const [repository] = await signedRepositories(tx, people.gitHubUrl(), workspaceId, ask.repositoryId)
  if (!repository) return { refused: 'not_here' }
  const commit = readCommit(ask.commit)
  if (!commit || commit.signature !== null) return { refused: 'not_a_commit' }
  const address = commit.committer.email
  const own = await ownKey({ people, signing, now }, tx, workspaceId, ask.userId)
  const isPersons = own !== null && (await accountAt(people, tx, ask.userId!, repository))?.email.toLowerCase() === address.toLowerCase()
  const key = isPersons ? own : await signing.keyFor(tx, null, address)
  if (!key) return { refused: (await signing.keyFor(tx, null, null)) || own ? 'committer' : 'no_key' }
  const signature = await signing.sign(tx, key, ask.commit)
  return signature === null ? { refused: 'no_key' } : { signature, key }
}
