/**
 * The SQL of the last step, for DuckDB. Its parts mean what they mean for every database that somebody asks (`QuestionSql`), so the last step of a question over several sources counts as a
 * question over one of them does. The columns of a part are texts, exact numbers, days, times without a zone, and yes or no (`together.ts`), and nothing else.
 */
import type { QuestionSql } from '@nexgile/agent-ontology/questions'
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

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** Thrown when the last step asks more of DuckDB than it can do exactly. */
export class TooManyDivisions extends Error {}

export function duckdbSql({ order }: Letters): QuestionSql {
  const sql: QuestionSql = {
    quoted,
    place: (at) => `$${at}`,
    text: (name, { kind }) => (kind === 'text' ? name : `cast(${name} as varchar)`),
    hasValue: (name, { kind }) => (kind === 'text' ? `trim(${name}, ' ') <> ''` : `${name} is not null`),
    // whether capitals count is a matter of the column, which has an order of letters for that
    same: (name, sort, text) => `${sql.text(name, sort)} = ${text()}`,
    sameColumns: (left, right) => `${left} = ${right}`,
    sameAddress: (name, sort, text) => `lower(${sql.text(name, sort)}) = lower(${text()})`,
    apart: (text) => text,
    position: (whole, part) => `strpos(${whole}, ${part})`,
    number: (name, { kind }) => (kind === 'boolean' ? `cast(${name} as integer)` : name),
    count: (what) => `count(${what})`,
    divided: (left, right) => {
      if (`${left}${right}`.split('quotient(').length > MOST_DIVISIONS) throw new TooManyDivisions()
      return `quotient(${left}, ${right})`
    },
    yes: (name, { kind }) => (kind === 'boolean' ? name : `${name} <> 0`),
    timeSort: ({ kind }) => (kind === 'date' ? 'day' : 'local'),
    fixedDay: (day) => `date '${day}'`,
    fixedTime: (time) => `timestamp '${time}'`,
    inUtc: (name) => name,
    later: (time, minutes) => `(${time} + to_minutes(cast(${minutes} as bigint)))`,
    dayOf: (time) => `cast(${time} as date)`,
    daysBetween: (from, to) => `(${to} - ${from})`,
    written: (number) => `cast(${number} as varchar)`,
    part: (unit, time) => `extract(${unit} from ${time})`,
    anyCase: (text) => `lower(${text})`,
    limited: (query, rows) => `${query} limit ${rows}`,
    anyOrder: '',
    ...(order === null ? {} : { inOrder: (text: string) => `${text} collate ${order}` }),
  }
  return sql
}

/** A number with more digits would become a double without a word. No value of a row and no name of a source stands in this SQL, so each number there is one of the question. */
export function hasLongNumber(sql: string): boolean {
  return [...sql.matchAll(/(?<![\w"$.])\d[\d.]*/g)].some(([number]) => number.replace('.', '').length > MOST_DIGITS)
}
