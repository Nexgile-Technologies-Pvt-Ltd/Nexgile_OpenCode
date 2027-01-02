import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { filesIn, KNOWN, numbersByName, SHOP, shopFor, shopSource, worthOf } from '../../../bench/models/index.ts'
import { draftFromModel, readModel, type ModelDrafts, type ModelFile, type WhyCode } from '../index.ts'

const drafts = (files: readonly ModelFile[], tables = shopSource()): ModelDrafts => {
  const read = readModel(files)
  if (!read.ok) throw new Error(read.message)
  expect(read.model.format).toBe('snowflake')
  return draftFromModel({ model: read.model, ref: 'shop', readAt: '2027-01-04', tables })
}
const leftOf = ({ left }: ModelDrafts) => left.map(({ kind, name, why }) => `${kind} ${name}: ${why.code}${why.name === undefined ? '' : ` (${why.name})`}`)
const saysOf = ({ finds }: ModelDrafts) => finds.filter(({ kind }) => kind === 'number').map(({ content }) => [content.title, content.formula, content.where ?? null, content.day ?? null])

const files = filesIn('snowflake')
const shop = drafts(files)
const numbers = numbersByName(shop)

describe('the made-up shop', () => {
  test('75 numbers give what Snowflake gives', () => {
    const wrong: string[] = []
    for (const [name, known] of Object.entries(KNOWN.snowflake)) {
      const number = numbers.get(name)
      if (!number) { wrong.push(`${name} did not come in`); continue }
      const value = worthOf(number.content, shopFor(number).shop[number.object.table.replace('public.', '') as keyof typeof SHOP].rows, number.columnOf)
      if (value === null || Math.abs(value - Number(known)) > 1e-9 * Math.max(1, Math.abs(Number(known)))) wrong.push(`${name}: ${number.content.formula} where ${number.content.where} gives ${value}, and Snowflake ${known}`)
    }
    expect(wrong).toEqual([])
    expect(Object.keys(KNOWN.snowflake)).toHaveLength(75)
    expect([...numbers.keys()].filter((name) => !Object.hasOwn(KNOWN.snowflake, name))).toEqual([])
  })

  test('what did not come in stands in the list with its reason', () => {
    expect(leftOf(shop)).toEqual([
      'other shop_sales: description: about_all', 'other shop_sales: sql_generation: orders', 'other minimum: parameter (minimum)', 'field orders_per_customer: by_group', 'question Which month had the most turnover?: question',
      'filter orders.is_late: filter_alone', 'other orders.with_tax: private: rights', 'other orders: sample values of 2 fields: sample_values', 'filter orders.only_gifts: filter_alone', 'other customers.customer_name: tags: settings', 'table best_orders: made_table',
      ...['size_class', 'is_late', 'is_web', 'order_month', 'rebate', 'after_rebate', 'with_tax'].map((name) => `field orders.${name}: made_field`), 'field lines.line_total: made_field', 'field lines.margin_of_line: made_field', 'field customers.spent: made_field', 'field best_orders.best: made_table',
      'link orders_to_prices: link_by_formula', 'link orders_to_stores: link_without_end',
      'number one_of_ten_orders: function (percentile_disc)', 'number open_balance: not_over_days', 'number turnover_by_second_link: other_link', 'number turnover_over_minimum: parameter (minimum)', 'number running_turnover: over_rows', 'number states: list',
      'number turnover_companies: several_tables (orders, customers)', 'number turnover_any_case: any_case', 'number good_or_bad: own_result', 'number whole_euros: changes_values (number)', 'number full_rows: function (count(orders.*))', 'number broken: not_readable (")" is missing, it ends too early)',
      'number average_spent: by_group', 'number average_best: made_table', 'number moving_average: over_rows', 'number average_per_customer: by_group', 'number average_of_groups: by_group', 'number physical: not_in_file (orders.shipping)', 'number nothing_known: not_in_file (budget)',
      'number round_and_round: circle (round_and_round)', 'number round_and_square: circle (round_and_square)', 'number turnover_per_customer: several_tables (Order, Customer)',
    ])
  })

  test('every part of the file is in an entry or in the list', () => {
    const root = parse(files[0]!.text) as { tables: Record<string, unknown[]>[]; metrics: unknown[]; relationships: unknown[]; facts: unknown[] }
    const sum = (...lists: string[]) => root.tables.reduce((all, table) => all + lists.reduce((own, list) => own + (table[list]?.length ?? 0), 0), 0)
    const { counts, finds } = shop
    expect([counts.tables.there, counts.fields.there, counts.links.there, counts.numbers.there]).toEqual([root.tables.length, sum('dimensions', 'time_dimensions', 'facts') + root.facts.length, root.relationships.length, sum('metrics') + root.metrics.length])
    for (const one of Object.values(counts)) expect(one.taken + one.left).toBe(one.there)
    expect(['object', 'link', 'number'].map((wanted) => finds.filter(({ kind }) => kind === wanted).length)).toEqual([counts.tables.taken, counts.links.taken, counts.numbers.taken])
  })

  test('an object has the words, the key and the fields of its table', () => {
    const orders = shop.finds.find(({ content }) => content.id === 'order')!.content as unknown as { fields: Record<string, unknown> } & Record<string, unknown>
    expect(orders).toMatchObject({ title: 'Order', table: 'public.orders', key: ['id'], description: 'One row for each order', questions: { connection: 'shop', also: ['purchases', 'Aufträge'] } })
    expect(orders.fields).toMatchObject({
      state: { type: 'string', description: 'How far the order is', also: ['status'] }, country: { title: 'Land', also: ['country of delivery'] }, total: { title: 'Amount', format: 'decimal', description: 'What the customer pays, in euros' },
      ordered_on: { title: 'Ordered day', format: 'date' }, tax: { title: 'Tax amount' },
    })
    // single values of a source are never kept, also not when a file has them
    expect(JSON.stringify(shop.finds)).not.toContain('returned, open')
    expect(JSON.stringify(shop)).not.toContain('sample_values: [')
  })

  test('the links join the columns behind the fields', () => {
    expect(shop.finds.filter(({ kind }) => kind === 'link').map(({ content }) => [content.title, content.from, content.to, content.many])).toEqual([
      ['Order → Customer', { object: 'order', fields: ['customer_id'] }, { object: 'customer', fields: ['id'] }, 'from'],
      ['Line → Order', { object: 'line', fields: ['order_id'] }, { object: 'order', fields: ['id'] }, 'from'],
      ['Line → Product', { object: 'line', fields: ['product_id'] }, { object: 'product', fields: ['id'] }, 'from'],
    ])
  })

  test('a number has its words, and a hidden one says so', () => {
    expect(numbers.get('TURNOVER')!.content).toMatchObject({ title: 'Turnover', formula: 'sum(total)', also: ['sales', 'revenue', 'Umsatz'], description: 'What customers ordered, in euros', source: { place: 'tables.orders.metrics.TURNOVER', quote: 'SUM(total)' } })
    expect(numbers.get('net_turnover_hidden')!.notes.map(({ code }) => code)).toEqual(['hidden', 'which_day'])
    expect(numbers.get('basket_rounded')!.notes).toContainEqual({ code: 'rounded', name: '2 places' })
    expect((numbers.get('customer_count')!.content as { day?: string }).day).toBe('since')
  })
})

