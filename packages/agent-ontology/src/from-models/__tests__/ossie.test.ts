import { describe, expect, test } from 'bun:test'
import { parse, stringify } from 'yaml'
import { filesIn, KNOWN, numbersByName, SHOP, shopFor, shopSource, worthOf } from '../../../bench/models/index.ts'
import { draftFromModel, formatOf, isModelFile, readModel, type ModelDrafts, type ModelFile, type WhyCode } from '../index.ts'

const drafts = (files: readonly ModelFile[], tables = shopSource()): ModelDrafts => {
  const read = readModel(files)
  if (!read.ok) throw new Error(read.message)
  expect(read.model.format).toBe('ossie')
  return draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-04', tables })
}
const leftOf = ({ left }: ModelDrafts) => left.map(({ kind, name, why }) => `${kind} ${name}: ${why.code}${why.name === undefined ? '' : ` (${why.name})`}`)
const saysOf = ({ finds }: ModelDrafts) => finds.filter(({ kind }) => kind === 'number').map(({ content }) => [content.title, content.formula, content.where ?? null, content.day ?? null])

const files = filesIn('ossie')
const shop = drafts(files)
const numbers = numbersByName(shop)

describe('the made-up shop', () => {
  test('66 numbers give what their formulas ask for', () => {
    const wrong: string[] = []
    for (const [name, known] of Object.entries(KNOWN.ossie)) {
      const number = numbers.get(name)
      if (!number) { wrong.push(`${name} did not come in`); continue }
      const value = worthOf(number.content, shopFor(number).shop[number.object.table.replace('public.', '') as keyof typeof SHOP].rows, number.columnOf)
      if (value === null || Math.abs(value - Number(known)) > 1e-9 * Math.max(1, Math.abs(Number(known)))) wrong.push(`${name}: ${number.content.formula} where ${number.content.where} gives ${value}, and the model ${known}`)
    }
    expect(wrong).toEqual([])
    expect(Object.keys(KNOWN.ossie)).toHaveLength(66)
    expect([...numbers.keys()].filter((name) => !Object.hasOwn(KNOWN.ossie, name))).toEqual([])
  })

  test('what did not come in stands in the list with its reason', () => {
    expect(leftOf(shop)).toEqual([
      'other shop: description: about_all', 'other shop: instructions: orders', 'other orders: extensions: settings', 'other orders: display (3): display', 'question How much did we sell last month?: question', 'table best_orders: made_table',
      ...['rebate', 'after_rebate', 'size_class', 'is_web', 'order_month'].map((name) => `field orders.${name}: made_field`), 'field orders.customer_state: unreadable_field', 'field lines.line_total: made_field', 'field best_orders.customer: made_table', 'field best_orders.best: made_table',
      'link customers_to_best: made_table', 'link orders_to_stores: link_without_end', 'link months: link_by_formula',
      'number median_order: function (median)', 'number spread: function (stddev)', 'number sum_of_different: function (sum)', 'number running_turnover: over_rows', 'number turnover_companies: several_tables (orders, customers)', 'number turnover_any_case: any_case', 'number good_or_bad: own_result',
      'number not_a_field: not_in_file (orders.total)', 'number measure_of_source: not_in_file (source.best)', 'number of_tableau: other_language (TABLEAU)', 'number broken: not_readable (")" is missing, it ends too early)', 'number turnover_by_hour: function (extract)',
      'number no_table_said: not_in_file (amount)', 'number no_such_field: not_in_file (orders.shipping)', 'number no_such_table: not_in_file (stores.id)', 'number all_rows: not_readable (nothing says whose rows count)', 'number best_average: made_table',
      'number turnover_per_customer: several_tables (Order, Customer)',
    ])
  })

  test('every part of the file is in an entry or in the list', () => {
    interface Root { datasets: { fields: unknown[]; metrics?: unknown[] }[]; relationships: unknown[]; metrics: unknown[] }
    const root = parse(files[0]!.text) as Root
    const sum = (of: (one: Root['datasets'][number]) => number) => root.datasets.reduce((all, one) => all + of(one), 0)
    const { counts, finds } = shop
    expect([counts.tables.there, counts.fields.there, counts.links.there, counts.numbers.there]).toEqual([root.datasets.length, sum(({ fields }) => fields.length), root.relationships.length, sum(({ metrics = [] }) => metrics.length) + root.metrics.length])
    for (const one of Object.values(counts)) expect(one.taken + one.left).toBe(one.there)
    expect(finds.filter(({ kind }) => kind === 'number')).toHaveLength(counts.numbers.taken)
    expect(finds.filter(({ kind }) => kind === 'object')).toHaveLength(counts.tables.taken)
  })

  test('an object has the words of its dataset, and its fields are its columns', () => {
    const contentOf = (id: string) => shop.finds.find(({ kind, content }) => kind === 'object' && content.id === id)!.content as unknown as { fields: Record<string, unknown> }
    expect(contentOf('order')).toMatchObject({ title: 'Order', description: 'One row for each order', questions: { also: ['purchases', 'Aufträge'] } })
    expect(contentOf('order').fields).toMatchObject({ ordered_on: { description: 'The day on which the customer ordered', format: 'date', also: ['order date', 'purchase date'] }, state: { also: ['status'] }, country: { title: 'Country of delivery' }, total: { title: 'Amount' } })
    expect(contentOf('customer').fields).toMatchObject({ name: { agents_may: 'never' } })
  })

  test('each link goes from the many to the one', () => {
    expect(shop.finds.filter(({ kind }) => kind === 'link').map(({ content }) => [content.title, content.from, content.to, content.many])).toEqual([
      ['Order → Customer', { object: 'order', fields: ['customer_id'] }, { object: 'customer', fields: ['id'] }, 'from'],
      ['Order → Line', { object: 'order', fields: ['id'] }, { object: 'line', fields: ['order_id'] }, 'to'],
      ['Line → Product', { object: 'line', fields: ['product_id'] }, { object: 'product', fields: ['id'] }, 'from'],
    ])
  })

  test('a number has its words, its day and what is different here', () => {
    expect(numbers.get('turnover')!.content).toMatchObject({ title: 'Turnover', formula: 'sum(total)', day: 'ordered_on', also: ['sales', 'revenue', 'Umsatz'], description: 'What customers ordered', source: { place: 'datasets.orders.metrics.turnover', quote: 'SUM(amount)' } })
    expect(numbers.get('net_hidden')!.notes.map(({ code }) => code)).toEqual(['hidden'])
    expect(numbers.get('basket_rounded')!.notes.map(({ code }) => code)).toEqual(['rounded'])
  })
})

