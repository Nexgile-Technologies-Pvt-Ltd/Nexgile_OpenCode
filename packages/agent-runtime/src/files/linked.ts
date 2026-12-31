/**
 * Reading a file that stays in the system in which it lies (STP-7): only the places that somebody asks for come over the line, a few at once, and a line that
 * breaks is asked again. Before the first byte and after the last one, the system says whether it is still the same file.
 */
import { createHash } from 'node:crypto'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { isMessageType, isOldOfficeType } from '@nexgile/file-readers/file-types'
import { type LinkedBy, LinkedRefused, type LinkedSystems } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import type { FromAway } from '../own-process/index.ts'
import type { FileRow, LinkOfFile } from '../store/index.ts'
import { MOST_OF_A_FILE } from './rules.ts'

const KB = 1024
const MB = 1024 * KB
/** Of a file at which somebody looks here and there, and of one that is read from its beginning to its end. */
const [LEAST_AT_ONCE, MOST_AT_ONCE] = [64 * KB, 8 * MB]
/** The last pieces stay at hand: the list at the end of an archive is asked for again and again. */
const KEPT = 4
/** So much of one file comes over the line for one reading. Whoever needs more has a file that nobody can read here in one go. */
export const MOST_OF_A_READING = 256 * MB
/** While the system gives no answer, it is asked again after these. */
const PAUSES_MS = [1_000, 4_000, 15_000, 40_000]
/** A run asks as long as a line needs that breaks for a moment. Then its step waits, and holds no worker. */
export const PAUSES_OF_A_RUN_MS: readonly number[] = PAUSES_MS.slice(0, 2)
const LONGEST_PAUSE_MS = 60_000

/** The largest file that anybody hands in as a link. */
export const MOST_OF_A_LINK = 100 * 1024 * MB
const MOST_OF_A_PDF = 2 * 1024 * MB
/** Kinds of which a reader needs all bytes at once, or that nobody reads in parts. */
export function mostOfLinked(type: string): number {
  if (type === TYPES.pdf) return MOST_OF_A_PDF
  return isOldOfficeType(type) || isMessageType(type) || type.startsWith('image/') || type === TYPES.json ? MOST_OF_A_FILE : MOST_OF_A_LINK
}

/** More of the file would have to come than one reading takes. */
export class TooMuchToGet extends Error {
  override readonly name = 'TooMuchToGet'
}

export type FileElsewhere = Pick<FileRow, 'id' | 'size' | 'givenBy'> & { link: LinkOfFile }
/** Its bytes are not here. */
export const staysElsewhere = <F extends { link: LinkOfFile | null }>(file: F): file is F & { link: LinkOfFile } => file.link?.stays === true

/** By which the same file is known again when somebody hands it in a second time. Null: nobody knows it yet. One that stays elsewhere has no digest, because nobody has read all of it. */
export const sameFile = ({ digest, link, size }: Pick<FileRow, 'digest' | 'link' | 'size'>): string | null =>
  digest ?? (link?.stays ? `link-${createHash('sha256').update(canonicalJson([link.connection, link.key, link.version, size])).digest('hex')}` : null)

/** Whose account reads it: where each person signs in, that of the person who has handed it in. */
export const readerOf = (areaId: string, { link, givenBy }: Pick<FileElsewhere, 'link' | 'givenBy'>): LinkedBy => ({ areaId, connection: link.connection, forPerson: givenBy.kind === 'person' ? givenBy.id : null })

export type Pause = (ms: number, signal?: AbortSignal) => Promise<void>
const paused: Pause = (ms, signal) => {
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  const stop = (): void => reject(signal!.reason as Error)
  signal?.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(resolve, ms)
  return promise.finally(() => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  })
}

/** Asks once more while the system is away. Rejects with `LinkedRefused`. `pause`: null for whoever does not wait, such as a person before a page. */
export async function patiently<T>(ask: () => Promise<T>, { pause = paused, pauses = PAUSES_MS, signal }: { pause?: Pause | null | undefined; pauses?: readonly number[]; signal?: AbortSignal | undefined } = {}): Promise<T> {
  // a system that asks for more time than that gets it, and whoever has a worker gives it back
  const longest = pauses === PAUSES_MS ? LONGEST_PAUSE_MS : (pauses.at(-1) ?? 0)
  for (let again = 0; ; again++) {
    signal?.throwIfAborted()
    try {
      return await ask()
    } catch (error) {
      if (!(error instanceof LinkedRefused) || error.why !== 'away' || pause === null || again === pauses.length || (error.waitMs ?? 0) > longest) throw error
      await pause(Math.max(pauses[again]!, error.waitMs ?? 0), signal)
    }
  }
}

