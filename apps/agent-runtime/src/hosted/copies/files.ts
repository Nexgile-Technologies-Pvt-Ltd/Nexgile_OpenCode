/**
 * The files of a hosted Runtime in the second place (RDY-7): each one in each of its versions. A new file goes there at once after it was written. Once a day, and at each start, both places are compared, so that also one
 * is copied that a machine had no time for, and one that is not there any more is marked as gone. A file that is gone is kept as long as a copy of the database can name it; then the platform deletes it.
 *
 * The names there say nothing: they are worked out from the name in the Runtime and a secret. The real name stands in the sealed file.
 */
import { createHash, createHmac } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ObjectStore } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from '../../log.ts'
import type { StoredFiles } from '../export.ts'
import type { CopyPlace } from './place.ts'
import { type CopyKey, once, open, seal, whole } from './sealed.ts'

const FILES = 'files/'
const GONE = 'gone/'
/** What the Runtime writes about itself, for this one life alone (`packages/agent-runtime/src/recovery`), and what it writes to see whether it can. */
const NOT_COPIED = /^(?:installation|health)\//
const AT_ONCE = 8
/** Together, while they wait for the second place. Above that they are found by the next look at everything. */
const MOST_WAITING = 256 * 1024 * 1024
const AGAIN_MS = [1_000, 5_000, 30_000, 60_000]
/** A file was written a little before its copy was. */
const LATER_MS = 5 * 60_000
/** Both places are compared each day and at each start. What was written since the last time is surely newer than this. */
const RECENT_MS = 2 * 86_400_000

export interface Compared {
  at: Date
  files: number
  copied: number
  gone: number
}

/** The names that a file has in the second place. */
export class CopyNames {
  private readonly secret: Buffer
  constructor(seed: string) {
    this.secret = createHmac('sha256', seed).update('nexgile hosted names of copies').digest()
  }
  of = (path: string): string => createHmac('sha256', this.secret).update(path).digest('hex').slice(0, 40)
  version = (path: string, bytes: Uint8Array): string => `${FILES}${this.of(path)}/${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}`
}

async function* envelope(path: string, bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield new TextEncoder().encode(`${JSON.stringify({ path })}\n`)
  yield bytes
}

async function readCopy(place: CopyPlace, keys: readonly CopyKey[], version: string): Promise<{ path: string; bytes: Uint8Array } | null> {
  const sealed = await place.get(version)
  if (!sealed) return null
  const all = await whole(open(version, keys, once(sealed)))
  const line = all.indexOf(10)
  return { path: (JSON.parse(new TextDecoder().decode(all.subarray(0, line))) as { path: string }).path, bytes: all.subarray(line + 1) }
}

/** Copies what the Runtime writes, beside its work. */
export class FileCopies {
  problem: unknown = null
  compared: Compared | null = null
  private readonly names: CopyNames
  private readonly line: Array<{ path: string; bytes: Uint8Array }> = []
  private waitingBytes = 0
  private isWorking: Promise<void> | null = null
  private readonly stopped = new AbortController()

  constructor(private readonly o: { place: CopyPlace; key: CopyKey; seed: string; log: Log; againMs?: readonly number[] }) {
    this.names = new CopyNames(o.seed)
  }

  get waiting(): number {
    return this.line.length
  }

  /** The store as the Runtime uses it. It never waits for the second place, and hears nothing of it. */
  around(objects: ObjectStore): ObjectStore {
    return {
      kind: objects.kind,
      put: async (path, bytes) => {
        await objects.put(path, bytes)
        this.add(path, bytes)
      },
      get: (path) => objects.get(path), delete: (path) => objects.delete(path), deleteUnder: (prefix) => objects.deleteUnder(prefix), check: () => objects.check(),
    }
  }

  private add(path: string, bytes: Uint8Array): void {
    if (NOT_COPIED.test(path) || this.stopped.signal.aborted) return
    if (this.waitingBytes + bytes.byteLength > MOST_WAITING) return
    this.line.push({ path, bytes })
    this.waitingBytes += bytes.byteLength
    this.isWorking ??= this.work().finally(() => (this.isWorking = null))
  }

