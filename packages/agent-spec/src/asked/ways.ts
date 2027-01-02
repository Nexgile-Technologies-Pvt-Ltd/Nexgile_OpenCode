/**
 * "Which product group sold best in each region?" The number of the company belongs to the lines of orders, and the map knows how each of them leads to its customer and to its product. Whoever asks
 * names the customer and the product, and often not the tables between them. Where one shortest way of links leads from the rows that are counted to a table, and each row has at most one behind it, the
 * tables on it are brought along as with LEFT JOIN: no row counts twice, and none is lost. It is tried only after the query was refused as it stands, so it changes no question that has an answer.
 */
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { type AskedExpr, type AskedJoin, type AskedQuery, type AskedTableName, MAX_JOINS } from './parse.ts'
import { MOST_STEPS, wordOf } from './scope.ts'
import { isMadeOfAll, within } from './walk.ts'
import type { Spot } from '../expr/tree.ts'

type Name = Extract<AskedExpr, { kind: 'name' }>
/** One step from a table to the one behind it: the fields on both sides, in their order. */
interface Step { link: string; from: string; to: string; fields: ReadonlyArray<readonly [string, string]> }

/** The query with the tables between those that it names, once for each table whose rows its numbers can count. None: there is nothing to bring along, or the map does not say which way is meant. */
export function withWays(query: AskedQuery, askable: Askable): AskedQuery[] {
  const names = namesIn(query)
  const named = <T extends { name: string }>(all: readonly T[]): T[] => all.filter((one) => names.some(({ table, name }) => table === null && wordOf(name) === wordOf(one.name)))
  // a number of several tables is called after one of them, and its rows can be those of another one
  const homes = [...named(askable.numbers).map(({ table }) => [table]), ...named(askable.overThings?.numbers ?? []).map(({ table, number }) => [table, ...(number?.parts ?? []).map(({ object }) => object)])]
  const [first, ...others] = homes
  const isOf = (id: string): boolean => others.every((one) => one.includes(id))
  const written = askable.tables.filter(({ name }) => query.from !== null && wordOf(name) === wordOf(query.from.name))
  const own = first === undefined ? [] : askable.tables.filter(({ id }) => first.includes(id) && isOf(id))
  // turnover by product: no order leads to one product, and only from the lines of the orders a check comes far enough to say so, and which number can be split by it
  const begin = [...new Set([...own, ...written, ...askable.tables.filter((one) => own.some((whole) => isPartOf(one, whole, askable)))])]
  return begin.flatMap((home) => withWaysFrom(home, query, askable, names, first !== undefined || query.groupBy.length > 0) ?? [])
}
/** `FROM turnover`: a number brings its own rows, so this is the same as no FROM at all. Only where nothing else is counted, and no table is called so. */
export function withoutNumberInFrom(query: AskedQuery, { tables, numbers, overThings }: Askable): AskedQuery {
  const { from, joins } = query
  const isIt = ({ name, title, also }: Pick<AskableTable, 'name' | 'title' | 'also'>): boolean => [name, title, ...also].some((word) => wordOf(word) === wordOf(from!.name))
  const isNumber = from !== null && joins.length === 0 && !tables.some(isIt) && [...numbers, ...(overThings?.numbers ?? [])].some(({ name }) => wordOf(name) === wordOf(from.name))
  return isNumber && !query.items.some(({ expr }) => isMadeOfAll(expr)) ? { ...query, from: null } : query
}
/** The lines of an order: their key has the one of the order in it, and something more. */
const isPartOf = (part: AskableTable, whole: AskableTable, { links }: Askable): boolean => links.flatMap((link) => [[link.from, link.to], [link.to, link.from]] as const).some(([mine, theirs]) => mine.table === part.id && theirs.table === whole.id && mine.fields.length < part.key.length && mine.fields.every((field) => part.key.includes(field)))
/** `isOfMany`: it gives sums or groups, so a table that would count a row several times is refused later. */
function withWaysFrom(home: AskableTable, asked: AskedQuery, askable: Askable, names: readonly Name[], isOfMany: boolean): AskedQuery | null {
  const isCalled = ({ one, table }: { one: AskedTableName; table: AskableTable | null }, name: string): boolean => wordOf(one.as ?? one.name) === wordOf(name) || (one.as === null && table !== null && wordsOf(table).some((word) => wordOf(word) === wordOf(name)))
  const query = withoutOwn(asked, (join, name) => isCalled({ one: join, table: askable.tables.find((one) => wordOf(one.name) === wordOf(join.name)) ?? null }, name))
  const { from, joins } = query
  const tableOf = (name: string): AskableTable | null => { const hits = askable.tables.filter((one) => wordOf(one.name) === wordOf(name)); return hits.length === 1 ? hits[0]! : null }
  const written = [...(from ? [from] : []), ...joins].map((one) => ({ one, table: tableOf(one.name) }))
  if (written.some(({ table }) => table === null)) return null
  const isThere = written.some(({ table }) => table === home)
  // `sum(pieces)` goes through the rows of the tables that stand there, and with another one in front these would be other rows
  if (!isThere && [...query.items.map(({ expr }) => expr), ...(query.having ? [query.having] : []), ...query.orderBy.map(({ expr }) => expr)].some(isMadeOfAll)) return null

  const ways = waysFrom(home.id, askable, (to, fields) => {
    const table = askable.tables.find(({ id }) => id === to)!
    const isIt = (called: string): boolean => (written.find(({ one }) => one.as !== null && wordOf(one.as) === wordOf(called))?.table ?? tableOf(called)) === table
    const chosen = chosenIn(query.where).filter((one) => one.table !== null && isIt(one.table)).map(({ name }) => wordOf(name))
    const open = table.key.filter((name) => !fields.includes(name))
    // without a language in WHERE a sum is refused with the words that help, and a list would show each row several times
    return open.length > 0 && (open.every((name) => chosen.includes(wordOf(name))) || (isOfMany && oneOfEach(table, fields) !== null))
  })
  const tables: Array<{ id: string; called: string; made: AskedTableName | AskedJoin }> = []
  const put = (made: AskedTableName | AskedJoin, id: string): void => { tables.push({ id, called: made.as ?? made.name, made }) }
  const nameOf = (id: string): string => tables.find((one) => one.id === id)!.called
  const known = (name: string): boolean => tables.some(({ called: own, id }) => [own, ...wordsOf(askable.tables.find((one) => one.id === id)!)].some((word) => wordOf(word) === wordOf(name)))
  let isMore = !isThere
  /** Brings a table along, with those on the way to it. `as`: how the query itself has written it. */
  const bring = (id: string, spot: Spot, as?: AskedTableName): boolean => {
    const way = ways.get(id)
    if (!way || (way.length === 0 && as !== undefined)) return false
    for (const { from: before, to, fields } of way) {
      if (tables.some((one) => one.id === to)) continue
      const own = to === id && as !== undefined
      const { name, as: short } = own ? as : { name: askable.tables.find((one) => one.id === to)!.name, as: null }
      isMore = true
      const at = { from: spot.from, to: spot.to }
      const side = (table: string, field: string): AskedExpr => ({ kind: 'name', table, name: field, ...at })
      const pairs = fields.map(([mine, theirs]): AskedExpr => ({ kind: 'compare', op: '=', left: side(short ?? name, theirs), right: side(nameOf(before), mine), ...at }))
      put({ name, as: short, isLeft: true, on: pairs.reduce((left, right): AskedExpr => ({ kind: 'logic', op: 'and', left, right, ...at })), ...(!own && { isBeside: true as const }), ...at }, to)
    }
    return true
  }

  /** What a join says by what it is joined. `ON TRUE` and `ON 1 = 1` say nothing. */
  const conditions = joins.filter(({ on }) => on !== null && within(on).some(({ kind }) => kind === 'name'))
  /** `JOIN region ON order.sales_office = region.sales_office` in a query without orders. */
  const absentIn = (all: readonly AskedJoin[], there: typeof written): Name | undefined => all.flatMap(({ on }) => within(on!)).find((one): one is Name => one.kind === 'name' && one.table !== null && !known(one.table) && !there.some((other) => isCalled(other, one.table!)))
  if (isThere) {
    for (const [at, { one, table }] of written.entries()) {
      const absent = at === 0 || !conditions.includes(one as AskedJoin) ? undefined : absentIn([one as AskedJoin], written)
      if (absent && !bring(tableOf(absent.table!)?.id ?? '', absent)) return null
      if ((at === 0 && from) || conditions.includes(one as AskedJoin)) put(one, table!.id); else if (!bring(table!.id, one, one)) return null
    }
  } else {
    put({ name: home.name, as: null, isBeside: true, from: query.items[0]!.from, to: query.items[0]!.to }, home.id)
    // `FROM order_line` behind a number that counts orders: no way leads from an order to one line, and where nothing names a column of it, it says nothing. Only of a part, as every order has lines:
    // turnover FROM claim can mean that of the customers with a claim
    const isNamed = (one: (typeof written)[number]): boolean => names.some(({ table, name }) => (table === null ? Object.keys(one.table!.fields).some((field) => wordOf(field) === wordOf(name)) : isCalled(one, table)))
    const isPart = ({ one, table }: (typeof written)[number]): boolean => one === from && joins.length === 0 && isPartOf(table!, home, askable)
    let left = written.filter((one) => ways.has(one.table!.id) || isNamed(one) || !isPart(one)).toSorted((a, b) => (ways.get(a.table!.id)?.length ?? Infinity) - (ways.get(b.table!.id)?.length ?? Infinity))
    while (left.length > 0) {
      // first what a join ties to a table that is there: FROM product_group JOIN product ON … is the same join the other way round
      const tied = left.flatMap((next) => conditions.flatMap((join) => (within(join.on!).every((one) => one.kind !== 'name' || (one.table !== null && (isCalled(next, one.table) || known(one.table)))) && within(join.on!).some((one) => one.kind === 'name' && one.table !== null && isCalled(next, one.table)) ? [{ next, join }] : [])))[0]
      const absent = tied ? undefined : absentIn(conditions, left)
      if (absent) {
        const table = tableOf(absent.table!)
        // what lies on the way there is brought once, and here the query itself brings it
        if (table === null || (ways.get(table.id) ?? []).some(({ to }) => left.some((one) => one.table!.id === to)) || !bring(table.id, absent)) return null
        continue
      }
      const next = tied?.next ?? left.find(({ table }) => ways.has(table!.id))
      if (!next || (tied?.join.isLeft && tied.join !== next.one)) return null
      if (tied) { conditions.splice(conditions.indexOf(tied.join), 1); put({ ...next.one, isLeft: tied.join.isLeft, on: tied.join.on }, next.table!.id) } else if (!bring(next.table!.id, next.one, next.one)) return null
      left = left.filter((one) => one !== next)
    }
    if (conditions.length > 0) return null
  }

  for (const name of names) {
    // a column without its table is none of those brought along: whoever writes `created_on` for orders that have no such day would get that of their customers
    if (name.table === null || known(name.table)) continue
    const table = tableOf(name.table)
    if (table === null || !bring(table.id, name)) return null
  }
  const [first, ...more] = tables.map(({ made }) => made)
  if (!isMore || more.length > MAX_JOINS) return null
  return { ...query, from: first!, joins: more as AskedJoin[] }
}

