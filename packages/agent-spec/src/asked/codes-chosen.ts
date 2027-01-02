/**
 * "Turnover with companies" asked as `kind = 'P'`, where the customers that are companies are "B" (#2481): nobody has written down what the two letters mean, and a model that has to take one of them
 * guesses. The number looks as right as the other one. So here is by which codes a query chooses that nobody has explained, and that the question does not say itself.
 */
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { areUnexplained } from './unexplained.ts'
import { isFormOf, wordsOf } from './words.ts'

/** `c.kind = 'P'`, `"kind" in ('P', 'X')`. What a query leaves out it says in another way. */
const CHOSEN = /(?<![\p{L}\p{N}_"])(?:[\p{L}_][\p{L}\p{N}_]*\.)?"?([\p{L}_][\p{L}\p{N}_]*)"?\s*(?:=\s*('(?:[^']|'')*')|(?<!\bnot\s)\bin\s*\(\s*('(?:[^']|'')*'(?:\s*,\s*'(?:[^']|'')*')*)\s*\))/giu
const CODE = /^[\p{Lu}\p{N}_-]+$/u

export interface CodeChosen {
  title: string
  of: string
  values: string[]
}
/** `asking`: what the person wrote. `text`: the query as it was written. */
export function codesChosen(asking: string, text: string, question: CheckedQuestion, { tables }: Askable): CodeChosen[] {
  const said = wordsOf(asking)
  const used = new Set([...question.tables, ...(question.chosen ?? []).flatMap((one) => one.tables)].map(({ id }) => id))
  const found = new Map<string, CodeChosen>()
  for (const [, name, one, more] of text.matchAll(CHOSEN)) {
    const values = [...(one ?? more)!.matchAll(/'((?:[^']|'')*)'/g)].map(([, value]) => value!.replaceAll("''", "'")).filter((value) => CODE.test(value) && !wordsOf(value).every((word) => said.some((other) => isFormOf(other, word) || other === word)))
    if (values.length === 0) continue
    for (const table of tables) {
      const column = used.has(table.id) ? Object.keys(table.fields).find((field) => field.toLowerCase() === name!.toLowerCase()) : undefined
      // "EUR" in the column that says in which currency an amount is
      const isCurrency = Object.values(table.fields).some((field) => 'currency_field' in field && field.currency_field === column)
      if (column === undefined || isCurrency || !areUnexplained(values, column, table.fields[column]!, table)) continue
      const title = table.fields[column]!.title ?? column
      const known = found.get(`${table.id}.${column}`) ?? { title, of: table.title, values: [] }
      found.set(`${table.id}.${column}`, { ...known, values: [...new Set([...known.values, ...values])] })
      break
    }
  }
  return [...found.values()]
}