describe('the examples of others', () => {
  const only = (name: string) => drafts(filesIn('public/ossie').filter(({ path }) => path.endsWith(name)), [])
  test('the model of a shop over several ways to sell', () => {
    const found = only('tpcds_semantic_model.yaml')
    expect(found.counts).toEqual({ tables: { there: 5, taken: 5, left: 0 }, fields: { there: 32, taken: 31, left: 1 }, links: { there: 4, taken: 4, left: 0 }, numbers: { there: 9, taken: 4, left: 5 } })
    expect(leftOf(found).filter((one) => one.startsWith('number'))).toEqual([
      ...['cumulative_sales', 'brand_rank_in_store', 'monthly_sales_change'].map((name) => `number ${name}: over_rows`), 'number customer_lifetime_value: several_tables (Store sale, Customer)', 'number store_productivity: several_tables (Store sale, Store)',
    ])
  })
  // (the draft says of `total_cents` that it is kept in cents, so the map has it in full and nothing divides it once more)
  test('fields that are called different from their columns', () => {
    expect(saysOf(only('renamed_fields.yaml'))).toEqual([['Total revenue', 'sum(total_cents)', null, 'o_orderdate'], ['Order count', 'count_different(o_orderkey)', null, 'o_orderdate'], ['Customer count', 'count_different(o_custkey)', null, 'o_orderdate'], ['Gross revenue', 'sum(o_totalprice)', null, 'o_orderdate']])
  })
  test('tables by a text and by their parts', () => {
    const read = readModel(filesIn('public/ossie').filter(({ path }) => path.endsWith('dataset_sources.yaml')))
    expect(read.ok && read.model.tables.map(({ lies }) => lies)).toEqual([{ database: 'crm', schema: 'public', name: 'customers' }, { database: 'prod', schema: 'sales', name: 'eu.customers' }, { name: 'refunds' }])
  })
  test('the smallest one, one with other languages, and one of the older form', () => {
    expect(saysOf(only('minimal.yaml'))).toEqual([['Order count', 'count()', 'not is_missing(order_id)', null]])
    expect(saysOf(only('retail.ossie.yaml')).map(([title]) => title)).toEqual(['Revenue', 'Discount', 'Recent orders', 'Big orders', 'Average amount'])
    expect(saysOf(only('snowflake_semantic_view_0_1_1.yaml'))).toEqual([['Net revenue', 'sum(net_amount)', null, null]])
  })
})