/** `JOIN product_group ON product_group.language = 'E'` says which rows of that table are meant, and not by what it is joined: the same as in WHERE. */
function withoutOwn(query: AskedQuery, isCalled: (join: AskedJoin, name: string) => boolean): AskedQuery {
  const own = query.joins.filter((join) => !join.isLeft && join.on !== null && within(join.on).some(({ kind }) => kind === 'name') && within(join.on).every((one) => one.kind !== 'name' || (one.table !== null && isCalled(join, one.table))))
  const where = own.reduce((left: AskedExpr | null, { on }): AskedExpr => (left === null ? on! : { kind: 'logic', op: 'and', left, right: on!, from: left.from, to: left.to }), query.where)
  return own.length === 0 ? query : { ...query, where, joins: query.joins.map((join) => (own.includes(join) ? { ...join, on: null } : join)) }
}
const wordsOf = ({ name, title, also }: AskableTable): string[] => [name, title, ...also]
/** Where each row of a table leads to one row, with the shortest way there. A place to which two lead that are equally short is none of them. */
function waysFrom(home: string, { links, tables }: Askable, isOne: (to: string, fields: readonly string[]) => boolean): ReadonlyMap<string, readonly Step[]> {
  const steps = links.flatMap(({ id: link, from, to, many, when }): Step[] => (when !== null ? [] : [
    ...((many === 'to' || many === 'both') && !isOne(to.table, to.fields) ? [] : [{ link, from: from.table, to: to.table, fields: from.fields.map((field, at) => [field, to.fields[at]!] as const) }]),
    ...((many === 'from' || many === 'both') && !isOne(from.table, from.fields) ? [] : [{ link, from: to.table, to: from.table, fields: to.fields.map((field, at) => [field, from.fields[at]!] as const) }]),
  ]))
  const ways = new Map<string, readonly Step[]>([[home, []]])
  const unclear = new Set<string>()
  for (let round = [home], length = 0; round.length > 0 && length < MOST_STEPS; length++) {
    const next = new Map<string, Array<readonly Step[]>>()
    for (const step of steps) if (round.includes(step.from) && !ways.has(step.to) && !unclear.has(step.to)) next.set(step.to, [...(next.get(step.to) ?? []), [...ways.get(step.from)!, step]])
    for (const [to, all] of next) {
      // over the articles of the ERP or over the thing that they are: the same links, so the same rows
      const isSame = all.every((way) => way.map(({ link }) => link).join() === all[0]!.map(({ link }) => link).join())
      const things = (way: readonly Step[]): number => way.filter((step) => tables.some(({ id, thing }) => id === step.to && thing)).length
      if (isSame) ways.set(to, all.toSorted((a, b) => things(b) - things(a))[0]!); else unclear.add(to)
    }
    round = [...next.keys()].filter((to) => ways.has(to))
  }
  return ways
}
/** Whether each row of a table leads to one row of another at most, as a bill does to its customer over the account. */
export const leadsToOne = (home: string, to: string, askable: Askable): boolean => home !== to && waysFrom(home, askable, () => false).has(to)

