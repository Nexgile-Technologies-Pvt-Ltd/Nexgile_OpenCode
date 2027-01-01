/**
 * The files of the code index that lie on this service's own disk (WIS-1): sealed as in the storage, up to a limit. One that is asked for is fetched once, however many
 * ask; where there is no room, the one that nobody has asked for longest goes. A service that starts again finds them there: they are named by their object, whose bytes
 * never change, and one that was cut or changed does not open.
 */
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface WantedFile {
  orgId: string
  id: string
  /** Of the sealed file. */
  bytes: number
}
export type LoadProblem = 'storage' | 'lost' | 'too_large' | 'no_room'

const NAME = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.sealed$/
/** What stays free on the disk for everything else. */
const FREE_BYTES = 512 * 1024 ** 2
/** Files on their way from the storage at the same time. */
const AT_ONCE = 8

interface Held {
  bytes: number
  usedAt: number
  /** Questions that read it now: it stays. */
  users: number
}

export class LocalFiles {
  private readonly held = new Map<string, Held>()
  private readonly loading = new Map<string, Promise<LoadProblem | null>>()
  private readonly waiting: Array<() => void> = []
  private atWork = 0
  private bytes = 0
  private isReady = false
  private use = 0

  constructor(private readonly o: { folder: string; maxBytes: number; fetch(file: WantedFile): Promise<ReadableStream<Uint8Array>>; onDrop(ids: string[]): void; freeBytes?: () => Promise<number> }) {}

  pathOf(id: string): string {
    return join(this.o.folder, `${id}.sealed`)
  }

  has(file: WantedFile): boolean {
    this.prepare()
    return this.held.get(file.id)?.bytes === file.bytes
  }

  get ids(): string[] {
    return [...this.held.keys()]
  }

  get size(): { files: number; bytes: number } {
    return { files: this.held.size, bytes: this.bytes }
  }

  /** Brings the file onto the disk, or says why not. */
  load(file: WantedFile): Promise<LoadProblem | null> {
    this.prepare()
    if (this.has(file)) return Promise.resolve(null)
    const running = this.loading.get(file.id)
    if (running) return running
    const work = this.inTurn(() => this.fetch(file)).finally(() => this.loading.delete(file.id))
    this.loading.set(file.id, work)
    return work
  }

  /** Runs `work` while the file stays where it is; null when it is not there. */
  async using<T>(id: string, work: (path: string) => Promise<T>): Promise<T | null> {
    const held = this.held.get(id)
    if (!held) return null
    held.users++
    held.usedAt = ++this.use
    try {
      return await work(this.pathOf(id))
    } finally {
      held.users--
    }
  }

  /** It does not open, or nobody needs it any more. */
  forget(id: string): void {
    const held = this.held.get(id)
    if (!held) return
    this.held.delete(id)
    this.bytes -= held.bytes
    try {
      unlinkSync(this.pathOf(id))
    } catch {
      // gone already: another service with the same folder, or somebody who made room
    }
    this.o.onDrop([id])
  }

  private prepare(): void {
    if (this.isReady) return
    this.isReady = true
    mkdirSync(this.o.folder, { recursive: true, mode: 0o700 })
    for (const name of readdirSync(this.o.folder)) {
      const id = NAME.exec(name)?.[1]
      if (!id) continue
      const { size } = statSync(join(this.o.folder, name), { throwIfNoEntry: false }) ?? {}
      if (size === undefined) continue
      this.held.set(id, { bytes: size, usedAt: 0, users: 0 })
      this.bytes += size
    }
  }

  private async inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (this.atWork >= AT_ONCE) await new Promise<void>((resolve) => this.waiting.push(resolve))
    this.atWork++
    try {
      return await work()
    } finally {
      this.atWork--
      this.waiting.shift()?.()
    }
  }

  private async fetch(file: WantedFile): Promise<LoadProblem | null> {
    if (file.bytes > this.o.maxBytes) return 'too_large'
    if (!(await this.makeRoom(file.bytes))) return 'no_room'
    // Counted from now on, so that others that are on their way have no room for the same bytes
    this.bytes += file.bytes
    const part = join(this.o.folder, `${file.id}.${crypto.randomUUID()}.part`)
    let problem: LoadProblem | null = null
    try {
      await pipeline(Readable.fromWeb((await this.o.fetch(file)) as never), createWriteStream(part, { mode: 0o600, flags: 'wx' }))
      if (statSync(part).size !== file.bytes) problem = 'lost'
      else renameSync(part, this.pathOf(file.id))
    } catch (error) {
      const code = (error as { code?: string }).code
      problem = code === 'not_found' ? 'lost' : code === 'ENOSPC' || code === 'EDQUOT' ? 'no_room' : 'storage'
    }
    if (problem) {
      this.bytes -= file.bytes
      if (existsSync(part)) unlinkSync(part)
      return problem
    }
    const before = this.held.get(file.id)
    if (before) this.bytes -= before.bytes
    this.held.set(file.id, { bytes: file.bytes, usedAt: ++this.use, users: before?.users ?? 0 })
    return null
  }

  private async makeRoom(bytes: number): Promise<boolean> {
    const free = await (this.o.freeBytes?.() ?? statfs(this.o.folder).then((s) => s.bavail * s.bsize, () => Number.POSITIVE_INFINITY))
    let missing = Math.max(this.bytes + bytes - this.o.maxBytes, bytes + FREE_BYTES - free)
    if (missing <= 0) return true
    for (const [id, held] of [...this.held].sort((a, b) => a[1].usedAt - b[1].usedAt)) {
      if (held.users > 0) continue
      this.forget(id)
      missing -= held.bytes
      if (missing <= 0) return true
    }
    return false
  }
}
