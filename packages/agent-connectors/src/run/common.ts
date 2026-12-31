/** What the functions of more than one system need. */
import { BadInput, NotInAnswer, NotYet } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import type { FieldType } from './fields.ts'

/** So many entries of a list: as many as somebody asks for with "most", without it so many as are of use to one who reads them, and never more than the package takes. */
export const mostOf = ({ input, limit }: { input: JsonObject; limit: number }, usual: number): number => Math.min(limit, typeof input.most === 'number' ? input.most : usual)

export const isText = (value: Json | undefined): value is string => typeof value === 'string' && value.trim() !== ''

/**
 * A text with values of an answer in it, such as the address of a page or the name of a field: filled`https://box.com/file/${id}`. Null when one of them
 * is not there. Many services leave out what is empty or what the account may not see, and with a hole in it such a text says something wrong.
 */
export const filled = (texts: TemplateStringsArray, ...values: ReadonlyArray<unknown>): string | null => (values.some(isNothing) ? null : String.raw({ raw: texts }, ...values))
const isNothing = (value: unknown): boolean => value === undefined || value === null || value === '' || Number.isNaN(value)
/** The same for one value, such as a number that is a text for us. */
export const textOrNull = (value: unknown): string | null => (value === undefined || value === null ? null : String(value))
/** A value that stands in every answer, and without which nothing right can be asked or done next: the number of a record. `what`: as people know it. */
export function inAnswer<T>(value: T, what: string): NonNullable<T> {
  if (isNothing(value)) throw new NotInAnswer(what)
  return value as NonNullable<T>
}
/** The same for a thing of an answer that has to have its number, because it is asked or changed with it next. */
export function withId<One extends { id?: unknown }>(one: One, what: string): One {
  inAnswer(one.id, what)
  return one
}
/** A thing that was asked by its number: that is its number, also when the answer leaves it out. */
export const asAsked = <One extends { id?: string }>(one: One, id: string): One => ({ ...one, id: one.id ?? id })
/** For "is it this one?": a record without a number is never the one that is meant, also when nothing is meant. */
export const NO_NUMBER = Symbol('no number')

/** When the attempt began, to the thousandth of a second: its number begins with it (UUID version 7). */
export function attemptAt({ attempt }: { attempt?: string | null }): string {
  const found = /^([0-9a-f]{8})-([0-9a-f]{4})-7/i.exec(attempt ?? '')
  if (!found) throw new BadInput('This call has no number with its time in it.')
  return new Date(Number.parseInt(`${found[1]}${found[2]}`, 16)).toISOString()
}
/** The clock over there may be a little behind ours. */
export const CLOCKS_MS = 60_000

/** How long it still takes until what was sent at this time has arrived for sure. Zero: it has. */
export const stillComing = (now: Date, sentAt: Json | undefined): number => Math.max(0, Date.parse(String(sentAt)) + CLOCKS_MS - now.getTime())
/** `behindMs`: so long a search may not know yet what is new. "Not found" says nothing until then. */
export const isTooEarly = ({ run, now }: { run: { attempt?: string | null }; now(): Date }, behindMs: number): boolean => now().getTime() - Date.parse(attemptAt(run)) < behindMs

/** What somebody wrote, for a system that shows it as HTML: every sign stays what it is, with its line breaks. */
export const asHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r?\n/g, '<br>')
export const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The same value, however the system writes it: "100" and "100.00", a day and its midnight, choices in another order, another end of a line. `between`: what stands between two choices. */
export function isSameText(type: FieldType, asked: string, there: Json | undefined, between = ';'): boolean {
  const value = there === null || there === undefined ? '' : String(there)
  if (asked === value) return true
  if (asked === '' || value === '') return false
  if (type === 'integer' || type === 'decimal') return Number(asked) === Number(value)
  if (type === 'date' || type === 'date-time') return Date.parse(asked) === Date.parse(value)
  if (type === 'choices') return inOrder(asked.split(between)) === inOrder(value.split(between))
  return inLines(asked) === inLines(value)
}
/** Windows ends a line with two signs, and a system can write either. */
const inLines = (text: string): string => text.replace(/\r\n?/g, '\n').trim()
const inOrder = (all: readonly string[]): string => JSON.stringify(all.filter((one) => one !== '').sort())

/** Whether the system has said that there is no such record, or that it shows none. */
export const isNotThere = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'not_found'

/** For a system that has no version of a record: what is in it is its version. */
export async function versionOf(what: Json): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(what)))
  return [...new Uint8Array(digest)].slice(0, 16).map((one) => one.toString(16).padStart(2, '0')).join('')
}

/** What a look says when the function has written nothing down before its first change: nothing was sent, so the call can go out at once. */
export const NOTHING_BEGUN = { found: [], goesOn: true } satisfies JsonObject

/** What a function has written down before it made something: the ids of what was like it already. With them, a look tells what this attempt has made from what another case has made a moment before it. */
export const beforeIn = (known: JsonObject | null): Set<string> => new Set(Array.isArray(known?.before) ? (known.before as string[]) : [])

/** An order is on its way, so whatever goes wrong with a question about it, nobody knows how it ends. */
export async function afterAnOrder<Of>(question: () => Promise<Of>, notSeen: string): Promise<Of> {
  try {
    return await question()
  } catch {
    throw new NotYet(notSeen)
  }
}