/** Of a table that is joined by `fields`: the column by which it has several rows for the same one, such as the language of a name, and the first of its values. */
export function oneOfEach(table: AskableTable, fields: readonly string[]): { name: string; first: string } | null {
  const [name, ...more] = table.key.filter((one) => !fields.includes(one))
  const field = name === undefined ? undefined : table.fields[name]
  if (name === undefined || more.length > 0 || table.key.length < 2 || !field || !('enum' in field) || !field.enum) return null
  return { name, first: field.type === 'string' ? `'${String(field.enum[0])}'` : String(field.enum[0]) }
}
/** The columns that WHERE holds to one value: `product_group.language = 'E'`. */
const chosenIn = (where: AskedExpr | null): Name[] => {
  if (where?.kind === 'logic' && where.op === 'and') return [...chosenIn(where.left), ...chosenIn(where.right)]
  if (where?.kind !== 'compare' || where.op !== '=') return []
  const isValue = ({ kind }: AskedExpr): boolean => kind === 'text' || kind === 'number'
  return where.left.kind === 'name' && isValue(where.right) ? [where.left] : where.right.kind === 'name' && isValue(where.left) ? [where.right] : []
}
/** The names that a query has outside of its joins. What stands in EXISTS has tables of its own. */
const namesIn = ({ items, where, groupBy, having, kept, orderBy }: AskedQuery): Name[] => (
  [...items.map(({ expr }) => expr), where, ...groupBy, having, kept ?? null, ...orderBy.map(({ expr }) => expr)].flatMap((expr) => (expr ? within(expr) : [])).filter((one) => one.kind === 'name')
)

