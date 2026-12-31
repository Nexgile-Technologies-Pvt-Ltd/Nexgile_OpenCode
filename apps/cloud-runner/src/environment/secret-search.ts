/**
 * Is a secret on the disk of a build? (MCH-3) Everything below the given folders is looked at: the content of each file,
 * also inside archives and compressed files (gzip, zip, tar, bzip2, xz, zstd, brotli, Git's objects, one in the other), the
 * names of files, where links lead, and the attributes of files. `search-worker.ts` runs it in a process of its own, in a
 * sandbox without a network, because it opens files that a build has written.
 *
 * What it cannot find: a secret that a command has encrypted or changed in a way of its own. It is made against accidents;
 * against intent there are the network's limits, the mark "also for builds" and the review of the default branch.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, closeSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, type Stats } from 'node:fs'
import { open } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { brotliDecompressSync, createGunzip, gunzipSync, inflateRawSync, inflateSync } from 'node:zlib'
import { BytesFinder, needlesOf, type Needle, type SecretToFind } from './secret-forms.ts'

export interface SearchRequest {
  /** What is searched, and what paths in the answer are relative to. */
  root: string
  /** Whole paths that are left out, with everything below them. */
  skip: string[]
  secrets: SecretToFind[]
  deadlineMs: number
}

export interface SearchHit {
  /** Relative to `root`; `!` and a name follow for each archive around it. */
  path: string
  /** The name of the secret. */
  secret: string
  /** How it was written: `plain`, `base64`, `hex`, `name of a file` … */
  form: string
}

export interface SearchResult {
  hits: SearchHit[]
  files: number
  /** Bytes looked at, with the unpacked ones. */
  bytes: number
  /** What everything takes on the disk. */
  usedBytes: number
  /** Files that could not be opened, or not to their end. */
  unopened: string[]
  /** False when the time was over before the end. */
  complete: boolean
  ms: number
}

export const MAX_HITS = 20
const MAX_UNOPENED = 20
/** A piece of a large file. */
const CHUNK = 8 * 1024 * 1024
/** Unpacked in memory at most; more is looked at as it flows, without what is packed inside it. */
const MAX_UNPACKED = 96 * 1024 * 1024
/** Of one packed file nothing is looked at after this: a file that unpacks without an end. */
const MAX_FLOW = 8 * 1024 * 1024 * 1024
const MAX_DEPTH = 5

/**
 * The first secret in a file of any size that is no folder of files: Docker's disk (MCH-5). It is read as it lies there, so what
 * containerd keeps packed is not opened; the files of each layer lie beside it as they are.
 */
export async function searchDiskFile(path: string, secrets: readonly SecretToFind[], deadlineMs: number): Promise<{ secret: string; form: string } | null> {
  const finder = new BytesFinder(needlesOf(secrets))
  const started = performance.now()
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.allocUnsafe(CHUNK)
    for (let kept = 0; ;) {
      const { bytesRead } = await file.read(buffer, kept, buffer.length - kept)
      if (bytesRead === 0) return null
      if (performance.now() - started > deadlineMs) throw new Error('The time is over')
      const data = buffer.subarray(0, kept + bytesRead)
      const found = finder.find(data)
      if (found) return { secret: secrets[found.secret]!.name, form: found.form }
      kept = Math.min(finder.overlap, data.length)
      buffer.copyWithin(0, data.length - kept, data.length)
    }
  } finally {
    await file.close()
  }
}

type Xattrs = (path: string) => Uint8Array[]

export class SecretSearch {
  private readonly finder: BytesFinder
  private readonly started = performance.now()
  private readonly result: SearchResult = { hits: [], files: 0, bytes: 0, usedBytes: 0, unopened: [], complete: true, ms: 0 }
  private readonly buffer = Buffer.allocUnsafe(CHUNK)
  private readonly links = new Set<string>()

  constructor(private readonly request: SearchRequest, private readonly xattrs: Xattrs = () => []) {
    this.finder = new BytesFinder(needlesOf(request.secrets))
  }

  async run(): Promise<SearchResult> {
    await this.folder(this.request.root)
    this.result.ms = Math.round(performance.now() - this.started)
    return this.result
  }

  private over(): boolean {
    if (this.result.hits.length >= MAX_HITS) return true
    if (performance.now() - this.started < this.request.deadlineMs) return false
    this.result.complete = false
    return true
  }

  private hit(path: string, needle: Needle, form = needle.form): void {
    const secret = this.request.secrets[needle.secret]!.name
    if (this.result.hits.length < MAX_HITS && !this.result.hits.some((h) => h.path === path && h.secret === secret)) this.result.hits.push({ path, secret, form })
  }

