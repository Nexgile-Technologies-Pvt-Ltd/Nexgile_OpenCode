/**
 * The search by words over several kinds at once.
 * https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_search_parameterized_post.htm
 */
import { isRecord } from '../core.ts'
import { No, type Row } from './no.ts'
import type { Field } from './objects.ts'
import { shortId, type Value } from './soql.ts'

export interface SearchWorld {
  /** Null: there is no such kind. */
  kind(name: string): { name: string; fields: readonly Field[]; rows: Row[]; address(id: string): string } | null
  /** The search learns of a new record a little later. */
  knows(row: Row): boolean
  shown(type: Field['type'], value: Value): Value
}
const TEXTS = new Set(['string', 'textarea', 'email', 'phone', 'url'])
const SCOPES: Readonly<Record<string, (field: Field) => boolean>> = { ALL: ({ type }) => TEXTS.has(type), NAME: ({ name }) => ['Name', 'Title', 'Subject', 'FirstName', 'LastName', 'CaseNumber'].includes(name), EMAIL: ({ type }) => type === 'email', PHONE: ({ type }) => type === 'phone' }
const KNOWN = ['q', 'fields', 'sobjects', 'in', 'overallLimit', 'defaultLimit', 'spellCorrection']

export function searched(given: Record<string, unknown>, world: SearchWorld): Record<string, unknown> {
  const bad = (code: string, message: string) => new No(400, code, message)
  const odd = Object.keys(given).find((name) => !KNOWN.includes(name))
  if (odd !== undefined) throw bad('JSON_PARSER_ERROR', `Unrecognized field "${odd}"`)
  const { q, fields: usual = ['Id'], sobjects, in: where = 'ALL', overallLimit = 2_000, defaultLimit = 200 } = given
  if (typeof q !== 'string' || q.trim() === '') throw bad('MISSING_ARGUMENT', 'q is missing')
  if (!Array.isArray(sobjects) || sobjects.length === 0 || !Array.isArray(usual)) throw bad('INVALID_SEARCH', 'at least one sobject is needed')
  if (typeof where !== 'string' || !SCOPES[where]) throw bad('INVALID_SEARCH', `Invalid search scope: ${String(where)}`)
  for (const one of [overallLimit, defaultLimit]) if (typeof one !== 'number' || one < 1 || one > 2_000) throw bad('INVALID_SEARCH', 'The maximum limit is 2000')
  // the signs of the language of a search mean something, and one alone is a mistake
  if (/(?<!\\)[?&|!{}[\]()^~:'+\-\\]/.test(q) || (q.match(/(?<!\\)"/g) ?? []).length % 2 !== 0) throw bad('MALFORMED_SEARCH', `unexpected token in ${q}`)
  // "Operator support is case-insensitive", and a word in quotation marks is none
  const parts = [...q.matchAll(/"([^"]*)"|\S+/g)].map(([all, inside]) => ({ word: (inside ?? all).replace(/\\/g, '').toLowerCase(), isSign: inside === undefined && /^(?:and|or|not)$/i.test(all) }))
  if (parts[0]!.isSign || parts.at(-1)!.isSign) throw bad('MALFORMED_SEARCH', `unexpected token: ${parts.find(({ isSign }) => isSign)!.word}`)
  const ways: Array<Array<{ word: string; isNot: boolean }>> = [[]]
  for (const [at, { word, isSign }] of parts.entries()) {
    if (isSign && word === 'or') ways.push([])
    else if (!isSign) ways.at(-1)!.push({ word, isNot: at > 0 && parts[at - 1]!.isSign && parts[at - 1]!.word === 'not' })
  }
  if (parts.every(({ word, isSign }) => isSign || word.replaceAll('*', '').length < 2)) throw bad('MALFORMED_SEARCH', `search term must be longer than one character: ${q}`)
  const isMatch = (text: string) => ways.some((words) => words.every(({ word, isNot }) => {
    const there = text.toLowerCase().split(/[^\p{L}\p{N}]+/u)
    const isThere = word.endsWith('*') ? there.some((one) => one.startsWith(word.slice(0, -1))) : there.includes(word) || (/[^\p{L}\p{N}*]/u.test(word) && text.toLowerCase().includes(word))
    return isThere !== isNot
  }))
  const found: unknown[] = []
  for (const one of sobjects) {
    if (!isRecord(one) || typeof one.name !== 'string') throw bad('INVALID_SEARCH', 'each of sobjects has a name')
    const { name, fields: own = usual, limit = defaultLimit } = one
    const kind = world.kind(name as string)
    if (!kind) throw bad('INVALID_TYPE', `sObject type '${String(name)}' is not supported.`)
    const names = (own as string[]).map((asked) => {
      const field = kind.fields.find((each) => each.name.toLowerCase() === asked.toLowerCase())
      if (!field) throw bad('INVALID_FIELD', `No such column '${asked}' on entity '${kind.name}'.`)
      return field
    })
    const seen = kind.fields.filter(SCOPES[where]!)
    const matches = kind.rows.filter((row) => world.knows(row) && isMatch(seen.map((field) => String(row.get(field.name) ?? '')).join('\n')))
    for (const row of matches.slice(0, limit as number)) found.push({ attributes: { type: kind.name, url: kind.address(String(row.get('Id'))) }, ...Object.fromEntries(names.map(({ name: field, type }) => [field, world.shown(type, row.get(field) ?? null)])) })
  }
  return { searchRecords: found.slice(0, overallLimit as number) }
}
export const isKnown = (known: ReadonlySet<string>, row: Row, now: Date, behind: number): boolean => known.has(shortId(String(row.get('Id')))) || now.getTime() - Date.parse(String(row.get('CreatedDate') ?? 0)) >= behind