/**
 * "The best product group in each region", with the region that the CRM has for each customer: the ERP gives a line for each customer and group then, and that can be more than one question may read. Its
 * orders have a sales office, which the map links with the same regions. Null: nothing else leads there. `without`: the table that is not needed then.
 */
export function nearerGroup({ isGrouped, keys, tables: used }: CheckedQuestion, { tables, links }: Askable): { column: string; without: string; by: string; on: string } | null {
  const named = (id: string): AskableTable => tables.find((one) => one.id === id)!
  const sides = links.flatMap(({ from, to, when }) => (when !== null ? [] : [[from, to], [to, from]] as const))
  for (const key of isGrouped ? keys : []) {
    if (key.kind !== 'field') continue
    const [as, field] = [key.field.slice(0, key.field.indexOf('.')), key.field.slice(key.field.indexOf('.') + 1)]
    const far = used.find((one) => one.as === as)?.id
    const ends = sides.flatMap(([own, other]) => (own.table === far && own.fields.length === 1 && own.fields[0] === field ? [other] : []))
    const near = sides.flatMap(([own, other]) => (own.table !== far && used.some(({ id }) => id === own.table) && ends.some((end) => end.table === other.table && end.fields.join() === other.fields.join()) ? [{ own, other }] : []))
    // a region is what people ask for, and the sales office one of its tables
    const found = near.toSorted((a, b) => Number(!named(a.other.table).thing) - Number(!named(b.other.table).thing))[0]
    if (far !== undefined && found) return { column: `${named(far).name}.${field}`, without: named(far).name, by: named(found.other.table).name, on: found.own.fields.map((one, at) => `${named(found.own.table).name}.${one} = ${named(found.other.table).name}.${found.other.fields[at]}`).join(' AND ') }
  }
  return null
}
