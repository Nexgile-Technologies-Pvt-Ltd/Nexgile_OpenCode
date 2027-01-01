/**
 * PRQ-6: the files of Git LFS (https://github.com/git-lfs/git-lfs/blob/main/docs/api/batch.md) for a workspace whose Git goes through
 * the platform. They come and go with the organisation's own access, because a server's answer can hold the access that it was asked
 * with: GitLab puts it beside the address of each file. So an answer is read before it is passed on:
 *
 * - an address with an access of its own (a signed address of object storage, a token for one file) stays as it is;
 * - one that wants ours becomes an address of this service, with a signed access for that one file (`file` in access.ts). The bytes
 *   then pass through here, and nothing is kept;
 * - an answer that has our access anywhere else goes nowhere.
 *
 * Whether somebody may push there is asked before, as them (proxy.ts; for our bot's pushes: bot-writes.ts).
 */
import { personPushBase, type PersonRepository } from './workspace.ts'
import { PERSON_PUSH_USER } from '@nexgile/platform-client/internal'
import type { AppDeps } from '../../../http/deps.ts'
import { signAccess, type AccessClaims } from './access.ts'
import { askServer, ownAccess, type Job, type OwnAccess } from './at-server.ts'
import { basic, gitUrlOf } from './host-git.ts'
import { HostAway } from './hosts.ts'
import { PersonRefusal } from './words.ts'

export const LFS_TYPE = 'application/vnd.git-lfs+json'
export const LFS_BODY_BYTES = 1024 * 1024
/** A batch names a hundred files, with an address for each. */
const ANSWER_BYTES = 4 * 1024 * 1024
const ANSWER_MS = 30_000
const MAX_REDIRECTS = 3
const WAYS = { upload: 'PUT', download: 'GET', verify: 'POST' } as const

/** `<server>/<owner>/<name>.git/info/lfs`: Git LFS puts the `.git` there, also where the server's own addresses have none. */
const lfsUrlOf = (repository: PersonRepository): string => gitUrlOf(repository).replace(/(?:\.git)?$/, '.git')

/** An address as the runners of the deployment reach it: the local stack's own are others in a container. */
const reachable = (deps: AppDeps, url: string): string => deps.runners.provider?.reachableFromRunner(url) ?? url
/** Where the runners of the deployment find this service. */
export const reachedAt = (deps: AppDeps): string => reachable(deps, personPushBase(deps.config))

export interface LfsRequest {
  method: string
  /** From `/info/lfs/` on. */
  below: string
  search: string
  body: Uint8Array
}

const answer = (status: number, body: string | null, type: string | null = null): Response =>
  new Response(status === 204 ? null : body, { status, headers: { 'content-type': type ?? LFS_TYPE, 'cache-control': 'no-store' } })

/** Which way a batch goes; null: this is none. */
export function operationOf(body: Uint8Array): 'upload' | 'download' | null {
  try {
    const { operation } = JSON.parse(new TextDecoder().decode(body)) as { operation?: unknown }
    return operation === 'upload' || operation === 'download' ? operation : null
  } catch {
    return null
  }
}

/** Who pushes the files: a person, or our bot for these people. Null: they are fetched. */
export type Pusher = { userId: string } | { for: string[] } | null

/** What Git LFS asks before and after the files. */
export async function askAboutFiles(job: Job, pusher: Pusher, { method, below, search, body }: LfsRequest): Promise<Response> {
  const { repository } = job
  const own = await ownAccess(job)
  const res = await askServer(job, `${lfsUrlOf(repository)}${below}${search}`, own.authorization, {
    method, headers: { accept: LFS_TYPE, 'content-type': LFS_TYPE }, ...(method === 'POST' ? { body: body as Uint8Array<ArrayBuffer> } : {}), signal: AbortSignal.any([job.signal, AbortSignal.timeout(ANSWER_MS)]),
  })
  if (Number(res.headers.get('content-length') ?? 0) > ANSWER_BYTES) throw new HostAway('The Git server answered with too much.')
  const text = await res.text().catch(() => { throw new HostAway('The Git server broke off its answer.') })
  if (text.length > ANSWER_BYTES) throw new HostAway('The Git server answered with too much.')
  const told = res.status === 200 && below === '/info/lfs/objects/batch' ? await withOurAddresses(job, pusher, text, own) : text
  // what it answers is for the workspace; an access of ours is not
  if (own.secrets.some((secret) => told.includes(secret))) throw new HostAway('The Git server answered with an access.')
  return answer(res.status, told, res.headers.get('content-type'))
}

