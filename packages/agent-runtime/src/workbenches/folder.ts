/**
 * The folder of a workbench (TOL-4, docs/agents/workbench.md), kept beside its box: what is new in it after a command lies in the object store before the
 * record says that the command is over. So a new box gets the folder as it was after the last finished command, and people can open it until its time is
 * over. Everything is encrypted with the key of the case: names, sizes and what the files hold.
 *
 * Each part is what one look found: a list of entries, and what its files hold, one behind the other, in pieces. A later part counts more than an earlier
 * one. When there are many, one whole folder takes their place.
 */
import { createHmac } from 'node:crypto'
import type { BenchAnswer, BenchEntry, Benches, BenchSaid } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { CannotDecrypt, decrypt, encrypt } from '../record/index.ts'
import type { ObjectStore, WorkbenchPart } from '../store/index.ts'

export interface FolderPlace { areaId: string; runId: string; step: string }
/** An entry with the place of what it holds: how far behind the beginning of its part. */
export type KeptEntry = BenchEntry & { part: number; at: number }
type FileEntry = Extract<BenchEntry, { kind: 'file' }>

/** One object holds so many bytes of the files at most, before it is packed. */
const PIECE = 8 * 1024 * 1024
/** So much goes with one ask to the box. */
const ONE_ASK = 900_000
/** After so many parts, or when they hold so many times the folder, one whole folder takes their place. */
const MOST_PARTS = 40
const MOST_TIMES = 3
const SMALL = 32 * 1024 * 1024
/** A box that answers "no" to this is not the one that we know. */
export class BoxLost extends Error {
  override readonly name = 'BoxLost'
  constructor(readonly answer: Exclude<BenchAnswer, BenchSaid> | { kind: 'no'; why: string }) {
    super(answer.why)
  }
}
export type FolderLost = BoxLost
export const isFolderLost = (error: unknown): error is BoxLost => error instanceof BoxLost

export const folderOf = ({ areaId, runId, step }: FolderPlace): string => `${areaId}/runs/${runId}/workbench-${new Bun.CryptoHasher('sha256').update(step).digest('hex').slice(0, 32)}/`
const placeOf = ({ areaId, runId, step }: FolderPlace, name: string): string => `workbench-folder ${canonicalJson([areaId, runId, step, name])}`

export class BenchFolder {
  constructor(private readonly objects: ObjectStore, private readonly place: FolderPlace, private readonly key: Uint8Array) {}

  // --- Out of the box

  /**
   * What is new in the box since it was kept last, now in the object store. Null: nothing. Whoever has written it into the table tells the box so with
   * `number`. `parts`: those that count by now.
   */
  async keep(benches: Pick<Benches, 'ask'>, box: string, name: string, parts: readonly WorkbenchPart[], signal: AbortSignal): Promise<{ part: Omit<WorkbenchPart, 'number'>; number: number; entries: number; bytes: number } | null> {
    const ask = asking(benches, box, `${name}/keep`, signal)
    let isWhole = false
    let found = await this.changes(ask, false)
    if (found.entries.length === 0 && found.gone.length === 0) return null
    const all = parts.reduce((sum, { bytes }) => sum + bytes, found.size)
    if (parts.length >= MOST_PARTS || (all > SMALL && parts.length > 0 && all > MOST_TIMES * (await this.sizeAfter(parts, found)))) {
      isWhole = true
      found = await this.changes(ask, true)
    }
    const pieces: string[] = []
    for (let at = 0; at < found.size; at += PIECE) {
      const { body } = await ask({ do: 'changed_bytes', number: found.number, at, most: PIECE })
      pieces.push(await this.put(body))
    }
    const head = await this.put(new TextEncoder().encode(JSON.stringify({ entries: found.entries, gone: found.gone })))
    const now = isWhole ? new Map(found.entries.map((one) => [one.path, one])) : await this.after(parts, found)
    return { part: { head, pieces, bytes: found.size, isWhole }, number: found.number, entries: now.size, bytes: sizeOf(now.values()) }
  }

