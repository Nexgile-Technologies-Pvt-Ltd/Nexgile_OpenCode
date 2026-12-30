/**
 * The door for packages of a workbench (TOL-4). In the box the programs npm, pip and Maven ask `http://packages.box/`, and that is no machine: the
 * service of the boxes answers it and asks the mirror of the area. So the box needs no way to the mirror, never has its login, and gets only what is on the
 * list of the area, with what those packages need themselves. What was loaded is written down here, with its version and its checksum.
 *
 * What a package needs is read from what the mirror says about it as it goes through. When somebody asks for such a one first, as a list with versions
 * does, it is looked for from the names of the list on.
 */
import { gunzipSync, unzipSync } from 'fflate'
import { Parser } from 'htmlparser2'
import type { BenchNet, PackageKind, PackageSource } from '../contracts/index.ts'
import type { OwnHost } from './sites.ts'

export const PACKAGE_HOST = 'packages.box'
const DOOR = `http://${PACKAGE_HOST}`

/** One call to a mirror. A redirect comes back as it is. Rejects when the address may not be called. */
export type PackageFetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>
type Tell = (one: Net) => void
type Net = Extract<BenchNet, { kind: 'package' | 'package_refused' }> extends infer One ? (One extends unknown ? Omit<One, 'number'> : never) : never
type Because = Extract<BenchNet, { kind: 'package' }>['because']

const MOST_HEAD = 32 * 1024
/** What a mirror says about one package. The longest of the public ones have about 30 MB. */
const MOST_WORDS = 100 * 1024 * 1024
/** Of a package without a page about it, so that it is read itself. */
const MOST_READ = 64 * 1024 * 1024
const MOST_UNPACKED = 64 * 1024 * 1024
const MIRROR_MS = 60_000
const FILE_MS = 900_000
const MOST_JUMPS = 5
/** A mirror that has too much to do is asked again after these times, or after the one that it names. */
const AGAIN_MS = [500, 1_500, 4_000]
const MOST_AGAIN_MS = 15_000
/** Of looking for whoever needs a package: so many pages in all, at the same time, and so long for one ask. */
const LOOKS = { most: 3_000, atOnce: 16, ms: 60_000 }
/** Maven loads its own parts by itself, for every project. */
const OF_MAVEN = ['org.apache.maven:*', 'org.apache.maven.*:*']

export interface PackageDoorOptions {
  sources: readonly PackageSource[]
  fetch: PackageFetch
  /** Hears of each file of a package that went into the box, and of each package that did not. */
  tell: Tell
  looks?: typeof LOOKS
}

/** What the box asked for, and it is not given. The words are for whoever reads them in the box. */
class NotGiven extends Error {
  constructor(readonly status: 400 | 403 | 404 | 405 | 502, message: string) {
    super(message)
  }
}

interface Asked {
  method: string
  path: string
  headers: Map<string, string>
}
type Given = { type: string; body: Uint8Array } | { type: string; stream: ReadableStream<Uint8Array>; size: number | null; ended(bytes: number, digest: string, all: Uint8Array | null): void; reads: boolean }

/** What is known about the packages of one kind. */
interface Known {
  /** What packages of the list need, and what those need. A name may have `*` in it. */
  needed: Set<string>
  /** Parts of a package of PyPI that somebody wants beside it (`requests[socks]`), and what each of them needs, by `<package>[<part>]`. */
  wanted: Set<string>
  forPart: Map<string, Requirement[]>
  /** Packages whose needs are known. */
  read: Set<string>
  /** `<package>/<file>` and where the mirror has it. */
  files: Map<string, { url: string; version: string }>
}

export class PackageDoor {
  sources: readonly PackageSource[]
  private readonly known: Record<PackageKind, Known> = { npm: emptyKnown(), pypi: emptyKnown(), maven: emptyKnown() }
  private looked = 0
  private looking: Promise<void> = Promise.resolve()

  constructor(private readonly options: PackageDoorOptions) {
    this.sources = options.sources
  }

  /** One line of the box: a question and its answer (https://www.rfc-editor.org/rfc/rfc9112). */
  line: OwnHost = (say, end) => {
    const over = new AbortController()
    let kept: Buffer | null = Buffer.alloc(0)
    return {
      take: (bytes) => {
        if (kept === null) return
        kept = Buffer.concat([kept, bytes])
        const until = kept.indexOf('\r\n\r\n')
        if (until < 0 && kept.byteLength <= MOST_HEAD) return
        const head = until < 0 ? null : readHead(kept.subarray(0, until).toString('latin1'))
        kept = null
        void this.answer(head, say, over.signal).catch(() => {}).finally(end)
      },
      end: () => over.abort(),
    }
  }

