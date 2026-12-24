/**
 * RPO-9 (#983): connections to a Git server inside a customer's network, which a relay there reaches (docs/adr/0032-git-through-the-relay.md).
 *
 * Such a connection is one like the others, with three differences:
 *
 * - **It has no credential.** `git_token_credentials.relay_source` names the server in the relay's file, and `relay_connection_id` the
 *   relay; what is stored as the token is a word that opens nothing. The relay adds the credential to each request.
 * - **Its repositories are those of the relay's file**, with what may be pushed to. The server's credential may reach more.
 * - **Each request goes through the relay** (`viaRelay`), so whatever reads a GitLab, a Bitbucket or a Git server here works
 *   for one inside a network as it is. `base_url` and the addresses of repositories are the ones that people use there.
 */
import type { OrgTx } from '@nexgile/db'
import { RELAY_LIMITS, type GitRelay, type RelayGitHost, type RelayGitKind, type RelayRepository } from '@nexgile/platform-client'
import { createHash } from 'node:crypto'
import { ApiError } from '../../http/errors.ts'
import { SafeFetchError, type SafeFetchOptions } from '../../http/safe-fetch.ts'
import { GIT_RELAY_FLAG, type GitRelayPort } from '../../relay/git.ts'
import { GitRelayError, type GitRelayProblem } from '../../relay/git-errors.ts'
import { bodyStays, readGitRequest, type GitRequestMethod } from '../../relay/git-requests.ts'
import { isSilent } from '../../relay/store.ts'
import { gitUsernameOf } from './bitbucket/api.ts'
import type { GitHubRepoInput } from './github/store.ts'
import { ConnectionInputError, GITLAB_GIT_USERNAME } from './gitlab.ts'
import { normaliseBaseUrl, type NormalisedBase } from './url-normalise.ts'

/** What the row of a relayed connection says, with what its relay said the last time. */
export interface RelayedCredential {
  /** Null: the relay was removed. */
  connectionId: string | null
  source: string
  kind: RelayGitKind
  /** The name of the relay's connection. */
  name: string | null
  lastSeenAt: Date | null
  /** Whether the relay still names the server, and what is wrong with it. */
  isNamed: boolean
  problem: string | null
  /** The relay takes the server's webhooks. */
  webhooks: boolean
}

/** Why requests do not come through now; null: they do. A word of `GitRelayProblem`, or a later relay's own. */
export function relayedProblem(relay: RelayedCredential, now: number): string | null {
  if (!relay.connectionId || !relay.lastSeenAt) return 'relay_missing'
  if (isSilent(relay, now)) return 'relay_away'
  return relay.isNamed ? relay.problem : 'source_not_listed'
}

/** 403 while relays for Git are turned off for the organisation. */
export function requireGitRelay(relay: Pick<GitRelayPort, 'enabled'> | undefined, orgId: string): asserts relay is Pick<GitRelayPort, 'enabled'> {
  if (!relay?.enabled(orgId)) throw new ApiError('feature_disabled', 'Git servers behind a relay are turned off for now.', { details: { flag: GIT_RELAY_FLAG } })
}

/** The relays of the organisation that name a Git server, or that were not heard of yet, with the connections that go through them. */
export async function gitRelaysOf(tx: OrgTx, now: number): Promise<GitRelay[]> {
  const rows = await tx.named('git.relays')<{ connectionId: string; name: string; lastSeenAt: Date | null; hosts: RelayGitHost[]; used: Record<string, string> | null }>`
    select r.connection_id as "connectionId", k.name, r.last_seen_at as "lastSeenAt", r.git_hosts as hosts,
      (select jsonb_object_agg(c.relay_source, c.installation_id) from git_token_credentials c where c.org_id = r.org_id and c.relay_connection_id = r.connection_id) as used
    from relays r join knowledge_connections k on k.org_id = r.org_id and k.id = r.connection_id where r.org_id = ${tx.orgId} order by lower(k.name) limit 100`
  return rows.map(({ connectionId, name, lastSeenAt, hosts, used }) => ({
    connectionId,
    name,
    lastSeenAt: lastSeenAt?.toISOString() ?? null,
    isAway: isSilent({ lastSeenAt }, now),
    servers: hosts.map((h) => ({ ref: h.ref, kind: h.kind, name: h.name, address: h.address, problem: h.problem, installationId: used?.[h.ref] ?? null })),
  }))
}

/** The relay cannot be asked now, or does not answer: the next try may come through. */
const PASSES: ReadonlySet<GitRelayProblem> = new Set(['relay_away', 'relay_missing', 'turned_off', 'busy', 'cut', 'unreachable', 'address_unknown', 'wrong_answer', 'sent_on', 'source_not_listed', 'host_not_listed'])

/** The way through a relay. `problem`: why it last did not pass a request on, which a host's client tells as an answer of the host. */
type RelayWay = NonNullable<SafeFetchOptions['via']> & { problem?: GitRelayProblem | undefined }
export const relayProblemOf = (rules: Pick<SafeFetchOptions, 'via'> | undefined): GitRelayProblem | null => (rules?.via as RelayWay | undefined)?.problem ?? null