  private async changes(ask: Asking, all: boolean): Promise<{ number: number; entries: BenchEntry[]; gone: string[]; size: number }> {
    const { head, body } = await ask({ do: 'changes', ...(all && { all }) })
    const { entries, gone } = JSON.parse(new TextDecoder().decode(body)) as { entries: BenchEntry[]; gone: string[] }
    return { number: Number(head.number), entries, gone, size: sizeOf(entries) }
  }

  private async after(parts: readonly WorkbenchPart[], { entries, gone }: { entries: readonly BenchEntry[]; gone: readonly string[] }): Promise<Map<string, BenchEntry>> {
    const now = new Map<string, BenchEntry>(await this.entries(parts))
    for (const path of gone) now.delete(path)
    for (const entry of entries) now.set(entry.path, entry)
    return now
  }
  private async sizeAfter(parts: readonly WorkbenchPart[], found: Parameters<BenchFolder['after']>[1]): Promise<number> {
    return sizeOf((await this.after(parts, found)).values())
  }

  // --- Into a box

  /** The folder as it was kept last, in a box that has an empty one. */
  async restore(benches: Pick<Benches, 'ask'>, box: string, name: string, parts: readonly WorkbenchPart[], signal: AbortSignal): Promise<number> {
    const ask = asking(benches, box, `${name}/restore`, signal)
    const all = await this.entries(parts)
    const entries = [...all.values()]
    let [list, bytes, size]: [object[], Uint8Array[], number] = [[], [], 0]
    const flush = async () => {
      if (list.length === 0) return
      const text = new TextEncoder().encode(JSON.stringify(list))
      await ask({ do: 'put_all', list: text.length }, Buffer.concat([text, ...bytes]))
      ;[list, bytes, size] = [[], [], 0]
    }
    const add = async (entry: object, holds: Uint8Array = new Uint8Array()) => {
      const own = holds.length + JSON.stringify(entry).length + 1
      if (size + own > ONE_ASK) await flush()
      list.push(entry)
      bytes.push(holds)
      size += own
    }
    // a folder is there before what lies in it, and a link comes last: nothing is written through one
    for (const { path, kind, ...entry } of entries.filter((one) => one.kind === 'folder').sort((a, b) => (a.path < b.path ? -1 : 1))) await add({ path, kind, ...('mode' in entry && { mode: entry.mode }) })
    for (const part of parts) {
      const files = entries.filter((one): one is KeptEntry & FileEntry => one.kind === 'file' && one.part === part.number).sort((a, b) => a.at - b.at)
      const reader = this.reader(part)
      for (const { path, mode, time, size: length, at } of files) {
        if (length <= ONE_ASK / 2) {
          await add({ path, mode, time, size: length }, await reader.read(at, length))
          continue
        }
        await flush()
        for (let from = 0; from < length; from += ONE_ASK) {
          const last = from + ONE_ASK >= length
          await ask({ do: 'put', path, mode, time, first: from === 0, last }, await reader.read(at + from, Math.min(ONE_ASK, length - from)))
        }
      }
    }
    for (const { path, kind, ...entry } of entries.filter((one) => one.kind === 'link')) await add({ path, kind, ...('to' in entry && { to: entry.to }) })
    await flush()
    await ask({ do: 'kept', asItIs: true })
    return entries.length
  }

  // --- For people

  /** Everything in it, by its path from the folder on. */
  async entries(parts: readonly WorkbenchPart[]): Promise<Map<string, KeptEntry>> {
    const now = new Map<string, KeptEntry>()
    for (const { number, head } of parts) {
      const { entries, gone } = JSON.parse(new TextDecoder().decode(await this.get(head))) as { entries: BenchEntry[]; gone: string[] }
      for (const path of gone) now.delete(path)
      let at = 0
      for (const entry of entries) {
        now.set(entry.path, { ...entry, part: number, at } as KeptEntry)
        if (entry.kind === 'file') at += entry.size
      }
    }
    return now
  }

