/** The steps of a check of a database that read its own tables: they are the same for every database, because a package reads a table the same way in each. */
import type { Json } from '../../../contracts/index.ts'
import type { ProofStep } from '../../../proof/proof.ts'
import { sameValue } from '../../../proof/values.ts'
import { AT_ONCE, type Asking, digitsOf, onlyOwn, PAGE, type StepOfDatabase } from './asking.ts'
import { utcOf } from './clocks.ts'
import { type DatabaseRead, NotMade } from './door.ts'
import type { TypeOf, TypeValue } from './types.ts'

/** The tables of the check, in a place that is named or that the check has made. `own`: the same people, and the database itself shows each one only their own rows. */
export const TABLES = { types: 'nexgile_types', rows: 'nexgile_rows', people: 'nexgile_people', own: 'nexgile_own' } as const
/** They stand in the table of people. Nobody has these addresses. */
export const PEOPLE = ['one@nexgile.test', 'two@nexgile.test', 'three@nexgile.test'] as const
export const ROWS_OF_EACH = 4
export const MANY_ROWS = 100_000
/** What stands in the table of rows beside each number. */
export const textOfRow = (n: number): string => `row ${n}`
const LOOKED_FOR = 77_777
/** So many reads at the most, on a connection that gives few rows at a time. */
const MOST_READS = 200

/** Whether one value came as it has to. Gives the digits of a second that it kept, where the maker keeps more than a copy does. */
export function readRight({ at, reads }: TypeValue, got: Json, zone: string, asking: Asking): number | null {
  if ('nine' in reads) {
    if (got === reads.six) return 6
    sameValue(reads.nine, got, at, asking)
    return 9
  }
  const wanted = 'is' in reads ? reads.is : 'clock' in reads ? utcOf(reads.clock, zone) : 'ofDay' in reads ? reads.ofDay : null
  sameValue(wanted, 'ofDay' in reads && typeof got === 'string' ? got.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : got, at, asking)
  return null
}
export function typeRight({ type, values }: TypeOf, got: ReadonlyMap<string, Json>, zone: string, asking: Asking): { facts: Record<string, number> } {
  let digits: number | null = null
  for (const value of values) {
    if (got.has(value.at)) digits = readRight(value, got.get(value.at)!, zone, asking) ?? digits
    else asking.apart('missing', value.at, type, 'nothing')
  }
  return { facts: { values: values.length, ...(digits !== null && { digits }) } }
}

export interface TablesOfCheck {
  step: StepOfDatabase
  zone: string
  page: number
  /** How a package names one of the tables. */
  table(which: keyof typeof TABLES): string
  /** What every read of the many rows compares beside, where the database finds nothing without it. */
  among?: { column: string; valueOf(n: number): string }
  make?(signal: AbortSignal): Promise<void>
}

