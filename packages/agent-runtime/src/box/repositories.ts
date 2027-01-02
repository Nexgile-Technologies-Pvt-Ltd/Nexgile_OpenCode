/**
 * The door for repositories of a workbench (TOL-5). In the box, Git asks `http://git.box/`, and that is no machine: the service of the boxes answers it and
 * asks the server of the area. So the key of the server never comes into the box. The door gives what the step may see, and takes nothing: a push goes
 * out through the Runtime, which reads it first (docs/agents/repositories.md).
 *
 * It also hears which commits the server has given. What the box says later about where its work begins is held against that.
 *
 * https://git-scm.com/docs/http-protocol, https://git-scm.com/docs/protocol-v2 and https://github.com/git-lfs/git-lfs/blob/main/docs/api/batch.md
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { gunzipSync } from 'node:zlib'
import type { BenchNet, GivenRepository, RepositorySource } from '../contracts/index.ts'
import { RepositoryInMemory } from '../git-in-tests/repository.ts'
import { GIT_ID, type Line, line, NoLines, readAdvertised, readLines } from '../git/index.ts'
import { type Asked, headOf, NotGiven, ownLine, type Say, wholeOf } from './own-line.ts'
import type { SourceFetch } from './packages.ts'

export const GIT_HOST = 'git.box'
/** Where the box finds a repository. */
export const doorOfRepository = ({ path }: Pick<RepositorySource, 'path'>): string => `http://${GIT_HOST}/${path.split('/').map(encodeURIComponent).join('/')}.git`

type Net = Extract<BenchNet, { kind: 'fetched' | 'repository_refused' }> extends infer One ? (One extends unknown ? Omit<One, 'number'> : never) : never

/** What somebody has and wants: a line for each commit. */
const MOST_ASKED = 20 * 1024 * 1024
/** Of all branches and tags. */
const MOST_REFS = 30 * 1024 * 1024
const MOST_LIST = 5 * 1024 * 1024
const WORDS_MS = 60_000
const ALL_MS = 1_800_000
/** Of one ask of Git LFS. */
const MOST_FILES = 1_000

export interface RepositoryDoorOptions {
  sources: readonly RepositorySource[]
  fetch: SourceFetch
  /** Hears of the commits that went into the box, and of what was refused. */
  tell(one: Net): void
}

interface Known {
  /** Where a branch of the server stood when the box looked: the commit, and the branch. */
  tips: Map<string, string>
  /** Large files that the server has offered, with where they are. What stands there can be a key. */
  files: Map<string, { url: string; headers: Record<string, string> }>
}

export class RepositoryDoor {
  sources: readonly RepositorySource[]
  private readonly known = new Map<string, Known>()

  constructor(private readonly options: RepositoryDoorOptions) {
    this.sources = options.sources
  }

  readonly line = ownLine((asked, say, signal, body) => this.answer(asked, say, signal, body), MOST_ASKED)

  private async answer(asked: Asked | null, say: Say, signal: AbortSignal, body: Uint8Array): Promise<void> {
    try {
      if (asked === null) throw new NotGiven(400, 'This is no question that the door for repositories can read.')
      const url = new URL(asked.path, `http://${GIT_HOST}`)
      const path = decoded(url.pathname)
      const source = this.sources.find((one) => path.startsWith(`/${one.path}.git/`))
      if (!source) {
        const name = /^\/(.+?)(?:\.git)?(?:\/(?:info|git-|objects|HEAD).*)?$/.exec(path)?.[1] ?? ''
        const why = `The repository "${name}" does not belong to this workbench.`
        this.options.tell({ kind: 'repository_refused', repository: startOf(name, 500), why })
        throw new NotGiven(403, why)
      }
      await this.give(source, { ...asked, path: path.slice(source.path.length + '/.git'.length) }, url.searchParams, body, say, signal)
    } catch (error) {
      if (signal.aborted) return
      const no = error instanceof NotGiven ? error : new NotGiven(502, 'The server does not answer.')
      // Git shows a plain text as the words of the server, and Git LFS the message of a JSON
      const isOfFiles = asked?.path.includes('/info/lfs/') ?? false
      const words = Buffer.from(isOfFiles ? JSON.stringify({ message: no.message }) : `${no.message}\n`)
      await say(Buffer.concat([headOf(no.status, no.message, isOfFiles ? LFS : 'text/plain; charset=utf-8', words.byteLength), asked?.method === 'HEAD' ? Buffer.alloc(0) : words]))
    }
  }