/** A file with one table, and what becomes of the number `x`. */
type Group = Record<string, unknown>
interface Parts { of?: unknown; over?: unknown; fields?: Group[]; metrics?: Group[]; dataset?: Group; root?: Group }
const said = (formula: unknown): unknown => (typeof formula === 'string' ? { sql: formula } : formula)
const field = (name: string, formula: unknown = name, more: Group = {}): Group => ({ name, expression: said(formula), ...more })
const file = ({ of, over, fields = [], metrics = [], dataset = {}, root = {} }: Parts, path = 'm.ossie.yaml'): ModelFile => ({
  path, text: stringify({
    version: '0.3.0.dev0', name: 'm', datasets: [{ name: 'orders', source: 'a.b.orders', fields: [field('a'), field('s'), ...fields], metrics: [field('good', 'COUNT(*)'), ...(of === undefined ? [] : [field('x', of)]), ...metrics], ...dataset }, { name: 'lines', source: 'a.b.lines', fields: [field('pieces')] }],
    ...(over === undefined ? {} : { metrics: [field('x', over)] }), ...root,
  }),
})
const becomes = (parts: Parts | string): string => {
  const found = drafts([file(typeof parts === 'string' ? { of: parts } : parts)], [])
  const number = found.finds.find(({ kind, content }) => kind === 'number' && content.id === 'x')?.content
  const why = found.left.find(({ kind, name }) => kind === 'number' && name === 'x')?.why
  return number ? `${number.formula as string}${number.where === undefined ? '' : ` where ${number.where as string}`}` : `${why?.code as WhyCode}${why?.name === undefined ? '' : `: ${why.name}`}`
}

