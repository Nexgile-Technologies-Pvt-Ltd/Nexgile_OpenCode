import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { filesIn, KNOWN, numbersByName, SHOP, shopFor, shopSource, worthOf } from '../../../bench/models/index.ts'
import { draftFromModel, formatOf, isModelFile, readModel, type ModelDrafts, type ModelFile, type WhyCode } from '../index.ts'

const drafts = (files: readonly ModelFile[], tables = shopSource()): ModelDrafts => {
  const read = readModel(files)
  if (!read.ok) throw new Error(read.message)
  expect(read.model.format).toBe('databricks')
  return draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-04', tables })
}
const leftOf = ({ left }: ModelDrafts) => left.map(({ kind, name, why }) => `${kind} ${name}: ${why.code}${why.name === undefined ? '' : ` (${why.name})`}`)
const saysOf = ({ finds }: ModelDrafts) => finds.filter(({ kind }) => kind === 'number').map(({ content }) => [content.title, content.formula, content.where ?? null, content.day ?? null])

const files = filesIn('databricks')
const shop = drafts(files)
const numbers = numbersByName(shop)

describe('the made-up shop', () => {
  test('69 numbers give what Databricks gives', () => {
    const wrong: string[] = []
    for (const [name, known] of Object.entries(KNOWN.databricks)) {
      const number = numbers.get(name)
      if (!number) { wrong.push(`${name} did not come in`); continue }
      const value = worthOf(number.content, shopFor(number).shop[number.object.table.replace('public.', '') as keyof typeof SHOP].rows, number.columnOf)
      if (value === null || Math.abs(value - Number(known)) > 1e-9 * Math.max(1, Math.abs(Number(known)))) wrong.push(`${name}: ${number.content.formula} where ${number.content.where} gives ${value}, and Databricks ${known}`)
    }
    expect(wrong).toEqual([])
    expect(Object.keys(KNOWN.databricks)).toHaveLength(69)
    expect([...numbers.keys()].filter((name) => !Object.hasOwn(KNOWN.databricks, name))).toEqual([])
  })

  test('what did not come in stands in the list with its reason', () => {
    expect(leftOf(shop)).toEqual([
      'table best_orders: made_table', 'field best_orders.best: made_table',
      'other order_lines: orders.* EXCEPT (id, customer_id): all_columns (orders)', 'other order_lines: how 1 value is shown: display', 'field order_lines.margin_of_line: made_field', 'link price: link_by_formula',
      'other orders: comment: about_all', 'other orders: materialization: speed', 'other minimum: parameter (minimum)', 'other orders: how 4 values are shown: display',
      ...['order_month', 'Size class', 'is_web', 'after_rebate', 'days_until_shipped'].map((name) => `field orders.${name}: made_field`), 'field orders.turnover_of_state: unreadable_field', 'field orders.whole_customer: not_readable ("customer" is a whole table)',
      'other people: how 1 value is shown: display', 'other shop.metrics.cheap_stock: source.*: another_file (shop.metrics.stock)', 'other shop.metrics.cheap_stock: source.*: another_file (shop.metrics.stock)',
      'number average_best: made_table', 'number turnover_by_region: several_tables (order_lines, orders.customers)',
      'number median_order: function (median)', 'number first_state: function (any_value)', 'number turnover_over_minimum: parameter (minimum)', 'number turnover_companies: several_tables (orders, customer)', 'number credit_of_orders: several_tables (orders, customer)',
      'number segments: several_tables (orders, customer)', 'number rolling_turnover: over_time', 'number turnover_year_before: over_time', 'number last_balance: not_over_days', 'number turnover_all_days: share_of_all', 'number average_per_customer: by_group', 'number turnover_all_segments: share_of_all',
      'number full_rows: function (count(customer.*))', 'number share_of_state: function (any_value)', 'number states_list: list', 'number turnover_any_case: any_case', 'number web_lower: any_case', 'number good_or_bad: own_result',
      'number round_and_round: circle (round_and_round)', 'number round_and_square: circle (round_and_square)', 'number unknown_number: not_in_file (budget)', 'number turnover_of_struct: not_in_file (payment.amount)',
      'number sum_over_lines: counts_twice (orders)', 'number weight_of_lines: several_tables (orders, orders.lines)', 'number orders_per_customer: counts_twice (orders)',
      'number hidden_column: not_in_file (shop.metrics.stock.stock)', 'number pieces_of_active: several_tables (Order line, Product)',
    ])
  })

  test('every part of the files is in an entry or in the list', () => {
    interface Joined { joins?: Joined[] }
    interface Root extends Joined { fields?: { name?: string }[]; dimensions?: { name?: string }[]; measures: { name?: string; expr: string }[] }
    const roots = files.flatMap(({ path, text }) => (path.endsWith('.sql') ? text.split('$$').filter((_, at) => at % 2 === 1) : [text])).map((text) => parse(text) as Root)
    const joinsIn = ({ joins = [] }: Joined): number => joins.reduce((sum, one) => sum + 1 + joinsIn(one), 0)
    const sum = (of: (root: Root) => number) => roots.reduce((all, root) => all + of(root), 0)
    const { counts, finds } = shop
    // a view that stands on another one of these files has no table of its own, and `source.*` is in the list as "other"
    const isStar = ({ name, expr }: { name?: string; expr?: string }) => name === undefined && /\*(?! )|\* EXCEPT/.test(expr ?? '')
    expect([counts.tables.there, counts.fields.there, counts.links.there, counts.numbers.there]).toEqual([
      roots.length - 1 + sum(joinsIn), sum(({ fields = [], dimensions = [] }) => [...fields, ...dimensions].filter((one) => !isStar(one)).length), sum(joinsIn), sum(({ measures }) => measures.filter((one) => !isStar(one)).length),
    ])
    for (const one of Object.values(counts)) expect(one.taken + one.left).toBe(one.there)
    expect(finds.filter(({ kind }) => kind === 'number')).toHaveLength(counts.numbers.taken)
    // thirteen views and joins lie on the four tables of the shop, and each of them is one object
    expect(finds.filter(({ kind }) => kind === 'object').map(({ content }) => content.title)).toEqual(['Order line', 'Order', 'Customer', 'Product'])
  })

  test('an object has the words of all views that lie on its table', () => {
    const contentOf = (id: string) => shop.finds.find(({ kind, content }) => kind === 'object' && content.id === id)!.content as unknown as { fields: Record<string, unknown> }
    expect(contentOf('order').fields).toMatchObject({ ordered_on: { title: 'Order date', description: 'The day on which the customer ordered', format: 'date' }, state: { description: 'How far the order is', also: ['status'] }, total: { title: 'Amount', description: 'What the customer pays, in euros' } })
    // what a field says about a table that is joined, it says about the column there
    expect(contentOf('customer').fields).toMatchObject({ name: { title: 'Name of the customer', agents_may: 'never' }, country: { title: 'Country of customer' } })
    expect(contentOf('product').fields).toMatchObject({ category: { title: 'Kind of product' } })
  })

  test('each link is there once, and from the many to the one', () => {
    expect(shop.finds.filter(({ kind }) => kind === 'link').map(({ content }) => [content.title, content.from, content.to, content.many])).toEqual([
      ['Order line → Order', { object: 'order-line', fields: ['order_id'] }, { object: 'order', fields: ['id'] }, 'from'],
      ['Order → Customer', { object: 'order', fields: ['customer_id'] }, { object: 'customer', fields: ['id'] }, 'from'],
      ['Order line → Product', { object: 'order-line', fields: ['product_id'] }, { object: 'product', fields: ['id'] }, 'from'],
      ['Order line → Product', { object: 'order-line', fields: ['id'] }, { object: 'product', fields: ['id'] }, 'from'],
    ])
  })

  test('a number has its words, its unit and its day', () => {
    expect(numbers.get('turnover')!.content).toMatchObject({ title: 'Turnover', formula: 'sum(total)', unit: 'EUR', day: 'ordered_on', also: ['sales', 'revenue', 'Umsatz'], description: 'What customers ordered', source: { place: 'measures.turnover', quote: 'SUM(amount)' } })
    expect(numbers.get('late_share')!.notes.map(({ code }) => code)).toEqual(['percent'])
    expect(numbers.get('active_products')!.content).toMatchObject({ source: { place: 'shop.metrics.stock: measures.active_products', quote: 'count(*) where active' } })
  })
})

