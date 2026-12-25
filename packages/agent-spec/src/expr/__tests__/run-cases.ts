/**
 * Runs the shared list of cases and says what is different. It uses no test library, so that Bun, Node.js and a page of a browser run
 * the same file (cases.test.ts).
 */
import { checkExpression, evaluate } from '../index.ts'
import type { ExprTypes, ExprValues, Json } from '../index.ts'

export interface ExprCase {
  id: string
  text: string
  gives?: Json
  refused?: string
  fails?: string
  at?: string
}

export interface CaseList {
  types: ExprTypes
  values: ExprValues
  cases: ExprCase[]
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What each case gave, in the words of the list. */
export function outcomesOf({ types, values, cases }: CaseList): ExprCase[] {
  return cases.map(({ id, text, at }) => {
    const { errors, expression } = checkExpression(text, types)
    const place = (problem: { from: number; to: number }) => (at === undefined ? {} : { at: text.slice(problem.from, problem.to) })
    if (!expression) return { id, text, refused: errors[0]?.code ?? 'nothing', ...(errors[0] && place(errors[0])) }
    const result = evaluate(expression, values)
    return result.ok ? { id, text, gives: result.value } : { id, text, fails: result.problem.code, ...place(result.problem) }
  })
}

export function differences(list: CaseList): string[] {
  const outcomes = outcomesOf(list)
  return list.cases.flatMap((wanted, i) => (same(wanted, outcomes[i]) ? [] : [`wanted ${JSON.stringify(wanted)}\n   got ${JSON.stringify(outcomes[i])}`]))
}
