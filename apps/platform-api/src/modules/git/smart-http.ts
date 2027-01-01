/**
 * Git smart HTTP for generic hosts (PLT-06 step 5): Bitbucket, Gitea, Azure DevOps or any server that speaks it. No
 * `git` binary: `GET <clone url>/info/refs?service=git-upload-pack` with HTTP Basic authentication (through
 * `safeFetch`) proves read access, and its advertisement gives the branches and the default branch (`symref=HEAD:`).
 * The same request with `service=git-receive-pack` answering an advertisement means the credentials may push.
 *
 * The advertisement is pkt-lines (`gitprotocol-http`): `# service=…`, a flush, then one `<sha> <ref>` line per ref,
 * the first carrying the capabilities after a NUL, and a flush. An empty repository advertises `capabilities^{}`.
 */
import { safeFetch, type SafeFetchOptions } from '../../http/safe-fetch.ts'

export type SmartHttpService = 'git-upload-pack' | 'git-receive-pack'

export interface Advertisement {
  /** Branch names (`refs/heads/…` without the prefix), in the order advertised. */
  branches: Array<{ name: string; sha: string }>
  capabilities: string[]
  /** The branch HEAD points at (`symref=HEAD:refs/heads/<name>`), or null. */
  defaultBranch: string | null
  empty: boolean
}

export class SmartHttpError extends Error {
  override readonly name = 'SmartHttpError'
  constructor(
    readonly reason: 'invalid_advertisement' | 'unauthorized' | 'not_found' | 'unexpected_answer',
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

/** Most refs read from one advertisement. */
export const MAX_REFS = 20_000

const HEX = /^[0-9a-f]{40}([0-9a-f]{24})?$/

/** Parses a smart HTTP ref advertisement of `service`. */
export function parseAdvertisement(body: Uint8Array, service: SmartHttpService): Advertisement {
  // the lengths count bytes: a branch may be named `feature/Größe`
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  let at = 0
  const lines: Array<string | null> = []
  while (at < bytes.length) {
    const head = bytes.toString('latin1', at, at + 4)
    const len = Number.parseInt(head, 16)
    if (!/^[0-9a-f]{4}$/i.test(head)) throw new SmartHttpError('invalid_advertisement', 'not a pkt-line stream')
    if (len === 0) {
      lines.push(null)
      at += 4
      continue
    }
    if (len < 4 || at + len > bytes.length) throw new SmartHttpError('invalid_advertisement', 'a pkt-line runs past the end')
    lines.push(bytes.toString('utf8', at + 4, at + len).replace(/\n$/, ''))
    at += len
    if (lines.length > MAX_REFS + 4) throw new SmartHttpError('invalid_advertisement', 'too many refs')
  }
  if (lines[0] !== `# service=${service}`) throw new SmartHttpError('invalid_advertisement', `the answer is not a ${service} advertisement`)
  // after the service line: a flush, then the refs up to the next flush
  let i = 1
  while (i < lines.length && lines[i] === null) i++
  const branches: Array<{ name: string; sha: string }> = []
  let capabilities: string[] = []
  let empty = false
  let first = true
  for (; i < lines.length && lines[i] !== null; i++) {
    let line = lines[i] as string
    if (first) {
      const nul = line.indexOf('\0')
      if (nul >= 0) {
        capabilities = line.slice(nul + 1).trim().split(' ').filter(Boolean)
        line = line.slice(0, nul)
      }
      first = false
    }
    const sp = line.indexOf(' ')
    if (sp < 0) throw new SmartHttpError('invalid_advertisement', 'a ref line has no name')
    const sha = line.slice(0, sp)
    const ref = line.slice(sp + 1)
    if (!HEX.test(sha)) throw new SmartHttpError('invalid_advertisement', 'a ref line has no object id')
    if (ref === 'capabilities^{}') {
      empty = true
      continue
    }
    if (ref.startsWith('refs/heads/') && !ref.endsWith('^{}')) branches.push({ name: ref.slice('refs/heads/'.length), sha })
  }
  const symref = capabilities.find((c) => c.startsWith('symref=HEAD:refs/heads/'))
  return { branches, capabilities, defaultBranch: symref ? symref.slice('symref=HEAD:refs/heads/'.length) : null, empty }
}

export interface Credentials {
  username: string
  token: string
}

function basic(c: Credentials): string {
  return `Basic ${Buffer.from(`${c.username}:${c.token}`).toString('base64')}`
}

/** `<clone url>/info/refs?service=…` (a trailing slash dropped). */
export function infoRefsUrl(cloneUrl: string, service: SmartHttpService): string {
  return `${cloneUrl.replace(/\/+$/, '')}/info/refs?service=${service}`
}

/** One `info/refs` request; the advertisement, or `SmartHttpError` (`SafeFetchError` for the network rules). */
export async function fetchAdvertisement(cloneUrl: string, service: SmartHttpService, credentials: Credentials, opts: Omit<SafeFetchOptions, 'headers' | 'method' | 'out'> = {}): Promise<Advertisement> {
  const res = await safeFetch(infoRefsUrl(cloneUrl, service), {
    out: 'git_host',
    ...opts,
    method: 'GET',
    headers: { authorization: basic(credentials), 'user-agent': 'nexgile-platform', accept: `application/x-${service}-advertisement` },
  })
  if (res.status === 401 || res.status === 403) throw new SmartHttpError('unauthorized', 'the server refused the credentials', res.status)
  if (res.status === 404) throw new SmartHttpError('not_found', 'no repository at this URL', res.status)
  if (res.status !== 200) throw new SmartHttpError('unexpected_answer', `the server answered ${res.status}`, res.status)
  const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (type !== `application/x-${service}-advertisement`) throw new SmartHttpError('unexpected_answer', 'the server does not speak Git smart HTTP here', res.status)
  return parseAdvertisement(res.body, service)
}

export interface RepositoryProbe {
  defaultBranch: string | null
  branches: Array<{ name: string; sha: string }>
  canPush: boolean
}

/** Read access (required) and push access (reported) of one repository. */
export async function probeRepository(cloneUrl: string, credentials: Credentials, opts: Omit<SafeFetchOptions, 'headers' | 'method' | 'out'> = {}): Promise<RepositoryProbe> {
  const read = await fetchAdvertisement(cloneUrl, 'git-upload-pack', credentials, opts)
  let canPush = false
  try {
    await fetchAdvertisement(cloneUrl, 'git-receive-pack', credentials, opts)
    canPush = true
  } catch (err) {
    if (!(err instanceof SmartHttpError)) throw err
  }
  return { defaultBranch: read.defaultBranch, branches: read.branches, canPush }
}
