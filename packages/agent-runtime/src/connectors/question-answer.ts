/** What a question in plain language gives back, wherever its tables lie. */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { factsOf, timesWithoutLine } from '@nexgile/agent-spec/asked'
import type { QuestionAnswer } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/index.ts'

/** The answer as every question gives it: `QUESTION_OUTPUT` of the format. */
export function questionAnswer(asks: CheckedQuestion, lines: ReadonlyArray<Array<string | null>>, more: boolean): JsonObject {
  // since when and up to when a source knows anything stands in the notes of the answer, so only what is missing between two lines is said here
  const facts = [...factsOf(asks, lines, more), ...timesWithoutLine(asks, lines, more, { begin: true, end: true })]
  return {
    columns: asks.columns.map(({ title, kind, unit, number, how }) => ({ title, kind, ...(unit !== null && { unit }), ...(number !== null && { number }), ...(how !== null && { how }) })),
    rows: [...lines],
    ...(more && { more }),
    ...(facts.length > 0 && { facts }),
  } satisfies QuestionAnswer as unknown as JsonObject
}

/** What a person can do about a question that takes too long or too much. */
export function smallerWords(asks: Pick<CheckedQuestion, 'used' | 'tables'>): string {
  const ways = [asks.used.periods.length > 0 ? 'a shorter time' : 'a time, such as the last month', ...(asks.tables.length > 1 ? ['fewer tables at once'] : []), 'one group of rows instead of all of them']
  return `It gets smaller with ${ways.slice(0, -1).join(', with ')} or with ${ways.at(-1)!}.`
}