/** A fetch that goes through the relay of the connection, for `SafeFetchOptions.via`. */
export function viaRelay(relay: GitRelayPort | undefined, orgId: string, credential: { baseUrl: string; relay: RelayedCredential }): RelayWay {
  const { connectionId, source, kind } = credential.relay
  const way: RelayWay = async (url, init) => {
    if (!relay) throw new SafeFetchError('network', new GitRelayError('turned_off').message, 'turned_off')
    // whoever asked stops waiting: no relay took the request, or its server is slower than that
    const givenUp = () => (way.problem = 'cut')
    init.signal?.addEventListener('abort', givenUp, { once: true })
    try {
      const target = url.href.startsWith(`${credential.baseUrl}/`) ? url.href.slice(credential.baseUrl.length) : null
      const request = target === null ? null : readGitRequest(kind, init.method ?? 'GET', target)
      const body = init.body === undefined || init.body === null ? null : typeof init.body === 'string' ? new TextEncoder().encode(init.body) : (init.body as Uint8Array)
      const headers = new Headers(init.headers)
      if (body && request && !(request.about === 'repository' && request.git) && body.byteLength > RELAY_LIMITS.gitJsonBytes) throw new GitRelayError('too_long')
      if (!request || (request.about === 'repository' && !request.git && !bodyStays(headers.get('content-type') ?? undefined, body))) throw new GitRelayError('request_not_allowed')
      const answer = await relay.request(orgId, connectionId, source, { method: (init.method ?? 'GET') as GitRequestMethod, path: target!, writes: request.writes, headers: Object.fromEntries(headers), body }, { signal: init.signal ?? new AbortController().signal })
      way.problem = undefined
      return new Response(answer.status === 204 || answer.status === 304 || init.method === 'HEAD' ? null : (answer.body as Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>), { status: answer.status, headers: answer.headers })
    } catch (err) {
      if (!(err instanceof GitRelayError)) throw err
      way.problem = err.problem
      if (PASSES.has(err.problem)) throw new SafeFetchError('network', err.message, err.problem)
      if (err.problem === 'too_long') throw new SafeFetchError('too_large', err.message, err.problem)
      // the relay's no is said as a server says it, so whoever asked reads it as from one
      return Response.json({ message: err.message, errors: [{ message: err.message }] }, { status: err.problem === 'credential_refused' ? 401 : err.status })
    } finally {
      init.signal?.removeEventListener('abort', givenUp)
    }
  }
  return way
}

/** What a relayed connection stores as its token: it says whose it is, for what is kept by token (the waits a server asks for), and opens nothing. */
export const relayedToken = (installationId: string): string => `relay:${installationId}`

/** What the clients of GitLab ask a token for before they write; the relay's file decides. */
const SCOPES: Readonly<Record<RelayGitKind, readonly string[]>> = { gitlab: ['api', 'read_repository', 'write_repository'], bitbucket: [], generic: ['read_repository', 'write_repository'] }

export interface RelayedServer {
  base: NormalisedBase
  kind: RelayGitKind
  username: string
  scopes: readonly string[]
  canPush: boolean
  limitReached: boolean
  repositories: readonly RelayRepository[]
}

/** The address of a server as the relay says it; Atlassian's own cloud needs no relay, and has another API. */
export function relayedBase(kind: RelayGitKind, address: string): NormalisedBase {
  const base = normaliseBaseUrl(address)
  if ('problem' in base) throw new ConnectionInputError('source', `the address in the relay's file ${base.problem}`, 'wrong_answer')
  if (kind === 'bitbucket' && base.host === 'bitbucket.org') throw new ConnectionInputError('source', 'Bitbucket Cloud is connected without a relay', 'wrong_answer')
  return base
}

/** Asks the relay for the repositories of the server. A `GitRelayError` is told as `ConnectionInputError` of `source`. */
export async function readRelayedServer(relay: GitRelayPort, orgId: string, connectionId: string | null, host: { ref: string; kind: RelayGitKind; address: string }, signal: AbortSignal): Promise<RelayedServer> {
  const base = relayedBase(host.kind, host.address)
  try {
    const { repositories, more, account } = await relay.repositories(orgId, connectionId, host.ref, { signal })
    const username = host.kind === 'gitlab' ? GITLAB_GIT_USERNAME : gitUsernameOf(account)
    return { base, kind: host.kind, username, scopes: SCOPES[host.kind], canPush: repositories.some((r) => r.push), limitReached: more, repositories }
  } catch (err) {
    if (err instanceof GitRelayError) throw new ConnectionInputError('source', err.message, err.problem)
    if (signal.aborted) throw new ConnectionInputError('source', new GitRelayError('cut').message, 'cut')
    throw err
  }
}

/** A repository as it is stored. A server without a REST API has no ids: its repositories are told apart by where they are. */
export function relayedRepo(repo: RelayRepository, server: Pick<RelayedServer, 'base' | 'kind'>, installationId: string): GitHubRepoInput & { canPush: boolean } {
  const cloneUrl = `${server.base.baseUrl}${repo.clonePath}`
  return {
    externalId: server.kind === 'generic' ? createHash('sha256').update(`${installationId}\n${cloneUrl}`).digest('hex') : `${repo.externalId}@${installationId}`,
    fullName: repo.fullName,
    defaultBranch: repo.defaultBranch,
    private: repo.private,
    archived: repo.archived,
    htmlUrl: `${server.base.baseUrl}${repo.webPath}`,
    cloneUrl,
    pushedAt: repo.pushedAt,
    canPush: repo.push,
  }
}
