import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { filesIn, KNOWN, numbersByName, SHOP, shopFor, shopSource, worthOf } from '../../../bench/models/index.ts'
import { draftFromModel, readModel, type ModelFile } from '../index.ts'

const AT = '2027-01-04'
const model = (files: readonly ModelFile[]) => { const read = readModel(files); if (!read.ok) throw new Error(read.message); return read.model }
const draft = (files: readonly ModelFile[], tables = shopSource()) => draftFromModel({ model: model(files), ref: 'shop', readAt: AT, tables })
const yaml = (text: string, path = 'model.yml'): ModelFile => ({ path, text })

const files = filesIn('dbt')
const shop = draft(files)
const numbers = numbersByName(shop)
const leftOf = ({ left }: ReturnType<typeof draft>) => left.map(({ kind, name, why }) => `${kind} ${name}: ${why.code}${why.name === undefined ? '' : ` (${why.name})`}`)

describe('the made-up shop', () => {
  test('73 numbers give what dbt gives', () => {
    const wrong: string[] = []
    for (const [name, known] of Object.entries(KNOWN.dbt)) {
      const number = numbers.get(name)
      if (!number) { wrong.push(`${name} did not come in`); continue }
      const rows = shopFor(number).shop[number.object.table.replace('public.', '') as keyof typeof SHOP].rows
      const value = worthOf(number.content, rows, number.columnOf)
      if (value === null || Math.abs(value - Number(known)) > 1e-9 * Math.max(1, Math.abs(Number(known)))) wrong.push(`${name}: ${number.content.formula} where ${number.content.where} gives ${value}, and dbt ${known}`)
    }
    expect(wrong).toEqual([])
    expect(Object.keys(KNOWN.dbt)).toHaveLength(73)
    // and nothing else came in without somebody knowing what it should be
    expect([...numbers.keys()].filter((name) => !Object.hasOwn(KNOWN.dbt, name))).toEqual([])
  })

  test('what did not come in stands in the list with its reason', () => {
    expect(leftOf(shop)).toEqual([
      'field orders.size_of_order: made_field', 'field orders.is_late: made_field', 'field orders.week_of_order: made_field',
      'question Turnover by month: question',
      'other orders.id: 2 tests: test',
      'number switched_off: switched_off',
      'number running_sales: over_time', 'number top_price: function (percentile)',
      'number Turnover since January: over_time', 'number Growth to last month: over_time', 'number visit_to_order: conversion', 'number median_order: function (median)', 'number balance: not_over_days',
      'number turnover_rounded: function (round)', 'number turnover_of_companies: several_tables (orders, customers)', 'number turnover_of_target: macro (var("home_country"))', "number turnover_by_macro: macro (only_active('orders'))",
      'number turnover_week: function (extract)', 'number no_such_measure: not_in_file (gone)', 'number circle: circle (circle)', 'number stock_value: function (greatest)',
    ])
  })

  test('every part of the files is in an entry or in the list', () => {
    const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : []) as Record<string, unknown>[]
    const there = { tables: 0, numbers: 0, entities: 0 }
    const used = new Set<string>()
    for (const { text } of files) {
      const root = parse(text) as Record<string, unknown>
      for (const metric of [...list(root.metrics), ...list(root.models).flatMap(({ metrics }) => list(metrics))]) {
        there.numbers++
        for (const [, name] of JSON.stringify(metric.type_params ?? {}).matchAll(/"(?:measure|numerator|denominator|name|base_measure|conversion_measure)":"([^"]+)"/g)) used.add(name!)
      }
    }
    for (const { text } of files) {
      const root = parse(text) as Record<string, unknown>
      there.tables += list(root.semantic_models).length + list(root.models).filter(({ semantic_model: own }) => own).length
      for (const semantic of list(root.semantic_models)) there.numbers += list(semantic.measures).filter(({ name, create_metric: makes }) => makes || !used.has(String(name))).length
      for (const entities of [...list(root.semantic_models).map(({ entities }) => list(entities)), ...list(root.models).map(({ columns }) => list(columns).flatMap(({ entity }) => (entity ? [entity as Record<string, unknown>] : [])))]) there.entities += entities.filter(({ type }) => type === 'foreign').length
    }
    const { counts } = shop
    expect([counts.tables.there, counts.numbers.there, counts.links.there]).toEqual([there.tables, there.numbers, there.entities])
    for (const one of Object.values(counts)) expect(one.taken + one.left).toBe(one.there)
    expect(shop.finds.filter(({ kind }) => kind === 'number')).toHaveLength(counts.numbers.taken)
    expect(shop.finds.filter(({ kind }) => kind === 'object')).toHaveLength(counts.tables.taken)
    expect(shop.finds.filter(({ kind }) => kind === 'link')).toHaveLength(counts.links.taken)
  })

  test('an object lies in the connected source, with the words of the model', () => {
    const orders = shop.finds.find(({ content }) => content.id === 'orders')!.content as unknown as { fields: Record<string, Record<string, unknown>> } & Record<string, unknown>
    expect(orders).toMatchObject({
      title: 'Orders', table: 'public.orders', key: ['id'], description: 'Every order of the shop, also those that were cancelled.', questions: { connection: 'shop', also: ['purchases', 'Bestellungen'] },
      source: [{ kind: 'database', ref: 'shop', place: 'public.orders' }, { kind: 'code', ref: 'shop', place: 'semantic_models.orders' }],
    })
    expect(orders.fields.state).toMatchObject({ type: 'string', description: 'Where the order stands.' })
    expect(orders.fields.total).toMatchObject({ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] })
    expect(shop.unmatched).toEqual([])
  })

  test('a number has its words, its day and its formula as it stood in the file', () => {
    expect(numbers.get('turnover')!.content).toMatchObject({
      title: 'Turnover', object: 'orders', formula: 'sum(total)', where: 'state != "cancelled" and not is_missing(state)', day: 'ordered_at', also: ['revenue', 'Umsatz'], description: 'What was ordered and not cancelled.',
      source: { kind: 'code', ref: 'shop', place: 'metrics.turnover', quote: "sum(total) where {{ Dimension('order__state') }} <> 'cancelled'", read_at: AT },
    })
  })

  test('two numbers with one name in two folders both come in, and each says so', () => {
    expect(['orders.yml same_name', 'order_lines.yml same_name'].map((name) => [numbers.get(name)!.content.formula, numbers.get(name)!.notes])).toEqual([
      ['sum(total)', [{ code: 'same_name', name: 'models/lines/order_lines.yml metrics.same_name' }]],
      ['sum(quantity)', [{ code: 'same_name', name: 'models/orders/orders.yml metrics.same_name' }]],
    ])
  })
})

