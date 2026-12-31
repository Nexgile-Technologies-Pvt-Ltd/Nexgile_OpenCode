/**
 * The check of a connection to a database (RDY-4, docs/agents/check-a-connection.md). Every read goes the way of an agent's read, and is held against what
 * the makers of the database say about their types, not against what our own program makes of them.
 *
 * Without a place of its own the values stand in the questions themselves, so nothing is made and no table of the company is read. With one, named or
 * made for this check, they stand in three tables there.
 */
import type { JsonObject } from '../../../contracts/index.ts'
import { askableFor, askedOperation, type Asks } from '../../../gateway/asked.ts'
import { notTried } from '../../../proof/noted.ts'
import { type ProofPlan, type ProofStep, waited } from '../../../proof/proof.ts'
import { sameValue } from '../../../proof/values.ts'
import { digitsOf, firstSteps, onlyOwn, PAGE, refusedBy, stepWith } from './asking.ts'
import { utcOf } from './clocks.ts'
import type { DatabaseDoor, DatabaseRead } from './door.ts'
import { peopleAsObject } from './people.ts'
import { answersAgain, foundOne, MANY_ROWS, moreStep, PEOPLE, ROWS_OF_EACH, rowsStep, TABLES, tableSteps, textOfRow, tooLargeStep, typeRight } from './tables.ts'
import { type SqlName, TYPES, ZONES } from './types.ts'
import { numbersWith, WAYS } from './ways.ts'

export interface DatabaseProof {
  door: DatabaseDoor
  /** Where the tables of the check are. `isMade`: this check makes them. */
  place: { name: string; isMade: boolean } | null
  /** Makes the tables, when this check may. It has written down before what it is about to make. */
  make?(signal: AbortSignal): Promise<void>
  takeAway?(name: string, signal: AbortSignal): Promise<void>
  close?(): void | Promise<void>
  /** Of the connection: it gives no more rows for one read. */
  mostRows?: number
}

/** For the questions that are too much for any database. */
const SHORT_MS = 2_000
const ENDS_WITHIN_MS = 3_000
/** After somebody has stopped a question, the database still has so long to end it. */
const OVER_WITHIN_MS = 10_000
const OBJECT = 'people'

