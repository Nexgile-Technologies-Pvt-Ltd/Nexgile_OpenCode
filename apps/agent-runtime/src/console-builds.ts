/**
 * The code of the Console of other versions. A page loads its code in many files with names of their own, and each copy of the Runtime has those of its own version
 * alone. While an update replaces one copy after the other, a page that comes from one of them asks the other for its files: it did not begin until both were the
 * same. And a page that was open before the update did not find the rest of its code any more.
 *
 * So a program puts the files of its Console into the object store before it takes requests, in one piece, and asks there for a file that it does not have. What
 * lies there runs in the browser of everybody who works with the Runtime, so it is sealed with a key made from `encryptionKeys`: whoever may write into
 * the bucket and no more cannot bring code into the Console.
 */
import { hkdfSync } from 'node:crypto'
import { decrypt, encrypt, type RuntimeKeys } from '@nexgile/agent-runtime/record'
import type { ObjectStore } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { errorWords, type Log } from './log.ts'

/** No area has such a name. */
const LIST = '_console/builds'
const placeOf = (build: string): string => `_console/build-${build}`
/** This one, and those whose pages can still be open. */
export const KEPT_BUILDS = 4
/** Somebody who asks for names that there are not costs one look in this time. */
const LOOK_AGAIN_MS = 1_000
/** The files of other builds, some 4 MB for each, leave the memory when nobody has asked for so long. */
const FORGET_MS = 10 * 60_000
const NAME = /^\/assets\/[\w-][\w.-]*$/

export interface CodeFile {
  type: string
  etag: string
  /** As it goes out: packed when that is smaller. */
  bytes: Uint8Array<ArrayBuffer>
  isZipped: boolean
}
export type CodeFiles = ReadonlyMap<string, CodeFile>

const ListSchema = z.array(z.string().regex(/^[\w.-]{1,150}$/)).max(50)
const HeadSchema = z.array(z.object({ name: z.string().regex(NAME), type: z.string(), etag: z.string(), size: z.number().int().min(0), isZipped: z.boolean() }))

/** One piece: how long the list of the files is, the list, the files. */
export function packed(files: CodeFiles): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify([...files].map(([name, { type, etag, bytes, isZipped }]) => ({ name, type, etag, size: bytes.byteLength, isZipped }))))
  const length = new Uint8Array(4)
  new DataView(length.buffer).setUint32(0, head.byteLength)
  return Buffer.concat([length, head, ...[...files.values()].map(({ bytes }) => bytes)])
}

export function unpacked(piece: Uint8Array): CodeFiles {
  let at = 4 + new DataView(piece.buffer, piece.byteOffset).getUint32(0)
  return new Map(HeadSchema.parse(JSON.parse(new TextDecoder().decode(piece.subarray(4, at)))).map(({ name, type, etag, size, isZipped }) => {
    const bytes = new Uint8Array(piece.subarray(at, at += size))
    if (bytes.byteLength !== size) throw new Error('a file is not whole')
    return [name, { type, etag, bytes, isZipped }]
  }))
}

export interface ConsoleBuildsOptions {
  objects: ObjectStore
  keys: RuntimeKeys
  log: Log
  now?: () => number
}

export class ConsoleBuilds {
  private own: { build: string; files: CodeFiles } | null = null
  private readonly others = new Map<string, CodeFiles>()
  private lookedAt = -Infinity
  private looking: Promise<void> | null = null
  private forgetting: ReturnType<typeof setTimeout> | undefined
  private readonly now: () => number

  constructor(private readonly o: ConsoleBuildsOptions) {
    this.now = o.now ?? (() => performance.now())
  }

  /** Before the program takes requests: from then on somebody can have a page of this build. Without it the Console works as well, so nothing waits for a store that is away. */
  async keep(build: string, files: CodeFiles): Promise<void> {
    this.own = { build, files }
    try {
      const before = await this.list()
      if (before[0] === build) return
      if (!before.includes(build)) await this.put(placeOf(build), packed(files))
      const now = [build, ...before.filter((one) => one !== build)]
      await this.put(LIST, new TextEncoder().encode(JSON.stringify(now.slice(0, KEPT_BUILDS))))
      for (const old of now.slice(KEPT_BUILDS)) await this.o.objects.delete(placeOf(old))
    } catch (err) {
      this.o.log.warn('console_not_kept', errorWords(err))
    }
  }

  /** A file of another build; null when none of them has it. */
  async find(path: string): Promise<CodeFile | null> {
    if (!NAME.test(path)) return null
    let file = this.known(path)
    if (!file) {
      this.looking ??= this.look().finally(() => { this.looking = null })
      await this.looking
      file = this.known(path)
    }
    if (file) this.forgetLater()
    return file
  }

  private known(path: string): CodeFile | null {
    for (const files of this.others.values()) {
      const file = files.get(path)
      if (file) return file
    }
    return null
  }

  private async look(): Promise<void> {
    if (this.now() - this.lookedAt < LOOK_AGAIN_MS) return
    this.lookedAt = this.now()
    try {
      const list = await this.list()
      // two programs that started in the same moment wrote one list each, or the store was away then
      if (this.own && !list.includes(this.own.build)) await this.keep(this.own.build, this.own.files)
      const builds = list.filter((build) => build !== this.own?.build)
      for (const build of this.others.keys()) if (!builds.includes(build)) this.others.delete(build)
      for (const build of builds) {
        if (this.others.has(build)) continue
        const piece = await this.get(placeOf(build))
        if (piece) this.others.set(build, unpacked(piece))
      }
      this.forgetLater()
    } catch (err) {
      this.o.log.warn('console_not_read', errorWords(err))
    }
  }

  private forgetLater(): void {
    clearTimeout(this.forgetting)
    this.forgetting = setTimeout(() => this.others.clear(), FORGET_MS)
    this.forgetting.unref?.()
  }

  private async list(): Promise<string[]> {
    const bytes = await this.get(LIST)
    return bytes ? ListSchema.parse(JSON.parse(new TextDecoder().decode(bytes))) : []
  }

  private async put(place: string, bytes: Uint8Array): Promise<void> {
    const { keys, objects } = this.o
    await objects.put(place, Buffer.concat([Buffer.from(`${keys.current}\0`), encrypt(keyOf(keys, keys.current)!, place, bytes)]))
  }

  /** Null also for what nobody has put here with a key that this program has. */
  private async get(place: string): Promise<Uint8Array | null> {
    const bytes = await this.o.objects.get(place)
    if (!bytes) return null
    const end = bytes.indexOf(0)
    const key = end > 0 ? keyOf(this.o.keys, new TextDecoder().decode(bytes.subarray(0, end))) : null
    if (!key) return null
    try {
      return decrypt(key, place, bytes.subarray(end + 1))
    } catch {
      this.o.log.warn('console_not_read', { why: 'its seal is wrong: this program has not written it', place })
      return null
    }
  }
}

const keyOf = (keys: RuntimeKeys, id: string): Uint8Array | null => {
  const key = keys.keys.get(id)
  return key ? new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), 'builds of the Console', 32)) : null
}