describe('the examples of others', () => {
  test('the files of dbt 2.0 and what dbt itself makes of them say the same', () => {
    const [events, manifest] = filesIn('public/dbt') as [ModelFile, ModelFile]
    const say = (one: ReturnType<typeof draft>) => one.finds.filter(({ kind }) => kind === 'number').map(({ content }) => [content.title, content.formula, content.where ?? null, content.day]).sort()
    const fromFile = draft([events], [])
    expect(say(fromFile)).toEqual([
      ['Events', 'count()', 'not is_missing(event_id)', 'event_date'], ['Paid revenue', 'sum(amount)', 'status == "paid"', 'event_date'], ['Revenue per event', 'sum(amount) / count(not is_missing(event_id))', null, 'event_date'],
      ['Total revenue', 'sum(amount)', null, 'event_date'], ['Users', 'count_different(user_id)', null, 'event_date'],
    ])
    expect(say(draft([manifest], []))).toEqual(say(fromFile))
    expect(fromFile.left).toEqual([])
    // together they are one model and not two
    const both = draft([events, manifest], [])
    expect(say(both)).toEqual(say(fromFile))
    expect(leftOf(both)).toEqual(['other events.yml: in_manifest (semantic_manifest.json)'])
    expect(both.unmatched).toEqual([{ id: 'events', table: 'Event', lies: 'OSSIE_TEST.PUBLIC.events', fits: [] }])
  })
})

const ORDERS = `
semantic_models:
  - name: orders
    model: ref('orders')
    defaults: { agg_time_dimension: ordered_on }
    entities: [{ name: order, type: primary, expr: id }]
    dimensions:
      - { name: ordered_on, type: time, type_params: { time_granularity: day } }
      - { name: state, type: categorical }
    measures:
      - { name: total, agg: sum }
metrics:
`
const metric = (text: string) => { const made = draft([yaml(`${ORDERS}  - ${text}`)]); const number = made.numbers.find(({ place }) => place.at === 'metrics.n'); return number ? `${String(made.finds[number.find]!.content.formula)}${made.finds[number.find]!.content.where ? ` where ${String(made.finds[number.find]!.content.where)}` : ''}${number.notes.map(({ code, name }) => ` [${code}${name ? ` ${name}` : ''}]`).join('')}` : leftOf(made).filter((one) => one.startsWith('number')).join() }