describe('the examples of others', () => {
  test('three metric views that an open converter has for its tests', () => {
    const found = drafts(filesIn('public/databricks'), [])
    expect(found.counts).toEqual({ tables: { there: 5, taken: 5, left: 0 }, fields: { there: 7, taken: 7, left: 0 }, links: { there: 2, taken: 2, left: 0 }, numbers: { there: 11, taken: 7, left: 4 } })
    expect(saysOf(found)).toEqual([
      ['Revenue', 'sum(o_totalprice)', null, null], ['Quantity', 'sum(l_quantity)', 'not is_missing(l_orderkey)', null], ['Revenue', 'sum(o_totalprice)', null, 'o_orderdate'], ['Open revenue', 'sum(o_totalprice)', 'o_orderstatus == "O"', 'o_orderdate'],
      ['Discount', 'sum(o_discount)', null, 'o_orderdate'], ['Big orders', 'count()', 'o_totalprice > 100', 'o_orderdate'], ['Revenue per order', 'sum(o_totalprice) / count()', null, 'o_orderdate'],
    ])
  })
})

/** One view with these parts, and what becomes of the number `x`. */
interface Parts { expr?: string; fields?: string; measures?: string; joins?: string; root?: string; source?: string; more?: string }
const view = ({ expr, fields = '', measures = '', joins = '', root = '', source = 'main.sales.orders', more = '' }: Parts, path = 'v.yaml'): ModelFile => ({
  path, text: `version: 1.1\nsource: ${source}\n${root}${joins === '' ? '' : `joins:\n${joins}`}fields:\n  - { name: s, expr: s }\n${fields}measures:\n  - { name: good, expr: COUNT(1) }\n${expr === undefined ? '' : `  - name: x\n    expr: ${JSON.stringify(expr)}\n${more}`}${measures}`,
})
const inView = (given: readonly ModelFile[], tables = shopSource().slice(0, 0)): string => {
  const found = drafts(given, tables)
  const number = found.finds.find(({ kind, content }) => kind === 'number' && content.id === 'x')?.content
  const why = found.left.find(({ kind, name }) => kind === 'number' && name === 'x')?.why
  return number ? `${number.formula as string}${number.where === undefined ? '' : ` where ${number.where as string}`}` : `${why?.code as WhyCode}${why?.name === undefined ? '' : `: ${why.name}`}`
}
const becomes = (parts: Parts | string): string => inView([view(typeof parts === 'string' ? { expr: parts } : parts)])

