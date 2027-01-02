/** What a question in plain language gives back, wherever its tables lie. */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { factsOf, inGroups, timesWithoutLine, workOnLines } from '@nexgile/agent-spec/asked'
import type { QuestionAnswer } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../contracts/index.ts'

/**
 * The answer as every question gives it: `QUESTION_OUTPUT` of the format. What the question works out of its lines, such as the share of each region, is worked out here, and the model gets that alone.
 * Throws `TooManyLines` when some of them are missing for it.
 */
export function questionAnswer(asks: CheckedQuestion, lines: ReadonlyArray<Array<string | null>>, isMore: boolean, next?: Array<string | null>): { output: JsonObject; more: boolean; rows: number } {
  const groups = inGroups(asks, lines, isMore, next)
  const { question: { columns }, question, rows, more, notes } = workOnLines(groups.question, groups.lines, groups.isCut, groups.next)
  // since when and up to when a source knows anything stands in the notes of the answer, so only what is missing between two lines is said here
  const facts = [...notes, ...factsOf(question, rows, more), ...timesWithoutLine(groups.question, groups.lines, groups.isCut, { begin: true, end: true })]
  const output = {
    columns: columns.map(({ title, kind, unit, number, how }) => ({ title, kind, ...(unit !== null && { unit }), ...(number !== null && { number }), ...(how !== null && { how }) })),
    rows,
    ...(more && { more }),
    ...(facts.length > 0 && { facts }),
  } satisfies QuestionAnswer as unknown as JsonObject
  return { output, more, rows: rows.length }
}

/** What a person can do about a question that takes too long or too much. */
export function smallerWords(asks: Pick<CheckedQuestion, 'used' | 'tables'>): string {
  const ways = [asks.used.periods.length > 0 ? 'a shorter time' : 'a time, such as the last month', ...(asks.tables.length > 1 ? ['fewer tables at once'] : []), 'one group of rows instead of all of them']
  return `It gets smaller with ${ways.slice(0, -1).join(', with ')} or with ${ways.at(-1)!}.`
}
