/**
 * RPO-9 (#983): the address where a workspace finds a Git server that only a relay reaches (docs/adr/0032-git-through-the-relay.md).
 *
 * `/api/v1/git-relay/<connection>` stands for the server's own address: what follows is a path of that server, for Git and for its REST
 * API. So a runner needs nothing of its own for a relay: it gets this address, and a token that it knows how to send.
 *
 * - **Who asks** is the runner of a workspace: the token is the one that opens the imports of the workspace (code-imports/token.ts). It
 *   says organisation and workspace; which repositories it opens is read from the rows for each request.
 * - **What it may ask** is what the relay would do: `readGitRequest` reads the request here as there, so a no costs no way to the relay.
 * - **Text gives no orders.** GitLab does what a line such as `/merge` says; from a workspace it is only text (`withoutOrders`).
 * - **Nothing is kept here.** A clone passes through as the reader takes it (git-stream.ts), and a push waits in object storage only until
 *   the relay fetched it.
 *
 * The route is no part of the client's contract, because its path is the Git server's.
 */
import type { OrgTx } from '@nexgile/db'
import { RELAY_LIMITS } from '@nexgile/platform-client'
import { withoutDecidingActions } from '@nexgile/shared/threads/quick-actions'
import type { Context, Hono } from 'hono'
import type { PlatformConfig } from '../config.ts'
import type { AppEnv } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { credentialOf } from '../modules/git/token-store.ts'
import { readImportToken, runnersApiBase } from '../specs/code-imports/token.ts'
import { GitRelayError } from './git-errors.ts'
import { bodyStays, clonePathOf, readGitRequest, type GitRequest, type GitRequestMethod } from './git-requests.ts'
import { gitRefusal, withLastWord } from './git-wire.ts'
import { networkOf } from '../http/middleware/client-ip.ts'

export const GIT_RELAY_PATH = '/api/v1/git-relay'
export const GIT_RELAY_ROUTE_ID = 'git.relay'
/** Runners of many workspaces may share an address. */
export const GIT_RELAY_PER_ADDRESS_MINUTE = 3_000
export const GIT_RELAY_PER_WORKSPACE_MINUTE = 600
/** What a request of the REST API may send along. */
export const GIT_RELAY_API_BODY_BYTES = 1024 * 1024
/** For so long a Git server may say nothing: it counts the objects of a large repository before it sends the first. */
const SILENCE_SECONDS = 255

/** Where the runners of a workspace find the server of a connection. */
export const relayedServerUrl = (config: Pick<PlatformConfig, 'specsAgent'>, installationId: string): string => `${runnersApiBase(config)}/git-relay/${installationId}`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MEANT_FOR_RUNNERS = 'This address is for the runners of a workspace, which have a token for it.'
const NOT_HERE = 'This workspace has no such repository behind a relay.'
const READ_ONLY = 'The relay allows reading this repository only: nothing can be pushed to it, and no merge request can be made.'

/** Git sends the token as a password; the clients of GitLab and Bitbucket each have a header of their own. */
function tokenIn(headers: Headers): string {
  const authorization = headers.get('authorization') ?? ''
  const basic = /^basic ([A-Za-z0-9+/=]{1,3000})$/i.exec(authorization)
  if (basic) {
    const given = Buffer.from(basic[1]!, 'base64').toString('utf8')
    return given.slice(given.indexOf(':') + 1)
  }
  return /^bearer (\S{1,3000})$/i.exec(authorization)?.[1] ?? headers.get('private-token') ?? ''
}

interface Listed {
  fullName: string
  /** Its clone address below the server's. */
  clonePath: string
  externalId: string
  canPush: boolean
}