  /** What a file holds, part by part. */
  async *bytesOf(parts: readonly WorkbenchPart[], entry: KeptEntry & FileEntry): AsyncGenerator<Uint8Array> {
    const reader = this.reader(parts.find(({ number }) => number === entry.part)!)
    for (let from = 0; from < entry.size; from += PIECE) yield reader.read(entry.at + from, Math.min(PIECE, entry.size - from))
  }

  /** The objects that no part names any more are deleted with the folder. */
  static async forget(objects: ObjectStore, place: FolderPlace): Promise<void> {
    await objects.deleteUnder(folderOf(place))
  }
  /** After a whole folder has taken the place of its parts. When this does not come to its end, the objects go with the folder. */
  async forgetParts(parts: readonly WorkbenchPart[], now: Omit<WorkbenchPart, 'number'>): Promise<void> {
    const names = new Set([now.head, ...now.pieces])
    for (const { head, pieces } of parts) for (const name of [head, ...pieces]) if (!names.has(name)) await this.objects.delete(`${folderOf(this.place)}${name}`)
  }

  // --- The objects

  /** Whoever reads one file after the other opens each piece once. */
  private reader({ pieces }: Pick<WorkbenchPart, 'pieces'>): { read(at: number, size: number): Promise<Uint8Array> } {
    let open: { nth: number; bytes: Uint8Array } | null = null
    const piece = async (nth: number): Promise<Uint8Array> => (open?.nth === nth ? open : (open = { nth, bytes: await this.get(pieces[nth]!) })).bytes
    return {
      read: async (at, size) => {
        const found: Uint8Array[] = []
        for (let from = at; from < at + size; ) {
          const bytes = await piece(Math.floor(from / PIECE))
          const taken = bytes.subarray(from % PIECE, Math.min(PIECE, (from % PIECE) + at + size - from))
          if (taken.length === 0) throw new Error('A piece of the folder of a workbench is shorter than its list says')
          found.push(taken)
          from += taken.length
        }
        return found.length === 1 ? found[0]! : Buffer.concat(found)
      },
    }
  }

  /** The same bytes lie there once. With the key, nobody can tell from outside which they are. */
  private async put(bytes: Uint8Array): Promise<string> {
    const name = createHmac('sha256', this.key).update(bytes).digest('hex')
    await this.objects.put(`${folderOf(this.place)}${name}`, encrypt(this.key, placeOf(this.place, name), await Bun.zstdCompress(bytes, { level: 3 })))
    return name
  }
  private async get(name: string): Promise<Uint8Array> {
    const closed = await this.objects.get(`${folderOf(this.place)}${name}`)
    if (closed === null) throw new FolderGone()
    try {
      return await Bun.zstdDecompress(decrypt(this.key, placeOf(this.place, name), closed))
    } catch (error) {
      if (error instanceof CannotDecrypt) throw new FolderGone()
      throw error
    }
  }
}
/** Its bytes are not there any more, or nobody can open them. */
export class FolderGone extends Error {
  override readonly name = 'FolderGone'
  constructor() {
    super('The folder of this workbench is not there any more')
  }
}

type Asking = (ask: Parameters<Benches['ask']>[2], body?: Uint8Array) => Promise<BenchSaid>
/** Each ask with a name of its own, and only an answer is one. */
function asking(benches: Pick<Benches, 'ask'>, box: string, name: string, signal: AbortSignal): Asking {
  let nth = 0
  return async (ask, body) => {
    const said = await benches.ask(box, `${name}/${++nth}`, ask, body, signal)
    if (said.kind !== 'said') throw new BoxLost(said)
    if (said.is === 'no') throw new BoxLost({ kind: 'no', why: said.why ?? 'The box did not do it.' })
    return said
  }
}
function sizeOf(entries: Iterable<BenchEntry>): number {
  let size = 0
  for (const entry of entries) if (entry.kind === 'file') size += entry.size
  return size
}