describe('what a name means', () => {
  test('a field counts before the column of its name, and only the ones before it count inside of a field', () => {
    expect(becomes({ expr: 'SUM(b)', fields: '  - { name: b, expr: a * 2 }\n' })).toBe('sum(a * 2)')
    expect(becomes({ expr: 'SUM(a)', fields: '  - { name: a, expr: a * 2 }\n' })).toBe('sum(a * 2)')
    expect(becomes({ expr: 'SUM(source.a)', fields: '  - { name: a, expr: a * 2 }\n' })).toBe('sum(a)')
    expect(becomes({ expr: 'SUM(b)', fields: '  - { name: b, expr: a + 1 }\n  - { name: a, expr: a * 2 }\n' })).toBe('sum(a + 1)')
    expect(becomes({ expr: 'SUM(b)', fields: '  - { name: a, expr: a * 2 }\n  - { name: b, expr: a + 1 }\n' })).toBe('sum(a * 2 + 1)')
  })
  test('another number needs MEASURE, and inside of a sum the same name is the column', () => {
    expect(becomes({ expr: 'MEASURE(good) * 2' })).toBe('count() * 2')
    expect(becomes({ expr: 'MEASURE(`good`) / MEASURE(GOOD)' })).toBe('count() / count()')
    expect(becomes({ expr: 'SUM(good)' })).toBe('sum(good)')
    expect(becomes({ expr: 'SUM(MEASURE(good))' })).toBe('by_group')
    expect(becomes({ expr: 'MEASURE(s)' })).toBe('not_in_file: s')
    expect(becomes({ expr: 'a / 2' })).toBe('not_readable: "a" has another value in each row, and nothing says what to make of them')
  })
  test('two that have one name are not guessed about', () => {
    expect(becomes({ expr: 'SUM(f)', fields: '  - { name: f, expr: a }\n  - { name: F, expr: b }\n' })).toBe('twice: f')
    expect(becomes({ expr: 'MEASURE(y)', measures: '  - { name: y, expr: SUM(a) }\n  - { name: Y, expr: SUM(b) }\n' })).toBe('twice: y')
  })
  test('a parameter, also where a column may have its name, and never where a field has it', () => {
    const root = 'parameters:\n  - { name: least, data_type: int, default: 5 }\n'
    expect(becomes({ expr: 'SUM(a - least)', root })).toBe('parameter: least')
    expect(becomes({ expr: 'SUM(a - source.least)', root })).toBe('sum(a - least)')
    expect(becomes({ expr: 'SUM(a - least)', root, fields: '  - { name: least, expr: a / b }\n' })).toBe('sum(a - a / b)')
  })
  test('a field or a number without a name is called by its formula', () => {
    expect(becomes({ expr: 'MEASURE(`SUM(a+b)`) + 1', measures: '  - expr: SUM( a + b )\n' })).toBe('sum(a + b) + 1')
    expect(becomes({ expr: 'SUM(net)', fields: '  - expr: CAST(source.net AS DOUBLE)\n' })).toBe('sum(net)')
  })
  test('text stands in both kinds of quotes, and names in backticks', () => {
    expect(becomes({ expr: 'COUNT_IF(`Order kind` = "new" OR s = \'it\\\'s\')' })).toBe('count() where Order_kind == "new" or s == "it\'s"')
  })
})