export function tableSteps({ step, zone, page, table, among, make }: TablesOfCheck) {
  const beside = (n: number) => (among ? [{ column: among.column, is: 'equals', value: among.valueOf(n) }] : [])
  const many = (from: number, limit = page): DatabaseRead =>
    ({ operation: { table: table('rows'), columns: { n: 'n', t: 't' }, where: [...beside(from), { column: 'n', is: 'at_least', value: from }], order: [{ column: 'n', direction: 'up' }], limit } })
  return {
    many,
    schema: (): ProofStep => {
      const looks = step('schema', async (asking) => {
        const { rows } = await asking.rows({ operation: { table: table('rows'), columns: { n: 'n' }, where: [...beside(MANY_ROWS - 1), { column: 'n', is: 'equals', value: MANY_ROWS - 1 }], limit: 1 } })
        if (rows.length === 0) asking.apart('missing', null, `${MANY_ROWS} rows`, 'fewer')
      })
      return {
        ...looks,
        async run(signal) {
          try {
            await make?.(signal)
          } catch (error) {
            // which statement it was stands in the journal of the command
            if (error instanceof NotMade) return { state: 'refused', because: error.code, facts: { statement: error.at } }
            throw error
          }
          return looks.run(signal)
        },
      }
    },
    type: (one: TypeOf, at: number): ProofStep =>
      step('type', async (asking) => {
        const { rows } = await asking.rows({ operation: { table: table('types'), columns: { at: 'id', value: `c${at + 1}` }, limit: 20, ...(among && { whole_table: true }) } })
        return typeRight(one, new Map(rows.map((row) => [String(row.at), row.value ?? null])), zone, asking)
      }, { about: one.type }),
    rows: (): ProofStep => rowsStep(step, page, many),
    find: (): ProofStep =>
      step('find', async (asking) => {
        const [where, columns] = among ? [{ column: 'n', is: 'equals', value: '${input.wanted}' }, { found: 't' }] : [{ column: 't', is: 'equals', value: '${input.wanted}' }, { found: 'n' }]
        const { rows } = await asking.rows({ operation: { table: table('rows'), columns, where: [...beside(LOOKED_FOR), where], limit: 10 }, input: { wanted: among ? LOOKED_FOR : textOfRow(LOOKED_FOR) } })
        foundOne(rows, among ? textOfRow(LOOKED_FOR) : LOOKED_FOR, asking)
      }),
    more: (): ProofStep => moreStep(step, { operation: { table: table('rows'), columns: { n: 'n' }, ...(among && { where: beside(0) }), order: [{ column: 'n', direction: 'up' }], limit: 10 } }),
    person: (): ProofStep =>
      step('person', async (asking) => {
        for (const person of PEOPLE.slice(0, 2)) {
          onlyOwn(await asking.rows({ operation: { table: table('people'), columns: { owner: 'owner', n: 'n' }, person: { column: 'owner' }, limit: 100 }, forPerson: person }), person, ROWS_OF_EACH, asking)
        }
      }),
  }
}

export const rowsStep = (step: StepOfDatabase, page: number, many: (from: number) => DatabaseRead): ProofStep =>
  step('rows', async (asking) => {
    const froms = Array.from({ length: Math.min(MOST_READS, Math.ceil(MANY_ROWS / page)) }, (_, at) => at * page)
    let wrong = 0
    let count = 0
    const next = froms.values()
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (const from of next) {
        asking.signal.throwIfAborted()
        const { rows } = await asking.rows(many(from))
        count += rows.length
        for (let at = 0; at < Math.max(rows.length, Math.min(page, MANY_ROWS - from)); at++) if (rows[at]?.n !== from + at || rows[at]?.t !== textOfRow(from + at)) wrong++
      }
    }))
    if (wrong > 0) asking.apart('count', null, '0 wrong rows', `${wrong} wrong rows`)
    return { facts: { rows: count, reads: froms.length } }
  })
export function foundOne(rows: ReadonlyArray<Record<string, Json>>, wanted: Json, asking: Asking): void {
  if (rows.length !== 1) asking.apart(rows.length === 0 ? 'not_found' : 'added', null, '1 row', `${rows.length} rows`)
  else sameValue(wanted, rows[0]!.found ?? null, null, asking)
}
export const moreStep = (step: StepOfDatabase, read: DatabaseRead): ProofStep =>
  step('more', async (asking) => {
    const { rows, more } = await asking.rows(read)
    if (rows.length !== 10) asking.apart('count', null, '10 rows', `${rows.length} rows`)
    if (!more) asking.apart('missing', null, 'that there are more', 'nothing about it')
  })
/** More than one answer may hold. */
export const tooLargeStep = (step: StepOfDatabase, page: number, read: DatabaseRead): ProofStep =>
  step('too_large', async (asking) => {
    if (page < PAGE) return { why: 'settings', ms: null }
    const outcome = await asking.outcome(read)
    if (outcome.kind === 'done') asking.apart('taken', null, 'too_large', 'an answer')
    else if (outcome.code !== 'too_large') asking.apart('refusal', null, 'too_large', outcome.code)
  })
/** After a question that was ended, the next one is answered as if nothing had been. */
export async function answersAgain(asking: Asking, read: DatabaseRead, wanted: Json): Promise<void> {
  sameValue(wanted, digitsOf((await asking.rows(read)).rows[0]?.one), 'the next question', asking)
}