describe('what a name means', () => {
  test('in a number of a table it is a field, and a column needs "source"', () => {
    expect(becomes({ of: 'SUM(f)', fields: [field('f', 'a * 2')] })).toBe('sum(a * 2)')
    expect(becomes({ of: 'SUM(a)', fields: [field('g')] })).toBe('sum(a)')
    expect(becomes({ of: 'SUM(source.f)', fields: [field('f', 'a * 2')] })).toBe('sum(f)')
    expect(becomes({ of: 'SUM(orders.f)', fields: [field('f', 'a * 2')] })).toBe('sum(a * 2)')
    expect(becomes('SUM(net)')).toBe('not_in_file: orders.net')
    expect(becomes('SUM(lines.pieces)')).toBe('several_tables: orders, lines')
    expect(becomes('SUM(a.b.c.d)')).toBe('not_in_file: a.b.c.d')
  })
  test('a field is made of columns, also where a field has the name of one', () => {
    expect(becomes({ of: 'SUM(f)', fields: [field('f', 'g + 1'), field('g', 'a * 2')] })).toBe('sum(g + 1)')
    expect(becomes({ of: 'SUM(a)', dataset: { fields: [field('a', 'a * 2')] } })).toBe('sum(a * 2)')
    expect(becomes({ of: 'SUM(f)', fields: [field('f', 'lines.pieces + 1')] })).toBe('not_in_file: lines.pieces')
  })
  test('another number needs AGG, and it is none inside of a sum', () => {
    expect(becomes('AGG(good) * 2')).toBe('count() * 2')
    expect(becomes('AGG(orders.good) * 2')).toBe('count() * 2')
    expect(becomes('SUM(AGG(good))')).toBe('by_group')
    expect(becomes('SUM(good)')).toBe('by_group')
    expect(becomes('AGG(a)')).toBe('not_in_file: a')
    expect(becomes({ of: 'AGG(y)', metrics: [field('y', 'AGG(x)')] })).toBe('circle: x')
  })
  test('in a number of the whole model a name says its table', () => {
    expect(becomes({ over: 'SUM(orders.a) / AGG(orders.good)' })).toBe('sum(a) / count()')
    expect(becomes({ over: 'SUM(lines.pieces)' })).toBe('sum(pieces)')
    expect(becomes({ over: 'SUM(pieces)' })).toBe('not_in_file: pieces')
    expect(becomes({ over: 'SUM(lines.pieces) / SUM(orders.a)' })).toBe('several_tables: Line, Order')
    expect(becomes({ over: 'SUM(CASE WHEN orders.s = \'x\' THEN lines.pieces END)' })).toStartWith('several_tables')
  })
  test('two that have one name are not guessed about, unless both say the same', () => {
    expect(becomes({ of: 'SUM(f)', fields: [field('f', 'a'), field('F', 's')] })).toBe('twice: f')
    expect(becomes({ of: 'SUM(f)', fields: [field('f', 'a'), field('F', 'a')] })).toBe('sum(a)')
    expect(becomes({ of: 'AGG(y)', metrics: [field('y', 'SUM(a)'), field('Y', 'MAX(a)')] })).toBe('twice: y')
  })
  test('a name in quotes, and big and small letters', () => {
    expect(becomes({ of: 'SUM("My field")', fields: [field('My field', '"My column"')] })).toBe('sum(My_column)')
    expect(becomes({ of: 'sum(F)', fields: [field('f', 'NET')] })).toBe('sum(NET)')
  })
})

describe('the language of a formula', () => {
  const dialects = (given: Record<string, string>, key = 'nonportable_dialects') => ({ [key]: Object.entries(given).map(([dialect, expression]) => ({ dialect, expression })) })
  test('the open one counts before all others, and whole numbers divide exactly', () => {
    expect(becomes({ of: { sql: 'SUM(a)', ...dialects({ SNOWFLAKE: 'SUM(a) + 1' }) } })).toBe('sum(a)')
    const notes = (formula: unknown) => drafts([file({ of: formula })], []).numbers.find(({ name }) => name === 'X')?.notes.map(({ code }) => code)
    expect(notes('COUNT(*) / COUNT(*)')).toEqual([])
    expect(notes(dialects({ POSTGRES: 'COUNT(*) / COUNT(*)' }))).toEqual(['whole_division'])
  })
  test('one that is read here, whichever place it has', () => {
    expect(becomes({ of: dialects({ MDX: '[Measures].[x]', DATABRICKS: 'COUNT_IF(s = "x")' }) })).toBe('count() where s == "x"')
    expect(becomes({ of: dialects({ SNOWFLAKE: 'SUM(a::NUMBER(38,0))', ANSI_SQL: 'SUM(a)' }) })).toBe('sum(a)')
    expect(becomes({ of: dialects({ ANSI_SQL: 'SUM(a)' }, 'dialects') })).toBe('sum(a)')
  })
  test('another one is no SQL, and a field in it makes its numbers wait as well', () => {
    expect(becomes({ of: dialects({ MDX: '[Measures].[x]', TABLEAU: 'SUM([a])' }) })).toBe('other_language: MDX')
    expect(becomes({ of: 'SUM(f)', fields: [field('f', dialects({ MAQL: 'SELECT {a}' }))] })).toBe('other_language: MAQL')
  })
  test('the unit of a distance of days is no field', () => {
    const fields = [field('from', 'd1', { datatype: 'Date' }), field('to', 'd2', { datatype: 'Date' })]
    expect(becomes({ of: 'AVG(DATEDIFF(day, "from", "to"))', fields })).toBe('average(days_between(d1, d2))')
    expect(becomes({ of: 'SUM(DATEDIFF(hour, "from", "to"))', fields })).toBe('function: datediff')
    expect(becomes({ of: 'SUM(CASE WHEN DATE_TRUNC(month, "from") = \'2026-10-01\' THEN a END)', fields })).toBe('sum(a) where d1 >= 2026-10-01 and d1 < 2026-11-01')
    expect(becomes({ of: 'SUM(DATEDIFF(day, day, "to"))', fields: [...fields, field('day', 'd3', { datatype: 'Date' })] })).toBe('sum(days_between(d3, d2))')
  })
})