export interface LinkedBytes extends FromAway {
  /** After the last byte: rejects with `LinkedRefused` when it is another file by now, so that nobody keeps a mixture of two. */
  settled(): Promise<void>
}
export const isLinked = (bytes: unknown): bytes is LinkedBytes => typeof bytes === 'object' && bytes !== null && 'settled' in bytes

export function linkedBytes(systems: LinkedSystems, areaId: string, file: FileElsewhere, { signal, pause, pauses, most = MOST_OF_A_READING }: { signal?: AbortSignal | undefined; pause?: Pause | null | undefined; pauses?: readonly number[]; most?: number } = {}): LinkedBytes {
  const [by, { size }] = [readerOf(areaId, file), file]
  const asked = { key: file.link.key, version: file.link.version, size }
  const patience = { pause, signal, ...(pauses && { pauses }) }
  const look = (): Promise<void> => patiently(() => systems.look(by, asked, signal), patience)
  let isSame: Promise<void> | null = null
  const near: Array<{ from: number; bytes: Uint8Array }> = []
  let [atOnce, end, came] = [LEAST_AT_ONCE, -1, 0]

  /** `last`: up to there somebody wants it now. */
  async function pieceAt(at: number, last: number): Promise<{ from: number; bytes: Uint8Array }> {
    const known = near.findIndex(({ from, bytes }) => at >= from && at < from + bytes.length)
    if (known >= 0) {
      const [piece] = near.splice(known, 1)
      near.push(piece!)
      return piece!
    }
    // whoever goes on where the last piece ended wants the next ones too
    const from = at === end ? at : at - (at % LEAST_AT_ONCE)
    atOnce = Math.max(at === end ? Math.min(atOnce * 2, MOST_AT_ONCE) : LEAST_AT_ONCE, Math.min(last - from, MOST_AT_ONCE))
    const to = Math.min(from + atOnce, size)
    came += to - from
    if (came > most) throw new TooMuchToGet(`More than ${Math.round(most / MB)} MB of this file would have to come from its system for one reading.`)
    await (isSame ??= look())
    const bytes = await patiently(() => systems.read(by, asked, from, to, signal), patience)
    end = to
    const piece = { from, bytes }
    if (near.length === KEPT) near.shift()
    near.push(piece)
    return piece
  }

  return {
    size,
    isAway: true,
    async read(first, last) {
      const [from, to] = [Math.max(0, first), Math.min(last, size)]
      const found: Uint8Array[] = []
      for (let at = from; at < to; ) {
        const piece = await pieceAt(at, to)
        const part = piece.bytes.subarray(at - piece.from, to - piece.from)
        found.push(part)
        at += part.length
      }
      return found.length === 1 ? found[0]! : new Uint8Array(Buffer.concat(found))
    },
    async settled() {
      // nothing came of it, or it was another one from the beginning
      if (came > 0) await look()
    },
  }
}

/** Texts without any order in them: an agent gets the begin of a very long one, and is told so. */
export const BEGINS_ARE_READ: ReadonlySet<string> = new Set([TYPES.csv, TYPES.text, TYPES.markdown])
/** So much of a long text is what one agent can be given of it, with room for its longest letters. */
const MOST_OF_A_TEXT = 16 * MB
const LONGEST_LINE = 1 * MB
const LINE_END = 0x0a
/** The begin of a long text, up to the end of a line. Nobody finds a place in such a text without reading all of it. It comes once, because whoever reads a text goes over it several times. */
export async function beginOf(bytes: LinkedBytes, most = MOST_OF_A_TEXT): Promise<{ bytes: Uint8Array; note: string | null }> {
  const all = await bytes.read(0, most)
  if (bytes.size <= most) return { bytes: all, note: null }
  const end = all.lastIndexOf(LINE_END) + 1
  // in a text of two bytes for each letter, the end of a line can be the first one of them
  const isWide = (all[0] === 0xff && all[1] === 0xfe) || (all[0] === 0xfe && all[1] === 0xff)
  const size = end <= most - LONGEST_LINE ? most : end + (isWide && end % 2 === 1 ? 1 : 0)
  return { bytes: all.subarray(0, size), note: `The file has ${sizeOf(bytes.size)}, and stays where it is. Only what stands in its first ${sizeOf(size)} is here.` }
}
const sizeOf = (bytes: number): string => (bytes >= 1024 * MB ? `${(bytes / 1024 / MB).toFixed(1)} GB` : `${Math.round(bytes / MB)} MB`)