  private async work(): Promise<void> {
    let tries = 0
    while (this.line.length > 0 && !this.stopped.signal.aborted) {
      const next = this.line.slice(0, AT_ONCE)
      try {
        await Promise.all(next.map(({ path, bytes }) => this.copy(path, bytes)))
        this.line.splice(0, next.length)
        this.waitingBytes -= next.reduce((sum, { bytes }) => sum + bytes.byteLength, 0)
        this.problem = null
        tries = 0
      } catch (err) {
        if (tries === 0) this.o.log.warn('hosted_files_wait', { files: this.line.length, ...errorWords(err) })
        this.problem = err
        const again = this.o.againMs ?? AGAIN_MS
        await sleep(again[Math.min(tries++, again.length - 1)]!, undefined, { signal: this.stopped.signal }).catch(() => {})
      }
    }
  }

  private async copy(path: string, bytes: Uint8Array): Promise<void> {
    const version = this.names.version(path, bytes)
    await this.o.place.put(version, await whole(seal(version, this.o.key, envelope(path, bytes))))
  }

  /** Both places beside each other. Without the mark of the Runtime in the first one, that is another disk or bucket, and nothing counts as gone. */
  async compare(files: StoredFiles, at: Date): Promise<Compared> {
    const { place } = this.o
    const recent = at.getTime() - RECENT_MS
    /** When its newest copy was made. */
    const there = new Map<string, number>()
    const recentCopies = new Set<string>()
    for await (const { key, at: made } of place.list(FILES)) {
      const name = key.split('/')[1]!
      there.set(name, Math.max(there.get(name) ?? 0, made.getTime()))
      if (made.getTime() >= recent) recentCopies.add(key)
    }
    /** An empty mark: it came back. */
    const gone = new Map<string, boolean>()
    for await (const { key, bytes } of place.list(GONE)) gone.set(key.slice(GONE.length), bytes > 0)
    let [n, copied, went, isOurs] = [0, 0, 0, false]
    const seen = new Set<string>()
    for await (const { path, at: written, read } of files.list()) {
      if (path === 'installation/mark.json') isOurs = true
      if (NOT_COPIED.test(path)) continue
      this.stopped.signal.throwIfAborted()
      const name = this.names.of(path)
      seen.add(name)
      n++
      if (gone.get(name)) await place.put(`${GONE}${name}`, new Uint8Array(0))
      // one that was written again since is copied once more; the same bytes have the same name there
      const isThere = (there.get(name) ?? 0) >= written.getTime()
      if (isThere && written.getTime() < recent) continue
      // one that is deleted at this moment is none
      const bytes = await read().catch(() => null)
      if (!bytes) continue
      // written twice within a moment, and the machine stopped after the first copy: the time alone would say that it is there
      if (isThere && recentCopies.has(this.names.version(path, bytes))) continue
      await this.copy(path, bytes)
      copied++
    }
    if (isOurs) {
      for (const name of there.keys()) {
        if (seen.has(name) || gone.get(name)) continue
        await place.put(`${GONE}${name}`, new TextEncoder().encode(at.toISOString()))
        went++
      }
    }
    this.compared = { at, files: n, copied, gone: went }
    this.o.log.info('hosted_files_compared', { files: n, copied, gone: went })
    return this.compared
  }

  /** What waits is copied within this time; the next look at everything finds the rest. */
  async stop(withinMs: number): Promise<void> {
    if (this.isWorking && withinMs > 0) await Promise.race([this.isWorking, Bun.sleep(withinMs)])
    this.stopped.abort()
    await this.isWorking
  }
}

/** The files as they were at a moment, out of the copies. */
export class CopiedFiles {
  private readonly names: CopyNames
  private versions: Promise<Map<string, Array<{ key: string; at: Date }>>> | null = null
  constructor(private readonly o: { place: CopyPlace; keys: readonly CopyKey[]; seed: string; at: Date }) {
    this.names = new CopyNames(o.seed)
  }