interface Action {
  href?: unknown
  header?: Record<string, unknown>
  expires_in?: unknown
  expires_at?: unknown
}

async function withOurAddresses(job: Job, pusher: Pusher, text: string, own: OwnAccess): Promise<string> {
  const { deps, who, repository } = job
  let batch: { objects?: unknown }
  try {
    batch = JSON.parse(text) as typeof batch
  } catch {
    throw new HostAway('The Git server did not answer about the files.')
  }
  const server = new URL(repository.baseUrl)
  for (const object of Array.isArray(batch.objects) ? (batch.objects as Array<{ oid?: unknown; actions?: Record<string, Action> }>) : []) {
    for (const [name, way] of Object.entries(WAYS)) {
      const action = object?.actions?.[name]
      if (!action || typeof action.href !== 'string') continue
      const href = URL.canParse(action.href) ? new URL(action.href) : null
      const { header = {} } = action
      const key = Object.keys(header).find((k) => k.toLowerCase() === 'authorization')
      const hasOurs = key !== undefined && own.secrets.some((secret) => String(header[key]).includes(secret))
      if (!hasOurs && (key !== undefined || href?.origin !== server.origin)) {
        action.href = reachable(deps, action.href)
        continue
      }
      // our access is for this server alone
      if (!href || href.origin !== server.origin || href.username || href.password || typeof object.oid !== 'string' || !/^[0-9a-f]{64}$/.test(object.oid)) throw new HostAway('The Git server wants its access at another address.')
      const { token, expiresAt } = await signAccess(deps.keys, deps.config.publicUrl, 'file', { orgId: who.orgId, workspaceId: who.workspaceId, repositoryId: repository.id, userId: null, ...pusher, at: href.href, way }, deps.now())
      const others = Object.fromEntries(Object.entries(header).filter(([k]) => k !== key))
      object.actions![name] = { href: `${reachedAt(deps)}/${repository.id}.git/info/lfs/files/${object.oid}`, header: { ...others, Authorization: basic(PERSON_PUSH_USER, token) }, expires_at: expiresAt }
    }
  }
  return JSON.stringify(batch)
}

/** What of a request goes on to the server, and of its answer back. */
const ONWARD = ['accept', 'content-type', 'content-length', 'range'] as const
const BACK = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag'] as const
const those = (headers: Headers, names: readonly string[]): Record<string, string> => Object.fromEntries(names.flatMap((name) => { const value = headers.get(name); return value === null ? [] : [[name, value]] }))

/** One file, or the question whether it arrived. */
export async function passFile(job: Job, { at, way }: Pick<AccessClaims<'file'>, 'at' | 'way'>, headers: Headers, body: ReadableStream<Uint8Array> | null): Promise<Response> {
  const own = await ownAccess(job)
  const { origin } = new URL(job.repository.baseUrl)
  let url = at
  for (let hop = 0; ; hop++) {
    const res = await askServer(job, url, own.authorization, { method: way, headers: those(headers, ONWARD), ...(way === 'GET' ? {} : { body, duplex: 'half' }) })
    const isMoved = way === 'GET' && [301, 302, 303, 307, 308].includes(res.status)
    const next = isMoved ? new URL(res.headers.get('location') ?? '', url) : null
    if (next && next.origin === origin && hop < MAX_REDIRECTS) {
      await res.body?.cancel().catch(() => {})
      url = next.href
      continue
    }
    // object storage has a signed address of its own, where our access is of no use
    if (next && next.origin !== origin && next.protocol === 'https:' && !own.secrets.some((secret) => next.href.includes(secret))) {
      await res.body?.cancel().catch(() => {})
      return new Response(null, { status: 302, headers: { location: next.href, 'cache-control': 'no-store' } })
    }
    if (res.status >= 200 && res.status < 300 && res.status !== 203) return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: { ...those(res.headers, BACK), 'cache-control': 'no-store' } })
    await res.body?.cancel().catch(() => {})
    if (res.status === 429 || res.status >= 500) throw new HostAway(`The Git server answered ${res.status}.`)
    // 404, 410, 416 and 422 have a meaning of their own for Git LFS
    if ([404, 410, 416, 422].includes(res.status)) return answer(res.status, JSON.stringify({ message: 'The Git server does not have this file, or did not take it.' }))
    throw new PersonRefusal(403, 'The Git server refused a file of Git LFS.')
  }
}