describe('a file that is not as one expects', () => {
  test('macros and variables that nobody resolved', () => {
    const filter = (text: string) => metric(`{ name: n, type: simple, type_params: { measure: total }, filter: ${JSON.stringify(text)} }`)
    expect(filter("{{ Dimension('order__state') }} = 'paid'")).toBe('sum(total) where state == "paid"')
    expect(filter("state = 'paid'")).toBe('sum(total) where state == "paid"')
    expect(filter("{{ Dimension('order__state') }} = '{{ var(\"s\") }}'")).toBe('number n: macro (var("s"))')
    expect(filter("{{ env_var('X') }} = 'paid'")).toBe("number n: macro (env_var('X'))")
    expect(filter("{% if target.name == 'prod' %} {{ Dimension('order__state') }} = 'paid' {% endif %}")).toBe("number n: macro ({% if target.name == 'prod' %})")
    expect(filter("{{ Metric('total', group_by=['order']) }} > 5")).toBe("number n: own_result (Metric('total', group_by=['order']))")
    expect(filter("{{ TimeDimension('order__ordered_on', 'hour') }} > '2026-01-01'")).toBe('number n: time_of_day')
    expect(filter("{{ Dimension('order__gone') }} = 1")).toBe('number n: several_tables (order__gone)')
    expect(filter("{{ TimeDimension('metric_time', 'month') }} = '2026-10-01'")).toBe('sum(total) where ordered_on >= 2026-10-01 and ordered_on < 2026-11-01')
    // a name of a column cannot be a name of this machine
    expect(filter("{{ Dimension('order__constructor') }} = 1")).toBe('number n: several_tables (order__constructor)')
    expect(filter('constructor = 1')).toBe('number n: does_not_fit (its table has no column "constructor")')
  })
  test('what fills empty days is said where it changes a number', () => {
    expect(metric('{ name: n, type: simple, type_params: { measure: { name: total, fill_nulls_with: 0 } } }')).toBe('sum(total)')
    expect(metric('{ name: n, type: ratio, type_params: { numerator: total, denominator: total, fill_nulls_with: 0 } }')).toBe('sum(total) / sum(total) [empty_is 0]')
  })
  test('words of a newer version are listed', () => {
    expect(leftOf(draft([yaml(`${ORDERS}  - { name: n, type: simple, type_params: { measure: total }, tint: blue }\nplans: []`)]))).toEqual(['other file.plans: unknown (plans)', 'other metrics.n.tint: unknown (tint)'])
    expect(metric('{ name: n, type: forecast, type_params: { measure: total } }')).toBe('number n: unknown (forecast)')
  })
  test('wrong shapes come in as far as they can be read, and nothing breaks', () => {
    for (const text of ['metrics: [5, null, {}, { name: [] }]', 'semantic_models: [{ name: x, entities: 5, dimensions: { a: 1 }, measures: [null, { name: m }] }]', 'models: [{ name: x, semantic_model: true, columns: [{}, { name: a, entity: 7 }], metrics: 3 }]', `${ORDERS}  - { name: n, type: ratio }`, `${ORDERS}  - { name: n, type: derived, type_params: { expr: total, metrics: 1 } }`]) {
      const made = draft([yaml(text)])
      for (const one of Object.values(made.counts)) expect(one.taken + one.left).toBe(one.there)
    }
  })
  test('a file without a model, an empty one and one with a mistake say so', () => {
    expect(readModel([])).toMatchObject({ ok: false, code: 'empty' })
    expect(readModel([yaml('  \n')])).toMatchObject({ ok: false, code: 'empty', file: 'model.yml' })
    for (const text of ['a: 1', 'metrics: 5', '- 1', '"text"', '{}']) expect(readModel([yaml(text)])).toMatchObject({ ok: false, code: 'not_a_model' })
    expect(readModel([yaml('models: [{ name: x }]')])).toMatchObject({ ok: false, code: 'not_a_model' })
    const long = `${ORDERS}${Array.from({ length: 820 }, (_, at) => `  - { name: n${at}, type: simple, type_params: { measure: total } }`).join('\n')}`.split('\n')
    long[811] = '  - { name: "broken, type: simple }'
    expect(readModel([yaml(long.join('\n'), 'big/orders.yml')])).toMatchObject({ ok: false, code: 'not_readable', file: 'big/orders.yml', line: expect.any(Number) })
  })
  test('nothing in a file is run or looked up: tags, anchors without an end, and names of this machine are data', () => {
    const made = draft([yaml(`${ORDERS}  - { name: n, label: !!js/function "function(){ throw 1 }", type: simple, type_params: { measure: total } }\n  - { name: "../../etc/passwd", type: simple, type_params: { measure: total } }\n  - { name: __proto__, type: simple, type_params: { measure: total } }`)])
    expect(made.finds.filter(({ kind }) => kind === 'number').map(({ content }) => content.title)).toEqual(['function(){ throw 1 }', 'Etc passwd', 'Proto'])
    const bomb = `a: &a [x, x, x, x, x, x, x, x, x]\n${'bcdefghi'.split('').map((name, at) => `${name}: &${name} [${Array(9).fill(`*${'abcdefghi'[at]}`).join(', ')}]`).join('\n')}\nmetrics: *i`
    expect(readModel([yaml(bomb)])).toMatchObject({ ok: false, code: 'not_readable' })
  })
})

test('a file with 2,000 numbers is read and drafted in a part of ten seconds', () => {
  const text = `${ORDERS}${Array.from({ length: 2_000 }, (_, at) => `  - name: n${at}\n    label: Number ${at}\n    description: The turnover of the orders with the state s${at}.\n    type: simple\n    type_params: { measure: total }\n    filter: "{{ Dimension('order__state') }} = 's${at}' and {{ TimeDimension('order__ordered_on', 'month') }} >= '2026-01-01'"`).join('\n')}`
  const begin = performance.now()
  const made = draft([yaml(text)])
  expect(made.counts.numbers).toEqual({ there: 2_000, taken: 2_000, left: 0 })
  expect(performance.now() - begin).toBeLessThan(5_000)
})
