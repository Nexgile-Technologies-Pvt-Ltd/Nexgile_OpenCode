/**
 * Something that has happened in a system, as it tells it by itself or as an answer has it: whether an event means a start, which bytes are
 * signed, and how an entry is called, so that an event and an answer about the same thing give one run. Whether the signature or the token is
 * right, the Runtime says: it has the secrets and the clock.
 */
import { type Json, type JsonObject, isObject } from '../json.ts'
import type { AppDescription, AppEvent, AppSignature, StartDescription } from '../schema/index.ts'
import { entryFrom, valueAt } from './answer.ts'
import { withSettings } from './fill.ts'

/** The start in the version that a package was tested with. `settings`: what its links and the page for its events need of them. */
export function startIn(app: Pick<AppDescription, 'starts' | 'older_starts'>, { start, version }: { start: string; version: string }, settings: Readonly<Record<string, string>> = {}): StartDescription | null {
  const now = Object.hasOwn(app.starts ?? {}, start) ? app.starts![start]! : null
  const before = now && Object.hasOwn(app.older_starts ?? {}, start) ? app.older_starts![start]! : []
  const found = (now ? [now, ...before] : []).find((one) => one.version === version)
  if (!found) return null
  const { event, fields, ask } = found
  return { ...found, ...(event && { event: { ...event, ...(event.page !== undefined && { page: withSettings(event.page, settings) }) } }), ...(fields && { fields: withSettings(fields, settings) }), ask: { ...ask, ...(ask.answer && { answer: withSettings(ask.answer, settings) }) } }
}

/** What a header such as "t=1700000000,v1=5257a8" says under a name. It can say several. */
export const saidUnder = (header: string | null, name: string): string[] => (header ?? '').split(',').map((one) => one.trim()).filter((one) => one.startsWith(`${name}=`)).map((one) => one.slice(name.length + 1))