  private async give(source: RepositorySource, { method, path, headers }: Asked, query: URLSearchParams, body: Uint8Array, say: Say, signal: AbortSignal): Promise<void> {
    const service = path === '/info/refs' ? query.get('service') : path.slice(1)
    if (service === 'git-receive-pack' || (path === '/info/lfs/objects/batch' && operationOf(body) !== 'download')) {
      const why = 'Nothing is pushed from the shell. Commit your work, and use the tool "open_pull_request" or "push": the Runtime reads the commits and pushes them.'
      this.options.tell({ kind: 'repository_refused', repository: source.path, why: 'A push from the shell.' })
      throw new NotGiven(403, why)
    }
    if (path === '/info/refs' && service === 'git-upload-pack' && method === 'GET') return this.refs(source, headers, say, signal)
    if (path === '/git-upload-pack' && method === 'POST') return this.pack(source, headers, body, say, signal)
    if (path === '/info/lfs/objects/batch' && method === 'POST') return this.largeFiles(source, body, say, signal)
    const large = /^\/info\/lfs\/objects\/([0-9a-f]{64})$/.exec(path)
    if (large && method === 'GET') return this.largeFile(source, large[1]!, say, signal)
    // an old form of the protocol asks for single files, and no server needs it
    throw new NotGiven(404, 'The door for repositories speaks with Git over smart HTTP, and gives nothing else.')
  }

  private knownOf({ path }: RepositorySource): Known {
    const known = this.known.get(path) ?? { tips: new Map<string, string>(), files: new Map<string, { url: string; headers: Record<string, string> }>() }
    this.known.set(path, known)
    return known
  }

  private async ask({ address, headers: own, ca, given }: RepositorySource, path: string, init: { method?: 'POST'; headers: Record<string, string>; body?: Uint8Array }, signal: AbortSignal, ms: number): Promise<Response> {
    const response = given ? answerOf(given, path, init) : await this.options.fetch(`${address}${path}`, { ...init, headers: { 'user-agent': 'git/nexgile-agents', ...init.headers, ...own }, signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]), ...(ca !== undefined && { ca }) })
    if (response.status === 200) return response
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403) throw new NotGiven(502, 'The server does not take the access of the connection. A person has to look at the connection.')
    // the settings name the repository. Whoever has another one now is another one
    if (response.status >= 300 && response.status < 400) throw new NotGiven(502, 'The server says that this repository has another name now. A person has to write that name into the settings of the connection.')
    if (response.status === 404) throw new NotGiven(404, 'The server has no such repository, or the account of the connection may not see it.')
    throw new NotGiven(502, `The server answers with ${response.status}.`)
  }

  private async refs(source: RepositorySource, headers: ReadonlyMap<string, string>, say: Say, signal: AbortSignal): Promise<void> {
    const response = await this.ask(source, '/info/refs?service=git-upload-pack', { headers: versionOf(headers) }, signal, WORDS_MS)
    const all = await wholeOf(response, MOST_REFS, 'This repository has too many branches and tags.')
    // with the second form of the protocol, the branches come with a question of their own
    if (!isSecond(all)) {
      const { refs } = read(() => readAdvertised(all, 'git-upload-pack'))
      this.saw(source, refs)
    }
    await say(Buffer.concat([headOf(200, 'OK', 'application/x-git-upload-pack-advertisement', all.byteLength), all]))
  }

  private saw(source: RepositorySource, refs: Iterable<readonly [string, string]>): void {
    const { tips } = this.knownOf(source)
    // only branches: behind another name, such as that of a pull request, there can be what a stranger has written
    for (const [name, id] of refs) if (name.startsWith('refs/heads/')) tips.set(id, name.slice('refs/heads/'.length))
  }

  private async pack(source: RepositorySource, headers: ReadonlyMap<string, string>, body: Uint8Array, say: Say, signal: AbortSignal): Promise<void> {
    const packed = headers.get('content-encoding')
    const plain = packed === 'gzip' ? unzipped(body) : body
    const lines = read(() => readLines(plain).lines).map(wordsIn)
    const command = lines.find((one) => one.startsWith('command='))?.slice('command='.length)
    const sent = { method: 'POST' as const, headers: { ...versionOf(headers), 'content-type': 'application/x-git-upload-pack-request', accept: 'application/x-git-upload-pack-result', ...(packed !== undefined && { 'content-encoding': packed }) }, body }
    const response = await this.ask(source, '/git-upload-pack', sent, signal, ALL_MS)
    const type = 'application/x-git-upload-pack-result'
    if (command === 'ls-refs') {
      const all = await wholeOf(response, MOST_REFS, 'This repository has too many branches and tags.')
      this.saw(source, read(() => readLines(all).lines).flatMap((one) => {
        const [id = '', name = ''] = wordsIn(one).split(' ')
        return GIT_ID.test(id) ? [[name, id] as const] : []
      }))
      return say(Buffer.concat([headOf(200, 'OK', type, all.byteLength), all]))
    }
    const { tips } = this.knownOf(source)
    const wants = new Set(lines.flatMap((one) => (one.startsWith('want ') ? [one.slice(5, 45)] : [])))
    await say(headOf(200, 'OK', type, null))
    let bytes = 0
    for await (const piece of (response.body ?? new Blob([]).stream()) as unknown as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted()
      bytes += piece.byteLength
      await say(piece)
    }
    const commits = [...wants].flatMap((commit) => (tips.has(commit) ? [{ branch: tips.get(commit)!, commit }] : []))
    if (commits.length > 0) this.options.tell({ kind: 'fetched', repository: source.path, commits: commits.slice(0, 1_000), bytes })
  }

  // --- Git LFS: the server says where a file is, and often with a key. So the box asks for it here

  private async largeFiles(source: RepositorySource, body: Uint8Array, say: Say, signal: AbortSignal): Promise<void> {
    const response = await this.ask(source, '/info/lfs/objects/batch', { method: 'POST', headers: { accept: LFS, 'content-type': LFS }, body }, signal, WORDS_MS)
    const said = json(await wholeOf(response, MOST_LIST, 'The server says too much about these files.')) as { objects?: LfsObject[] } | null
    if (!Array.isArray(said?.objects)) throw new NotGiven(502, 'The server does not say where these files are.')
    const { files } = this.knownOf(source)
    const objects = said.objects.slice(0, MOST_FILES).map(({ oid, size, actions, error }) => {
      const href = actions?.download?.href
      if (typeof href !== 'string' || !/^[0-9a-f]{64}$/.test(String(oid)) || !URL.canParse(href)) return { oid, size, ...(error && { error }) }
      files.set(oid, { url: href, headers: Object.fromEntries(Object.entries(actions?.download?.header ?? {}).filter((one): one is [string, string] => typeof one[1] === 'string')) })
      return { oid, size, authenticated: true, actions: { download: { href: `${doorOfRepository(source)}/info/lfs/objects/${oid}` } } }
    })
    const all = Buffer.from(JSON.stringify({ transfer: 'basic', objects }))
    await say(Buffer.concat([headOf(200, 'OK', LFS, all.byteLength), all]))
  }

  private async largeFile(source: RepositorySource, oid: string, say: Say, signal: AbortSignal): Promise<void> {
    const file = this.knownOf(source).files.get(oid)
    if (!file) throw new NotGiven(404, 'The server has not offered this file.')
    const url = new URL(file.url)
    const isServer = url.origin === new URL(source.address).origin
    if (url.protocol !== 'https:' && !isServer) throw new NotGiven(502, 'The server sends to an address without encryption for this file.')
    const response = await this.options.fetch(url.href, { headers: { 'user-agent': 'git-lfs/nexgile-agents', ...file.headers }, signal: AbortSignal.any([signal, AbortSignal.timeout(ALL_MS)]), ...(isServer && source.ca !== undefined && { ca: source.ca }) })
    if (response.status !== 200) {
      await response.body?.cancel()
      throw new NotGiven(502, `The place where the server keeps this file answers with ${response.status}.`)
    }
    const size = response.headers.get('content-encoding') ? Number.NaN : Number(response.headers.get('content-length') ?? Number.NaN)
    await say(headOf(200, 'OK', 'application/octet-stream', Number.isNaN(size) ? null : size))
    for await (const piece of (response.body ?? new Blob([]).stream()) as unknown as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted()
      await say(piece)
    }
  }
}