/** The relayed connection with its repositories in the workspace; null: the workspace has none of it. */
async function serverFor(tx: OrgTx, workspaceId: string, installationId: string) {
  const credential = await credentialOf(tx, installationId)
  if (!credential?.relay) return null
  const listed = await tx.named('relay.workspace_repositories')<Listed>`
    select r.full_name as "fullName", substr(r.clone_url, length(${credential.baseUrl}) + 1) as "clonePath", r.external_id as "externalId", coalesce(r.can_push, false) as "canPush"
    from workspace_repositories wr
    join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id and w.state not in ('deleting', 'deleted')
    join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id and r.removed_at is null
    join git_installations i on i.id = r.installation_id and i.removed_at is null
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and r.installation_id = ${installationId}`
  return listed.length > 0 ? { ...credential.relay, listed } : null
}

/** GitLab and Bitbucket take a name in any letters, and a server of another kind only as it is written. */
function repositoryOf(request: Extract<GitRequest, { about: 'repository' }>, kind: string, listed: readonly Listed[]): Listed | undefined {
  if (request.projectId !== null) return listed.find((r) => r.externalId.split('@')[0] === String(request.projectId))
  const asked = request.repository
  // the name of one on a server of another kind says nothing about a `.git` at the end of its address
  if (kind === 'generic') return listed.find((r) => r.clonePath === clonePathOf(kind, asked))
  return listed.find((r) => r.fullName.toLowerCase() === asked.toLowerCase())
}

