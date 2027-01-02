/** What a question to documents becomes (KNW-6). That it gives the right lines is tested on a real MongoDB, in `ontology-checks/__tests__/asked-documents.ts` of the Runtime. */
import { describe, expect, test } from 'bun:test'
import type { Columns } from '@nexgile/agent-spec/meanings'
import { askableOf, checkQuestion, rowsFor } from '@nexgile/agent-spec/asked'
import type { TableDescription } from '../../from-sql/index.ts'
import { type Among, beginningsOf, Beside, namedWay, NotAllowed, NotWritten, onlyAsks, pipelineText, writePipeline, type Part, type QuestionTable, type Stage, type WrittenPipeline } from '../index.ts'

const TODAY = '2027-06-01'
const field = (type: string, column: string, more: object = {}) => ({ type, column, nullable: true, agents_may: ['show', 'group', 'join'], ...more })
const amount = (column: string) => field('string', column, { format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] })
/** Orders with their lines inside, and customers in a collection of their own. */
const OBJECTS = {
  order: {
    title: 'Order', table: 'orders', key: ['no'],
    fields: { no: field('string', 'no'), day: field('string', 'days.ordered', { format: 'date' }), at: field('string', 'at', { format: 'date-time' }), country: field('string', 'ship to.country'), customer: field('string', 'customer.no'), total: amount('total') },
    questions: { connection: 'orders-db', time_zone: 'Europe/Berlin', rows: [{ who: 'all', all: true }, { who: 'sales-at', where: "country == 'AT'" }, { who: 'sales-person', where: 'customer == ${person.email}' }] },
  },
  'order-line': {
    title: 'Order line', table: 'orders.lines[]', key: ['no', 'sku'],
    fields: { no: field('string', 'no'), sku: field('string', 'lines[].sku'), pieces: field('integer', 'lines[].qty', { agents_may: ['show', 'add_up'] }) },
    questions: { connection: 'orders-db', rows: [{ who: 'all', all: true }, { who: 'sales-at', all: true }] },
  },
  customer: {
    title: 'Customer', table: 'customers', key: ['no'],
    fields: { no: field('string', '_id'), segment: field('string', 'segment') },
    questions: { connection: 'orders-db', rows: [{ who: 'all', all: true }, { who: 'sales-at', all: true }] },
  },
}
const LINKS = {
  'line-order': { title: 'Line of an order', from: { object: 'order-line', fields: ['no'] }, to: { object: 'order', fields: ['no'] }, many: 'from' },
  'order-customer': { title: 'Customer of an order', from: { object: 'order', fields: ['customer'] }, to: { object: 'customer', fields: ['no'] }, many: 'from' },
}
const MAP = { objects: OBJECTS, links: LINKS, numbers: {}, examples: {} } as never
const ASKABLE = askableOf(MAP, Object.keys(OBJECTS), () => true)

const described = (id: keyof typeof OBJECTS, more: Partial<TableDescription> = {}): TableDescription => {
  const { table, fields } = OBJECTS[id]
  const [of = '', path] = [table.split('.')[0], id === 'order-line' ? 'lines[]' : undefined]
  return {
    schema: 'shop', name: table, kind: 'table', columns: Object.values(fields).map(({ column }) => ({ name: column, kind: 'text', type: 'string', nullable: true })), primaryKey: path ? null : ['_id'], uniqueKeys: path || of !== 'orders' ? [] : [['no']], foreignKeys: [],
    rows: { count: 5_000, how: 'statistics' }, readable: true, indexes: [['_id'], ['no']], ...(path && { list: { of, path, keys: [['_id'], ['no']], documents: 5_000 } }), ...more,
  }
}
const write = (text: string, { roles = ['all'], tables = {}, among = null, isPart = among !== null, isPlain = false }: { isPlain?: boolean; roles?: string[]; tables?: Partial<Record<keyof typeof OBJECTS, Partial<TableDescription>>>; among?: Omit<Among, 'engine'> | null; isPart?: boolean } = {}): WrittenPipeline => {
  const found = checkQuestion(text, ASKABLE, { today: TODAY, limit: 1000 })
  if (!found.ok) throw new Error(found.problems[0]!.message)
  return writePipeline({ ...found.question, ...(isPart && { isPart, order: [] }) }, new Map(found.question.tables.map(({ as, id }): [string, QuestionTable] => {
    const own = id as keyof typeof OBJECTS
    return [as, { alias: as, fields: OBJECTS[own].fields as unknown as Columns, table: described(own, tables[own]), clocks: { from: 'UTC', to: ASKABLE.tables.find((one) => one.id === id)!.zone ?? 'UTC' }, seen: rowsFor((MAP as { objects: Record<string, never> }).objects[id]!, roles)!.where }]
  })), { today: TODAY, person: { id: 'u-7', email: 'mia@acme.test' }, most: 1000, ...(among && { among: { ...among, engine: 'postgresql' } }) }, { isPlain })
}
const words = ({ collection, stages }: WrittenPipeline): string => pipelineText(collection, stages)