const LFS = 'application/vnd.git-lfs+json'
interface LfsObject { oid: string; size: number; error?: { code: number; message: string }; actions?: { download?: { href?: unknown; header?: Record<string, unknown> } } }

const json = (bytes: Uint8Array): unknown => {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'))
  } catch {
    return null
  }
}
const operationOf = (body: Uint8Array): unknown => (json(body) as { operation?: unknown } | null)?.operation
/** The form of the protocol that Git asks for. Nothing else of what it says goes on. */
const versionOf = (headers: ReadonlyMap<string, string>): Record<string, string> => {
  const said = headers.get('git-protocol')
  return said !== undefined && /^version=[012]$/.test(said) ? { 'git-protocol': said } : {}
}
const SECOND = [line('version 2\n'), Buffer.concat([line('# service=git-upload-pack\n'), Buffer.from('0000'), line('version 2\n')])]
const isSecond = (all: Uint8Array): boolean => SECOND.some((begin) => Buffer.from(all.buffer, all.byteOffset, all.byteLength).subarray(0, begin.byteLength).equals(begin))
const wordsIn = (one: Line): string => (Buffer.isBuffer(one) ? one.toString('utf8').replace(/\n$/, '') : '')
/** What a server would say, for a repository that stands in the test of a package. */
function answerOf(given: GivenRepository, path: string, { headers, body = new Uint8Array() }: { headers: Record<string, string>; body?: Uint8Array }): Response {
  const one = RepositoryInMemory.of(given)
  if (path.startsWith('/info/refs')) return new Response(Buffer.from(one.advertised('git-upload-pack')))
  if (path !== '/git-upload-pack') return new Response('Not Found', { status: 404 })
  return new Response(Buffer.from(one.uploadPack(headers['content-encoding'] === 'gzip' ? unzipped(body) : body)))
}
function unzipped(body: Uint8Array): Uint8Array {
  try {
    return gunzipSync(body, { maxOutputLength: MOST_ASKED })
  } catch {
    throw new NotGiven(400, 'This question cannot be read.')
  }
}
function read<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    if (error instanceof NoLines) throw new NotGiven(502, `The server does not answer as a Git server does: ${error.message}`)
    throw error
  }
}
function decoded(path: string): string {
  try {
    const plain = decodeURIComponent(path)
    if (!/(?:^|\/)\.{1,2}(?:\/|$)|[\\\0-\x1f\x7f]/.test(plain)) return plain
  } catch {
    // it is said below
  }
  throw new NotGiven(400, 'This address cannot be read.')
}