  /** A path that holds the secret itself must not carry it into a log. */
  private shown(path: string): string {
    return path.split('/').map((name) => (this.finder.find(Buffer.from(name)) ? '(name with the secret)' : name)).join('/')
  }

  private unopened(path: string): void {
    if (this.result.unopened.length < MAX_UNOPENED) this.result.unopened.push(this.shown(path))
  }

  private async folder(dir: string): Promise<void> {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      // A folder that a command closed: opened for us, and left so (its owner is the same)
      try {
        chmodSync(dir, 0o700)
        names = readdirSync(dir)
      } catch {
        return this.unopened(relative(this.request.root, dir))
      }
    }
    for (const name of names) {
      if (this.over()) return
      const path = join(dir, name)
      if (this.request.skip.includes(path)) continue
      let stat: Stats
      try {
        stat = lstatSync(path)
      } catch {
        continue
      }
      const rel = relative(this.request.root, path)
      const inName = this.finder.find(Buffer.from(name))
      if (inName) this.hit(this.shown(rel), inName, 'name of a file')
      for (const value of this.xattrs(path)) {
        const found = this.finder.find(value)
        if (found) this.hit(this.shown(rel), found, 'attribute of a file')
      }
      const key = `${stat.dev}:${stat.ino}`
      const again = stat.nlink > 1 && !stat.isDirectory() && this.links.has(key)
      if (stat.nlink > 1 && !stat.isDirectory()) this.links.add(key)
      if (!again) this.result.usedBytes += stat.blocks * 512
      if (stat.isSymbolicLink()) {
        const found = this.finder.find(Buffer.from(readlinkSync(path)))
        if (found) this.hit(this.shown(rel), found, 'target of a link')
      } else if (stat.isDirectory()) await this.folder(path)
      else if (stat.isFile() && !again) await this.file(path, this.shown(rel), stat.size)
    }
  }

  private async file(path: string, rel: string, size: number): Promise<void> {
    this.result.files++
    let fd: number
    try {
      fd = openSync(path, 'r')
    } catch {
      try {
        chmodSync(path, 0o600)
        fd = openSync(path, 'r')
      } catch {
        return this.unopened(rel)
      }
    }
    try {
      if (size <= CHUNK) {
        const n = readFully(fd, this.buffer, 0)
        const data = this.buffer.subarray(0, n)
        this.look(data, rel)
        if (packing(data, rel)) await this.packed(Buffer.from(data), rel, 0, path)
        return
      }
      const { overlap } = this.finder
      let kept = 0
      let kind: Packing | null = null
      for (let first = true; ; first = false) {
        const n = readFully(fd, this.buffer, kept)
        if (n === 0) break
        const data = this.buffer.subarray(0, kept + n)
        if (first) kind = packing(data, rel)
        this.look(data, rel)
        if (this.over()) return
        kept = Math.min(overlap, data.length)
        this.buffer.copyWithin(0, data.length - kept, data.length)
      }
      if (kind === null) return
      if (size <= MAX_UNPACKED) await this.packed(readFileSync(path), rel, 0, path)
      else await this.flow(path, rel)
    } catch {
      this.unopened(rel)
    } finally {
      closeSync(fd)
    }
  }

  private look(data: Uint8Array, rel: string): boolean {
    this.result.bytes += data.length
    const found = this.finder.find(data)
    if (found) this.hit(rel, found)
    return found !== null
  }

  /** What is inside a packed file. `path` is null for one that was itself inside another. */
  private async packed(data: Buffer, rel: string, depth: number, path: string | null): Promise<void> {
    if (depth >= MAX_DEPTH || this.over()) return
    const kind = packing(data, rel)
    if (kind === null) return
    if (kind === 'zip') return this.zip(data, rel, depth)
    if (kind === 'tar') return this.tar(data, rel, depth)
    if (kind === 'git pack') return this.gitPack(path, rel)
    let out: Buffer
    try {
      out = unpack(kind, data)
    } catch (error) {
      if (path && (error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') return this.flow(path, rel)
      // Two bytes at the beginning of a picture or a program look like zlib: not a packed file then
      if (kind !== 'zlib' && kind !== 'brotli') this.unopened(rel)
      return
    }
    const inside = `${rel}!`
    this.look(out, inside)
    await this.packed(out, inside, depth + 1, null)
  }

  private async zip(data: Buffer, rel: string, depth: number): Promise<void> {
    const entries = zipEntries(data)
    if (!entries) return this.unopened(rel)
    for (const e of entries) {
      if (this.over()) return
      const name = `${rel}!${this.shown(e.name)}`
      const inName = this.finder.find(Buffer.from(e.name))
      if (inName) this.hit(name, inName, 'name of a file')
      if (e.size === 0) continue
      let out: Buffer
      try {
        out = e.method === 0 ? e.data : e.method === 8 && !e.locked ? inflateRawSync(e.data, { maxOutputLength: MAX_UNPACKED }) : fail()
      } catch {
        this.unopened(name)
        continue
      }
      // A stored one was looked at with the archive
      if (e.method !== 0) this.look(out, name)
      await this.packed(out, name, depth + 1, null)
    }
  }

  private async tar(data: Buffer, rel: string, depth: number): Promise<void> {
    // Its plain files were looked at with the archive itself; only what is packed inside is left
    for (const e of tarEntries(data)) {
      if (this.over()) return
      if (packing(e.data, e.name)) await this.packed(e.data, `${rel}!${this.shown(e.name)}`, depth + 1, null)
    }
  }

  /** A large packed file, looked at piece by piece while it is unpacked. */
  private async flow(path: string, rel: string): Promise<void> {
    const fd = openSync(path, 'r')
    const head = Buffer.alloc(512)
    readFully(fd, head, 0)
    closeSync(fd)
    const kind = packing(head, rel)
    if (kind === 'git pack') return this.gitPack(path, rel)
    if (kind === 'zip') return this.program('unzip', ['-p', path], rel)
    if (kind === 'bzip2' || kind === 'xz') return this.program(kind, ['-dc', path], rel)
    if (kind !== 'gzip') return kind === 'zlib' || kind === null ? undefined : this.unopened(rel)
    const stream = Bun.file(path).stream() as unknown as AsyncIterable<Uint8Array>
    const gunzip = createGunzip()
    const feed = (async () => {
      for await (const chunk of stream) if (!gunzip.write(chunk)) await new Promise<void>((done) => gunzip.once('drain', () => done()).once('close', () => done()))
      gunzip.end()
    })().catch(() => gunzip.destroy())
    try {
      await this.pieces(gunzip, `${rel}!`)
    } catch {
      this.unopened(rel)
    } finally {
      gunzip.destroy()
      await feed
    }
  }

  private async program(file: string, args: string[], rel: string, env?: Record<string, string>): Promise<void> {
    let child: ReturnType<typeof Bun.spawn>
    try {
      child = Bun.spawn([file, ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', ...(env ? { env: { ...process.env, ...env } } : {}) })
    } catch {
      return this.unopened(rel)
    }
    try {
      await this.pieces(child.stdout as unknown as AsyncIterable<Uint8Array>, `${rel}!`)
    } finally {
      child.kill('SIGKILL')
      const code = await child.exited
      if (code !== 0 && child.signalCode === null) this.unopened(rel)
    }
  }

  private async pieces(stream: AsyncIterable<Uint8Array>, rel: string): Promise<void> {
    let before: Uint8Array = new Uint8Array(0)
    let total = 0
    for await (const chunk of stream) {
      const data = before.length > 0 ? Buffer.concat([before, chunk]) : chunk
      if (this.look(data, rel)) return
      before = data.slice(Math.max(0, data.length - this.finder.overlap))
      total += chunk.length
      if (total > MAX_FLOW) return this.unopened(rel)
      if (this.over()) return
    }
  }

  /** The objects of a repository that a command has cloned or made: Git unpacks them. */
  private async gitPack(path: string | null, rel: string): Promise<void> {
    const at = path?.lastIndexOf('/objects/pack/') ?? -1
    if (!path || at === -1) return this.unopened(rel)
    const dir = path.slice(0, at)
    // One call reads every pack of the repository
    if (this.links.has(`git:${dir}`)) return
    this.links.add(`git:${dir}`)
    await this.program('git', ['--git-dir', dir, 'cat-file', '--batch-all-objects', '--batch', '--buffer', '--unordered'], rel, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*', GIT_NO_LAZY_FETCH: '1' })
  }
}

const fail = (): never => {
  throw new Error('not opened')
}

function readFully(fd: number, buffer: Buffer, from: number): number {
  let n = 0
  while (from + n < buffer.length) {
    const got = readSync(fd, buffer, from + n, buffer.length - from - n, null)
    if (got === 0) break
    n += got
  }
  return n
}

type Packing = 'gzip' | 'zlib' | 'bzip2' | 'xz' | 'zstd' | 'brotli' | 'zip' | 'tar' | 'git pack' | 'other'

/** How a file is packed, by its first bytes (brotli has none of its own, so by its name). */
export function packing(d: Uint8Array, name: string): Packing | null {
  if (d.length < 8) return null
  const is = (...bytes: number[]) => bytes.every((b, i) => d[i] === b)
  if (is(0x1f, 0x8b, 0x08)) return 'gzip'
  if (is(0x50, 0x4b, 0x03, 0x04) || is(0x50, 0x4b, 0x05, 0x06)) return 'zip'
  if (is(0x42, 0x5a, 0x68) && d[3]! >= 0x31 && d[3]! <= 0x39) return 'bzip2'
  if (is(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00)) return 'xz'
  if (is(0x28, 0xb5, 0x2f, 0xfd)) return 'zstd'
  if (is(0x50, 0x41, 0x43, 0x4b) && name.endsWith('.pack')) return 'git pack'
  if (is(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c) || is(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07) || is(0x04, 0x22, 0x4d, 0x18)) return 'other'
  if (d.length > 262 && Buffer.from(d.buffer, d.byteOffset + 257, 5).toString('latin1') === 'ustar') return 'tar'
  if (/\.br$/i.test(name)) return 'brotli'
  if ((d[0]! & 0x0f) === 8 && d[0]! >> 4 <= 7 && ((d[0]! << 8) | d[1]!) % 31 === 0) return 'zlib'
  return null
}

function unpack(kind: Packing, data: Buffer): Buffer {
  const limit = { maxOutputLength: MAX_UNPACKED }
  switch (kind) {
    case 'gzip':
      return gunzipSync(data, limit)
    case 'zlib':
      return inflateSync(data, limit)
    case 'brotli':
      return brotliDecompressSync(data, limit)
    case 'zstd':
      return Buffer.from(Bun.zstdDecompressSync(data))
    case 'bzip2':
    case 'xz': {
      const run = spawnSync(kind, ['-dc'], { input: data, maxBuffer: MAX_UNPACKED, stdio: ['pipe', 'pipe', 'ignore'] })
      if (run.error && (run.error as NodeJS.ErrnoException).code === 'ENOBUFS') throw Object.assign(new Error('too large'), { code: 'ERR_BUFFER_TOO_LARGE' })
      return run.status === 0 ? run.stdout : fail()
    }
    default:
      return fail()
  }
}

interface ZipEntry {
  name: string
  method: number
  locked: boolean
  size: number
  data: Buffer
}

/** The files of a zip by its list at the end; null when there is none. */
export function zipEntries(d: Buffer): ZipEntry[] | null {
  let end = -1
  for (let i = d.length - 22; i >= Math.max(0, d.length - 22 - 65_535); i--) {
    if (d.readUInt32LE(i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end === -1) return null
  const out: ZipEntry[] = []
  let at = d.readUInt32LE(end + 16)
  const count = d.readUInt16LE(end + 10)
  for (let n = 0; n < count; n++) {
    if (at + 46 > d.length || d.readUInt32LE(at) !== 0x02014b50) return out.length > 0 ? out : null
    const flags = d.readUInt16LE(at + 8)
    const method = d.readUInt16LE(at + 10)
    const packed = d.readUInt32LE(at + 20)
    const size = d.readUInt32LE(at + 24)
    const nameLength = d.readUInt16LE(at + 28)
    const local = d.readUInt32LE(at + 42)
    const name = d.toString('utf8', at + 46, at + 46 + nameLength)
    at += 46 + nameLength + d.readUInt16LE(at + 30) + d.readUInt16LE(at + 32)
    if (local + 30 > d.length) continue
    const from = local + 30 + d.readUInt16LE(local + 26) + d.readUInt16LE(local + 28)
    out.push({ name, method, locked: (flags & 1) === 1, size, data: d.subarray(from, Math.min(d.length, from + packed)) })
  }
  return out
}

function* tarEntries(d: Buffer): Generator<{ name: string; data: Buffer }> {
  for (let at = 0; at + 512 <= d.length; ) {
    const size = Number.parseInt(d.toString('latin1', at + 124, at + 136).replace(/[^0-7]/g, '') || '0', 8)
    const type = d[at + 156]
    const name = d.toString('utf8', at, at + 100).replace(/\0.*$/s, '')
    if (name === '' && size === 0) return
    if (type === 0x30 || type === 0) yield { name, data: d.subarray(at + 512, Math.min(d.length, at + 512 + size)) }
    at += 512 + Math.ceil(size / 512) * 512
  }
}