describe('the examples of others', () => {
  const one = (name: string) => drafts(filesIn('public/snowflake').filter(({ path }) => path === name), [])
  test('the example of the guide of Snowflake, in the older form', () => {
    const found = one('revenue_timeseries.yaml')
    expect(found.counts).toEqual({ tables: { there: 4, taken: 4, left: 0 }, fields: { there: 13, taken: 11, left: 2 }, links: { there: 2, taken: 2, left: 0 }, numbers: { there: 4, taken: 3, left: 1 } })
    // "default_aggregation" says how a fact is added up
    expect(saysOf(found)).toEqual([['Daily revenue', 'sum(revenue)', null, 'date'], ['Daily cogs', 'sum(cogs)', null, 'date'], ['Daily forecasted revenue', 'sum(forecasted_revenue)', null, 'date']])
    expect(leftOf(found)).toEqual([
      'question daily cumulative expenses in 2023 dec: question', 'question For each month, what was the lowest daily revenue and on what date did that lowest revenue occur?: question',
      'other product: sample values of 1 field: sample_values', 'other region: sample values of 1 field: sample_values', 'other product_dimension.product_line: cortex_search_service_name: settings',
      'field daily_revenue.daily_profit: made_field', 'field daily_revenue.daily_forecast_abs_error: made_field', 'number daily_forecast_abs_error: function (abs)',
    ])
  })
  test('three semantic views that an open converter has for its tests', () => {
    expect(saysOf(one('cortex_sales.yaml'))).toEqual([['Total amount', 'sum(AMOUNT)', null, 'ORDER_DATE']])
    expect(saysOf(one('cfo_cockpit.yaml'))).toEqual([['Booking amount', 'sum(amount)', null, 'close_date']])
    const tpcds = one('tpcds.yaml')
    expect(tpcds.counts).toEqual({ tables: { there: 5, taken: 5, left: 0 }, fields: { there: 31, taken: 30, left: 1 }, links: { there: 4, taken: 4, left: 0 }, numbers: { there: 5, taken: 3, left: 2 } })
    expect(leftOf(tpcds)).toEqual(['other tpcds_retail_model: description: about_all', 'field customer.customer_full_name: unreadable_field', 'number customer_lifetime_value: several_tables (Store sale, Customer)', 'number store_productivity: several_tables (Store sale, Store)'])
  })
  test('all of them at once', () => {
    const all = drafts(filesIn('public/snowflake'), [])
    expect([all.counts.tables.there, all.counts.numbers.there]).toEqual([12, 11])
  })
})