describe('the rows that count', () => {
  const customer = '  - name: customer\n    source: main.sales.customers\n    on: source.customer_id = customer.id\n'
  const lines = '  - name: lines\n    source: main.sales.lines\n    on: lines.order_id = source.id\n    cardinality: one_to_many\n'
  test('a sum over a table that is looked up counts its rows more than once', () => {
    expect(becomes({ expr: 'SUM(customer.credit)', joins: customer })).toBe('several_tables: orders, customer')
    expect(becomes({ expr: 'COUNT(DISTINCT c)', joins: customer, fields: '  - { name: c, expr: customer.city }\n' })).toBe('several_tables: orders, customer')
    expect(becomes({ expr: "SUM(a) FILTER (WHERE customer.city = 'Ulm')", joins: customer })).toBe('several_tables: orders, customer')
  })
  test('a table with many rows for one counts by itself, where the key is filled', () => {
    expect(becomes({ expr: 'SUM(lines.pieces)', joins: lines })).toBe('sum(pieces) where not is_missing(order_id)')
    expect(becomes({ expr: 'SUM(lines.pieces) FILTER (WHERE lines.back)', joins: lines })).toBe('sum(pieces) where back and not is_missing(order_id)')
    expect(becomes({ expr: 'SUM(lines.pieces) / COUNT(1)', joins: lines })).toBe('several_tables: Line, Order')
    expect(becomes({ expr: 'SUM(lines.pieces)', joins: lines, root: 'filter: open\n' })).toBe('several_tables: Line, Order')
    expect(becomes({ expr: 'SUM(lines.pieces)', joins: lines.replace('=', '>=') })).toBe('link_by_formula')
  })
  test('with a table below it, a row stands there more than once', () => {
    const both = `${lines}    joins:\n      - name: parts\n        source: main.sales.parts\n        on: parts.line_id = lines.id\n        cardinality: one_to_many\n`
    expect(becomes({ expr: 'COUNT(lines.id)', joins: both })).toBe('counts_twice: lines')
    expect(becomes({ expr: 'AVG(lines.pieces)', joins: both })).toBe('counts_twice: lines')
    expect(becomes({ expr: 'COUNT(DISTINCT lines.id)', joins: both })).toBe('count_different(id) where not is_missing(order_id)')
    expect(becomes({ expr: 'MAX(lines.pieces) - MIN(lines.pieces)', joins: both })).toBe('max(pieces) - min(pieces) where not is_missing(order_id)')
    // whether its line has an order is no question for a part
    expect(becomes({ expr: 'SUM(lines.parts.weight)', joins: both })).toBe('several_tables: lines, lines.parts')
  })
  test('the filter of the view counts for each number, and a broken one stops them all', () => {
    expect(becomes({ expr: 'SUM(a) / MEASURE(good)', root: "filter: s = 'x' AND a > 1\n" })).toBe('sum(a) / count() where s == "x" and a > 1')
    expect(becomes({ expr: 'SUM(a)', root: 'filter: s RLIKE \'x\'\n' })).toBe('function: rlike')
    expect(leftOf(drafts([{ path: 'v.yaml', text: 'source: a.b.c\nfilter: a > 1\nfields:\n  - { name: a, expr: a }\n' }], []))).toEqual(['filter v: filter: filter_alone'])
  })
  test('a window and a partition', () => {
    const more = (text: string) => becomes({ expr: 'SUM(a)', more: `    ${text}\n` })
    expect(more('window: [{ order: day, range: cumulative }]')).toBe('over_time')
    expect(more('window: [{ order: day, range: leading 3 month }]')).toBe('over_time')
    expect(more('window: [{ order: day, range: current, semiadditive: first }]')).toBe('not_over_days')
    expect(more('window: [{ order: day, range: all, offset: -1 year }]')).toBe('share_of_all')
    expect(more('partition: { include: [s], outer_aggregate: AVG }')).toBe('by_group')
    expect(more('window: []')).toBe('sum(a)')
    expect(becomes({ expr: 'MEASURE(y) * 2', measures: '  - { name: y, expr: SUM(a), partition: { exclude: [s] } }\n' })).toBe('share_of_all')
  })
})

