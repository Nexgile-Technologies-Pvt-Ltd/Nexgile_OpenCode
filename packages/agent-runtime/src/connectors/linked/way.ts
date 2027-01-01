/** What each system is asked with, whichever kind of connection leads to it. */
import type { JsonObject } from '../../contracts/index.ts'
import { type LinkedFile, type LinkedFound, LinkedRefused } from '../../contracts/linked-files.ts'

/** A path of the system, with what somebody else has said between its fixed parts: each of those is written so that it stays one step. */
export interface Way {
  fixed: readonly string[]
  said: readonly string[]
}
export const way = (fixed: TemplateStringsArray, ...said: string[]): Way => ({ fixed, said })
/** One more step for each name. */
export const steps = ({ fixed, said }: Way, names: readonly string[]): Way => (names.length === 0 ? { fixed, said } : { fixed: [...fixed.slice(0, -1), `${fixed.at(-1)}/`, ...names.slice(1).map(() => '/'), ''], said: [...said, ...names] })
export const pathOf = ({ fixed, said }: Way): string => fixed.map((part, at) => part + (at < said.length ? encodeURIComponent(said[at]!) : '')).join('')

export type Query = Readonly<Record<string, string>>
/** What came for a part of a file: its bytes and how long the whole is, or that the system does not give it so. */
export type PartCame = { kind: 'part'; bytes: Uint8Array; of: number | null } | { kind: 'whole' } | { kind: 'other' }

/** A system during one question. Rejects with `LinkedRefused` when it gives no answer. */
export interface Asks {
  /** Throws when the settings of the connection hold it to other libraries of SharePoint than this one, or to other sites. */
  mayRead?(library: { drive: string; site: string }): void
  /** Null: that is not there. */
  json(way: Way, query?: Query): Promise<JsonObject | null>
  /** `address`: one that the system has named, which holds the right to the file. */
  part(at: { way: Way; query?: Query } | { address: string }, from: number, to: number): Promise<PartCame>
}

export interface Adapter<A extends Asks = Asks> {
  find(asks: A, below: string, at: string): Promise<LinkedFound>
  look(asks: A, file: LinkedFile): Promise<void>
  read(asks: A, file: LinkedFile, from: number, to: number): Promise<Uint8Array>
}

/** The bytes, or why there are none. */
export function bytesIn(came: PartCame, { size }: Pick<LinkedFile, 'size'>, from: number, to: number): Uint8Array {
  if (came.kind === 'whole') throw onlyWhole()
  // a file that has become shorter ends before this part
  if (came.kind === 'other' || (came.of !== null && came.of !== size) || came.bytes.length !== to - from) throw changed()
  return came.bytes
}

/** The answer to a question for the bytes from `from` up to `to` (https://www.rfc-editor.org/rfc/rfc9110.html#section-14). */
export async function partIn({ status, headers, body }: Pick<Response, 'status' | 'headers' | 'body'>, from: number, to: number): Promise<PartCame> {
  const away = async (): Promise<void> => void (await body?.cancel().catch(() => {}))
  if (status === 404 || status === 412 || status === 416) {
    await away()
    return { kind: 'other' }
  }
  const [, first, last, all] = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(headers.get('content-range') ?? '') ?? []
  const isPart = status === 206 && Number(first) === from
  // a server may leave the question for a part aside, and give everything
  if (!isPart && !(status === 200 && from === 0 && headers.get('content-length') === String(to))) {
    await away()
    return { kind: 'whole' }
  }
  const length = isPart ? Math.min(Number(last) + 1, to) - from : to
  const bytes = new Uint8Array(length)
  let at = 0
  for await (const piece of (body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    if (at + piece.length > length) return { kind: 'whole' }
    bytes.set(piece, at)
    at += piece.length
  }
  return { kind: 'part', bytes: at === length ? bytes : bytes.subarray(0, at), of: isPart ? (all === '*' || all === undefined ? null : Number(all)) : to }
}
export const rangeOf = (from: number, to: number): string => `bytes=${from}-${to - 1}`

/** The steps of a path as people write it: "Hall 2 / measurements.csv". */
export function namesIn(path: string): string[] {
  const names = path.split('/').map((one) => one.trim()).filter((one) => one !== '')
  if (names.some((one) => one === '.' || one === '..')) throw notBelow()
  if (names.length === 0) throw new LinkedRefused('not_there', 'Say which file it is: the way to it below the place, such as "Hall 2/measurements.csv".')
  return names
}
export const isAddress = (text: string): boolean => /^https?:\/\//i.test(text.trim())

export const notBelow = (): LinkedRefused => new LinkedRefused('not_below', 'This does not lie in the folder of this place, and nothing else is read with it.')
export const notThere = (path: string): LinkedRefused => new LinkedRefused('not_there', `There is no file "${path}" in this place, or the account of the connection does not see it.`)
export const notAFile = (path: string, what: string): LinkedRefused => new LinkedRefused('not_a_file', `"${path}" is ${what}, and has no bytes that somebody could read.`)
export const onlyWhole = (): LinkedRefused => new LinkedRefused('only_whole', 'The system gives this file only as a whole, and no part of it. Hand in the file itself, or save it there in another place or as another kind of file.')
export const changed = (): LinkedRefused => new LinkedRefused('changed', 'This file was changed in its system after it was handed in. Hand in the link once more.')
export const virusIn = (path: string): LinkedRefused => new LinkedRefused('virus', `The system in which "${path}" lies has found a virus in it. Nobody reads it.`)
export const wrongPlace = (message: string): LinkedRefused => new LinkedRefused('wrong_place', message)

export const textIn = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
/** Some write a number of bytes as a text. */
export function sizeIn(value: unknown): number | null {
  const size = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof size === 'number' && Number.isSafeInteger(size) && size >= 0 ? size : null
}
export const listIn = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter((one): one is JsonObject => typeof one === 'object' && one !== null && !Array.isArray(one)) : [])