/** One table with these parts, and what becomes of the number `x`. */
const view = (parts: { expr?: string; dimensions?: string; facts?: string; metrics?: string; table?: string; root?: string }): ModelFile => ({
  path: 'view.yaml',
  text: `name: v\ntables:\n  - name: o\n    base_table: { database: D, schema: PUBLIC, table: ORDERS }\n${parts.table ?? ''}    dimensions:\n      - { name: s, expr: s, data_type: VARCHAR }\n${parts.dimensions ?? ''}    facts:\n      - { name: a, expr: a, data_type: "NUMBER(12,2)" }\n${parts.facts ?? ''}    metrics:\n      - { name: good, expr: COUNT(*) }\n${parts.expr === undefined ? '' : `      - name: x\n        expr: ${JSON.stringify(parts.expr)}\n`}${parts.metrics ?? ''}${parts.root ?? ''}`,
})
const becomes = (parts: Parameters<typeof view>[0] | string): string => {
  const found = drafts([view(typeof parts === 'string' ? { expr: parts } : parts)], [])
  const number = found.finds.find(({ kind, content }) => kind === 'number' && content.id === 'x')?.content
  const why = found.left.find(({ kind, name }) => kind === 'number' && name === 'x')?.why
  return number ? `${number.formula as string}${number.where === undefined ? '' : ` where ${number.where as string}`}` : `${why?.code as WhyCode}${why?.name === undefined ? '' : `: ${why.name}`}`
}

describe('what a name means', () => {
  test('a field counts before the column of its name, and in its own formula the name is the column', () => {
    expect(becomes({ expr: "COUNT_IF(state = 'A')", dimensions: '      - { name: state, expr: "IFF(s = \'x\', \'A\', state)" }\n' })).toBe('count() where s == "x" or state == "A"')
    expect(becomes({ expr: 'SUM(b)', facts: '      - { name: b, expr: a * 2 }\n' })).toBe('sum(a * 2)')
    expect(becomes({ expr: 'SUM(x)' })).toBe('sum(x)')
    expect(becomes({ expr: 'SUM(x)', facts: '      - { name: x, expr: a + 1 }\n' })).toBe('sum(a + 1)')
    expect(becomes('SUM(never_named)')).toBe('sum(never_named)')
  })
  test('big and small letters are the same, and the first spelling counts', () => {
    expect(becomes({ expr: "SUM(IFF(S = 'x', O.A, 0))" })).toBe('sum(a) where s == "x"')
  })
  test('a number of a number, and one that is added up again', () => {
    expect(becomes('good * 2')).toBe('count() * 2')
    expect(becomes('o.good / NULLIF(o.good, 0)')).toBe('count() / count()')
    expect(becomes('SUM(good)')).toBe('by_group')
    expect(becomes({ expr: 'SUM(f)', facts: '      - { name: f, expr: COUNT(other.id) }\n' })).toBe('by_group')
  })
  test('two fields with one name are not guessed about, and two that say the same are one', () => {
    expect(becomes({ expr: 'SUM(f)', facts: '      - { name: f, expr: a }\n      - { name: F, expr: b }\n' })).toBe('twice: f')
    expect(becomes({ expr: 'SUM(f)', facts: '      - { name: f, expr: b }\n      - { name: F, expr: b }\n' })).toBe('sum(b)')
  })
  test('fields that are made of each other', () => {
    expect(becomes({ expr: 'SUM(f)', facts: '      - { name: f, expr: g + 1 }\n      - { name: g, expr: f + 1 }\n' })).toBe('circle')
  })
  const other = (expr: string) => becomes({ expr, root: 'metrics:\n  - { name: over_all, expr: SUM(o.a) }\n  - { name: both, expr: "over_all + good" }\n  - name: y\n    expr: both * 2\n' })
  test('a number of the whole view is not seen from inside of a table', () => {
    expect(other('SUM(p.a)')).toBe('not_in_file: p.a')
    expect(other('SUM(a.b.c)')).toBe('not_in_file: a.b.c')
  })
  test('the older default way to add a fact up, and a number of the same name that somebody wrote', () => {
    const facts = (aggregation: string) => `      - { name: x, expr: a * 2, default_aggregation: ${aggregation} }\n`
    expect(['sum', 'avg', 'AVG', 'min', 'max', 'count', 'count_distinct', 'median'].map((aggregation) => becomes({ facts: facts(aggregation) }))).toEqual(['sum(a * 2)', 'average(a * 2)', 'average(a * 2)', 'min(a * 2)', 'max(a * 2)', 'count() where not is_missing(a)', 'changes_values: count(distinct …)', 'median(a * 2)'])
    expect(becomes({ facts: facts('sum'), expr: 'MAX(x)' })).toBe('max(a * 2)')
  })
})