/** What was asked for as far as the path tells, for a no in words that the asker shows. */
function wayToSayNo(method: string, target: string): (status: number, text: string, headers?: Record<string, string>) => Response {
  const git = /\/(?:info\/refs\?service=(git-(?:upload|receive)-pack)|(git-(?:upload|receive)-pack))$/.exec(target)
  const service = (git?.[1] ?? git?.[2]) as 'git-upload-pack' | 'git-receive-pack' | undefined
  // whoever sends too much is still sending, and Git looks at nothing but the number of an answer that comes before it is done
  if (service) return (status, text, headers) => gitRefusal(service, method === 'GET' || status === 413, status, text, headers)
  return (status, text, headers) => Response.json({ message: text, errors: [{ message: text }] }, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

async function answered(deps: AppDeps, c: Context<AppEnv>): Promise<Response> {
  const { raw } = c.req
  const method = raw.method
  const url = new URL(raw.url)
  const [, installationId = '', below = ''] = /^\/api\/v1\/git-relay\/([^/]+)(\/.*)$/.exec(url.pathname) ?? []
  const target = `${below}${url.search}`
  const no = wayToSayNo(method, target)

  const tooMany = async (key: string, limit: number): Promise<Response | null> => {
    const hit = await deps.rateLimitStore.hit(`git.relay:${key}`, limit, 60)
    if (hit.allowed) return null
    deps.metrics.rateLimitRefusals.inc({ route: GIT_RELAY_ROUTE_ID })
    return no(429, 'Too many requests to the relay. Try again in a minute.', { 'Retry-After': String(Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))) })
  }
  const flooded = await tooMany(`ip:${networkOf(c.get('clientIp'))}`, GIT_RELAY_PER_ADDRESS_MINUTE)
  if (flooded) return flooded

  const token = tokenIn(raw.headers)
  const claims = token ? await readImportToken(deps.keys, deps.config.publicUrl, token, deps.now()) : null
  // the first no of an exchange asks Git for its credential
  if (!claims) return new Response(`${MEANT_FOR_RUNNERS}\n`, { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Nexgile relay", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  c.set('spanAttributes', { ...c.get('spanAttributes'), org_id: claims.orgId, workspace_id: claims.workspaceId })
  const busy = await tooMany(`workspace:${claims.workspaceId}`, GIT_RELAY_PER_WORKSPACE_MINUTE)
  if (busy) return busy

  const git = deps.relays.git
  if (!git.enabled(claims.orgId)) return no(503, new GitRelayError('turned_off').message)
  const server = UUID.test(installationId) ? await deps.db.withOrg(claims.orgId, (tx) => serverFor(tx, claims.workspaceId, installationId), { name: 'relay.workspace_git' }) : null
  if (!server) return no(404, NOT_HERE)
  if (/\/info\/lfs\//.test(url.pathname)) return no(501, 'Files in Git LFS do not go through the relay.')
  const request = readGitRequest(server.kind, method, target)
  // PRQ-9: only a rule of the organisation approves, and platform-api asks for that itself
  if (!request || (request.about === 'repository' && request.approves)) return no(403, new GitRelayError('request_not_allowed').message)
  const repository = request.about === 'repository' ? repositoryOf(request, server.kind, server.listed) : null
  if (request.about === 'repository' && !repository) return no(404, NOT_HERE)
  if (request.writes && !repository?.canPush) return no(403, READ_ONLY)

  const service = request.about === 'repository' ? request.git : null
  const longest = service ? RELAY_LIMITS.gitBodyBytes : GIT_RELAY_API_BODY_BYTES
  if (Number(raw.headers.get('content-length') ?? 0) > longest) return no(413, new GitRelayError('too_long').message)
  let body: Uint8Array | ReadableStream<Uint8Array> | null = raw.body as ReadableStream<Uint8Array> | null
  if (body && !service) {
    body = await shortBody(body as ReadableStream<Uint8Array>, longest)
    if (!body) return no(413, new GitRelayError('too_long').message)
    if (!bodyStays(raw.headers.get('content-type') ?? undefined, body)) return no(403, new GitRelayError('request_not_allowed').message)
    if (server.kind === 'gitlab') body = withoutOrders(body)
  }

  c.env?.allowSilence?.(SILENCE_SECONDS)
  try {
    const answer = await git.request(claims.orgId, server.connectionId, server.source, {
      method: method as GitRequestMethod,
      path: request.about === 'repository' ? request.path(server.kind === 'generic' ? request.repository : repository!.fullName) : request.path,
      writes: request.writes,
      headers: Object.fromEntries(raw.headers),
      body,
    }, { signal: raw.signal })
    if (answer.status === 204 || answer.status === 304) return new Response(null, { status: answer.status, headers: answer.headers })
    const told = answer.body instanceof ReadableStream && service && method === 'POST' && answer.status === 200 ? withLastWord(answer.body, service) : answer.body
    return new Response(told as Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>, { status: answer.status, headers: { 'cache-control': 'no-store', ...answer.headers } })
  } catch (err) {
    if (raw.signal.aborted) return no(499, new GitRelayError('cut').message)
    if (!(err instanceof GitRelayError)) throw err
    return no(err.status, err.message, err.status === 503 ? { 'Retry-After': '30' } : {})
  }
}

/**
 * A note or a description from a workspace, where GitLab takes a line such as `/approve` or `/merge` as an order: the line says the same, and orders
 * nothing. The path alone does not tell it (`request.approves`). What goes on is what was read here, and not bytes that somebody else may read otherwise.
 */
function withoutOrders(body: Uint8Array): Uint8Array {
  if (body.byteLength === 0) return body
  const sent = JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>
  for (const key of ['body', 'description']) if (typeof sent[key] === 'string') sent[key] = withoutDecidingActions(sent[key])
  return new TextEncoder().encode(JSON.stringify(sent))
}

/** The bytes of a body; null when there are more than `max`. */
async function shortBody(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array | null> {
  const read: Uint8Array[] = []
  let size = 0
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > max) return null
    read.push(chunk)
  }
  return new Uint8Array(Buffer.concat(read))
}

/** `createPublicApp`: any method, so that Git and the clients hear a no in their own words. */
export function addWorkspaceGit(app: Hono<AppEnv>, deps: AppDeps): void {
  app.all(`${GIT_RELAY_PATH}/:installationId/*`, (c) => {
    c.set('routeId', GIT_RELAY_ROUTE_ID)
    return answered(deps, c)
  })
}
