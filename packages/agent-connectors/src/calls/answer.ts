/** What a system answered, in the words of a description: its list, its fields, its next page, and a refusal behind a good status. */
import { isObject, type Json, type JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { type AppAnswer, type Fields, type ActionDescription, type Next, type OwnFields, type Place, type RunName, type SaysNo, type Source, stepsOf } from '../schema/index.ts'
import { filledLine } from './fill.ts'
import { saidIn } from '../run/texts/mail.ts'
import { pictureAtAddress, pictureByNumber, withSigns } from '../run/texts/mail-pictures.ts'
import { asText } from './html.ts'
import type { PageAsk } from './request.ts'

type Run = Partial<Record<RunName, string | null>>

/** The value at a place. A step `*` gives one for each entry of a list. `isLinked`: where the way leads through null, the value is null too, and not missing. */
export function valueAt(value: Json | undefined, place: Place, run: Run = {}, isLinked = false): Json | undefined {
  let at: Json | undefined = value
  const steps = stepsOf(place)
  for (const [index, step] of steps.entries()) {
    if (step === '*') {
      if (!Array.isArray(at)) return undefined
      const rest = steps.slice(index + 1)
      return at.flatMap((one) => {
        const inside = rest.length === 0 ? one : valueAt(one, rest, run)
        return inside === undefined || inside === null ? [] : [inside]
      })
    }
    if (at === null && isLinked) return null
    const name = typeof step === 'string' && step.includes('${') ? filledLine(step, { run }) : String(step)
    at = (Array.isArray(at) && /^\d+$/.test(name)) || isObject(at) ? (Object.hasOwn(at, name) ? (at as JsonObject)[name] : undefined) : undefined
    if (at === undefined) return undefined
  }
  return at
}

/** Seconds since 1970 have ten digits for the next 260 years, and thousandths of a second thirteen. */
const LAST_SECOND = 9_999_999_999
/** A time as we write it: `2027-03-30T10:39:38Z`. What is no time stays as it is, so that the check of the answer finds it. */
export function timeFrom(value: Json | undefined): Json | undefined {
  if (typeof value === 'number') {
    const at = new Date(Math.abs(value) > LAST_SECOND ? value : value * 1_000)
    return Number.isNaN(at.getTime()) ? value : at.toISOString().replace('.000Z', 'Z')
  }
  // ISO 8601 allows a zone without a colon, and RFC 3339 does not
  return typeof value === 'string' ? value.replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?)([+-]\d\d)(\d\d)$/, '$1$2:$3').replace(/[+-]00:00$/, 'Z') : value
}
/** The same for a day. A system that counts seconds means midnight of the day in UTC. */
export const dayFrom = (value: Json): Json => (typeof value === 'number' ? String(timeFrom(value)).slice(0, 10) : value)

function from(source: Source, entry: Json, run: Run): Json | undefined {
  if (typeof source === 'string' || Array.isArray(source)) return valueAt(entry, source, run)
  if ('time' in source) return timeFrom(valueAt(entry, source.time, run))
  if ('linked' in source) return valueAt(entry, source.linked, run, true)
  if ('plain' in source) {
    const value = valueAt(entry, source.plain, run)
    return typeof value === 'string' ? asText(value, source.pictures && { pictureOf: pictureAtAddress(source.pictures) }) : value
  }
  if ('written' in source) {
    const value = valueAt(entry, source.written, run)
    return typeof value === 'string' ? withSigns(value, pictureAtAddress(source.pictures)) : value
  }
  if ('said' in source || 'older' in source || 'passes_on' in source) {
    const value = valueAt(entry, 'said' in source ? source.said : 'older' in source ? source.older : source.passes_on, run)
    // one without a text has no parts, and one that the account may not see stays away
    if (typeof value !== 'string') return value === undefined || 'said' in source ? value : 'older' in source ? [] : false
    const { said, older, passesOn } = saidIn({ [source.page ? 'page' : 'plain']: value, ...(source.subject && { subject: valueAt(entry, source.subject, run) }), pictureOf: pictureByNumber() })
    return 'said' in source ? said : 'older' in source ? older.map((one) => ({ ...one })) : passesOn
  }
  if ('as_text' in source) {
    const value = valueAt(entry, source.as_text, run)
    return typeof value === 'number' ? String(value) : value
  }
  if ('text' in source) {
    let isWhole = true
    const made = filledLine(source.text, { run }).replace(/\{([^{}]+)\}/g, (_, place: string) => {
      const value = valueAt(entry, place, run)
      if (value === undefined || value === null || typeof value === 'object') isWhole = false
      return String(value)
    })
    return !isWhole ? undefined : made === source.nothing ? null : made
  }
  if (!('each' in source)) return fieldsOf(source.fields, entry, run)
  const list = valueAt(entry, source.each, run)
  if (!Array.isArray(list)) return undefined
  const all = list.map((one) => fieldsOf(source.fields, one, run))
  return source.once ? [...new Map(all.map((one) => [JSON.stringify(one), one])).values()] : all
}