describe('the links', () => {
  const linksOf = (joins: string) => {
    const found = drafts([view({ joins })], [])
    return [...found.finds.filter(({ kind }) => kind === 'link').map(({ content }) => `${content.title}: ${JSON.stringify([content.from, content.to])}`), ...leftOf(found).filter((one) => one.startsWith('link') || one.startsWith('table'))]
  }
  const join = (on: string, more = '') => `  - name: c\n    source: main.sales.customers\n    ${on}\n${more}`
  test('the columns on both sides, in any order and with several of them', () => {
    expect(linksOf(join('on: source.customer_id = c.id'))).toEqual(['Order → C: [{"object":"order","fields":["customer_id"]},{"object":"c","fields":["id"]}]'])
    expect(linksOf(join('on: c.id = source.customer_id AND c.land = source.land'))).toEqual(['Order → C: [{"object":"order","fields":["customer_id","land"]},{"object":"c","fields":["id","land"]}]'])
    expect(linksOf(join('using: [customer_id]'))).toEqual(['Order → C: [{"object":"order","fields":["customer_id"]},{"object":"c","fields":["customer_id"]}]'])
  })
  test('a column without a table is one of the joined table, and two of them are not guessed about', () => {
    expect(linksOf(join('on: source.customer_id = id'))).toEqual(['Order → C: [{"object":"order","fields":["customer_id"]},{"object":"c","fields":["id"]}]'])
    expect(linksOf(join('on: customer_id = customer_id'))).toEqual(['Order → C: [{"object":"order","fields":["customer_id"]},{"object":"c","fields":["customer_id"]}]'])
    expect(linksOf(join('on: o_custkey = c_custkey'))).toEqual(['link c: not_readable (nothing says in which table each column is)'])
  })
  test('a condition is no link, and one without any is none either', () => {
    expect(linksOf(join('on: source.day BETWEEN c.valid_from AND c.valid_to'))).toEqual(['link c: link_by_formula'])
    expect(linksOf(join('on: source.customer_id = c.id OR c.id = 1'))).toEqual(['link c: link_by_formula'])
    expect(linksOf(join('on: lower(source.mail) = c.mail'))).toEqual(['link c: link_by_formula'])
    expect(linksOf(join('rely: { at_most_one_match: true }'))).toEqual(['link c: not_readable (nothing says which columns belong together)'])
  })
  test('the table of a query, and what is joined to it', () => {
    expect(linksOf('  - name: c\n    source: SELECT id, count(*) AS n FROM x GROUP BY id\n    on: source.id = c.id\n    joins:\n      - { name: d, source: a.b.d, on: c.d_id = d.id }\n')).toEqual(['table c: made_table', 'link c: made_table', 'link c.d: made_table'])
  })
  test('the same table joined twice says what it is there', () => {
    const nation = (name: string) => `  - { name: ${name}, source: main.sales.nation, on: source.${name}_id = ${name}.id }\n`
    expect(linksOf(nation('bill_nation') + nation('ship_nation')).map((one) => one.split(':')[0])).toEqual(['Order → Nation (bill nation)', 'Order → Nation (ship nation)'])
  })
})