  private async answer(asked: Asked | null, say: (bytes: Uint8Array) => Promise<void>, signal: AbortSignal): Promise<void> {
    let given: Given
    try {
      if (asked === null) throw new NotGiven(400, 'This is no question that the door for packages can read.')
      if (asked.method !== 'GET' && asked.method !== 'HEAD') throw new NotGiven(405, 'The door for packages only gives packages. It takes nothing.')
      given = await this.find(asked, signal)
    } catch (error) {
      if (signal.aborted) return
      const no = error instanceof NotGiven ? error : new NotGiven(502, 'The mirror does not answer.')
      // npm shows "error" of the text, pip and Maven show the words after the number
      const body = Buffer.from(JSON.stringify({ error: no.message }))
      return say(Buffer.concat([headOf(no.status, no.message, 'application/json', body.byteLength), asked?.method === 'HEAD' ? Buffer.alloc(0) : body]))
    }
    const isHead = asked.method === 'HEAD'
    if ('body' in given) return say(Buffer.concat([headOf(200, 'OK', given.type, given.body.byteLength), isHead ? Buffer.alloc(0) : given.body]))
    if (isHead) {
      await given.stream.cancel()
      return say(headOf(200, 'OK', given.type, given.size))
    }
    await say(headOf(200, 'OK', given.type, given.size))
    const hash = new Bun.CryptoHasher('sha256')
    const pieces: Uint8Array[] = []
    let bytes = 0
    for await (const piece of given.stream as unknown as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted()
      hash.update(piece)
      bytes += piece.byteLength
      if (given.reads && bytes <= MOST_READ) pieces.push(piece)
      await say(piece)
    }
    // a line that broke gave no package
    if (given.size !== null && given.size !== bytes) return
    given.ended(bytes, hash.digest('hex'), given.reads && bytes <= MOST_READ ? new Uint8Array(Buffer.concat(pieces)) : null)
  }