describe('the SQL of Snowflake', () => {
  test.each([
    ["COUNT_IF(s LIKE 'a\\\\%')", 'function: like with a backslash'], ["COUNT_IF(s = 'it\\'s')", 'count() where s == "it\'s"'], ['SUM(a::DECIMAL)', 'changes_values: decimal'], ['SUM(a)::DECIMAL', 'sum(a)'], ['SUM(a)::VARCHAR', 'no_number'],
    ['COUNT(o.*)', 'function: count(o.*)'], ['COUNT(DISTINCT s, a)', 'function: count over several fields'], ['SUM(DISTINCT a)', 'function: sum'], ["COUNT_IF(ENDSWITH(s, 'x'))", 'function: endswith'], ["COUNT_IF(s = '')", 'changes_values: an empty text is no value here'],
    ["COUNT_IF(DATE_TRUNC('hour', t) = '2026-01-01')", 'function: date_trunc hour'], ["COUNT_IF(DATE_TRUNC(mm, t) = '2026-01-01')", 'count() where t >= 2026-01-01 and t < 2026-02-01'], ['COUNT_IF(d >= DATEADD(month, -1, CURRENT_DATE))', 'function: dateadd'],
    ["SUM(DECODE(s, 'x', a, 'y', a * 2))", 'sum(a, s == "x") + sum(a * 2, s == "y")'], ['COUNT_IF(NOT EQUAL_NULL(s, r))', 'count() where not (s == r or (is_missing(s) and is_missing(r)))'], ['(SELECT 1)', 'query_inside'], ['', 'not_readable: it is empty'], ['COUNT(*) OVER ()', 'over_rows'],
  ])('%s', (expr, gives) => { expect(becomes(expr)).toBe(gives) })
})

describe('links', () => {
  const links = (relation: string, { left = '', right = '' } = {}) => {
    const text = `tables:\n  - name: o\n    base_table: { table: orders }\n${left}    dimensions: [{ name: day, expr: "ordered_at::date" }]\n  - name: c\n    base_table: { table: customers }\n${right}    dimensions: [{ name: number, expr: id }]\nrelationships:\n${relation}`
    const found = drafts([{ path: 'v.yaml', text }], [])
    return [...found.finds.filter(({ kind }) => kind === 'link').map(({ content }) => `${content.title as string}: ${content.many as string}`), ...leftOf(found).filter((line) => line.startsWith('link'))]
  }
  const to = (name: string, columns: string, more = '') => `  - name: ${name}\n    left_table: o\n    right_table: C\n${more}    relationship_columns: [${columns}]\n`
  const KEY = '    primary_key: { columns: [number] }\n'
  const plain = '{ left_column: customer, right_column: number }'
  test('how many rows belong to one comes from the keys, and from the word of the older form', () => {
    expect(links(to('l', plain), { right: KEY })).toEqual(['O → C: from'])
    expect(links(to('l', plain), { right: '    unique_keys: [{ columns: [id] }]\n' })).toEqual(['O → C: from'])
    expect(links(to('l', plain), { left: '    primary_key: { columns: [customer] }\n', right: KEY })).toEqual(['O → C: none'])
    // nobody says that the other side is there once, and Snowflake takes it as many to many then
    expect(links(to('l', plain))).toEqual(['O → C: both'])
    expect(links(to('l', plain, '    relationship_type: many_to_one\n    join_type: left_outer\n'))).toEqual(['O → C: from'])
  })
  test('two links between the same tables have the names that the view gives them', () => {
    expect(links(to('order_to_payer', plain) + to('order_to_receiver', '{ left_column: receiver, right_column: number }'), { right: KEY })).toEqual(['O → C (order to payer): from', 'O → C (order to receiver): from'])
  })
  test('the newest row before a day, and a span, are no equal keys', () => {
    expect(links(to('l', `${plain}, { left_column: day, right_column: from, type: asof }`))).toEqual(['link l: link_by_formula'])
    expect(links(to('l', '{ left_column: day, right_column: from, type: range, right_range: { start_column: from, end_column: until } }'))).toEqual(['link l: link_by_formula'])
    expect(links('  - name: l\n    left_table: o\n    right_table: gone\n  - { left_table: o, right_table: c }\n')).toEqual(['link l: link_without_end', 'link o → c 2: link_by_formula'])
  })
})

