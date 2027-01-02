/**
 * The SQL of the last step, for DuckDB. Its parts mean what they mean for every database that somebody asks (`QuestionSql`), so the last step of a question over several sources counts as a
 * question over one of them does. The columns of a part are texts, exact numbers, days, times without a zone, and yes or no (`together.ts`), and nothing else.
 */
import { duckdb, type QuestionSql } from '@nexgile/agent-ontology/questions'
import { MOST_DIGITS } from './types.ts'

/** How texts are compared and put into an order, when the map says it. */
export interface Letters {
  /** A language, such as `de` or `en_us`: "Ä" stands beside "A". Null: by the number of each sign, as a machine does it. */
  order: string | null
  /** `same`: "ac100" and "AC100" are one key and one line. */
  capitals: 'apart' | 'same'
}
export const LETTERS: Letters = { order: null, capitals: 'apart' }
/** A language, and where it is spoken. */
export const LANGUAGE = /^[a-z]{2,3}(?:_[a-z]{2,4})?$/

/** One division in another one is worked out several times. */
const MOST_DIVISIONS = 4

/** Thrown when the last step asks more of DuckDB than it can do exactly. */
export class TooManyDivisions extends Error {}

/** The columns are texts, exact numbers, days, times without a zone, and yes or no, and nothing else. */
export const duckdbSql = ({ order }: Letters): QuestionSql => ({
  ...duckdb,
  divided: (left, right) => {
    if (`${left}${right}`.split('quotient(').length > MOST_DIVISIONS) throw new TooManyDivisions()
    return duckdb.divided(left, right)
  },
  ...(order !== null && { inOrder: (text: string) => `${text} collate ${order}` }),
})

/**
 * A number with more digits would become a double without a word. No value of a row and no name of a source stands in this SQL, so each number there is one of the question. Between quotes stand days
 * and the texts of digits of `counted.ts`, and never a number.
 */
export function hasLongNumber(sql: string): boolean {
  return [...sql.replaceAll(/'[^']*'/g, "''").matchAll(/(?<![\w"$.])\d[\d.]*/g)].some(([number]) => number.replace('.', '').length > MOST_DIGITS)
}
