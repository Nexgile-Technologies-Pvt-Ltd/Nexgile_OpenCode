/**
 * ACR-5 (#2460): statements made by chance, over `sales.orders`, `sales.customers` and `sales.lines`. They are right in each of the six languages, and what they give does not
 * depend on the order of the rows, so the rows of two databases can be laid beside each other (rows-of-person.integration.ts).
 */
import type { SystemKind } from '../systems.ts'

/** The same numbers for the same seed (mulberry32). */
export function numbersFrom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

interface Source { as: string; columns: Readonly<Record<string, 'number' | 'text'>> }
const TABLES: Readonly<Record<string, Source['columns']>> = {
  orders: { id: 'number', customer_id: 'number', total: 'number', region: 'text', note: 'text' },
  customers: { id: 'number', name: 'text', city: 'text', region: 'text' },
  lines: { id: 'number', order_id: 'number', x: 'number' },
}
const WORDS = ['North', 'South', 'north', 'East', 'paid', "it''s", 'x -- y', 'Köln', '']

/** `divides`: also by `total`, which ends in an error where it is 0. */
export function randomStatement(system: SystemKind, seed: number, { divides = false } = {}): string {
  const next = numbersFrom(seed)
  const among = <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!
  const is = (chance: number): boolean => next() < chance
  let count = 0
  const ctes: Array<{ name: string; columns: Source['columns'] }> = []

  const number = (): string => among(['0', '1', '2', '5', '-1', '10', '99.5'])
  const text = (): string => `'${among(WORDS)}'`
  const columnsOf = (sources: readonly Source[], kind: 'number' | 'text'): string[] => sources.flatMap(({ as, columns }) => Object.entries(columns).filter(([, is_]) => is_ === kind).map(([name]) => `${as}.${name}`))
  const numberIn = (sources: readonly Source[], depth: number): string => {
    const all = columnsOf(sources, 'number')
    const totals = all.filter((name) => name.endsWith('.total'))
    if (divides && totals.length > 0 && is(0.15)) return `(100 / ${among(totals)})`
    if (all.length === 0 || is(0.15)) return number()
    return is(0.2) && depth > 0 ? `(${among(all)} ${among(['+', '-', '*'])} ${numberIn(sources, depth - 1)})` : is(0.1) ? `case when ${condition(sources, 0)} then ${among(all)} else 0 end` : among(all)
  }
  const textIn = (sources: readonly Source[]): string => {
    const all = columnsOf(sources, 'text')
    return all.length === 0 || is(0.1) ? text() : is(0.15) ? `upper(${among(all)})` : among(all)
  }
  const condition = (sources: readonly Source[], depth: number): string => {
    if (depth > 0 && is(0.45)) return `${is(0.2) ? 'not ' : ''}(${condition(sources, depth - 1)} ${among(['and', 'and', 'or'])} ${condition(sources, depth - 1)})`
    const way = next()
    const texts = columnsOf(sources, 'text')
    if (way < 0.3) return `${numberIn(sources, 0)} ${among(['=', '<', '>', '<=', '>=', '<>'])} ${number()}`
    if (way < 0.38) return `${number()} ${among(['<', '>', '='])} ${numberIn(sources, 0)}`
    if (way < 0.46) return `${numberIn(sources, 0)} between ${number()} and ${number()}`
    if (way < 0.62 && texts.length > 0) return `${among(texts)} ${among(['=', '<>', '>='])} ${text()}`
    if (way < 0.7 && texts.length > 0) return `${among(texts)} ${is(0.3) ? 'not ' : ''}in (${text()}, ${text()})`
    if (way < 0.76) return `${textIn(sources)} is ${is(0.5) ? 'not ' : ''}null`
    if (way < 0.82 && texts.length > 0) return `${among(texts)} like '%o%'`
    if (way < 0.9 && depth > 0) {
      const inside = source()
      return `${is(0.3) ? 'not ' : ''}exists (select 1 from ${inside.from} where ${among([...columnsOf([inside], 'number'), '1'])} = ${numberIn(sources, 0)})`
    }
    if (depth > 0) {
      const inside = source()
      return `${numberIn(sources, 0)} in (select ${among([...columnsOf([inside], 'number'), '1'])} from ${inside.from} where ${condition([inside], 0)})`
    }
    return '1 = 1'
  }
  const source = (): Source & { from: string } => {
    const as = `q${++count}`
    const way = next()
    if (way < 0.15 && ctes.length > 0) {
      const { name, columns } = among(ctes)
      return { as, columns, from: `${name} ${as}` }
    }
    if (way < 0.3 && count < 12) {
      const { sql, columns } = select(0)
      return { as, columns, from: `(${sql}) ${as}` }
    }
    const table = among(['orders', 'orders', 'customers', 'lines'])
    return { as, columns: TABLES[table]!, from: `${is(0.3) ? 'sales.' : ''}${is(0.1) ? table.toUpperCase() : table} ${is(0.5) ? 'as ' : ''}${as}` }
  }
  const select = (depth: number): { sql: string; columns: Source['columns'] } => {
    const sources = [source()]
    let from = sources[0]!.from
    while (sources.length < 3 && is(0.35)) {
      const other = source()
      const joined = [...sources, other]
      from += is(0.15) ? ` cross join ${other.from}` : ` ${among(['join', 'inner join', 'left join', 'right join', 'full join'])} ${other.from} on ${numberIn(sources, 0)} = ${numberIn([other], 0)}`
      sources.splice(0, sources.length, ...joined)
    }
    const where = is(0.75) ? ` where ${condition(sources, 2)}` : ''
    if (is(0.35)) {
      const by = is(0.6) ? textIn(sources) : null
      const isGrouped = by !== null && !by.startsWith("'")
      const having = is(0.25) ? ` having count(*) > ${among(['0', '1'])}` : ''
      return { sql: `select ${isGrouped ? by : "'all'"} as t1, ${among(['count(*)', `sum(${numberIn(sources, 1)})`, `max(${numberIn(sources, 0)})`, `count(distinct ${numberIn(sources, 0)})`])} as n1 from ${from}${where}${isGrouped ? ` group by ${by}` : ''}${having}`, columns: { t1: 'text', n1: 'number' } }
    }
    const scalar = depth > 0 && is(0.2) ? (() => { const inside = source(); return `(select count(*) from ${inside.from} where ${condition([inside], 0)})` })() : numberIn(sources, 1)
    return { sql: `select ${is(0.15) ? 'distinct ' : ''}${textIn(sources)} as t1, ${scalar} as n1 from ${from}${where}`, columns: { t1: 'text', n1: 'number' } }
  }

  const withs: string[] = []
  while (withs.length < 2 && is(0.25)) {
    const name = `part_${withs.length}`
    const { sql, columns } = select(1)
    withs.push(`${name} as (${sql})`)
    ctes.push({ name, columns })
  }
  let sql = select(2).sql
  while (is(0.2)) sql += ` ${among(system === 'bigquery' ? ['union all', 'union distinct'] : ['union', 'union all', 'except', 'intersect'])} ${select(1).sql}`
  return `${withs.length > 0 ? `with ${withs.join(', ')} ` : ''}${sql}`
}