describe('the links', () => {
  const linksOf = (link: Group, more: Parts = {}) => {
    const found = drafts([file({ ...more, root: { relationships: [{ name: 'l', from: 'lines', to: 'orders', from_columns: ['pieces'], to_columns: ['a'], ...link }] } })], [])
    return [...found.finds.filter(({ kind }) => kind === 'link').map(({ content }) => `${content.title as string}: ${content.many as string}`), ...leftOf(found).filter((one) => one.startsWith('link') || one.startsWith('other'))]
  }
  test('which side has many rows', () => {
    expect(linksOf({})).toEqual(['Line → Order: from'])
    expect(linksOf({ cardinality: 'OneToMany' })).toEqual(['Line → Order: to'])
    expect(linksOf({ cardinality: 'one_to_one' })).toEqual(['Line → Order: none'])
    expect(linksOf({ cardinality: 'ManyToMany' })).toEqual(['link l: unknown (cardinality: ManyToMany)'])
  })
  test('what is no link of equal columns', () => {
    expect(linksOf({ to: 'people' })).toEqual(['link l: link_without_end'])
    expect(linksOf({ to_columns: [] })).toEqual(['link l: not_readable (nothing says which columns belong together)'])
    expect(linksOf({ to_columns: ['a', 's'] })).toEqual(['link l: not_readable (nothing says which columns belong together)'])
    expect(linksOf({ to_columns: ['gone'] })).toEqual(['link l: not_in_file (orders.gone)'])
    expect(linksOf({ to_columns: ['f'] }, { fields: [field('f', 'a + 1')] })).toEqual(['link l: link_by_formula'])
    expect(linksOf({ join: 'left' })).toEqual(['Line → Order: from', 'other relationships.l.join: unknown (join)'])
  })
})