describe('a view on another view', () => {
  const below = (name: string, parts: Parts = {}) => view({ source: 'main.raw.orders', fields: '  - { name: net, expr: gross - tax }\n', measures: '  - { name: total, expr: SUM(net) }\n', root: 'filter: state != "gone"\n', ...parts }, `${name}.yaml`)
  const where = ' where state != "gone" and not is_missing(state)'
  const above = (expr: string, parts: Parts = {}) => view({ expr, source: 'main.gold.base', fields: '', ...parts }, 'above.yaml')
  test('uses its numbers and its fields, with its filter', () => {
    expect(inView([below('base'), above('MEASURE(source.total) / 2')])).toBe(`sum(gross - tax) / 2${where}`)
    expect(inView([above('MEASURE(total) + SUM(source.net)'), below('base')])).toBe(`sum(gross - tax) + sum(gross - tax)${where}`)
    expect(inView([below('base'), above('MEASURE(total)', { root: 'filter: net > 5\n' })])).toBe(`sum(gross - tax)${where} and gross - tax > 5`)
  })
  test('sees no column behind it, unless it passes all of them on', () => {
    expect(inView([below('base'), above('MEASURE(total) + SUM(gross)')])).toBe('not_in_file: base.gross')
    expect(inView([below('base', { fields: '  - expr: source.*\n' }), above('MEASURE(total) + SUM(gross)')])).toBe(`sum(net) + sum(gross)${where}`)
  })
  test('a file that is only called like the table of another one is no view below it', () => {
    expect(inView([view({}, 'orders.yaml'), view({ expr: 'SUM(net)' }, 'above.yaml')])).toBe('sum(net)')
    // a name of a file alone is not enough: somebody has to use a number of the view
    expect(inView([below('base'), above('SUM(net)')])).toBe('sum(net)')
  })
  test('two views that stand on each other', () => {
    const one = (name: string, source: string) => `create view a.b.${name} with metrics language yaml as $$\nsource: a.b.${source}\nmeasures:\n  - { name: x, expr: MEASURE(source.x) }\n$$;\n`
    const found = drafts([{ path: 'metrics.sql', text: one('p', 'q') + one('q', 'p') }], [])
    expect(leftOf(found)).toEqual(['table p: circle (a.b.q)', 'number x: circle (a.b.q)', 'number x: circle (a.b.q)'])
  })
  test('a join to a view, whose rows are no rows of a table', () => {
    const sql = { path: 'metrics.sql', text: 'create view main.gold.base with metrics language yaml as $$\nsource: a.b.c\nmeasures:\n  - { name: n, expr: COUNT(1) }\n$$' }
    expect(leftOf(drafts([sql, view({ joins: '  - { name: b, source: main.gold.base, on: source.id = b.id }\n' })], []))).toEqual(['table b: made_table', 'link b: made_table'])
  })
})