/** The bytes under a signature. `address`: ours, as the system knows it. Null: something is missing that is signed too. */
export function signedBytes({ header, of }: Pick<AppSignature, 'header' | 'of'>, headerOf: (name: string) => string | null, body: Uint8Array, address: string): Uint8Array | null {
  const parts: Uint8Array[] = []
  for (const piece of of.split(/(\{body\}|\{address\}|\{(?:header|part):[^{}]+\})/)) {
    if (piece === '{body}') parts.push(body)
    else if (piece === '{address}') parts.push(new TextEncoder().encode(address))
    else if (!/^\{(header|part):/.test(piece)) parts.push(new TextEncoder().encode(piece))
    else {
      const name = piece.slice(piece.indexOf(':') + 1, -1)
      const value = piece.startsWith('{part:') ? saidUnder(headerOf(header), name)[0] : headerOf(name)
      if (value === null || value === undefined) return null
      parts.push(new TextEncoder().encode(value))
    }
  }
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** What a body tells: one event, or each of a list, or what another service has packed into its message. Nothing: there is none in it. */
export function eventsIn({ list, inside }: Pick<AppEvent, 'list' | 'inside'>, body: Json): Json[] {
  const event = inside === undefined ? body : unpacked(valueAt(body, inside))
  if (event === undefined) return []
  if (list === undefined) return [event]
  const all = list === true ? event : valueAt(event, list)
  return Array.isArray(all) ? all : []
}
function unpacked(coded: Json | undefined): Json | undefined {
  if (typeof coded !== 'string') return undefined
  try {
    const bytes = Uint8Array.from(atob(coded.replaceAll('-', '+').replaceAll('_', '/')), (sign) => sign.charCodeAt(0))
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Json
  } catch {
    return undefined
  }
}

/**
 * The secrets that a body brings, one for each of its events. Null: one of them brings none, or there is no event, so nobody has shown anything.
 */
export function secretsIn(event: Pick<AppEvent, 'list' | 'inside' | 'secret_in'>, body: Json): string[] | null {
  const all = event.secret_in === undefined ? [] : eventsIn(event, body).map((one) => valueAt(one, event.secret_in!))
  return all.length > 0 && all.every((one) => typeof one === 'string' && one !== '') ? (all as string[]) : null
}

/** Whether an event is about the telling itself, such as that the system stops with it soon: it has to be asked again. */
export function isAboutTelling({ renew }: Pick<AppEvent, 'renew'>, event: Json): boolean {
  const found = renew?.when === undefined ? undefined : valueAt(event, renew.when)
  return found !== undefined && found !== null && found !== ''
}

/** Whether this event is about what a start waits for. */
export function isMeant({ is }: Pick<AppEvent, 'is'>, event: Json): boolean {
  if (is === undefined) return true
  const found = valueAt(event, is.at)
  if (typeof found !== 'string' && typeof found !== 'number') return false
  return 'one_of' in is ? is.one_of.includes(String(found)) : String(found).startsWith(is.begins_with)
}

/** Whose event it is, as the system calls the account. Null: it does not say so, and `undefined`: this system never does. */
export function accountIn({ account }: Pick<AppEvent, 'account'>, event: Json): string | null | undefined {
  if (account === undefined) return undefined
  const found = valueAt(event, account)
  return (typeof found === 'string' && found !== '') || typeof found === 'number' ? String(found) : null
}

/** The entry that stands in an event, in our words. Null: it holds none, so the system has to be asked. */
export function entryInEvent({ event, output, fields, codes }: Pick<StartDescription, 'event' | 'output' | 'fields' | 'codes'>, value: Json): JsonObject | null {
  if (!event || event.tells_only) return null
  const found = event.value === undefined ? value : valueAt(value, event.value)
  return isObject(found) ? (entryFrom(found, { fields, codes }, Object.keys(output.properties)) as JsonObject) : null
}

/** When it happened. Null: that is no time. */
export function timeOfEntry({ ask }: Pick<StartDescription, 'ask'>, entry: JsonObject): Date | null {
  const value = Object.hasOwn(entry, ask.time) ? entry[ask.time] : null
  const at = typeof value === 'string' ? new Date(value) : null
  return at === null || Number.isNaN(at.getTime()) ? null : at
}

/**
 * The name of an entry: the same each time that we hear of it. A system may write the same time in two ways, with parts of a second and without,
 * so a time is written in ours. Null: a field of the name is missing.
 */
export function nameOfEntry({ ask, output }: Pick<StartDescription, 'ask' | 'output'>, entry: JsonObject): string | null {
  let isWhole = true
  const name = ask.id.replace(/\{([^{}]*)\}/g, (_, field: string) => {
    const value = Object.hasOwn(entry, field) ? entry[field] : null
    if (value === undefined || value === null || value === '' || typeof value === 'object') {
      isWhole = false
      return ''
    }
    const type = output.properties[field]
    const time = type?.type === 'string' && type.format === 'date-time' && typeof value === 'string' ? new Date(value) : null
    // a "/" in a value must not move the border to the next one
    return encodeURIComponent(time && !Number.isNaN(time.getTime()) ? time.toISOString() : String(value))
  })
  return isWhole ? name : null
}

/**
 * Whether an entry is one that somebody chose, such as one of this project. `chosen`: by the names of the input. A list: one of them has to fit.
 * An answer is held against it too: a system may give more than what it was asked for.
 */
export function isChosen({ only = {} }: Pick<StartDescription, 'only'>, chosen: Readonly<Record<string, Json>>, entry: JsonObject): boolean {
  return Object.entries(only).every(([name, field]) => {
    if (!Object.hasOwn(chosen, name)) return true
    const wanted = chosen[name]!
    const value = Object.hasOwn(entry, field) ? entry[field] : null
    return Array.isArray(wanted) ? wanted.some((one) => same(one, value)) : same(wanted, value)
  })
}
const same = (wanted: Json | undefined, value: Json | undefined): boolean => value !== undefined && value !== null && typeof value !== 'object' && String(wanted) === String(value)