export function sqlPlan({ door, place, make, takeAway, close, mostRows = PAGE }: DatabaseProof): ProofPlan {
  const name = door.system as SqlName
  const way = WAYS[name]
  const { q, dual } = way
  const page = Math.min(PAGE, mostRows)
  let version: string | null = null

  const step = stepWith(door)
  const inPlace = (one: ProofStep): ProofStep => (place ? { ...one, needs: [...(one.needs ?? []), 'schema'] } : { ...one, run: () => Promise.resolve({ why: 'no_place', ms: null }) })
  const query = (text: string, limit = page): DatabaseRead => ({ operation: { query: text, limit } })
  const columns = (all: ReadonlyArray<readonly [expression: string, as: string]>): string => all.map(([expression, as]) => `${expression} as ${q(as)}`).join(', ')
  const table = (which: keyof typeof TABLES): string => `${place!.name}.${TABLES[which]}`
  const own = place && tableSteps({ step, zone: door.zone, page, table, ...(make && { make }) })
  const types = TYPES[name]()
  const typeSteps = types.map((one, at): ProofStep => {
    const { type, values } = one
    if (own) return inPlace(own.type(one, at))
    const asks = step('type', async (asking) => {
      const { rows: [row] } = await asking.rows(query(`select ${columns(values.map((value) => [value.written, value.at]))}${dual}`, 1))
      return typeRight(one, new Map(values.map(({ at: which }) => [which, row?.[which] ?? null])), door.zone, asking)
    }, { about: type })
    return one.isOnlyInTables ? inPlace(asks) : asks
  })

  /** One question with every time in it. */
  const times = (which: 'moments' | 'clocks', about: string): ProofStep =>
    step(which === 'moments' ? 'zone' : 'clock', async (asking) => {
      const all = ZONES[name][which]
      if (all.length === 0) return { why: 'not_there', ms: null }
      const { rows: [row] } = await asking.rows(query(`select ${columns(all.map(([written], at) => [written, `t${at}`]))}${dual}`, 1))
      all.forEach(([, wanted], at) => sameValue(which === 'moments' ? wanted : utcOf(wanted, door.zone), row?.[`t${at}`] ?? null, wanted, asking))
      return { facts: { times: all.length } }
    }, { about })

  const numbers = numbersWith(way)
  const many = (from: number): DatabaseRead =>
    ({ ...query(`${numbers} select ${columns([['n', 'n'], [way.textOf('n'), 't']])} from numbers where n >= :from and n < :until order by n`), input: { from, until: from + page } })
  const oneRow = `select ${columns([['1', 'one']])}${dual}`
  /** More pairs than any database looks through in a few seconds. The mark says which question it is. */
  const endless = (mark: string): DatabaseRead => query(`${numbers} select ${columns([['count(*)', mark]])} from numbers a cross join numbers b cross join digits c where a.n * b.n + c.n < 0`, 1)

  const steps: ProofStep[] = [
    ...firstSteps(door, (said) => { version = said }),
    own ? own.schema() : notTried('schema', 'no_place'),
    ...typeSteps,
    times('moments', 'with its zone'),
    times('clocks', door.zone),
    own ? inPlace(own.rows()) : rowsStep(step, page, many),
    step('count', async (asking) => {
      const from = place ? `from ${q(place.name)}.${q(TABLES.rows)}` : 'from numbers'
      const n = place ? q('n') : 'n'
      const { rows: [row] } = await asking.rows(query(`${place ? '' : `${numbers} `}select ${columns([['count(*)', 'rows_there'], [`min(${n})`, 'first_one'], [`max(${n})`, 'last_one']])} ${from}`, 1))
      sameValue(MANY_ROWS, digitsOf(row?.rows_there), 'count', asking)
      sameValue(0, digitsOf(row?.first_one), 'smallest', asking)
      sameValue(MANY_ROWS - 1, digitsOf(row?.last_one), 'largest', asking)
    }),
    own ? inPlace(own.find()) : step('find', async (asking) => {
      const { rows } = await asking.rows({ ...query(`${numbers} select ${columns([['n', 'found']])} from numbers where ${way.textOf('n')} = :wanted`, 10), input: { wanted: textOfRow(77_777) } })
      foundOne(rows, 77_777, asking)
    }),
    own ? inPlace(own.more()) : moreStep(step, query(`${numbers} select ${columns([['n', 'n']])} from numbers`, 10)),
    tooLargeStep(step, page, query(`${numbers} select ${columns([[way.repeated('z', 4_000), 'a'], [way.repeated('y', 4_000), 'b'], ['n', 'n']])} from numbers where n < ${PAGE}`)),
    step('too_slow', async (asking) => {
      const begun = performance.now()
      const outcome = await asking.outcome({ ...endless(`nexgile_slow_${chance()}`), timeoutMs: SHORT_MS })
      const took = performance.now() - begun
      if (outcome.kind === 'done') asking.apart('taken', null, 'timeout', 'an answer')
      else if (outcome.code !== 'timeout') asking.apart('refusal', null, 'timeout', outcome.code)
      else if (took > SHORT_MS + ENDS_WITHIN_MS + (door.wakesFor ?? 0)) asking.apart('slow', null, `${SHORT_MS + ENDS_WITHIN_MS} ms`, `${Math.round(took)} ms`)
      await answersAgain(asking, query(oneRow, 1), 1)
    }),
    step('stop', async (asking) => {
      const mark = `nexgile_stop_${chance()}`
      const over = new AbortController()
      const both = AbortSignal.any([asking.signal, over.signal])
      const running = asking.outcome(endless(mark), both)
      await waited(700, asking.signal)
      const begun = performance.now()
      over.abort()
      const outcome = await running
      if (outcome.kind === 'done') asking.apart('taken', null, 'canceled', 'an answer')
      await answersAgain(asking, query(oneRow, 1), 1)
      if (!way.running) return { facts: { ended_after_ms: Math.round(performance.now() - begun) } }
      for (;;) {
        const { rows: [row] } = await asking.rows(query(`${way.running(mark)}`, 1))
        const after = Math.round(performance.now() - begun)
        if (row?.running === 0) return { facts: { ended_after_ms: after } }
        if (after > OVER_WITHIN_MS) { asking.apart('not_ended', null, `over after ${OVER_WITHIN_MS / 1_000} s`, 'it still runs'); return }
        await waited(250, asking.signal)
      }
    }),
    own ? inPlace(own.person()) : step('person', async (asking) => {
      const people = PEOPLE.map((owner, at) => `select ${columns([[`'${owner}'`, 'owner'], [String(at), 'n']])}${dual}`).join(' union all ')
      for (const person of PEOPLE.slice(0, 2)) {
        const read: DatabaseRead = { operation: { query: `select ${columns([[`p.${q('owner')}`, 'owner'], [`p.${q('n')}`, 'n']])} from (${people}) p where p.${q('owner')} = :for_person`, person: 'in_query', limit: 100 }, forPerson: person }
        onlyOwn(await asking.rows(read), person, 1, asking)
      }
    }),
    inPlace(step('row_rights', async (asking) => {
      if (!way.rowRules) return { why: 'not_there', ms: null }
      for (const person of PEOPLE.slice(0, 2)) onlyOwn(await asking.rows({ operation: { table: table('own'), columns: { owner: 'owner', n: 'n' }, person: 'row_rules', limit: 100 }, forPerson: person }), person, ROWS_OF_EACH, asking)
    })),
    inPlace(step('question', async (asking) => {
      const asks: Asks = { map: { objects: { [OBJECT]: peopleAsObject(OBJECT, table('people')) }, links: {}, numbers: {}, examples: {} }, ids: [OBJECT], limit: 100, given: null, others: {}, entries: [] }
      const roles = ['member']
      for (const email of PEOPLE.slice(0, 2)) {
        const text = `select owner, count(*), sum(n) from ${OBJECT} group by owner order by 1`
        const made = askedOperation(asks, askableFor(asks, new Set(), roles, '2027-01-01'), { true: text, shown: text }, { id: email, email, roles }, () => '2027-01-01')
        if (!made.ok) throw new TypeError(made.message)
        const outcome = await asking.outcome({ operation: made.operation as unknown as JsonObject })
        if (outcome.kind !== 'done') throw refusedBy(outcome)
        const { rows } = outcome.output as { rows: Array<Array<string | null>> }
        const own = PEOPLE.indexOf(email as (typeof PEOPLE)[number])
        const sum = Array.from({ length: ROWS_OF_EACH }, (_, at) => own + at * PEOPLE.length).reduce((all, one) => all + one, 0)
        if (rows.length !== 1) asking.apart(rows.length === 0 ? 'missing' : 'added', null, '1 line', `${rows.length} lines`)
        else [email, String(ROWS_OF_EACH), String(sum)].forEach((wanted, at) => sameValue(wanted, rows[0]![at] === null ? null : String(rows[0]![at]), ['whose', 'count', 'sum'][at]!, asking))
      }
    })),
  ]
  return { kind: 'database', system: door.system, title: door.title, steps, version: () => version, isWhole: place?.isMade ?? false, ...(takeAway && { takeAway }), ...(close && { close }) }
}

const chance = (): string => String(Math.floor(Math.random() * 1e9)).padStart(9, '0')