  private all(): Promise<Map<string, Array<{ key: string; at: Date }>>> {
    return (this.versions ??= (async () => {
      const all = new Map<string, Array<{ key: string; at: Date }>>()
      for await (const { key, at } of this.o.place.list(FILES)) {
        const name = key.split('/')[1]!
        const known = all.get(name)
        if (known) known.push({ key, at })
        else all.set(name, [{ key, at }])
      }
      return all
    })().catch((err: unknown) => {
      this.versions = null
      throw err
    }))
  }

  /** The last version before the moment; one that was copied only later is better than none. */
  private versionOf(versions: ReadonlyArray<{ key: string; at: Date }>): string {
    const sorted = [...versions].sort((a, b) => a.at.getTime() - b.at.getTime())
    return (sorted.findLast(({ at }) => at.getTime() <= this.o.at.getTime() + LATER_MS) ?? sorted[0]!).key
  }

  async get(path: string): Promise<Uint8Array | null> {
    const versions = (await this.all()).get(this.names.of(path))
    return versions ? ((await readCopy(this.o.place, this.o.keys, this.versionOf(versions)))?.bytes ?? null) : null
  }

  /** Puts each file back that was there at the moment and is not there now: those that were deleted since, or all of them when the bucket is a new one. How many. */
  async bringBack(files: StoredFiles, put: (path: string, bytes: Uint8Array) => Promise<void>): Promise<number> {
    const there = new Set<string>()
    for await (const { path } of files.list()) there.add(this.names.of(path))
    const goneBefore = new Set<string>()
    for await (const { key, bytes } of this.o.place.list(GONE)) {
      if (bytes === 0) continue
      const since = await this.o.place.get(key)
      if (since && Date.parse(new TextDecoder().decode(since)) < this.o.at.getTime()) goneBefore.add(key.slice(GONE.length))
    }
    const missing = [...(await this.all())].filter(([name]) => !there.has(name) && !goneBefore.has(name))
    let n = 0
    for (let i = 0; i < missing.length; i += AT_ONCE) {
      await Promise.all(missing.slice(i, i + AT_ONCE).map(async ([, versions]) => {
        const copy = await readCopy(this.o.place, this.o.keys, this.versionOf(versions))
        if (!copy) return
        await put(copy.path, copy.bytes)
        n++
      }))
    }
    return n
  }
}

/**
 * The store of a copy that stands beside the Runtime. It reads the files of the Runtime and those of the copies, and writes and deletes nothing there: what is new lies on its own volume.
 */
export class BesideObjects implements ObjectStore {
  readonly kind: ObjectStore['kind']
  private readonly deleted = new Set<string>()
  constructor(private readonly own: ObjectStore, private readonly others: ReadonlyArray<{ get(path: string): Promise<Uint8Array | null> }>) {
    this.kind = own.kind
  }

  async put(path: string, bytes: Uint8Array, digest?: string): Promise<void> {
    await this.own.put(path, bytes, digest)
    this.deleted.delete(path)
  }

  async get(path: string): Promise<Uint8Array | null> {
    const mine = await this.own.get(path)
    if (mine || NOT_COPIED.test(path) || this.isDeleted(path)) return mine
    for (const other of this.others) {
      const bytes = await other.get(path)
      if (bytes) return bytes
    }
    return null
  }

  private isDeleted = (path: string): boolean => this.deleted.has(path) || path.split('/').some((_, i, parts) => i > 0 && this.deleted.has(`${parts.slice(0, i).join('/')}/`))

  async delete(path: string): Promise<void> {
    await this.own.delete(path)
    this.deleted.add(path)
  }

  async deleteUnder(prefix: string): Promise<number> {
    const n = await this.own.deleteUnder(prefix)
    this.deleted.add(prefix)
    return n
  }

  check = (): Promise<void> => this.own.check()
}