describe('the files', () => {
  test('SQL with several views, other commands and other texts in $$', () => {
    const text = `-- notes\nselect 1;\ncreate function f() returns int language python as $$ return 1 $$;\nALTER VIEW one AS\n$$\nversion: 1.1\nsource: a.b.orders\nmeasures:\n  - { name: n, expr: COUNT(1) }\n$$;\ncreate or replace view \`my\`.\`two\` (n comment 'How many') with metrics language yaml as $$\nsource: a.b.lines\nmeasures:\n  - { name: m, expr: SUM(pieces) }\n$$`
    expect(formatOf([{ path: 'metrics.sql', text }])).toBe('databricks')
    expect(saysOf(drafts([{ path: 'metrics.sql', text }], []))).toEqual([['N', 'count()', null, null], ['M', 'sum(pieces)', null, null]])
  })
  test('a mistake in the YAML of an SQL file is named by its line in that file', () => {
    const read = readModel([{ path: 'm.sql', text: 'create view v with metrics language yaml as $$\nsource: a\n$$;\n\ncreate view w with metrics language yaml as $$\nsource: a.b.c\nmeasures:\n  - { name: n, expr: COUNT(1)\n  - b\n$$' }])
    expect(read).toMatchObject({ ok: false, code: 'not_readable', file: 'm.sql' })
    expect((read as { line?: number }).line).toBe(9)
  })
  test('which files of a folder are read', () => {
    expect(['a/orders.yaml', 'metric_views/b.sql', 'orders_metrics.sql', 'x.metric_view.yml', 'models/orders.sql', 'a.py'].filter(isModelFile)).toEqual(['a/orders.yaml', 'orders_metrics.sql', 'x.metric_view.yml'])
  })
  test('another version, and a file that is no view', () => {
    expect(readModel([{ path: 'v.yaml', text: 'version: 2.0\nsource: a\nmeasures: []' }])).toMatchObject({ ok: false, code: 'other_version' })
    expect(readModel([{ path: 'v.yaml', text: 'a: 1' }], 'databricks')).toMatchObject({ ok: false, code: 'not_a_model' })
    expect(leftOf(drafts([view({}), { path: 'readme.yaml', text: 'about: this folder' }], []))).toEqual(['other readme.yaml: no_part'])
  })
  test('words of a newer version are listed', () => {
    expect(leftOf(drafts([view({ root: 'owner: somebody\n', joins: '  - { name: c, source: a.b.c, on: source.c_id = c.id, hint: fast }\n', fields: '  - { name: f, expr: f, color: red }\n' })], []))).toEqual(['other view.owner: unknown (owner)', 'other joins.c.hint: unknown (hint)', 'other fields.f.color: unknown (color)'])
  })
  test('the day of a view with one, and with several', () => {
    const days = (fields: string) => { const found = drafts([view({ expr: 'SUM(a)', fields })], []); const at = found.numbers.findIndex(({ name }) => name === 'X'); return [saysOf(found)[at]![3], found.numbers[at]!.notes] }
    expect(days('  - { name: order_date, expr: ordered }\n')).toEqual(['ordered', []])
    expect(days("  - { name: month, expr: \"date_trunc('MONTH', ordered)\" }\n")).toEqual(['ordered', []])
    expect(days('  - { name: p, expr: paid, format: { type: date } }\n  - { name: day, expr: ordered }\n')).toEqual([null, [{ code: 'which_day', name: 'paid, ordered' }]])
    expect(days('  - { name: updated, expr: changed }\n')).toEqual([null, []])
  })
})
