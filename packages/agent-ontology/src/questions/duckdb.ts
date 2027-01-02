/**
 * The SQL of DuckDB. It works out the answer for the systems that are no database (ACR-8), whose records our own program brings, and the last step of a question over
 * several sources (`packages/data-across`), which changes what is different there. So a question means the same wherever it is worked out.
 */
import type { AppEngine } from '../from-sql/describe.ts'
import type { ColumnSort } from '../from-sql/plain.ts'
import { countedInTexts } from './counted.ts'
import type { QuestionSql } from './sql.ts'
import { duckdbDay } from './written-day.ts'

export const duckdb: QuestionSql = {
  quoted: (name) => `"${name.replaceAll('"', '""')}"`,
  place: (at) => `$${at}`,
  text: (name, { kind }) => (kind === 'text' ? name : `cast(${name} as varchar)`),
  hasValue: (name, { kind }) => (kind === 'text' ? `trim(${name}, ' ') <> ''` : `${name} is not null`),
  // whether capitals count is a matter of the column, which has an order of letters for that
  same: (name, sort, text) => `${duckdb.text(name, sort)} = ${text()}`,
  sameColumns: (left, right) => `${left} = ${right}`,
  sameAddress: (name, sort, text) => `lower(${duckdb.text(name, sort)}) = lower(${text()})`,
  apart: (text) => text,
  position: (whole, part) => `strpos(${whole}, ${part})`,
  number: (name, { kind }) => (kind === 'boolean' ? `cast(${name} as integer)` : name),
  count: (what) => `count(${what})`,
  // DuckDB has room for 18 digits in what it makes of two numbers of up to 18, and ends the question where it needs more: an amount of a million times a rate with six digits behind the point
  times: (left, right) => `(${left} + cast(0 as decimal(19, 0))) * ${right}`,
  // a macro of the closed process (packages/data-across/src/join/quotient.ts): DuckDB itself divides with 15 digits
  divided: (left, right) => `quotient(${left}, ${right})`,
  reciprocal: (number) => `cast(1 / ${number} as decimal(28, 15))`,
  rate: (number) => `cast(${number} as decimal(28, 15))`,
  // of a number of 64 bits, a hundredth is nearer to what is meant than 0.01 times it
  partOf: (number, by, { type }) => (/^(?:double|float|real)/i.test(type) ? `${number} / ${by}` : null),
  yes: (name, { kind }) => (kind === 'boolean' ? name : `${name} <> 0`),
  timeSort: ({ kind }) => (kind === 'date' ? 'day' : 'local'),
  writtenDay: duckdbDay,
  fixedDay: (day) => `date '${day}'`,
  fixedTime: (time) => `timestamp '${time}'`,
  inUtc: (name) => name,
  later: (time, minutes) => `(${time} + to_minutes(cast(${minutes} as bigint)))`,
  dayOf: (time) => `cast(${time} as date)`,
  daysBetween: (from, to) => `(${to} - ${from})`,
  upTo: (number, sorted) => countedInTexts(number, sorted, (text, from, length) => `cast(substr('${text}', cast(${from} as bigint), ${length}) as integer)`),
  written: (number) => `cast(${number} as varchar)`,
  part: (unit, time) => `extract(${unit} from ${time})`,
  anyCase: (text) => `lower(${text})`,
  limited: (query, rows) => `${query} limit ${rows}`,
  anyOrder: '',
}

/** Most times of these systems know their zone. `isLocal`: the types of those that say none, as the reader of each system writes them (apps/ of the Runtime). */
function app(isLocal: RegExp | null): QuestionSql {
  const timeSort: QuestionSql['timeSort'] = ({ kind, type }) => (kind === 'date' ? 'day' : isLocal?.test(type) ? 'local' : 'instant')
  const isInstant = (sort: ColumnSort): boolean => timeSort(sort) === 'instant'
  return {
    ...duckdb,
    timeSort,
    // such a number has no fixed digits behind the point, and then it is not added up exactly
    number: (name, sort) => (/^(?:double|float)$/i.test(sort.type) ? `cast(${name} as decimal(38, 12))` : duckdb.number(name, sort)),
    partOf: () => null,
    fixedTime: (time, sort) => (isInstant(sort) ? `timestamptz '${time}+00'` : `timestamp '${time}'`),
    inUtc: (name) => `(${name} at time zone 'UTC')`,
    inZone: (name, isOfZone, zone) => `(${isOfZone ? name : `${name} at time zone 'UTC'`} at time zone '${zone}')`,
  }
}
export const APP_SQL: Readonly<Record<AppEngine, QuestionSql>> = {
  salesforce: app(null), sap: app(/^DateTime$/), servicenow: app(/^datetime$/), dynamics: app(/TimeZoneIndependent/),
}
