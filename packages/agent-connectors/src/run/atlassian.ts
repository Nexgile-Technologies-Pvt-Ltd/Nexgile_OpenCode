/** What Jira and Confluence have in common: texts in one of three forms, and questions in a search language of the same kind (JQL and CQL). */
import { BadInput } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { isText, squeezed } from './common.ts'
import type { FunctionParts } from './index.ts'
import { adfFormat, readAdf, writeAdf } from './texts/adf.ts'
import { changedText } from './texts/kept.ts'
import { lastTask, piecesOf, readStorage, storageFormat, writeStorage } from './texts/storage.ts'
import { signOf, type TextWay, wayOf } from './texts/way.ts'
import { readWiki, writeWiki } from './texts/wiki.ts'

export type { TextWay }

/** The Atlassian Document Format of the cloud. */
export const ADF = wayOf<Json>({
  parsed: (value) => readAdf(value), write: (blocks, parts) => writeAdf(blocks, parts),
  joined: (before, added) => (isObject(before) && Array.isArray(before.content) ? { ...before, content: [...before.content, ...((added as JsonObject).content as Json[])] } : added),
})
/** A page has coloured boxes, parts that open and pictures. */
const PAGE = { boxes: true, pictures: true } as const
/** No two things to do of a page have the same number, and the same text gets the same ones again. */
const tasksOf = (blocks: unknown): string => `${signOf(JSON.stringify(blocks))}-`
type Doc = JsonObject & { content?: Json[] }
/** The same for a page of Confluence. */
export const PAGE_ADF = wayOf<Json>({
  has: PAGE,
  parsed: (value) => readAdf(value, PAGE),
  write: (blocks, parts, files) => writeAdf(blocks, parts, { files, tasks: tasksOf(blocks) }),
  joined: (before, added) => (isObject(before) && Array.isArray(before.content) ? { ...before, content: [...before.content, ...((added as JsonObject).content as Json[])] } : added),
  changed(before, blocks, { parts }, files) {
    const doc: Doc = isObject(before) && Array.isArray(before.content) ? before : { type: 'doc', version: 1, content: [] }
    const { nodes, lost } = changedText(adfFormat(parts, PAGE, { files, tasks: tasksOf(blocks) }), doc.content as never[], blocks, PAGE)
    return { value: { ...doc, content: nodes as Json[] }, lost }
  },
})
/** The markup of a Jira on own servers. */
export const WIKI = wayOf<string>({
  parsed: (value) => readWiki(value as string | null), write: writeWiki,
  joined: (before, added) => (isText(before) ? `${before.trimEnd()}\n\n${String(added)}` : added),
})
/** The XHTML in which a Confluence on own servers keeps its pages. */
const joinedStorage = (before: Json | undefined, added: Json): Json => (isText(before) ? `${before}${String(added).replace(/<ac:task-id>(\d+)/g, (_, number: string) => `<ac:task-id>${Number(number) + lastTask(before)}`)}` : added)
export const STORAGE = wayOf<string>({ parsed: (value) => readStorage(value as string | null), write: writeStorage, joined: joinedStorage })
/** The same for a page. */
export const PAGE_STORAGE = wayOf<string>({
  has: PAGE,
  parsed: (value) => readStorage(value as string | null, PAGE), write: writeStorage,
  changed(before, blocks, { parts }) {
    const { nodes, lost } = changedText(storageFormat(parts, PAGE, lastTask(isText(before) ? before : '')), piecesOf(isText(before) ? before : ''), blocks, PAGE)
    return { value: nodes.join(''), lost }
  },
  joined: joinedStorage,
})

// ── A question ────────────────────────────────────────────────────────────────

export const quoted = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&').replace(/\s+/g, ' ')}"`
/** A sign of its text search would mean something else there: `*`, `~`, `(`. They count for nothing in a word anyway. */
export function plainWords(text: string, name = 'words'): string {
  const words = squeezed(text.replace(/[^\p{L}\p{N}\p{M}_.@']+/gu, ' '))
  if (!/[\p{L}\p{N}]/u.test(words)) throw new BadInput(`"${name}" has no letter and no digit.`)
  return words
}
/** Whole minutes from then until now, which mean the same in every time zone. A bare date would be one in the zone of the account. */
export function minutesSince(value: string, what: string, now: Date): number {
  const at = Date.parse(value)
  if (Number.isNaN(at)) throw new BadInput(`"${what}" is no time.`)
  return Math.max(1, Math.ceil((now.getTime() - at) / 60_000) + 1)
}

/** A question of somebody's own and its order. It stays one condition beside the others, whatever stands in it. */
export function ownQuestion(question: string, name: string): { where: string; order: string | null } {
  let [depth, quote]: [number, string | null] = [0, null]
  for (let at = 0; at < question.length; at++) {
    const sign = question[at]!
    if (quote !== null) {
      if (sign === '\\') at++
      else if (sign === quote) quote = null
    } else if (sign === '"' || sign === "'") quote = sign
    else if (sign === '(') depth++
    else if (sign === ')') {
      if (--depth < 0) break
    } else if (depth === 0 && /^order\s+by\s/i.test(question.slice(at, at + 20)) && (at === 0 || /[\s)"']/.test(question[at - 1]!))) return { where: question.slice(0, at).trim(), order: question.slice(at).trim() }
  }
  if (depth !== 0 || quote !== null) throw new BadInput(`"${name}" has a parenthesis or a quote that is not closed.`)
  return { where: question.trim(), order: null }
}
export const oneOrMore = (field: string, values: readonly string[]): string => (values.length === 1 ? `${field} = ${quoted(values[0]!)}` : `${field} in (${values.map(quoted).join(', ')})`)
export const textsIn = (value: Json | undefined): string[] => (Array.isArray(value) ? value : [value]).filter(isText).map((one) => one.trim())

/** The form that carries a file writes a quotation mark in its name as "%22", and not every system reads that again. */
export const isFileNamed = (there: string, name: string): boolean => there === name || there === name.replaceAll('"', '%22')

// ── What the starts need ────────────────────────────────────────────────────────

export const isInTime = (at: string, { since, until }: FunctionParts['run']): boolean => Date.parse(at) >= Date.parse(since!) && Date.parse(at) <= Date.parse(until!)
/** Who asks takes one more than the limit for "there are more", and asks again for a shorter time. */
export const allOrMore = (entries: JsonObject[], isWhole: boolean, limit: number): JsonObject[] => (isWhole || entries.length > limit ? entries : [...entries, ...Array.from({ length: limit + 1 - entries.length }, () => entries.at(-1) ?? {})])

export function numberIn(input: JsonObject, name: string, what: string): string {
  const value = input[name]
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new BadInput(`"${name}" has to be the number of ${what}, with digits only.`)
  return value
}
