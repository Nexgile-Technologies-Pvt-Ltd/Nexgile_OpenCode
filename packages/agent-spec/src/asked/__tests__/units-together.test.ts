/** An ERP writes "500" and beside it "KG", "ST" or "L". "How much did we deliver?" adds all of them up, and the number looks right. */
import { describe, expect, test } from 'bun:test'
import { link, number, object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { isSurelyPricedPer } from '../../names/index.ts'
import { type Askable, askableOf, checkQuestion, pricedPer, unitsTogether, WHATEVER_UNIT, withPer, withUnits } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })
const decimal = (title: string, more: Field = {}): Field => ({ type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'], ...more })
const DAY = text('Delivered on', { format: 'date' })

const ROW = { no: key('Number'), matnr: key('Article'), land: text('Country'), day: DAY, menge: decimal('Quantity'), meins: text('Unit', { maxLength: 3 }), preis: decimal('Price'), faktor: decimal('Factor') }
interface Given { row?: Record<string, Field>; article?: Record<string, Field>; links?: MapForNumbers['links']; numbers?: MapForNumbers['numbers']; things?: MapForNumbers['things']; at?: string }
const world = ({ row = ROW, article = {}, links, numbers = {}, things = {}, at = 'erp' }: Given = {}): Askable => {
  const objects = { shipment: object('shipment', 'erp', ['no'], row), article: object('article', at, ['matnr'], { matnr: key('Article'), name: text('Name'), ...article }) }
  const across = Object.keys(things).length === 0 && at === 'erp' ? undefined : { things: Object.keys(things), connections: ['erp', at] }
  return askableOf({ objects, links: links ?? { a: link('a', 'shipment', 'matnr', 'article', 'matnr') }, numbers, things, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], across)
}
const asked = (query: string, askable: Askable) => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return { question: found.question, all: unitsTogether(query, found.question, askable) }
}
const said = (query: string, askable = world()): string[] => asked(query, askable).all.map(({ note }) => note)
const note = (quantity: string, unit = 'Unit', where = 'Shipments'): string => `"${quantity}" of "Shipments" is added up as it stands, whatever unit "${unit}" of "${where}" names.`
const ALL = 'select sum(menge) from shipment'
/** Two columns beside each other. A name of the map has only letters from a to z, and its title says it as the source does. */
const pair = (quantity: string, unit: string): string[] => beside({ [isPlain(quantity) ? quantity : 'q1']: decimal(quantity) }, { [isPlain(unit) ? unit : 'u1']: text(unit) })
const isPlain = (name: string): boolean => /^[a-z_]+$/i.test(name)
const beside = (quantity: Record<string, Field>, more: Record<string, Field>) => { const [[name]] = Object.entries(quantity) as [[string, Field]]; return said(`select sum(${name}) from shipment`, world({ row: { no: ROW.no, matnr: ROW.matnr, ...quantity, ...more } })) }

describe('quantities in several units', () => {
  test('are said with the answer, in every way to add them up', () => {
    for (const query of [
      ALL, 'select round(sum(menge), 1) from shipment', 'select sum(menge) * 2 from shipment', 'select avg(menge) from shipment', "select sum(menge) filter (where land = 'DE') from shipment", 'select land, sum(menge) from shipment group by land',
      'select land from shipment group by land having sum(menge) > 5', 'select a.name, sum(d.menge) from shipment d join article a on d.matnr = a.matnr group by a.name', "select sum(menge) from shipment where day >= '2026-12-01'",
    ]) expect([query, said(query)]).toEqual([query, [note('Quantity')]])
    expect(asked(ALL, world()).question.notes).toContain(note('Quantity'))
    expect(note('Quantity')).toContain(WHATEVER_UNIT)
  })
  test('are not, when the query looks at the unit, or takes each of them times something', () => {
    for (const query of [
      `${ALL} where meins = 'KG'`, 'select meins, sum(menge) from shipment group by meins', "select sum(menge) filter (where meins = 'KG') from shipment", 'select sum(menge * preis) from shipment', 'select sum(menge * faktor) from shipment', 'select sum(menge / faktor) from shipment',
      'select count(*) from shipment', 'select max(menge) from shipment', 'select no, menge from shipment', 'select sum(preis) from shipment',
    ]) expect([query, said(query)]).toEqual([query, []])
  })
  test('depends on what the map says of both', () => {
    const others = (row: Record<string, Field>): string[] => said(ALL, world({ row: { ...ROW, ...row } }))
    expect(others({ meins: text('Unit', { enum: ['KG'] }) })).toEqual([])
    expect(others({ meins: text('Unit', { enum: ['KG', 'ST'] }) })).toEqual([note('Quantity')])
    expect(others({ menge: decimal('Quantity in kg') })).toEqual([])
    expect(others({ menge: decimal('Quantity', { currency: 'EUR' }) })).toEqual([])
    expect(others({ meins: text('Since', { format: 'date' }) })).toEqual([])
    // whoever asks may not group by it, so nobody can look which ones there are
    expect(asked(ALL, world({ row: { ...ROW, meins: text('Unit', { agents_may: ['show'] }) } })).all).toEqual([{ note: note('Quantity'), unit: null, values: null, mixed: null }])
    // the name or the title says it
    expect(beside({ x1: decimal('Delivered quantity') }, { x2: text('Unit of measure') })).toEqual([note('Delivered quantity', 'Unit of measure')])
    expect(beside({ menge: { type: 'integer', agents_may: ['show', 'add_up'] } }, { meins: { type: 'string', agents_may: ['show', 'group'] } })).toEqual([note('menge', 'meins')])
  })
  test('by the names of many systems and languages', () => {
    for (const [quantity, unit] of [
      ['qty', 'uom'], ['order_qty', 'order_uom_code'], ['OrderedQuantity', 'UnitOfMeasure'], ['liefermenge', 'mengeneinheit'], ['LFIMG', 'VRKME'], ['quantité', 'unité'], ['cantidad', 'unidad_medida'], ['quantita', 'um'], ['quantidade', 'unidade'], ['aantal', 'eenheid'],
      ['数量', '単位'], ['销售数量', '计量单位'], ['수량', '단위'], ['ilosc', 'jm'], ['lagerbestand', 'basismengeneinheit'], ['weight', 'weight_unit'], ['brgew', 'gewei'], ['value', 'unit'], ['sensor_value', 'unit'], ['messwert', 'einheit'], ['consumption', 'unit'],
    ] as const) expect([quantity, pair(quantity, unit)]).toEqual([quantity, [note(quantity, unit)]])
  })
  test('and not by names that only look like it', () => {
    for (const [quantity, other] of [
      ['qty', 'business_unit'], ['qty', 'unit_id'], ['qty', 'unit_number'], ['menge', 'organisationseinheit'], ['qty', 'stock_keeping_unit'], ['数量', '单位名称'], ['qty', 'handling_unit'], ['qty', 'united'], ['qty', 'community'],
      ['weight_kg', 'unit'], ['stueck', 'einheit'], ['hours', 'unit'], ['stock_value', 'unit'], ['库存金额', '单位'], ['net_price', 'unit'], ['employees', 'unit'], ['pieces', 'uom'], ['kwh', 'unit'],
    ] as const) expect([quantity, other, pair(quantity, other)]).toEqual([quantity, other, []])
  })
  test('each has its own unit, where a row has several', () => {
    const LIPS = { lfimg: decimal('Delivered'), vrkme: text('Sales unit'), lgmng: decimal('In stock units'), meins: text('Base unit'), brgew: decimal('Gross weight'), gewei: text('Weight unit'), volum: decimal('Volume'), voleh: text('Volume unit') }
    for (const [quantity, unit] of [['lfimg', 'Sales unit'], ['lgmng', 'Base unit'], ['brgew', 'Weight unit'], ['volum', 'Volume unit']] as const) {
      expect(said(`select sum(${quantity}) from shipment`, world({ row: { no: ROW.no, matnr: ROW.matnr, ...LIPS } }))).toEqual([note(LIPS[quantity].title as string, unit)])
    }
    const TWO = { order_qty: decimal('order_qty'), order_uom: text('order_uom'), stock_qty: decimal('stock_qty'), stock_uom: text('stock_uom') }
    expect(beside({ stock_qty: TWO.stock_qty }, TWO)).toEqual([note('stock_qty', 'stock_uom')])
    // the unit is that of the quantity, and nobody says it of the weight
    expect(beside({ weight: decimal('weight') }, { qty: decimal('qty'), uom: text('uom') })).toEqual([])
    expect(beside({ weight: decimal('weight') }, { uom: text('uom') })).toEqual([note('weight', 'uom')])
    expect(beside({ qty: decimal('qty') }, { weight: decimal('weight'), weight_unit: text('weight_unit') })).toEqual([])
    // a value beside a currency is money
    expect(beside({ value: decimal('value') }, { unit: text('unit'), currency: text('currency') })).toEqual([])
    expect(beside({ value: decimal('value') }, { unit: text('unit'), qty: decimal('qty') })).toEqual([])
  })
})

describe('the unit that stands with the article', () => {
  const row = { no: ROW.no, matnr: ROW.matnr, land: ROW.land, qty: decimal('Quantity') }
  const article = { base_unit: text('Base unit') }
  const query = 'select sum(qty) from shipment'
  const NOTE = note('Quantity', 'Base unit', 'Articles')
  test('is that of its lines, whichever way the map links them', () => {
    expect(said(query, world({ row, article }))).toEqual([NOTE])
    expect(said(query, world({ row, article, links: { a: link('a', 'article', 'matnr', 'shipment', 'matnr', 'to') } }))).toEqual([NOTE])
    expect(said('select sum(d.qty) from shipment d join article a on d.matnr = a.matnr', world({ row, article }))).toEqual([NOTE])
    expect(said("select sum(d.qty) from shipment d join article a on d.matnr = a.matnr where a.base_unit = 'KG'", world({ row, article }))).toEqual([])
    // the other side of a link has many lines
    expect(said(query, world({ row, article, links: { a: link('a', 'shipment', 'matnr', 'article', 'matnr', 'to') } }))).toEqual([])
    expect(said(query, world({ row, article, links: {} }))).toEqual([])
    expect(said(query, world({ row: { ...row, qty: decimal('Pieces') }, article }))).toEqual([])
  })
  test('is asked of the rows that count, with the article joined when the query does not read it', () => {
    const [one] = asked(`${query} where land = 'DE'`, world({ row, article })).all
    expect(one!.unit).toEqual({ table: 'article', column: 'base_unit' })
    expect(one!.values!.tables.map(({ as, id, isOptional, on }) => [as, id, isOptional, on?.pairs])).toEqual([['t0', 'shipment', false, undefined], ['t1', 'article', true, [['t1.matnr', 't0.matnr']]]])
    expect([one!.values!.keys, one!.values!.where !== null, one!.mixed]).toEqual([[{ kind: 'field', field: 't1.base_unit' }], true, null])
    const [joined] = asked('select a.name, sum(d.qty) from shipment d join article a on d.matnr = a.matnr group by a.name', world({ row, article })).all
    expect([joined!.values!.tables.length, joined!.mixed!.keys, joined!.mixed!.having]).toMatchObject([2, [{ kind: 'field', field: 't1.name' }], { kind: 'compare', op: '>' }])
  })
  test('whoever takes the largest lines holds one unit against another, also when each line has one alone', () => {
    const by = 'select a.name, sum(d.qty) as q from shipment d join article a on d.matnr = a.matnr group by a.name'
    const mixed = (text: string): boolean => asked(text, world({ row, article })).all[0]!.mixed !== null
    expect([mixed(by), mixed(`${by} order by q desc`), mixed(`${by} order by a.name limit 3`)]).toEqual([true, true, true])
    expect([mixed(`${by} order by q desc limit 1`), mixed(`${by} order by sum(d.qty) limit 5`)]).toEqual([false, false])
  })
  test('in another system: nothing is said before the question reads it, and then only all articles can be asked', () => {
    expect(said(query, world({ row, article, at: 'shop' }))).toEqual([])
    const [one] = asked('select sum(d.qty) from shipment d join article a on d.matnr = a.matnr', world({ row, article, at: 'shop' })).all
    expect(one).toEqual({ note: NOTE, unit: { table: 'article', column: 'base_unit' }, values: null, mixed: null })
  })
})

describe('a number of the company that adds them up', () => {
  const sum = (where?: string) => ({ delivered: number('delivered', { title: 'Delivered', object: 'shipment', formula: 'sum(menge)', ...(where !== undefined && { where }) }) })
  test('says it too, and not when it takes one unit', () => {
    expect(said('select delivered from shipment', world({ numbers: sum() }))).toEqual([note('Quantity')])
    expect(said('select delivered from shipment', world({ numbers: sum('meins == "KG"') }))).toEqual([])
  })
})

describe('what stands there', () => {
  const [one] = asked(ALL, world()).all
  test('is named with its rows, and nothing is said of one unit alone', () => {
    expect(withUnits(one!, [['KG', '500'], ['ST', '12'], ['L', '3']], true)).toBe(`${note('Quantity').slice(0, -1)}: "KG" 500, "ST" 12 and "L" 3.`)
    for (const rows of [[], [['KG', '500']], [['KG', '500'], [null, '3'], [' ', '2']], [['KG', '500'], ['kg', '2'], ['Kg ', '1']]]) expect([rows, withUnits(one!, rows, true)]).toEqual([rows, null])
    expect(withUnits(one!, [['KG', '5'], ['kg', '2'], ['ST', '1']], true)).toBe(`${note('Quantity').slice(0, -1)}: "KG" 7 and "ST" 1.`)
    // one line for each article, and each of them has one unit
    expect(withUnits(one!, [['KG', '500'], ['ST', '12']], false)).toBeNull()
  })
  test('has no rows, where they may not be those that count', () => {
    expect(withUnits({ ...one!, values: null }, [['KG', '500'], ['ST', '12']], true)).toBe(one!.note)
    expect(withUnits({ ...one!, values: null }, [['KG', '500']], true)).toBeNull()
  })
})

describe('a price for a hundred', () => {
  const row = { no: ROW.no, matnr: ROW.matnr, land: ROW.land, menge: ROW.menge, netpr: decimal('Net price'), peinh: { type: 'integer', title: 'Price unit', agents_may: ['show', 'group'] } }
  const priced = (query: string, askable = world({ row })) => { const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 }); if (!found.ok) throw new Error(query); return pricedPer(query, found.question, askable) }
  const NOTE = '"Net price" of "Shipments" is for as many as "Price unit" says, and nothing here divides by that.'
  test('is said when each piece is taken times it, and not when the query divides', () => {
    for (const query of ['select sum(menge * netpr) from shipment', 'select land, round(sum(menge * netpr), 2) from shipment group by land', "select sum(menge * netpr) from shipment where land = 'DE'"]) expect([query, priced(query).map(({ note }) => note)]).toEqual([query, [NOTE]])
    for (const query of ['select sum(menge * netpr / peinh) from shipment', 'select sum(menge * netpr) from shipment where peinh = 1', 'select sum(menge) from shipment', 'select avg(netpr) from shipment', 'select count(*) from shipment']) expect([query, priced(query)]).toEqual([query, []])
    expect(asked('select sum(menge * netpr) from shipment', world({ row })).question.notes).toContain(NOTE)
  })
  test('by its names, and not by others', () => {
    for (const [name, is] of [['PEINH', true], ['KPEIN', true], ['PriceUnit', true], ['price_per', true], ['Preiseinheit', true], ['价格单位', true], ['price', false], ['unit_price', false], ['price_list', false], ['unit', false], ['price_unit_id', false]] as const) {
      const at = isPlain(name) ? name : 'p1'
      expect([name, priced('select sum(menge * netpr) from shipment', world({ row: { no: ROW.no, matnr: ROW.matnr, menge: ROW.menge, netpr: row.netpr, [at]: { type: 'integer', title: name, agents_may: ['show', 'group'] } } })).length]).toEqual([name, is ? 1 : 0])
    }
    // a unit as a text is the unit of the quantity
    expect(priced('select sum(menge * netpr) from shipment', world({ row: { ...row, peinh: text('Price unit') } }))).toEqual([])
  })
  test('of the article, and what stands there', () => {
    const article = { price: decimal('Price'), price_unit: { type: 'string', format: 'decimal', title: 'Price for', agents_may: ['show', 'group'] } }
    const [one] = priced('select sum(d.menge * a.price) from shipment d join article a on d.matnr = a.matnr', world({ article }))
    expect([one!.note, one!.unit, one!.values!.keys]).toEqual(['"Price" of "Articles" is for as many as "Price for" says, and nothing here divides by that.', { table: 'article', column: 'price_unit' }, [{ kind: 'field', field: 't1.price_unit' }]])
    expect(withPer(one!, [['1.000', '500'], ['100.000', '12'], [null, '3']])).toBe('"Price" of "Articles" is for as many as "Price for" says, and nothing here divides by that: "1" 500 and "100" 12.')
    // the price of one piece has that name too
    for (const rows of [[['12.50', '500'], ['3.99', '12']], [['100', '500'], ['37', '12']], [['1', '500'], ['1.5', '12']]]) expect([rows, withPer(one!, rows)]).toEqual([rows, null])
    for (const rows of [[['1', '500'], ['12', '3']], [['1000', '500']], [['10', '5'], ['50', '3'], ['0', '1']]]) expect([rows, withPer(one!, rows)]).not.toEqual([rows, null])
    for (const rows of [[], [['1', '500']], [['1.00', '500'], [null, '3'], ['0', '2']]]) expect([rows, withPer(one!, rows)]).toEqual([rows, null])
    expect(withPer({ ...one!, values: null }, [['1', '5'], ['100', '2']])).toBe(one!.note)
    // nobody could ask: only a name that can mean nothing else is believed
    for (const [name, is] of [['PEINH', true], ['price_per', true], ['Preiseinheit', true], ['price_unit', false], ['PriceUnit', false], ['price_basis', false]] as const) expect([name, withPer({ ...one!, isSure: isSurelyPricedPer(name) }, null)]).toEqual([name, is ? one!.note : null])
  })
})