describe('the stock of each day', () => {
  // a collection would have to be read twice for its last day, so the model hears how to ask (#2481)
  const stock = askableOf({
    objects: {
      stock: {
        title: 'Stock', table: 'stock', key: ['product', 'day'],
        fields: { product: field('string', 'product'), day: field('string', 'day', { format: 'date' }), pieces: field('integer', 'pieces', { agents_may: ['show', 'add_up'] }) },
        questions: { connection: 'orders-db', rows: [{ who: 'all', all: true }] },
      },
    }, links: {}, numbers: {}, examples: {},
  } as never, ['stock'], () => true)
  const asked = (text: string) => () => {
    const found = checkQuestion(text, stock, { today: TODAY, limit: 10 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    const { as, id } = found.question.tables[0]!
    const { fields } = stock.tables.find((one) => one.id === id) as unknown as { fields: Columns }
    const table: TableDescription = { schema: 'shop', name: 'stock', kind: 'table', columns: ['product', 'day', 'pieces'].map((name) => ({ name, kind: 'text', type: 'string', nullable: true })), primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: 500, how: 'statistics' }, readable: true, indexes: [['_id']] }
    const columns = Object.fromEntries(Object.entries(fields).map(([name, of]) => [name, { ...of, column: name }])) as unknown as Columns
    return words(writePipeline(found.question, new Map([[as, { alias: as, fields: columns, table, clocks: { from: 'UTC', to: 'UTC' }, seen: null }]]), { today: TODAY, most: 10 }))
  }
  test('of a year and a month too', () => {
    const ledger = askableOf({
      objects: { ledger: { title: 'Ledger', table: 'ledger', key: ['account', 'year', 'month'], fields: { account: field('string', 'account'), year: field('integer', 'year'), month: field('integer', 'month'), balance: field('integer', 'balance', { agents_may: ['show', 'add_up'] }) }, questions: { connection: 'orders-db', rows: [{ who: 'all', all: true }] } } },
      links: {}, numbers: {}, examples: {},
    } as never, ['ledger'], () => true)
    const found = checkQuestion('select sum(balance) from ledger', ledger, { today: TODAY, limit: 10 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    const table: TableDescription = { schema: 'shop', name: 'ledger', kind: 'table', columns: [], primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: 500, how: 'statistics' }, readable: true, indexes: [['_id']] }
    expect(() => writePipeline(found.question, new Map([['t0', { alias: 't0', fields: ledger.tables[0]!.fields, table, clocks: { from: 'UTC', to: 'UTC' }, seen: null }]]), { today: TODAY, most: 10 })).toThrow('Name one, as in year = … AND month = …, or make a line for each with GROUP BY year, month.')
  })
  test('is asked for one day, or for each of them, and the refusal says so', () => {
    for (const text of ['select sum(pieces) from stock', "select product, sum(pieces) from stock where during(day, '2027-04') group by product"]) {
      expect(asked(text)).toThrow(NotWritten)
      expect(asked(text)).toThrow("Name one day, as in day = '2026-12-31', or make a line for each day with GROUP BY day.")
    }
    expect(asked("select sum(pieces) from stock where day = '2027-05-31'")()).toContain('$sum')
    expect(asked('select day, sum(pieces) from stock group by day')()).toContain('$sum')
    expect(asked('select average(pieces) from stock')()).toContain('$sum')
  })
})

describe('rows of another collection that only choose', () => {
  test('are asked in a question of their own, so nobody writes them here', () => {
    const found = checkQuestion('select o.no from order o where exists (select 1 from customer c where c.no = o.customer)', { ...ASKABLE, isAcross: true }, { today: TODAY, limit: 10 })
    if (!found.ok) throw new Error(found.problems[0]!.message)
    expect(() => writePipeline(found.question, new Map(), { today: TODAY })).toThrow('cannot choose its rows by those of another collection')
  })
})

describe('the pipeline of a question', () => {
  const PIECES = "select l.sku, sum(l.pieces) as pieces from order_line l join order o on l.no = o.no where o.country = 'AT' and during(o.day, 'last month') group by l.sku order by 2 desc limit 3"

  test('begins with a filter that an index can answer, takes the list apart, and reads one more line than the limit', () => {
    const written = write(PIECES)
    expect(written.collection).toBe('orders')
    expect(written.brief).toBe('$match  $unwind lines  $group sku  $sort  $limit 3')
    expect(Object.keys(written.stages[0]!)).toEqual(['$match'])
    expect(written.stages.at(-2)).toEqual({ $limit: 4 })
    // the lines lie in the orders themselves, so nobody looks into a collection again
    expect(written.others).toEqual([])
    expect(written.way).toEqual([
      { is: 'rows', table: 'order-line' }, { is: 'beside', table: 'order' }, { is: 'only', field: ['order', 'country'], how: 'is', text: 0 },
      { is: 'times', field: ['order', 'day'], spans: [['2027-05-01', '2027-05-31']] },
      { is: 'lines', by: [{ field: ['order-line', 'sku'] }] }, { is: 'order', column: 1, isDescending: true }, { is: 'first', count: 3 },
    ])
  })

  test('says each step by the titles of the map, with texts beside it, and counts the conditions that need more words', () => {
    const { way, values } = write("select country, count(*) from order o where o.country in ('AT', 'DE') and during(o.day, 'last month', '2026-12-24') and o.total >= 100 and o.country is not null and (o.total > 5 or o.country = 'CH') group by 1")
    expect(namedWay(way, OBJECTS as never, values)).toEqual([
      { is: 'rows', table: OBJECTS.order.title },
      { is: 'one_of', of: { field: 'country' }, values: [{ text: 'AT', isText: true }, { text: 'DE', isText: true }] },
      { is: 'times', of: { field: 'day' }, spans: [{ from: '2027-05-01', to: '2027-05-31' }, { from: '2026-12-24', to: '2026-12-24' }] },
      { is: 'only', of: { field: 'total' }, how: 'at_least', value: { text: '100', isText: false } },
      { is: 'only', of: { field: 'country' }, how: 'there' },
      { is: 'conditions', count: 1 },
      { is: 'lines', by: [{ of: { field: 'country' } }] },
      { is: 'order', column: 0, isDescending: false },
    ])
    // what the area hides came back as a sign among the values
    expect(JSON.stringify(namedWay(way, OBJECTS as never, values.map(() => '[hidden]')))).not.toMatch(/"(?:AT|DE|CH)"/)
    const both = write('select count(*) from order_line l left join order o on l.no = o.no where o.total < 5')
    expect(namedWay(both.way, OBJECTS as never, both.values)).toMatchObject([{ is: 'rows' }, { is: 'perhaps_beside', table: OBJECTS.order.title }, { is: 'only', of: { field: 'total', table: OBJECTS.order.title } }, { is: 'lines', by: [] }])
  })

  test('a text of the question stands beside it and is never a field, a step or an operator', () => {
    for (const text of ['$where', '$$ROOT', '{"$gt": ""}', '$total', "x'; db.dropDatabase()", '__proto__']) {
      const written = write(`select count(*) from order where country = '${text.replaceAll("'", "''")}'`)
      expect(written.values).toContain(text)
      const texts: Beside[] = []
      const look = (part: Part): void => {
        if (part instanceof Beside) return void texts.push(part)
        if (typeof part === 'string') expect(part).not.toContain(text)
        else if (typeof part === 'object' && part !== null) for (const [name, inside] of Object.entries(part)) { expect(name).not.toBe(text); look(inside) }
      }
      look(written.stages as Part)
      expect(texts.some((one) => one.text === text)).toBe(true)
      expect([words(written), written.brief, JSON.stringify(written.way)].join()).not.toContain(text)
    }
  })

  test('the rows of the person stand in it before anything is counted', () => {
    const [all, own] = [write('select count(*) from order'), write('select count(*) from order', { roles: ['sales-at'] })]
    expect([all.values, own.values]).toEqual([[], ['AT']])
    expect(own.stages.findIndex((stage) => '$match' in stage)).toBeLessThan(own.stages.findIndex((stage) => '$group' in stage))
    // through a link too: whoever sees no order sees no line of it
    expect(write('select sum(l.pieces) from order_line l join order o on l.no = o.no', { roles: ['sales-at'] }).values).toEqual(['AT'])
  })

  test('an address and a text in which capitals do not count are looked for in front too, by the beginnings that an index has', () => {
    const own = write('select count(*) from order', { roles: ['sales-person'] })
    const beside = (kind: string, text = 'mia@acme.test') => expect.objectContaining({ kind, text, at: 0 })
    const numbers = { $type: ['int', 'long', 'double', 'decimal', 'objectId', 'date', 'bool'] }
    const path = Object.keys((own.stages[0] as { $match: { $or: [object] } }).$match.$or[0])[0]!
    expect(own.stages[0]).toEqual({ $match: { $or: [{ [path]: { $in: beside('begins'), $regex: beside('pattern', '^mia\\@acme\\.test\\z'), $options: 'i' } }, { [path]: numbers }] } })
    expect(own.values).toEqual(['mia@acme.test'])
    // who reads how it was asked sees the address once, beside it
    expect(pipelineText(own.collection, own.stages)).toContain('{ $in: begins(:1), $regex: pattern(:1), $options: "i" }')
    expect(JSON.stringify(write("select count(*) from order where lower(country) = 'at'").stages[0])).toContain('"begins"')
    expect(JSON.stringify(write("select count(*) from order where country like 'At%'").stages[0])).toContain('"begins"')
    // a part in the middle stands nowhere in an index, and of "or" with such a part nothing can be said in front
    for (const where of ["country like '%a%'", "country like '%a%' or lower(country) = 'at'"]) expect([where, JSON.stringify(write(`select count(*) from order where ${where}`).stages)]).toEqual([where, expect.not.stringContaining('"begins"')])
  })

  test('each way to write a text begins as one of its beginnings does, and they are never too many', () => {
    const begins = (text: string, one: string) => beginningsOf(text).some((pattern) => new RegExp(pattern.replaceAll(/\\([^a-zA-Z0-9])/g, (_, sign: string) => (/[\\^$.*+?()[\]{}|/]/.test(sign) ? `\\${sign}` : sign))).test(one))
    for (const text of ['mia@acme.test', 'Anna-Lena.Kirsch@acme.test', 'kkssks', '4711', 'a', 'K', "o'neil*(x)", 'zoë@acme.test', 'straße', 'übel', '-', '你好']) {
      expect(beginningsOf(text).length).toBeLessThanOrEqual(64)
      for (const one of [text, text.toUpperCase(), text.toLowerCase(), [...text].map((sign, at) => (at % 2 ? sign.toUpperCase() : sign.toLowerCase())).join(''), text.replace(/k/gi, '\u212a').replace(/s/gi, '\u017f')]) expect([text, one, begins(text, one)]).toEqual([text, one, true])
      // and something that begins in another way does not, when a letter of a keyboard stands first
      if (/^[a-z]/i.test(text)) expect([text, begins(text, `x${text}`)]).toEqual([text, false])
    }
    expect(beginningsOf('mia@acme.test')).toHaveLength(64)
    expect(beginningsOf('übel')).toEqual(['^'])
  })

  test('looks into one other collection over the index of its key, and is not asked without one', () => {
    const query = 'select c.segment, count(*) from order o join customer c on o.customer = c.no group by c.segment'
    const written = write(query)
    expect(written.others).toEqual(['customers'])
    expect(written.stages.find((stage) => '$lookup' in stage)).toEqual({ $lookup: { from: 'customers', localField: 'key', foreignField: '_id', as: expect.any(String) } })
    const without = (count: number | null) => () => write(query, { tables: { customer: { indexes: [['segment']], rows: { count, how: count === null ? 'unknown' : 'statistics' } } } })
    expect(without(5_000)).toThrow(NotWritten)
    expect(without(null)).toThrow('no index of that collection begins with "_id"')
    // a few of them are read faster than an index is made
    expect(without(1_000)().others).toEqual(['customers'])
  })

  test('says which numbers the database works out, so that none of them is given that it has rounded', () => {
    const counted = (text: string, isPlain = false) => { const { names, counted: all } = write(text, { isPlain }); return [names.length, all] }
    expect(counted('select country, count(*), sum(total), min(total) from order group by country')).toEqual([4, ['sum_total']])
    // the sizes say whether something was rounded on the way, and only where the numbers can have got so long
    expect(counted('select country, sum(total * 1.19) from order group by country')).toEqual([3, ['sum_total', 'sum_size_total']])
    expect(counted('select country, max(total * 1.19) from order group by country')).toEqual([2, ['max_total']])
    expect(counted('select no, total * 1.19 from order')).toEqual([2, ['value']])
    expect(counted('select no, total + 1, total from order')).toEqual([3, []])
    // what is divided is rounded in every database
    expect(counted('select sum(total / 3), max(total * 2 / 3) from order')).toEqual([2, []])
    expect(counted('select avg(total) from order')).toEqual([2, ['sum_total']])
    // with a look into another collection the sizes are put together as the sums are
    const WITH = 'from order o join customer c on o.customer = c.no group by c.segment'
    for (const isPlain of [false, true]) expect(counted(`select c.segment, sum(o.total * 1.19) ${WITH}`, isPlain)).toEqual([3, ['sum_total', 'sum_size_total']])
    expect(write(`select c.segment, sum(o.total * 1.19) ${WITH}`).read(['A', '25', '25'])).toEqual(['A', '25'])
  })
  test('does before the look into another collection what can be done there, and asks it only when the answer stays the same', () => {
    const WITH = 'from order o join customer c on o.customer = c.no'
    const steps = (text: string, isPlain = false, tables = {}) => { const { stages, early } = write(text, { isPlain, tables }); return [stages.flatMap((stage) => Object.keys(stage)).filter((name) => ['$lookup', '$group', '$sort', '$limit'].includes(name)).join(' ').replaceAll('$', ''), early] }
    // those of one customer are put together
    const together = `select c.segment, count(*), sum(o.total), max(o.day) ${WITH} where o.country = 'AT' group by c.segment`
    expect(steps(together)).toEqual(['group lookup group sort limit', { isWholeTo: null }])
    expect(write(together).brief).toBe('$match  $group customer  $lookup customers  $group segment  $sort  $limit 1000')
    expect(steps(together, true)).toEqual(['lookup group sort limit', null])
    expect(steps(`select month(o.day), c.segment, avg(o.total) ${WITH} group by 1, 2`)[0]).toBe('group lookup group sort limit')
    // an answer that needs each of them gets them as a list: how many different ones, a condition over both, a group for each order, an order by what the look finds
    const each = [`select c.segment, count(distinct o.country) ${WITH} group by c.segment`, `select c.segment, count(*) ${WITH} where o.country = 'AT' or c.segment = 'A' group by c.segment`, `select o.no, c.segment, sum(o.total) ${WITH} group by o.no, c.segment`, `select o.no, c.segment ${WITH} order by c.segment limit 20`]
    expect(each.map((text) => steps(text)[0])).toEqual(['group lookup group group sort limit', 'group lookup group sort limit', 'group lookup group sort limit', 'group lookup sort limit'])
    for (const text of each) expect(JSON.stringify(write(text).stages)).toContain('{"$unwind":"$rows"}')
    // no two customers have the same number, so there is nothing to put together
    expect(steps('select c.segment, sum(o.total) from customer c join order o on o.customer = c.no group by c.segment', false, { order: { indexes: [['customer.no']] } })).toEqual(['lookup group sort limit', null])
    // in order first: every order stays, so there is one look for each line. Else 20,000 are enough, or all that a condition leaves
    const newest = (from: string, where = '') => steps(`select o.no, c.segment ${from} ${where} order by o.at desc, o.no limit 20`)
    expect(newest(WITH.replace('join', 'left join'))).toEqual(['sort limit lookup limit', { isWholeTo: null }])
    expect(newest(WITH, "where c.segment = 'A'")).toEqual(['sort limit lookup limit', { isWholeTo: 20_000 }])
    expect(newest(WITH, "where o.country = 'AT'")).toEqual(['sort lookup limit', { isWholeTo: null }])
    expect(write(`select o.no, c.segment ${WITH} order by o.no limit 20`).stages.filter((stage) => '$limit' in stage)).toEqual([{ $limit: 20_000 }, { $limit: 21 }])
  })

  test('a field with a point or a dollar sign in its name is read as it is called, or refused, and never means something else', () => {
    expect(words(write("select count(*) from order where country = 'AT'"))).toContain('"ship to.country"')
    const strange = { ...OBJECTS.order.fields, country: field('string', '$where') } as unknown as Columns
    const found = checkQuestion("select count(*) from order where country = 'AT'", ASKABLE, { today: TODAY, limit: 10 })
    if (!found.ok) throw new Error('This question is right.')
    expect(() => writePipeline(found.question, new Map([['t0', { alias: 't0', fields: strange, table: described('order'), clocks: { from: 'UTC', to: 'UTC' }, seen: null }]]), { today: TODAY, person: { id: 'x', email: null } })).toThrow(NotWritten)
  })
})

describe('a part of a question over several sources', () => {
  const keysOf = (text: string, column: string, keys: string[]) => write(text, { among: { columns: [column], rule: null, keys } })

  test('looks for the keys of another source in the filter in front, where an index can help', () => {
    const { stages, values } = keysOf("select o.no, o.total from order o where o.country = 'AT'", 't0.customer', ['C-1', '$where', "C'2"])
    expect(Object.keys(stages[0]!)).toEqual(['$match'])
    // a key is a value like every other, and never an operator
    expect((stages[0] as { $match: { $and: object[] } }).$match.$and[0]).toEqual({ 'customer.no': { $in: ['C-1', '$where', "C'2"].map((text, at) => ({ kind: 'text', text, at: at + 1 })) } })
    expect(values).toEqual(['AT', 'C-1', '$where', "C'2"])
  })

  test('reads all documents when nothing could be found by an index: the step that puts the rows together leaves out what belongs to nobody', () => {
    const all = write('select o.no, o.total from order o', { isPart: true })
    const many = Array.from({ length: 1_001 }, (_, at) => `C-${at}`)
    for (const among of [{ columns: ['t0.customer'], rule: null, keys: many }, { columns: ['t0.customer'], rule: { strip: 'C-' }, keys: ['1'] }, { columns: ['t0.customer', 't0.no'], rule: null, keys: ['1'] }]) {
      const written = write('select o.no, o.total from order o', { among: among as never })
      expect([written.stages, written.values]).toEqual([all.stages, all.values])
    }
  })

  test('has no order that nobody asked for, and its numbers keep all of their digits', () => {
    const text = 'select o.country, sum(o.total) from order o group by o.country'
    expect([write(text).brief, write(text, { isPart: true }).brief].map((brief) => brief.includes('$sort'))).toEqual([true, false])
    const long = '1234567890.123456789012'
    expect([write(text), write(text, { isPart: true })].map(({ read }) => read(['AT', long])![1])).toEqual([expect.not.stringContaining('123456789012'), long])
  })
})

test('by how many percent something has changed is asked only where it was more than 0 before (#2481)', () => {
  const [now, before] = ['sum(pieces)', 'min(pieces)']
  const change = words(write(`select sku, 100 * (${now} - ${before}) / ${before} as change from order_line group by sku having 100 * (${now} - ${before}) / ${before} < 0 order by 2`))
  // in the condition, which first asks if there is a value at all, and in the order
  expect(change.match(/\$gt: \["\$min_pieces", 0\]/g)).toHaveLength(4)
  expect(words(write(`select sku, 100 * ${now} / ${before} as part from order_line group by sku having 100 * ${now} / ${before} < 0 order by 2`))).not.toContain('$gt:')
})

describe('the last look at a pipeline', () => {
  const own: Stage[] = [{ $match: { country: { $in: ['x'] } } }]
  test('lets nothing pass that writes, runs a program, or reads elsewhere', () => {
    expect(() => onlyAsks(own, [])).not.toThrow()
    const no: Stage[] = [
      { $out: 'orders' }, { $merge: { into: 'orders' } }, { $unionWith: 'hidden' }, { $graphLookup: { from: 'hidden' } }, { $facet: { a: [{ $out: 'x' }] } }, { $collStats: {} }, { $currentOp: {} }, { $listSessions: {} }, { $documents: [] }, { $replaceRoot: { newRoot: '$$ROOT' } },
      { $lookup: { from: 'hidden', localField: 'a', foreignField: 'b', as: 'c' } }, { $lookup: { from: 'customers', pipeline: [{ $out: 'x' }], as: 'c' } }, { $lookup: { from: 'customers', localField: '$a', foreignField: 'b', as: 'c' } },
      { $match: { $where: 'sleep(1000)' } }, { $match: { a: { $regex: '^a' } } }, { $match: { a: { $regex: '^a', $options: 'i', $in: ['a'] } } }, { $match: { a: { $regex: new Beside('text', '.*'), $options: 'i', $in: new Beside('begins', 'a') } } },
      { $match: { a: { $regex: new Beside('pattern', '^a'), $options: 'i' } } }, { $match: { a: { $regex: new Beside('pattern', '^a'), $options: 'ix', $in: new Beside('begins', 'a') } } }, { $match: { $expr: { $function: { body: 'x', args: [], lang: 'js' } } } }, { $match: { $jsonSchema: {} } }, { $match: { a: { $not: { $where: 'x' } } } },
      { $project: { a: { $function: {} } } }, { $group: { _id: null, a: { $accumulator: {} } } }, { $project: { a: '$$ROOT' } }, { $project: { a: '$$USER_ROLES' } }, { $set: { a: { $rand: {} } } }, { $project: { a: { $getField: 'x' } } },
      { $sort: { $a: 1 } }, { $sort: { a: { $meta: 'textScore' } as never } }, { $limit: 0 }, { $limit: 1.5 }, { $unwind: '$$ROOT' }, { $unwind: { path: '$a', includeArrayIndex: 'b' } }, { $match: {}, $out: 'x' },
    ]
    for (const stage of no) expect([stage, (() => { try { onlyAsks([...own, stage], ['customers']); return 'passed' } catch (error) { return error instanceof NotAllowed ? 'refused' : error } })()]).toEqual([stage, 'refused'])
  })
})
