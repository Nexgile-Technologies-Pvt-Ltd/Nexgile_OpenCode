/**
 * "How many customers do we have?" came as the number that the company has approved, with `NOT EXISTS (… c.state = 'revoked')` behind it: 1,135 in place of 1,187, and it looked as approved as the other one
 * (#2481). A number of the company says itself which rows count. So here is by which words a query takes some of them only, or leaves some out, and the question does not say them. Codes such as "B" are
 * looked at in codes-chosen.ts.
 */
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { isFormOf, isWordFor, wasDone, wordsOf } from './words.ts'

/** `c.state = 'revoked'`, `"state" <> 'revoked'`, `state not in ('open', 'new')`. */
const COMPARED = /(?<![\p{L}\p{N}_"])(?:[\p{L}_][\p{L}\p{N}_]*\.)?"?([\p{L}_][\p{L}\p{N}_]*)"?\s*(?:(=|<>|!=)\s*('(?:[^']|'')*')|(not\s+)?in\s*\(\s*('(?:[^']|'')*'(?:\s*,\s*'(?:[^']|'')*')*)\s*\))/giu
const CODE = /^[\p{Lu}\p{N}_-]+$/u
/** A day, a month or a number is looked at elsewhere. */
const isWord = (value: string): boolean => /\p{L}{2}/u.test(value) && !CODE.test(value)
const isMeant = (said: string, value: string): boolean => isFormOf(said, value) || isWordFor(said, value) || wasDone(said, value)

export interface WordChosen {
  table: string
  column: string
  title: string
  of: string
  values: string[]
  /** What has one of them does not count. Else nothing but what has one counts. */
  isOut: boolean
}
/** What stands in the brackets behind `beginning`. */
function bracketsIn(text: string, beginning: RegExp): Array<readonly [number, number]> {
  const plain = text.replace(/'(?:[^']|'')*'/g, (value) => '_'.repeat(value.length))
  return [...plain.matchAll(beginning)].map(({ 0: found, index }) => {
    let [at, depth] = [index + found.length, 1]
    for (; at < plain.length && depth > 0; at++) depth += plain[at] === '(' ? 1 : plain[at] === ')' ? -1 : 0
    return [index, at] as const
  })
}
/** `asking`: what the person wrote. `text`: the query as it was written. */
export function wordsChosen(asking: string, text: string, question: CheckedQuestion, { tables }: Askable): WordChosen[] {
  const said = wordsOf(asking)
  const isSaid = (words: string): boolean => wordsOf(words).some((word) => said.some((one) => isMeant(one, word)))
  const used = new Set([...question.tables, ...(question.chosen ?? []).flatMap((one) => one.tables)].map(({ id }) => id))
  const here = tables.filter(({ id }) => used.has(id))
  // "the contract was revoked by the customer" says nothing of the customers
  const names = here.flatMap(({ name, title, also }) => [name, title, ...also]).flatMap(wordsOf)
  const own = (description: string): string => wordsOf(description).filter((word) => word.length > 3 && !names.some((name) => isMeant(name, word))).join(' ')
  const turned = bracketsIn(text, /\bnot\s*(?:exists\s*)?\(/giu)
  // `turnover FILTER (WHERE region <> 'North') AS others` is a number beside others, and its name says which one
  const beside = bracketsIn(text, /\bfilter\s*\(/giu)
  const found = new Map<string, WordChosen>()
  for (const { 1: name, 2: sign, 3: one, 4: not, 5: more, index } of text.matchAll(COMPARED)) {
    if (beside.some(([from, to]) => index > from && index < to)) continue
    const isOut = (sign === '<>' || sign === '!=' || not !== undefined) !== (turned.filter(([from, to]) => index > from && index < to).length % 2 === 1)
    const all = [...(one ?? more)!.matchAll(/'((?:[^']|'')*)'/g)].map(([, value]) => value!.replaceAll("''", "'")).filter(isWord)
    for (const table of here) {
      const column = Object.keys(table.fields).find((field) => field.toLowerCase() === name!.toLowerCase())
      if (column === undefined) continue
      const field = table.fields[column]!
      const wordsFor = (value: string): string[] => ('value_words' in field ? (field.value_words ?? []) : []).flatMap(({ word, values }) => (values.some((each) => String(each) === value) ? [word] : []))
      const values = isSaid(own(field.description ?? '')) ? [] : all.filter((value) => ![value, ...wordsFor(value)].some(isSaid))
      if (values.length === 0) break
      const key = `${table.id}.${column} ${String(isOut)}`
      found.set(key, { table: table.name, column, title: field.title ?? column, of: table.title, values: [...new Set([...(found.get(key)?.values ?? []), ...values])], isOut })
      break
    }
  }
  return [...found.values()]
}
