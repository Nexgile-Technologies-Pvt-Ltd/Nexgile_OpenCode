/**
 * "In percent of the whole" after the turnover by channel: the query had a column each for web, shop and phone, and the card showed "web" alone (#2481). Whether the columns of a query
 * are the same number for one value each, is a matter of a program. Pure.
 */

import { wordsOf } from '@nexgile/agent-spec/asked'
import { asksForAverage } from '@nexgile/shared/databases/model-words'
import type { TableNames } from '../across/told.ts'
import { isSame } from './named-in-map.ts'

/** What there is one of in a question: "a customer", "per order", "jeder Kunde". */
const ONE_OF = /(?<!\p{L})(?:an?|each|every|per|one|average|pro|je|jede[rsnm]?|eine?[rsnm]?|durchschnittliche[rsnm]?|une?|chaque|par|cada|una|por|ogni|een|elke?)\s+(\p{L}{3,})/giu
/**
 * "How much did a customer buy for on average?" answered with what an order is worth on average (#2481): that number of the company is an average, and one for each order. `told`: the lines of the map that the
 * model was given. Null: nobody asks for an average, or the question speaks of one order too, or the query works something out with the number.
 */
export function averageOfOther(told: string, tables: readonly TableNames[], question: string, query: string, used: readonly string[]): { name: string; of: string; each: string } | null {
  const [name, ...others] = used
  if (name === undefined || others.length > 0 || !asksForAverage(question) || /\/|\bover\s*\(|\bfrom\s*\(/i.test(query)) return null
  let [section, of] = ['', '']
  for (const line of told.split('\n')) {
    section = /^## ([\p{L}\p{N}_]+)/u.exec(line)?.[1] ?? section
    if ((line.startsWith(`- ${name} `) || line.startsWith(`- ${name}:`)) && / It is [^.]*\) \/ count\(\)/.test(line)) of = section
  }
  const isCalled = ({ words }: TableNames, word: string): boolean => words.some((own) => { const all = wordsOf(own); return all.length === 1 && isSame(all[0]!, word) })
  const [own, ones] = [tables.find((table) => table.name === of), [...question.matchAll(ONE_OF)].flatMap(([, word]) => wordsOf(word!))]
  if (own === undefined || ones.some((word) => isCalled(own, word))) return null
  const each = tables.find((table) => ones.some((word) => isCalled(table, word)))
  return each ? { name, of, each: each.name } : null
}

/** What stands between SELECT and FROM, one for each column. Texts and brackets are whole. */
function columnsOf(query: string): string[] {
  const columns: string[] = ['']
  let depth = 0
  for (const [part] of query.replace(/^\s*select\s+/i, '').matchAll(/'(?:[^']|'')*'|"(?:[^"]|"")*"|[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*|[^]/gu)) {
    if (depth === 0 && /^from$/i.test(part)) break
    if (part === '(') depth += 1
    if (part === ')') depth -= 1
    if (part === ',' && depth === 0) columns.push('')
    else columns[columns.length - 1] += part
  }
  return columns.map((column) => column.trim())
}

const ONE_VALUE = /\bfilter\s*\(\s*where\s+([\p{L}\p{N}_."]+)\s*=\s*('(?:[^']|'')*'|\d+|true|false)\s*\)/giu
const NAMED = /\bas\s+("(?:[^"]|"")*"|[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*)$/iu

/** The names of the columns that differ only in the value that they take of one column: `web`, `shop`, `phone`. Empty: there are none, or one of them alone. */
export function oneForEach(query: string): string[] {
  const found = new Map<string, Map<string, string>>()
  for (const column of columnsOf(query)) {
    const taken = [...column.matchAll(ONE_VALUE)].map(([, name, value]) => ({ name: name!.toLowerCase(), value: value! }))
    const [first] = taken
    // web out of shop is one number of two values
    if (first === undefined || taken.some(({ name, value }) => name !== first.name || value !== first.value)) continue
    const all = found.get(first.name) ?? new Map<string, string>()
    all.set(first.value, NAMED.exec(column)?.[1]?.replaceAll('"', '') ?? first.value)
    found.set(first.name, all)
  }
  return [...found.values()].map((all) => [...all.values()]).find((all) => all.length > 1) ?? []
}

/** What somebody wants the first ones of: "of each region", "je Region", "par région". */
const OF_EACH = /(?<!\p{L})(?:each|every|per|je(?:de[rsnm]?)?|pro|chaque|par|cada|por|ogni|elke?)\s+(?!cent(?!\p{L}))\p{L}{3,}|ごと|毎|それぞれ|各|每|마다|별로?(?!\p{L})|(?<![\p{L}\p{M}])(?:हर|प्रत्येक)(?![\p{L}\p{M}])|(?<!\p{L})(?:لكل|كل)(?!\p{L})/iu
/** So many of each somebody asks for: "the three best of each region". A LIMIT above it only holds back what is too much. */
const FIRST_ONES = 20
/**
 * "The three best product groups of each region", counted by region and product group with LIMIT 3: the three best of all of them together, which were all in one region (#2481). `each`: how the
 * question says it.
 */
export function firstOfAll(question: string, query: string): string | null {
  const each = OF_EACH.exec(question.normalize('NFC'))?.[0]
  const limit = /\blimit\s+(\d{1,3})\s*;?\s*$/i.exec(query)?.[1]
  const groups = /\bgroup\s+by\s+([^;]*?)\s+(?:having|order\s+by|limit)\b/i.exec(query)?.[1]
  if (each === undefined || limit === undefined || groups === undefined || Number(limit) > FIRST_ONES || /\bover\s*\(|\bqualify\b/i.test(query)) return null
  return groups.replace(/\([^()]*\)/g, '').includes(',') ? each : null
}

const LIMIT = /\blimit\s+(\d{1,3})\s*;?\s*$/i
/** How many lines a query is to give at most. Null: it does not end with a LIMIT. */
export const linesOf = (query: string): number | null => { const many = LIMIT.exec(query)?.[1]; return many === undefined ? null : Number(many) }
/** So many more than were asked for can share the last place and still be named. */
const MORE_NAMED = 10
/**
 * "Which three products got the most claims?" where two share the third place: with a larger LIMIT the model sees who shares it, and then leaves all twenty in the answer (#2481). `wanted`: the LIMIT
 * before. Where the place ends, or `wanted` itself when more share it than anybody names. Null: nothing stands behind it.
 */
export function endOfPlace(wanted: number, values: readonly (string | null)[]): number | null {
  const last = values[wanted - 1]
  if (last == null || values.length <= wanted) return null
  const end = values.findIndex((value, at) => at >= wanted && value !== last)
  if (end > wanted + MORE_NAMED) return wanted
  // all of them share it, as far as they are shown
  return end < 0 ? (values.length > wanted + MORE_NAMED ? wanted : null) : end
}