  private async find({ path, headers }: Asked, signal: AbortSignal): Promise<Given> {
    let plain: string
    try {
      plain = decodeURIComponent(path.replace(/[?#].*$/s, ''))
    } catch {
      throw new NotGiven(400, 'This address cannot be read.')
    }
    if (/(?:^|\/)\.{1,2}(?:\/|$)|[\\\0-\x1f\x7f]/.test(plain)) throw new NotGiven(400, 'This address cannot be read.')
    const python = /^\/pypi\/(simple|files)(?:\/(.*))?$/.exec(plain)
    if (python) return python[1] === 'simple' ? this.pythonPage(python[2] ?? '', signal) : this.pythonFile(python[2] ?? '', signal)
    const maven = /^\/maven\/(.+)$/.exec(plain)
    if (maven) return this.mavenFile(maven[1]!, signal)
    // npm keeps the path of an address in a list with versions, and puts only this host before it
    const file = /(?:^|\/)((?:@[^/]+\/)?[^/@][^/]*)\/-\/((?:@[^/]+\/)?[^/]+\.tgz)$/.exec(plain)
    if (file) return this.nodeFile(file[1]!, file[2]!.replace(/^@[^/]+\//, ''), signal)
    const node = /^\/npm\/((?:@[^/]+\/)?[^/]+)\/?$/.exec(plain)
    if (node && !node[1]!.startsWith('-')) return this.nodePage(node[1]!, headers, signal)
    throw new NotGiven(404, 'The door for packages gives packages of npm, PyPI and Maven, and nothing else.')
  }

  // --- the list

  private sourceOf(kind: PackageKind): PackageSource {
    const source = this.sources.find((one) => one.kind === kind)
    if (!source) throw new NotGiven(403, `No packages of ${NAMES[kind]} may be loaded here.`)
    if (kind !== 'pypi' || source.only === null) return source
    // a list for PyPI names a package as pip does, with the parts of it that are wanted, too: `requests[socks]`
    const only = source.only.map((one) => {
      const { name, parts } = requirementOf(one) ?? { name: one, parts: [] }
      if (one.includes('*')) return one.toLowerCase()
      this.want(name, parts)
      return name
    })
    return { ...source, only }
  }

  private whyMay(kind: PackageKind, name: string, { only }: PackageSource): Because | null {
    if (only === null) return 'open'
    if (isAmong(name, only)) return 'listed'
    return isAmong(name, this.known[kind].needed) || (kind === 'maven' && isAmong(name, OF_MAVEN)) ? 'needed' : null
  }

  /** Why a package may be loaded. Throws when it may not. */
  private async allowed(kind: PackageKind, name: string, signal: AbortSignal): Promise<{ source: PackageSource; because: Because }> {
    const source = this.sourceOf(kind)
    const because = this.whyMay(kind, name, source) ?? (kind !== 'maven' && (await this.isNeeded(kind, name, source, signal)) ? 'needed' : null)
    if (because) return { source, because }
    const why = `The package "${name}" is not on the list of the packages that may be loaded, and none of them needs it.`
    this.options.tell({ kind: 'package_refused', of: kind, name, why })
    throw new NotGiven(403, why)
  }

  /** Reads what the packages of the list need, one step after the other, until the name comes up. */
  private async isNeeded(kind: 'npm' | 'pypi', name: string, source: PackageSource, signal: AbortSignal): Promise<boolean> {
    const { atOnce, most, ms } = this.options.looks ?? LOOKS
    const until = AbortSignal.any([signal, AbortSignal.timeout(ms)])
    const found = () => isAmong(name, this.known[kind].needed)
    // one after the other: what the first one learns is there for all
    const mine = this.looking.then(async () => {
      while (!found() && !until.aborted) {
        const { needed, read } = this.known[kind]
        const next = [...source.only!, ...needed].filter((one) => !one.includes('*') && !read.has(one)).slice(0, atOnce)
        if (next.length === 0 || this.looked >= most) return
        this.looked += next.length
        await Promise.all(next.map(async (one) => {
          await (kind === 'npm' ? this.readNode(one, source, until) : this.readPython(one, source, until)).catch(() => {})
          if (!until.aborted) read.add(one)
        }))
      }
    })
    this.looking = mine.catch(() => {})
    await mine
    return found()
  }

  private need(kind: PackageKind, names: Iterable<string>): void {
    const { needed } = this.known[kind]
    for (const name of names) if (name.length <= 300) needed.add(name)
  }

  /** What a package of PyPI needs. A part of it that nobody has asked for, such as the one for its own tests, needs nothing yet. */
  private needPython(of: string, requirements: Requirement[]): void {
    const { wanted, forPart } = this.known.pypi
    for (const one of requirements) {
      if (one.part === null || wanted.has(`${of}[${one.part}]`)) this.needOne(one)
      else {
        const key = `${of}[${one.part}]`
        forPart.set(key, [...(forPart.get(key) ?? []), one])
      }
    }
  }

  private needOne({ name, parts }: Requirement): void {
    this.need('pypi', [name])
    this.want(name, parts)
  }

  private want(name: string, parts: string[]): void {
    const { wanted, forPart } = this.known.pypi
    for (const part of parts) {
      const key = `${name}[${part}]`
      if (wanted.has(key)) continue
      wanted.add(key)
      const waiting = forPart.get(key) ?? []
      forPart.delete(key)
      for (const one of waiting) this.needOne(one)
    }
  }

  // --- npm (https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md)

  private async nodePage(name: string, headers: Map<string, string>, signal: AbortSignal): Promise<Given> {
    if (!NODE_NAME.test(name)) throw new NotGiven(400, 'This is no name of a package of npm.')
    const { source } = await this.allowed('npm', name, signal)
    const { type, page } = await this.readNode(name, source, signal, headers.get('accept'))
    // npm puts this host in the place of the one that a package names, so its own list with versions names the mirror. Other programs ask the address as it is
    if (!/^npm\//.test(headers.get('user-agent') ?? '')) {
      for (const { dist } of Object.values(page.versions ?? {})) if (typeof dist?.tarball === 'string') dist.tarball = `${DOOR}/npm/${name}/-/${lastOf(dist.tarball)}`
    }
    return { type, body: Buffer.from(JSON.stringify(page)) }
  }

  private async readNode(name: string, source: PackageSource, signal: AbortSignal, accept = 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8'): Promise<{ type: string; page: NodePage }> {
    const { response } = await this.ask(source, `${source.address.replace(/\/$/, '')}/${name.replace('/', '%2f')}`, accept, signal, MIRROR_MS)
    const page = readJson(await wordsOf(response)) as NodePage
    const { files, read } = this.known.npm
    for (const [version, one] of Object.entries(page?.versions ?? {})) {
      for (const needs of [one.dependencies, one.optionalDependencies, one.peerDependencies]) {
        for (const [name, wanted] of Object.entries(needs ?? {})) {
          // one that somebody may have beside it, and that npm does not load by itself
          if (needs === one.peerDependencies && one.peerDependenciesMeta?.[name]?.optional) continue
          // `npm:other@^1` is another package under this name
          this.need('npm', [/^npm:((?:@[^/@]+\/)?[^@]+)/.exec(String(wanted))?.[1] ?? name])
        }
      }
      if (typeof one.dist?.tarball === 'string') files.set(`${name}/${lastOf(one.dist.tarball)}`, { url: one.dist.tarball, version })
    }
    read.add(name)
    return { type: response.headers.get('content-type') ?? 'application/json', page }
  }

  private async nodeFile(name: string, file: string, signal: AbortSignal): Promise<Given> {
    if (!NODE_NAME.test(name)) throw new NotGiven(400, 'This is no name of a package of npm.')
    const { source, because } = await this.allowed('npm', name, signal)
    const { files } = this.known.npm
    if (!files.has(`${name}/${file}`)) await this.readNode(name, source, signal)
    const found = files.get(`${name}/${file}`)
    if (!found) throw new NotGiven(404, `The mirror has no file "${file}" of the package "${name}".`)
    return this.file({ of: 'npm', name, version: found.version, because }, source, found.url, signal)
  }

  // --- PyPI (https://packaging.python.org/en/latest/specifications/simple-repository-api/)

  private async pythonPage(path: string, signal: AbortSignal): Promise<Given> {
    const name = pythonName(path.replace(/\/$/, ''))
    if (!PYTHON_NAME.test(name)) throw new NotGiven(path === '' ? 403 : 400, path === '' ? 'There is no list of all packages here.' : 'This is no name of a package of PyPI.')
    const { source } = await this.allowed('pypi', name, signal)
    const page = await this.pythonFiles(name, source, signal)
    const files = page.map(({ url: _, file, ...more }) => ({ ...more, filename: file, url: `${DOOR}/pypi/files/${name}/${encodeURIComponent(file)}` }))
    return { type: PYTHON_JSON, body: Buffer.from(JSON.stringify({ meta: { 'api-version': '1.1' }, name, versions: [...new Set(page.map(({ file }) => pythonVersion(name, file)))], files })) }
  }

  private async pythonFiles(name: string, source: PackageSource, signal: AbortSignal): Promise<PythonFile[]> {
    const { response, url } = await this.ask(source, `${source.address.replace(/\/$/, '')}/${name}/`, `${PYTHON_JSON}, application/vnd.pypi.simple.v1+html;q=0.2, text/html;q=0.1`, signal, MIRROR_MS)
    const words = await wordsOf(response)
    const page = /json/i.test(response.headers.get('content-type') ?? '') ? pythonJson(readJson(words)) : pythonHtml(words)
    const { files } = this.known.pypi
    return page.flatMap((one) => {
      if (!PYTHON_FILE.test(one.file) || !URL.canParse(one.url, url)) return []
      const at = new URL(one.url, url)
      at.hash = ''
      files.set(`${name}/${one.file}`, { url: at.href, version: pythonVersion(name, one.file) })
      return [{ ...one, url: at.href }]
    })
  }

  /** What the newest package of a name needs. */
  private async readPython(name: string, source: PackageSource, signal: AbortSignal): Promise<void> {
    const plain = pythonName(name)
    const page = await this.pythonFiles(plain, source, signal)
    const last = page.findLast((one) => one.file.endsWith('.whl') && Boolean(one['core-metadata'] ?? one['data-dist-info-metadata']))
    if (!last) return
    const { response } = await this.ask(source, `${last.url}.metadata`, '*/*', signal, MIRROR_MS)
    this.needPython(plain, needsOfPython(await wordsOf(response)))
  }

  private async pythonFile(path: string, signal: AbortSignal): Promise<Given> {
    const [given = '', file = '', ...more] = path.split('/')
    const name = pythonName(given)
    const isAbout = file.endsWith('.metadata')
    const whole = isAbout ? file.slice(0, -'.metadata'.length) : file
    if (!PYTHON_NAME.test(name) || !PYTHON_FILE.test(whole) || more.length > 0) throw new NotGiven(400, 'This is no file of a package of PyPI.')
    const { source, because } = await this.allowed('pypi', name, signal)
    const { files } = this.known.pypi
    if (!files.has(`${name}/${whole}`)) await this.pythonFiles(name, source, signal)
    const found = files.get(`${name}/${whole}`)
    if (!found) throw new NotGiven(404, `The mirror has no file "${whole}" of the package "${name}".`)
    if (isAbout) {
      const { response } = await this.ask(source, `${found.url}.metadata`, '*/*', signal, MIRROR_MS)
      const words = await wordsOf(response)
      this.needPython(name, needsOfPython(words))
      return { type: 'text/plain; charset=utf-8', body: words }
    }
    return this.file({ of: 'pypi', name, version: found.version, because }, source, found.url, signal, (bytes) => this.needPython(name, needsInPython(whole, bytes)))
  }

  // --- Maven (https://maven.apache.org/repository/layout.html)

  private async mavenFile(path: string, signal: AbortSignal): Promise<Given> {
    const parts = path.split('/')
    if (parts.length < 3 || parts.some((one) => !/^[A-Za-z0-9._+-]{1,200}$/.test(one))) throw new NotGiven(400, 'This is no address of a package of Maven.')
    const file = parts.pop()!
    const isList = /^maven-metadata\.xml(?:\.(?:md5|sha1|sha256|sha512))?$/.test(file)
    // of a version that is still being made there is one more list, below it
    const version = isList && !/-SNAPSHOT$/.test(parts.at(-1)!) ? null : parts.pop()!
    const artifact = parts.pop()!
    if (parts.length === 0 || (!isList && !file.startsWith(`${artifact}-`))) throw new NotGiven(400, 'This is no address of a package of Maven.')
    const name = `${parts.join('.')}:${artifact}`
    // the list of the plugins of a group stands where the one of a package would
    const isOfMaven = isList && version === null && isAmong(`${parts.join('.')}.${artifact}:x`, OF_MAVEN)
    const { source, because } = isOfMaven ? { source: this.sourceOf('maven'), because: 'needed' as const } : await this.allowed('maven', name, signal)
    const url = `${source.address.replace(/\/$/, '')}/${path}`
    if (isList || /\.(?:pom|md5|sha1|sha256|sha512|asc|module)$/.test(file)) {
      const { response } = await this.ask(source, url, '*/*', signal, MIRROR_MS)
      const body = await wordsOf(response)
      if (file.endsWith('.pom')) this.need('maven', needsOfMaven(Buffer.from(body).toString('utf8'), this.values, because !== 'needed'))
      return { type: response.headers.get('content-type') ?? 'application/octet-stream', body }
    }
    return this.file({ of: 'maven', name, version: version!, because }, source, url, signal)
  }

  /** What the descriptions of Maven that went through set as values, by the package and its version: another one takes them over. */
  private readonly values: MavenValues = new Map()

  // --- the mirror

  private async file(what: { of: PackageKind; name: string; version: string; because: Because }, source: PackageSource, url: string, signal: AbortSignal, read?: (bytes: Uint8Array) => void): Promise<Given> {
    const { response } = await this.ask(source, url, '*/*', signal, FILE_MS)
    const size = response.headers.get('content-encoding') ? null : Number(response.headers.get('content-length') ?? Number.NaN)
    return {
      type: response.headers.get('content-type') ?? 'application/octet-stream', stream: response.body ?? new Blob([]).stream(), size: Number.isNaN(size) ? null : size, reads: read !== undefined,
      ended: (bytes, digest, all) => {
        this.options.tell({ kind: 'package', of: what.of, name: what.name, version: what.version, digest: `sha256:${digest}`, bytes, because: what.because })
        if (all) read?.(all)
      },
    }
  }

  /** The mirror may send to another host for a file, as long as the area names it. Its login goes to the mirror alone. */
  private async ask(source: PackageSource, address: string, accept: string, signal: AbortSignal, ms: number): Promise<{ response: Response; url: string }> {
    const mirror = new URL(source.address)
    const until = AbortSignal.any([signal, AbortSignal.timeout(ms)])
    let url = new URL(address)
    let again = 0
    for (let jumps = 0; ; ) {
      if (url.origin !== mirror.origin && !(url.protocol === 'https:' && url.port === '' && source.hosts.includes(url.hostname))) throw new NotGiven(502, `The mirror sends to ${url.host}, and this host is not allowed.`)
      const isMirror = url.origin === mirror.origin
      const login: Record<string, string> = isMirror && source.login ? { authorization: `Basic ${Buffer.from(`${source.login.name}:${source.login.password}`).toString('base64')}` } : {}
      const response = await this.options.fetch(url.href, { headers: { accept, 'user-agent': 'Nexgile-Agents', ...login }, signal: until })
      const to = response.headers.get('location')
      if ([301, 302, 303, 307, 308].includes(response.status) && to !== null && jumps < MOST_JUMPS && URL.canParse(to, url.href)) {
        await response.body?.cancel()
        url = new URL(to, url)
        jumps++
        continue
      }
      if ([429, 502, 503, 504].includes(response.status) && again < AGAIN_MS.length) {
        await response.body?.cancel()
        const named = Number(response.headers.get('retry-after') ?? Number.NaN) * 1000
        await Bun.sleep(Number.isNaN(named) ? AGAIN_MS[again]! : Math.min(Math.max(named, 100), MOST_AGAIN_MS))
        until.throwIfAborted()
        again++
        continue
      }
      if (response.ok) return { response, url: url.href }
      await response.body?.cancel()
      throw new NotGiven(response.status === 404 || response.status === 410 ? 404 : 502, response.status === 404 || response.status === 410 ? 'The mirror does not have it.' : response.status === 401 || response.status === 403 ? 'The mirror does not take the login of this area.' : `The mirror has a mistake (${response.status}).`)
    }
  }
}

const NAMES: Record<PackageKind, string> = { npm: 'npm', pypi: 'PyPI', maven: 'Maven' }
const emptyKnown = (): Known => ({ needed: new Set(), wanted: new Set(), forPart: new Map(), read: new Set(), files: new Map() })
const lastOf = (address: string): string => decodeURIComponent(address.replace(/[?#].*$/s, '').split('/').at(-1)!)
const readJson = (bytes: Uint8Array): unknown => JSON.parse(Buffer.from(bytes).toString('utf8'))

/** `@acme/*`, `org.apache.commons:*` and a name as it is. */
export function isAmong(name: string, list: Iterable<string>): boolean {
  if (list instanceof Set && list.has(name)) return true
  for (const one of list) if (one === name || (one.includes('*') && new RegExp(`^${one.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(name))) return true
  return false
}

function headOf(status: number, words: string, type: string, size: number | null): Buffer {
  // without its size the end of the line is its end
  return Buffer.from(`HTTP/1.1 ${status} ${words.replace(/[^\x20-\x7e]/g, '?')}\r\nContent-Type: ${type.replace(/[^\x20-\x7e]/g, '')}\r\n${size === null ? '' : `Content-Length: ${size}\r\n`}Connection: close\r\n\r\n`, 'latin1')
}

function readHead(text: string): Asked | null {
  const [first = '', ...rest] = text.split('\r\n')
  const [, method, address] = /^([A-Z]{1,20}) (\S+) HTTP\/1\.[01]$/.exec(first) ?? []
  if (!method || !address) return null
  const headers = new Map(rest.flatMap((one) => {
    const colon = one.indexOf(':')
    return colon < 1 ? [] : [[one.slice(0, colon).toLowerCase(), one.slice(colon + 1).trim()] as const]
  }))
  return { method, path: address.replace(/^http:\/\/[^/]*/i, '') || '/', headers }
}

async function wordsOf(response: Response): Promise<Uint8Array> {
  const pieces: Uint8Array[] = []
  let size = 0
  for await (const piece of (response.body ?? new Blob([]).stream()) as unknown as AsyncIterable<Uint8Array>) {
    size += piece.byteLength
    if (size > MOST_WORDS) throw new NotGiven(502, 'What the mirror says about this package is too long.')
    pieces.push(piece)
  }
  return new Uint8Array(Buffer.concat(pieces))
}

// --- npm

const NODE_NAME = /^(?=.{1,214}$)(?:@[A-Za-z0-9~-][A-Za-z0-9._~-]*\/)?[A-Za-z0-9~-][A-Za-z0-9._~-]*$/
type Needs = Record<string, unknown> | undefined
interface NodePage {
  versions?: Record<string, { dependencies?: Needs; optionalDependencies?: Needs; peerDependencies?: Needs; peerDependenciesMeta?: Record<string, { optional?: boolean }>; dist?: { tarball?: string } }>
}

// --- PyPI

const PYTHON_JSON = 'application/vnd.pypi.simple.v1+json'
const PYTHON_NAME = /^[a-z0-9](?:[a-z0-9-]{0,200}[a-z0-9])?$/
const PYTHON_FILE = /^[A-Za-z0-9][A-Za-z0-9._+!-]{0,300}\.(?:whl|tar\.gz|zip|tar\.bz2|tgz|egg)$/
export const pythonName = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-')
interface PythonFile {
  file: string
  url: string
  hashes: Record<string, string>
  'requires-python'?: string
  yanked?: boolean | string
  'core-metadata'?: boolean | Record<string, string>
  'data-dist-info-metadata'?: boolean | Record<string, string>
}

const pythonVersion = (name: string, file: string): string =>
  file.endsWith('.whl') ? (file.split('-')[1] ?? '') : file.replace(/\.(?:tar\.gz|zip|tar\.bz2|tgz|egg)$/, '').slice(name.length + 1).replace(/^[^0-9]*(?=\d)/, '')

function pythonJson(page: unknown): PythonFile[] {
  const files = (page as { files?: unknown[] } | null)?.files
  return Array.isArray(files) ? files.flatMap((one) => {
    const { filename, url, hashes, ...more } = one as Record<string, unknown>
    if (typeof filename !== 'string' || typeof url !== 'string') return []
    const kept = Object.fromEntries(['requires-python', 'yanked', 'core-metadata', 'data-dist-info-metadata'].flatMap((key) => (more[key] === undefined || more[key] === null ? [] : [[key, more[key]]])))
    return [{ file: filename, url, hashes: (hashes ?? {}) as Record<string, string>, ...kept }]
  }) : []
}

/** An older mirror gives a page with links. */
function pythonHtml(words: Uint8Array): PythonFile[] {
  const files: PythonFile[] = []
  let at: { attributes: Record<string, string>; text: string } | null = null
  const digest = (given: string | undefined): boolean | Record<string, string> | undefined => {
    if (given === undefined) return undefined
    const [, kind, value] = /^(\w+)=([0-9a-f]+)$/i.exec(given) ?? []
    return kind && value ? { [kind]: value } : given !== 'false'
  }
  const parser = new Parser({
    onopentag: (name, attributes) => void (name === 'a' && (at = { attributes, text: '' })),
    ontext: (text) => void (at && (at.text += text)),
    onclosetag: (name) => {
      if (name !== 'a' || at === null) return
      const { attributes, text } = at
      at = null
      if (attributes.href === undefined) return
      const hashes = digest(/#(\w+=[0-9a-f]+)$/i.exec(attributes.href)?.[1])
      const about = digest(attributes['data-core-metadata'] ?? attributes['data-dist-info-metadata'])
      files.push({
        file: text.trim(), url: attributes.href, hashes: typeof hashes === 'object' ? hashes : {}, ...(attributes['data-requires-python'] !== undefined && { 'requires-python': attributes['data-requires-python'] }),
        ...(attributes['data-yanked'] !== undefined && { yanked: attributes['data-yanked'] || true }), ...(about !== undefined && { 'core-metadata': about }),
      })
    },
  }, { decodeEntities: true })
  parser.end(Buffer.from(words).toString('utf8'))
  return files
}

/** `part`: it is needed only with this part of the package that says so. */
interface Requirement {
  name: string
  parts: string[]
  part: string | null
}
/** `Url.Lib_3[brotli,zstd] (>=2) ; extra == 'nice'` (https://packaging.python.org/en/latest/specifications/dependency-specifiers/). */
function requirementOf(text: string): Requirement | null {
  const [, name, parts = ''] = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(?:\[([^\]]*)\])?/.exec(text) ?? []
  if (!name) return null
  const part = /\bextra\s*==\s*["']([^"']+)["']|["']([^"']+)["']\s*==\s*extra\b/.exec(text.slice(text.indexOf(';') + 1))
  return { name: pythonName(name), parts: parts.split(',').map((one) => pythonName(one.trim())).filter((one) => one !== ''), part: part && text.includes(';') ? pythonName(part[1] ?? part[2]!) : null }
}

/** Of the head of a description (https://packaging.python.org/en/latest/specifications/core-metadata/). */
function needsOfPython(words: Uint8Array): Requirement[] {
  const [head = ''] = Buffer.from(words).toString('utf8').split(/\r?\n\r?\n/, 1)
  return head.split(/\r?\n/).flatMap((line) => requirementOf(/^Requires-Dist:(.*)$/i.exec(line)?.[1] ?? '') ?? [])
}

/** Of a package that came without a page about it. One that has to be built says there too what it needs for that. */
const TO_BUILD: Requirement[] = ['setuptools', 'wheel'].map((name) => ({ name, parts: [], part: null }))
function needsInPython(file: string, bytes: Uint8Array): Requirement[] {
  try {
    if (file.endsWith('.whl') || file.endsWith('.zip')) {
      const found = unzipSync(bytes, { filter: ({ name, originalSize }) => originalSize < 4 * 1024 * 1024 && /^[^/]+\/(?:METADATA|PKG-INFO|pyproject\.toml)$/.test(name) })
      return Object.entries(found).flatMap(([name, one]) => (name.endsWith('.toml') ? needsToBuild(one) : needsOfPython(one)))
    }
    if (!/\.(?:tar\.gz|tgz)$/.test(file)) return TO_BUILD
    return [...TO_BUILD, ...inTar(unpacked(bytes), /^[^/]+\/(?:PKG-INFO|pyproject\.toml)$/).flatMap(({ name, bytes: one }) => (name.endsWith('.toml') ? needsToBuild(one) : needsOfPython(one)))]
  } catch {
    // whatever this is, pip will say so
    return []
  }
}

function needsToBuild(words: Uint8Array): Requirement[] {
  const requires = (Bun.TOML.parse(Buffer.from(words).toString('utf8')) as { 'build-system'?: { requires?: unknown } })['build-system']?.requires
  return Array.isArray(requires) ? requires.flatMap((one) => requirementOf(String(one)) ?? []) : []
}

/** Not more than so much: a small package can say that it is endless. */
function unpacked(bytes: Uint8Array): Uint8Array {
  // its last four bytes say how long it is, and what is longer than that does not fit in
  const size = new DataView(bytes.buffer, bytes.byteOffset + bytes.byteLength - 4, 4).getUint32(0, true)
  return size > MOST_UNPACKED ? new Uint8Array() : gunzipSync(bytes, { out: new Uint8Array(size) })
}

function inTar(tar: Uint8Array, wanted: RegExp): Array<{ name: string; bytes: Uint8Array }> {
  const found: Array<{ name: string; bytes: Uint8Array }> = []
  const text = (from: number, most: number) => Buffer.from(tar.subarray(from, from + most)).toString('utf8').replace(/\0.*$/s, '')
  for (let at = 0; at + 512 <= tar.byteLength && tar[at] !== 0; ) {
    const size = Number.parseInt(text(at + 124, 12).trim(), 8)
    if (!Number.isSafeInteger(size) || size < 0) break
    const name = text(at, 100)
    if (wanted.test(name)) found.push({ name, bytes: tar.subarray(at + 512, at + 512 + size) })
    at += 512 + Math.ceil(size / 512) * 512
  }
  return found
}

// --- Maven

type MavenValues = Map<string, Record<string, string>>
type Part = Record<string, string>

/**
 * What a description of Maven names (https://maven.apache.org/pom.html) and somebody who uses it loads: its parent, what it needs to run, and lists of
 * versions. What it needs for its own tests, or what it leaves to others, is not among it. `builds`: also what builds it, for a parent of a project.
 */
export function needsOfMaven(pom: string, values: MavenValues = new Map(), builds = true): string[] {
  const parts: Array<{ kind: string; part: Part; isManaged: boolean }> = []
  const own: Part = {}
  const properties: Part = {}
  const path: string[] = []
  const open: Array<{ kind: string; part: Part; depth: number; isManaged: boolean }> = []
  let text = ''
  const parser = new Parser({
    onopentagname: (name) => {
      path.push(name)
      text = ''
      if (['parent', 'dependency', 'plugin', 'extension', 'exclusion', 'annotationProcessorPath', 'path'].includes(name)) open.push({ kind: name, part: {}, depth: path.length, isManaged: path.includes('dependencyManagement') })
    },
    ontext: (more) => void (text += more),
    onclosetag: (name) => {
      const inside = open.at(-1)
      if (inside && inside.depth === path.length) {
        parts.push(open.pop()!)
      } else if (inside && inside.depth === path.length - 1) inside.part[name] = text.trim()
      else if (path.length === 2) own[name] = text.trim()
      else if (path.length === 3 && path[1] === 'properties') properties[name] = text.trim()
      path.pop()
      text = ''
    },
  }, { xmlMode: true, decodeEntities: true })
  parser.end(pom)
  const parent = parts.find(({ kind }) => kind === 'parent')?.part
  const above = parent ? (values.get(`${parent.groupId}:${parent.artifactId}:${parent.version}`) ?? {}) : {}
  const known: Part = { ...above, ...properties }
  for (const [key, value] of Object.entries({ groupId: own.groupId ?? parent?.groupId, version: own.version ?? parent?.version, artifactId: own.artifactId })) {
    if (value !== undefined) for (const before of ['project.', 'pom.', '']) known[`${before}${key}`] = value
  }
  if (parent) for (const key of ['groupId', 'version']) if (parent[key] !== undefined) known[`project.parent.${key}`] = known[`parent.${key}`] = parent[key]
  if (known.groupId && known.artifactId && known.version) values.set(`${known.groupId}:${known.artifactId}:${known.version}`, known)
  const said = (given: string): string => {
    let value = given
    for (let round = 0; round < 10 && value.includes('${'); round++) value = value.replace(/\$\{([^${}]+)\}/g, (whole, key: string) => known[key] ?? whole)
    // a value that stands somewhere else: whatever has this group and the rest of the name
    return value.replace(/\$\{[^}]*\}/g, '*')
  }
  return parts.flatMap(({ kind, part, isManaged }) => {
    if (kind === 'dependency' && (isManaged ? part.scope !== 'import' : part.optional === 'true' || ['test', 'provided', 'system'].includes(part.scope ?? ''))) return []
    if (kind !== 'dependency' && kind !== 'parent' && !builds) return []
    const group = part.groupId === undefined && kind === 'plugin' ? 'org.apache.maven.plugins' : said(part.groupId ?? '')
    const artifact = said(part.artifactId ?? '')
    return kind === 'exclusion' || !/^[\w.-]+$/.test(group) || !/^[\w.*-]+$/.test(artifact) || artifact === '*' ? [] : [`${group}:${artifact}`]
  })
}
