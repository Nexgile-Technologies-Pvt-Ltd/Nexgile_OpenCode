/**
 * What the batches of Docs and Slides share in the made-up Google Workspace (BAS-3, #1982): each request has one kind and only the
 * names that Google knows, and one that is wrong stops all of them.
 */
import { isRecord } from '../core.ts'
import { invalid, maskOf } from './base.ts'
import { ProseError } from './prose.ts'

export type Json = Record<string, unknown>
type Names = ReturnType<typeof maskOf>

/** The first name that is not known, with the place where it stands. */
function oddIn(value: unknown, names: Names, where: string): string | null {
  if (Array.isArray(value)) return value.reduce<string | null>((odd, entry, i) => odd ?? oddIn(entry, names, `${where}[${i}]`), null)
  if (!isRecord(value)) return null
  for (const [name, held] of Object.entries(value)) {
    if (!names.has(name)) return `Invalid JSON payload received. Unknown name "${name.slice(0, 80)}" at '${where}': Cannot find field.`
    const below = names.get(name)
    const odd = below ? oddIn(held, below, `${where}.${name}`) : null
    if (odd) return odd
  }
  return null
}

/** `kinds`: what a request may be, with its names in the way of `fields`. */
export function createBatch(app: string, kinds: Readonly<Record<string, string>>) {
  const known = new Map(Object.entries(kinds).map(([kind, names]) => [kind, maskOf(names)]))
  return {
    read(requests: unknown): { kind: string; given: Json }[] {
      if (!Array.isArray(requests) || requests.length === 0) throw invalid('Must specify at least one request.')
      return requests.map((request, i) => {
        const [kind, given] = isRecord(request) ? (Object.entries(request)[0] ?? []) : []
        if (!kind || Object.keys(request as object).length !== 1) throw invalid(`Invalid requests[${i}]: No request set.`)
        const names = known.get(kind)
        if (!names) throw invalid(`Invalid requests[${i}].${kind.slice(0, 60)}: the made-up ${app} does not play it. It plays ${[...known.keys()].join(', ')}.`)
        if (!isRecord(given)) throw invalid(`Invalid value at 'requests[${i}].${kind}'`)
        const unknown = oddIn(given, names, `requests[${i}].${kind}`)
        if (unknown) throw invalid(unknown)
        return { kind, given }
      })
    },
    /** "If any request is not valid, then the entire request will fail and nothing will be applied" */
    run(requests: readonly { kind: string; given: Json }[], one: (kind: string, given: Json) => Json): Json[] {
      return requests.map(({ kind, given }, i) => {
        try {
          return one(kind, given)
        } catch (error) {
          if (error instanceof ProseError) throw invalid(`Invalid requests[${i}].${kind}: ${error.message}`)
          throw error
        }
      })
    },
  }
}
/** The revision that a batch counts on. */
export function controlIn(value: unknown, names: readonly string[]): Json {
  const control = isRecord(value) ? value : {}
  const odd = Object.keys(control).find(name => !names.includes(name))
  if (odd) throw invalid(`Invalid JSON payload received. Unknown name "${odd.slice(0, 80)}" at 'write_control': Cannot find field.`)
  return control
}

export const indexIn = (given: Json, name: string): number => {
  const value = given[name] ?? 0
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new ProseError(`${name} is a whole number.`)
  return value
}
export const wordsIn = (given: Json, name: string): string => {
  const value = given[name] ?? ''
  if (typeof value !== 'string') throw new ProseError(`${name} is a text.`)
  return value
}
/** The fields that change, of those that a style has. */
export function fieldsIn(given: Json, all: string): string[] {
  const fields = wordsIn(given, 'fields')
  if (fields === '') throw new ProseError('At least one field must be listed in \'fields\'. (Use \'*\' to indicate all fields.)')
  const known = all.split(',')
  if (fields === '*') return known
  const names = fields.split(',').map(field => field.trim().split('.')[0]!.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()))
  const odd = names.find(name => !known.includes(name))
  if (odd !== undefined) throw new ProseError(`Invalid field: ${odd.slice(0, 60)}`)
  return names
}
export const changeStyle = (before: string, style: Json, fields: readonly string[]): Json => ({ ...(JSON.parse(before) as Json), ...Object.fromEntries(fields.map(field => [field, style[field]])) })
/** The text that a request looks for. */
export function findIn(given: Json, app: string): { text: string; exact: boolean } {
  const what = isRecord(given.containsText) ? given.containsText : {}
  const text = wordsIn(what, 'text')
  if (text === '') throw new ProseError('The search text must not be empty.')
  if (what.searchByRegex === true) throw new ProseError(`The made-up ${app} does not search by a pattern.`)
  return { text, exact: what.matchCase === true }
}
/** A number 0 is left out, as in every answer of Google: the reply to a text that is not there is an empty record. */
export const changedBy = (count: number): Json => (count === 0 ? {} : { occurrencesChanged: count })
/** A picture is fetched by Google, from its own computers: null, or why it does not get it. */
export function pictureAt(url: string): string | null {
  const address = URL.canParse(url) ? new URL(url) : null
  if (Buffer.byteLength(url) > 2048) return 'The provided image URL is too long: at most 2 kB.'
  if (!address || !/^https?:$/.test(address.protocol) || /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(address.hostname)) return 'There was a problem retrieving the image. The provided image should be publicly accessible, within size limit, and in supported formats.'
  return null
}