describe('the file itself', () => {
  const read = (text: string, path = 'v.yaml') => readModel([{ path, text }])
  test('a field of a newer version is said and does not vanish', () => {
    expect(leftOf(drafts([view({ root: 'new_part: [1]\n' })], []))).toContain('other file.new_part: unknown (new_part)')
    expect(leftOf(drafts([view({ facts: '      - { name: f, expr: a, colour: red }\n' })], []))).toContain('other tables.o.facts.f.colour: unknown (colour)')
  })
  test('the SQL of a view says how its YAML is made', () => {
    const answer = read('-- my view\ncreate or replace semantic view shop as\n  tables (orders as o)', 'view.sql')
    expect(answer.ok ? null : [answer.code, answer.message]).toEqual(['not_a_model', "This is the SQL that makes a semantic view. Bring in its YAML: select system$read_yaml_from_semantic_view('<name of the view>')."])
  })
  test('a text in quotes goes on at the beginning of a line, as in the files of Snowflake, and a real mistake has its line', () => {
    const text = (sql: string) => `name: v\ntables:\n  - name: o\n    base_table: { table: orders }\nverified_queries:\n  - name: q\n    question: "How\nmany?"\n    sql: ${sql}\n`
    expect(leftOf(drafts([{ path: 'v.yaml', text: text("'select\n1'") }], []))).toEqual(['question How many?: question'])
    const answer = read(`${text('"select 1"')}metrics:\n  - name: a\n   expr: b\n`)
    expect(answer.ok ? null : [answer.code, answer.file, answer.line]).toEqual(['not_readable', 'v.yaml', 12])
  })
  test('a table from a query, one from another view, and one that lies nowhere', () => {
    const text = 'imports: [{ name: base_view }]\ntables:\n  - name: a\n    base_table: { definition: "select * from D.PUBLIC.ORDERS" }\n  - name: b\n    base_table: { definition: "select id from orders where paid" }\n  - { name: c, dimensions: [{ name: d }] }\nmetrics: [{ name: x, expr: COUNT(c.d) }]\n'
    const found = drafts([{ path: 'v.yaml', text }], [])
    expect(found.finds.map(({ content }) => content.table)).toEqual(['D.PUBLIC.ORDERS'])
    expect(leftOf(found)).toEqual(['other base_view: another_file (base_view)', 'table b: made_table', 'table c: another_file (c)', 'field c.d: another_file (c)', 'number x: another_file (c)'])
    expect(leftOf(drafts([{ path: 'v.yaml', text: 'tables: [{ name: c }, { base_table: { table: x } }, { name: e, base_table: {} }]' }], []))).toEqual(['table c: not_readable (nothing says where the table lies)', 'table a table without a name: not_readable (it has no name)', 'table e: made_table'])
  })
  test('two views over one table, each with other letters, become one object', () => {
    const one = (path: string, table: string, column: string) => ({ path, text: `tables:\n  - name: ${table}\n    base_table: { database: d, schema: s, table: ${table} }\n    facts: [{ name: amount, expr: ${column} }]\n    metrics: [{ name: ${path.slice(0, 1)}, expr: SUM(amount) }]\n` })
    const found = drafts([one('a.yaml', 'ORDERS', 'TOTAL'), one('b.yaml', 'orders', 'total'), { path: 'notes.yaml', text: 'hello: there' }], [])
    expect(found.finds.map(({ kind, content }) => `${kind} ${content.title as string}${kind === 'number' ? `: ${content.formula as string}` : ''}`)).toEqual(['object Order', 'number A: sum(TOTAL)', 'number B: sum(TOTAL)'])
    expect(leftOf(found)).toEqual(['other notes.yaml: no_part'])
  })
})