const fieldsOf = (fields: Fields, entry: Json, run: Run): JsonObject =>
  Object.fromEntries(Object.entries(fields).flatMap(([name, source]): Array<[string, Json]> => {
    const value = from(source, entry, run)
    return value === undefined ? [] : [[name, value]]
  }))

/** One entry in our words. A field without a place has the same name over there. */
export function entryFrom(entry: Json, { fields = {}, codes = {} }: { fields?: Fields | undefined; codes?: ActionDescription['codes'] }, names: readonly string[], run: Run = {}): Json {
  if (names.length === 0 && !isObject(entry)) return entry
  const own = fieldsOf(Object.fromEntries(names.map((name) => [name, Object.hasOwn(fields, name) ? fields[name]! : [name]])), entry, run)
  for (const [name, words] of Object.entries(codes)) {
    if (!Object.hasOwn(own, name)) continue
    const word = Object.entries(words).find(([, sign]) => sign === own[name])
    if (word) own[name] = word[0]
  }
  return own
}

/**
 * The fields of the company in an entry, by their names for packages. `names`: those that the package wants. One that the system
 * does not give is missing, and is never empty: that is how it says that the account may not see it.
 */
export function ownFieldsIn(entry: Json, { at, named }: OwnFields, names: readonly string[], run: Run = {}): JsonObject {
  const inside = at === undefined ? entry : valueAt(entry, at, run)
  const all: Array<[string, Json]> = named
    ? (Array.isArray(inside) ? inside : []).flatMap((one): Array<[string, Json]> => {
        const [name, value] = [valueAt(one, named.name, run), valueAt(one, named.value, run)]
        return (typeof name === 'string' || typeof name === 'number') && value !== undefined ? [[fieldNameOf(name), value]] : []
      })
    : isObject(inside) ? Object.entries(inside).map(([name, value]): [string, Json] => [fieldNameOf(name), value]) : []
  return Object.fromEntries(all.filter(([name]) => names.includes(name)))
}

/** A page of a list: its entries as they came. Undefined: the list is not where the description says. */
export function listIn(answer: Json | undefined, { list, no_list: without }: AppAnswer, run: Run = {}): Json[] | undefined {
  const found = list === undefined ? answer : valueAt(answer, list, run)
  if (found === undefined && without === 'empty' && isObject(answer)) return []
  return Array.isArray(found) ? found : undefined
}

export interface SeenPage {
  answer: Json | undefined
  /** The header "Link". */
  link: string | null
  /** The number of this page, from 1 on, and how many entries are on it. */
  page: number
  count: number
  /** The entries of all pages up to this one. */
  had: number
  /** How many entries a full page has, when that was asked for. */
  size: number | null
}

/** How the page after this one is asked for. Null: this was the last one. `link`: its whole address. */
export function nextPage(next: Next | undefined, { answer, link, page, count, had, size }: SeenPage): { link: string } | PageAsk | null {
  if (next === undefined) return null
  if ('while' in next && next.while !== undefined && valueAt(answer, next.while) !== true) return null
  if ('until' in next && next.until !== undefined && valueAt(answer, next.until) !== false) return null
  if ('link_header' in next) {
    const found = /<([^<>]+)>\s*;[^,]*\brel="?next"?/i.exec(link ?? '')
    return found ? { link: found[1]! } : null
  }
  if ('link' in next) {
    const found = valueAt(answer, next.link)
    return typeof found === 'string' && found !== '' ? { link: found } : null
  }
  if ('cursor' in next) {
    const found = valueAt(answer, next.cursor)
    return found === undefined || found === null || found === '' || typeof found === 'object' ? null : ask(next.as, String(found), next.in)
  }
  // without a cursor, only an empty page or one that is not full says that nothing comes any more
  const full = 'full' in next && next.full !== undefined ? next.full : size
  if (count === 0 || (full !== null && count < full)) return null
  return 'page' in next ? ask(next.page, next.first + page, next.in) : ask(next.skip, had, next.in)
}

export const ask = (name: string, value: Json, place: 'body' | undefined): PageAsk => (place === 'body' ? { body: { [name]: value } } : { query: { [name]: value } })

/** A refusal in an answer with a good status: its status and code, and its words for a person. Null: the answer is good. */
export interface Refusal {
  status: number | null
  code: string | null
  words: string | null
}
export function refusalIn(answer: Json | undefined, no: SaysNo | undefined, run: Run = {}): Refusal | 'unclear' | null {
  if (no === undefined) return null
  const found = valueAt(answer, no.at, run)
  const isNothing = found === undefined || found === null || found === '' || found === false || (Array.isArray(found) && found.length === 0)
  if (no.yes !== undefined ? found === no.yes : isNothing) return null
  if (isNothing) return 'unclear'
  const behind = (place: Place | undefined) => (place === undefined ? undefined : valueAt(found, place, run))
  const status = Number(behind(no.status))
  const code = no.code === undefined ? found : behind(no.code)
  const words = no.beside === undefined ? behind(no.words) : valueAt(answer, no.beside, run)
  return {
    status: Number.isInteger(status) && status >= 400 && status < 600 ? status : null,
    code: typeof code === 'string' || typeof code === 'number' ? String(code) : null,
    words: typeof words === 'string' ? words : null,
  }
}