describe('the files', () => {
  test('JSON, and two models of two files', () => {
    const json = { path: 'one.json', text: JSON.stringify(parse(file({ of: 'SUM(a)' }).text)) }
    expect(formatOf([json])).toBe('ossie')
    expect(saysOf(drafts([json, { path: 'two.yaml', text: file({ over: 'MAX(lines.pieces)' }).text.replaceAll('a.b.', 'a.c.') }], []))).toEqual([['Good', 'count()', null, null], ['X', 'sum(a)', null, null], ['Good', 'count()', null, null], ['X', 'max(pieces)', null, null]])
  })
  test('an older file with several models, whose numbers name columns', () => {
    const model = (name: string) => ({ name, datasets: [{ name: 'orders', source: 'a.b.orders', fields: [field('f', { dialects: [{ dialect: 'ANSI_SQL', expression: 'a + 1' }] })] }], metrics: [field(`x_${name}`, { dialects: [{ dialect: 'ANSI_SQL', expression: 'SUM(orders.net) + SUM(f)' }] })] })
    const found = drafts([{ path: 'm.yaml', text: stringify({ version: '0.1.1', semantic_model: [model('one'), model('two')] }) }], [])
    expect(saysOf(found)).toEqual([['X one', 'sum(net) + sum(a + 1)', null, null], ['X two', 'sum(net) + sum(a + 1)', null, null]])
    expect(found.finds.at(-1)!.content).toMatchObject({ source: { place: 'two: metrics.x_two' } })
  })
  test('the table of a query, and what stands on it', () => {
    const found = drafts([file({ of: 'SUM(a)', dataset: { source: 'SELECT a, s FROM x JOIN y USING (id)' } })], [])
    expect(leftOf(found)).toEqual(['table orders: made_table', 'field orders.a: made_table', 'field orders.s: made_table', 'number good: made_table', 'number x: made_table'])
    expect(found.finds.map(({ kind }) => kind)).toEqual(['object'])
  })
  test('the day of a number: one field of its table says that it is the time', () => {
    const dayOf = (...fields: Group[]) => { const found = drafts([file({ of: 'SUM(a)', fields })], []); return [saysOf(found).find(([title]) => title === 'X')![3], found.numbers.find(({ name }) => name === 'X')!.notes] }
    const date = (name: string, more: Group = {}) => field(name, name, { datatype: 'Date', ...more })
    expect(dayOf(date('ordered'))).toEqual(['ordered', []])
    expect(dayOf(date('ordered'), date('paid', { dimension: { is_time: false } }))).toEqual(['ordered', []])
    expect(dayOf(date('ordered'), date('paid'))).toEqual([null, [{ code: 'which_day', name: 'ordered, paid' }]])
    // the time can also be a year or the name of a month, so without a date it is no day
    for (const more of [{}, { datatype: 'Integer' }, { datatype: 'Time' }]) expect(dayOf(field('ordered', 'ordered', { dimension: { is_time: true }, ...more }))).toEqual([null, []])
  })
  test('another version, and a file that is no model', () => {
    expect(readModel([{ path: 'm.yaml', text: 'version: 1.0\ndatasets: []' }])).toMatchObject({ ok: false, code: 'other_version' })
    expect(readModel([{ path: 'm.yaml', text: 'a: 1' }], 'ossie')).toMatchObject({ ok: false, code: 'not_a_model' })
    expect(readModel([{ path: 'm.yaml', text: 'datasets: 5' }])).toMatchObject({ ok: false, code: 'not_a_model' })
    expect(leftOf(drafts([file({}), { path: 'readme.yaml', text: 'about: this folder' }], []))).toEqual(['other readme.yaml: no_part'])
  })
  test('words of a newer version are listed', () => {
    expect(leftOf(drafts([file({ root: { owner: 'x' }, dataset: { filter: 'a > 1' }, fields: [field('f', 'f', { color: 'red' })], metrics: [field('y', 'SUM(a)', { window: 'x' })] })], []))).toEqual(['other file.owner: unknown (owner)', 'other datasets.orders.filter: unknown (filter)', 'other datasets.orders.fields.f.color: unknown (color)', 'other datasets.orders.metrics.y.window: unknown (window)'])
  })
  test('which files of a folder are read', () => {
    expect(['shop.ossie.yaml', 'a/b.yml', 'model.json', 'a.py'].filter(isModelFile)).toEqual(['shop.ossie.yaml', 'a/b.yml', 'model.json'])
  })
  test('a part without a name, without a formula and with the wrong kind of value', () => {
    expect(leftOf(drafts([file({ fields: [{ expression: { sql: 'a' } }, { name: 'n' }, field('l', { sql: [5] })], metrics: [{ name: 'm', expression: [] }, { expression: 'SUM(a)' }] })], []))).toEqual([
      'field orders.?: not_readable (it has no name)', 'field orders.n: not_readable (it has no formula)', 'field orders.l: not_readable (it has no formula)', 'number m: not_readable (it has no formula)', 'number ?: not_readable (it has no name)',
    ])
  })
})
