/** Quantities with their unit: 200 boxes and 65 kilograms are no 265 of anything, and nobody puts them together as if they were (#2215). */
import { describe, expect, test } from 'bun:test'
import type { Expr } from '../../expr/tree.ts'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import { type AskedTable, checkAcross, checkNumber, isSameUnit, type MapForNumbers, mixedUnit, type UnitOf, type UnitSide } from '../../meanings/index.ts'
import type { PackageNumber } from '../../schema/index.ts'
import { type Askable, askableOf, asItStandsIn, checkQuestion, tellTables } from '../index.ts'

const text = (more: object = {}) => ({ type: 'string', agents_may: ['show', 'group', 'join'], ...more })
const amount = (more: object = {}) => ({ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'], ...more })
const whole = (more: object = {}) => ({ type: 'integer', agents_may: ['show', 'add_up'], ...more })
const byId = <T extends { id: string }>(...all: T[]): Record<string, T> => Object.fromEntries(all.map((one) => [one.id, one]))
/** A wholesaler: its lines are in kilograms or pieces, its store in the unit of each article, and the carrier weighs in kilograms. */
const MAP = {
  objects: byId(
    object('order-line', 'erp', ['line_no'], {
      line_no: text(), article_no: text(), customer_no: text(), ordered_on: text({ format: 'date' }), uom: text({ title: 'Unit', enum: ['kg', 'pcs'] }),
      quantity: amount({ title: 'Quantity', unit_field: 'uom' }), open_quantity: amount({ title: 'Open quantity', unit_field: 'uom' }), weight: amount({ title: 'Weight', unit: 'kg' }), grams: whole({ title: 'Weight in grams', unit: 'g' }), boxes: whole({ title: 'Boxes' }), net: amount({ title: 'Net amount', currency: 'EUR' }),
    }),
    object('stock', 'erp', ['article_no'], { article_no: text(), on_hand: amount({ title: 'On hand', unit_field: 'article.base_unit' }) }),
    object('article', 'erp', ['article_no'], { article_no: text(), name: text(), base_unit: text({ title: 'Base unit' }) }),
    object('customer-row', 'erp', ['customer_no'], { customer_no: text(), region: text() }),
    object('parcel', 'carrier', ['parcel_no'], { parcel_no: text(), customer_no: text(), sent_on: text({ format: 'date' }), weight_kg: amount({ title: 'Parcel weight', unit: 'KGM' }), length_cm: amount({ title: 'Length', unit: 'cm' }) }),
  ),
  things: byId(thing('customer', { erp: { object: 'customer-row', key: 'customer_no' } })),
  links: byId(link('line-article', 'order-line', 'article_no', 'article', 'article_no'), link('stock-article', 'stock', 'article_no', 'article', 'article_no'), link('line-customer', 'order-line', 'customer_no', 'customer-row', 'customer_no'), link('parcel-customer', 'parcel', 'customer_no', 'customer-row', 'customer_no')),
  numbers: byId(
    number('kilos-sold', { title: 'Kilos sold', object: 'order-line', formula: 'sum(quantity)', where: 'uom == "kg"', day: 'ordered_on' }),
    number('pieces-sold', { title: 'Pieces sold', object: 'order-line', formula: 'sum(quantity)', where: 'uom == "pcs"', unit: 'pieces', day: 'ordered_on' }),
    number('tonnes', { title: 'Tonnes', object: 'order-line', formula: 'sum(weight) / 1000', unit: 't', day: 'ordered_on' }),
    number('lines', { title: 'Lines', object: 'order-line', formula: 'count()', unit: 'lines', day: 'ordered_on' }),
    number('turnover', { title: 'Turnover', object: 'order-line', formula: 'sum(net)', day: 'ordered_on' }),
    number('sent-weight', { title: 'Weight sent', object: 'parcel', formula: 'sum(weight_kg)', day: 'sent_on' }),
    number('not-sent', { title: 'Not sent yet', thing: 'customer', formula: 'kilos_sold - sent_weight' }),
  ),
}
type Made = typeof MAP
const askable = (map: Made = MAP): Askable => askableOf({ ...(map as unknown as MapForNumbers), examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: ['customer'], connections: ['carrier', 'erp'] })

type Options = { overLines?: number }
const check = (query: string, over = askable(), more: Options = {}) => checkQuestion(query, over, { today: '2026-12-31', limit: 500, ...more })
/** The columns with their unit, and what the answer says of units. */
const asked = (query: string, over = askable(), more: Options = {}): string[] => {
  const found = check(query, over, more)
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  const { columns, notes, over: made } = found.question
  return [(made?.one ?? made?.each?.columns ?? columns.map((column) => ({ column }))).map(({ column: { title, unit, unitFrom } }) => `${title}: ${unit ?? (unitFrom === undefined ? '-' : `by ${unitFrom}`)}`).join(', '), ...notes.filter((one) => /\bunit\b|counted/.test(one))]
}
const refused = (query: string, over = askable(), more: Options = {}): string => { const found = check(query, over, more); if (found.ok) throw new Error(`Nobody refused it: ${query}`); return found.problems.map(({ code, message }) => `${code}: ${message}`).join('\n') }
const OPEN = 'wrong_unit: "Quantity" is counted in the unit that "uom" names in each row, and nobody adds up or compares kilograms and pieces.'
const NEVER = 'They are never added up, taken from each other or compared, because nothing is converted.'
const LEFT_OUT = (units: string, table = 'Order lines') => `Only what is counted in ${units} is in here, and what "${table}" has in another unit is left out.`

describe('two numbers, and in what they are counted', () => {
  const column = { kind: 'reference', reference: { root: 'row', path: ['x'] }, from: 0, to: 0 } as unknown as Expr
  const plain = (value: string) => ({ kind: 'literal', type: value.includes('.') ? 'decimal' : 'whole', value, from: 0, to: 0 }) as const
  const side = (unit: string | null, holder: string | null = null): UnitSide => ({ unit: { unit, holder, called: unit ?? holder ?? 'unsaid' }, expr: column, isMoney: false })
  const SIDES: Record<string, UnitSide> = { kg: side('kg'), pcs: side('pcs'), uom: side(null, 'uom'), other: side(null, 'other'), unsaid: side(null), money: { unit: null, expr: column, isMoney: true }, three: { unit: null, expr: plain('3'), isMoney: false }, count: { unit: null, expr: { kind: 'call', name: 'count', args: [], from: 0, to: 0 }, isMoney: false } }
  const said = (unit: UnitOf | null): string => (unit === null ? '-' : `${unit.holder ?? unit.unit ?? ''}${unit.isMade ? ' made' : ''}`.trim() || 'unsaid')
  const made = (op: Parameters<typeof mixedUnit>[0]) => Object.entries(SIDES).map(([, a]) => Object.values(SIDES).map((b) => { const { unit, wrong, unsaid } = mixedUnit(op, a, b); return wrong !== undefined ? 'wrong' : `${said(unit)}${unsaid ? '?' : ''}` }).join(' | '))

  test('every sign between every two kinds', () => {
    // kg, pcs, uom, other, unsaid, money, three, count
    expect(made('+')).toEqual([
      'kg | wrong | wrong | wrong | unsaid? | wrong | kg | kg', 'wrong | pcs | wrong | wrong | unsaid? | wrong | pcs | pcs', 'wrong | wrong | uom | wrong | uom? | wrong | uom | uom', 'wrong | wrong | wrong | other | other? | wrong | other | other',
      'unsaid? | unsaid? | uom? | other? | unsaid | unsaid | unsaid | unsaid', 'wrong | wrong | wrong | wrong | unsaid | - | - | -', 'kg | pcs | uom | other | unsaid | - | - | -', 'kg | pcs | uom | other | unsaid | - | - | -',
    ])
    expect(made('-')).toEqual(made('+'))
    expect(made('compare')).toEqual([
      '- | wrong | wrong | wrong | -? | wrong | - | -', 'wrong | - | wrong | wrong | -? | wrong | - | -', 'wrong | wrong | - | wrong | -? | wrong | wrong | -', 'wrong | wrong | wrong | - | -? | wrong | wrong | -',
      '-? | -? | -? | -? | - | - | - | -', 'wrong | wrong | wrong | wrong | - | - | - | -', '- | - | wrong | wrong | - | - | - | -', '- | - | - | - | - | - | - | -',
    ])
    // so much of it in each order is still counted in it, and times something nobody knows in what
    expect(made('/')).toEqual([
      '- | made | made | made | made | made | made | kg', 'made | - | made | made | made | made | made | pcs', 'made | made | - | made | made | made | uom made | uom', 'made | made | made | - | made | made | other made | other',
      'made | made | made | made | - | - | unsaid | unsaid', '- | - | - | - | - | - | - | -', 'made | made | made | made | - | - | - | -', 'made | made | made | made | - | - | - | -',
    ])
    expect(made('*')).toEqual([
      'made | made | made | made | made | - | made | made', 'made | made | made | made | made | - | made | made', 'made | made | made | made | made | - | uom made | made', 'made | made | made | made | made | - | other made | made',
      'made | made | made | made | - | - | unsaid | -', '- | - | - | - | - | - | - | -', 'made | made | uom made | other made | unsaid | - | - | -', 'made | made | made | made | - | - | - | -',
    ])
  })
  test('one unit is written in many ways, and two are never taken for one', () => {
    for (const [a, b] of [['kg', 'KG'], ['KGM', 'kg'], ['ST', 'pcs'], ['Stück', 'EA'], ['C62', 'piece'], ['L', 'LTR'], ['m³', 'MTQ'], ['Karton', 'KARTON'], ['kWh', 'KWH'], ['MG', 'mg'], ['MM', 'mm'], ['Std.', 'hours']] as const) expect([a, b, isSameUnit(a, b)]).toEqual([a, b, true])
    for (const [a, b] of [['kg', 'g'], ['kg', 't'], ['mW', 'MW'], ['mg', 'Mg'], ['pcs', 'box'], ['m', 'm2'], ['l', 'ml'], ['ton', 't'], ['KAR', 'Karton']] as const) expect([a, b, isSameUnit(a, b)]).toEqual([a, b, false])
  })
})

describe('a number of the company', () => {
  const TABLE = MAP.objects['order-line'] as AskedTable
  const of = (formula: string, more: Partial<PackageNumber> = {}) => { const { measure, problems } = checkNumber({ formula, ...more }, TABLE); return [measure?.unit ?? null, ...problems.map(({ path, severity, code, message }) => `${severity} ${path.join('.')} ${code}: ${message}`)] }

  test('is counted in what its columns are, where a condition chooses one unit', () => {
    expect([of('sum(weight)'), of('sum(quantity)', { where: 'uom == "kg"' }), of('sum(quantity, uom == "pcs")'), of('sum(quantity, uom == "kg") + sum(weight)'), of('sum(quantity - open_quantity, uom == "kg")'), of('sum(weight) / count()'), of('max(weight)')]).toEqual([['kg'], ['kg'], ['pcs'], ['kg'], ['kg'], ['kg'], ['kg']])
    expect([of('100 * sum(weight) / sum(weight)', { unit: '%' }), of('count(quantity > 0)'), of('count(uom == "kg" and quantity > 100)'), of('sum(quantity * boxes)'), of('sum(net) / sum(weight)'), of('sum(boxes)', { unit: 'boxes' }), of('count_different(uom)')]).toEqual([[null], [null], [null], [null], [null], [null], [null]])
  })
  test('over several units is refused, with what to write', () => {
    const open = (at: string) => `error ${at} wrong_unit: "Quantity" is counted in the unit that "uom" names in each row, and nobody adds up or compares kilograms and pieces. Let only one count: uom == "kg" in "where".`
    for (const formula of ['sum(quantity)', 'average(quantity)', 'max(quantity)', 'sum(quantity - open_quantity)', 'sum(2 * quantity)', 'count(quantity > 100)']) expect([formula, of(formula)]).toEqual([formula, [null, open('formula')]])
    expect(of('count()', { where: 'quantity > 100' })).toEqual([null, open('where')])
    expect(of('sum(weight) + sum(grams)')).toEqual([null, `error formula wrong_unit: "Weight" is counted in kg, and "Weight in grams" in g. ${NEVER}`])
    expect(of('sum(weight) + sum(net)')).toEqual([null, 'error formula wrong_unit: "Weight" is counted in kg, and what stands beside it is an amount of money.'])
    expect(of('sum(weight + boxes)')).toEqual([null, 'warning formula wrong_unit: "Weight" is counted in kg, and nobody has said in what "Boxes" is counted. So what is worked out of both can be wrong.'])
  })
  test('says itself in what it is counted after something was worked out, and never another unit than its fields', () => {
    expect([of('sum(grams) / 1000', { unit: 'kg' }), of('sum(grams) / 1000'), of('sum(weight)', { unit: 'sacks' })]).toEqual([['kg'], [null], ['kg']])
    expect(of('sum(weight)', { unit: 't' })).toEqual(['kg', 'error unit wrong_unit: This number is counted in kg, and "unit" says "t". Nothing is converted. Write kg, or change it in the formula, such as / 1000.'])
    expect(of('sum(quantity, uom == "pcs")', { unit: 'Stück' })).toEqual(['pcs'])
  })

  test('over several systems it is the same', () => {
    const made = (formula: string, more: Partial<PackageNumber> = {}) => { const { number: one, problems } = checkAcross('made', { ...(MAP as unknown as MapForNumbers), numbers: { ...MAP.numbers, made: number('made', { thing: 'customer', formula, ...more }) } }); return [one?.unit ?? null, ...problems.map(({ path, severity, code, message }) => `${severity} ${path.join('.')} ${code}: ${message}`)] }
    expect([made('kilos_sold - sent_weight'), made('sum(order_line.quantity)', { where: 'order_line.uom == "kg"' }), made('sum(order_line.quantity, order_line.uom == "kg") - sum(parcel.weight_kg)'), made('1000 * tonnes', { unit: 'kg' }), made('sum(stock.on_hand)', { thing: undefined, object: 'stock', formula: 'count()' })]).toEqual([['kg'], ['kg'], ['kg'], ['kg'], [null]])
    expect(made('sum(order_line.quantity)')).toEqual([null, 'error formula wrong_unit: "Quantity" is counted in the unit that "order_line.uom" names in each row, and nobody adds up or compares kilograms and pieces. Let only one count: order_line.uom == "kg" in "where".'])
    expect(made('pieces_sold + sent_weight')).toEqual([null, `error formula wrong_unit: "Pieces sold" is counted in pcs, and "Weight sent" in KGM. ${NEVER}`])
    expect(made('sum(order_line.weight) + sum(parcel.length_cm)')).toEqual([null, `error formula wrong_unit: "Weight" is counted in kg, and "Length" in cm. ${NEVER}`])
    expect(made('kilos_sold + turnover')).toEqual([null, 'error formula wrong_unit: "Kilos sold" is counted in kg, and what stands beside it is an amount of money.'])
  })
})

describe('a question', () => {
  test('adds up one unit, or has one line for each, and says what it left out', () => {
    expect(asked("SELECT sum(quantity) FROM order_line WHERE uom = 'kg'")).toEqual(['Quantity: kg', LEFT_OUT('kg')])
    expect(asked('SELECT uom, sum(quantity) FROM order_line GROUP BY uom')).toEqual(['Unit: -, Quantity: by t0.uom'])
    expect(asked('SELECT uom, avg(quantity) FROM order_line GROUP BY uom HAVING sum(quantity) > 100')).toEqual(['Unit: -, Quantity: by t0.uom'])
    // both units that there are, each by itself: nothing is left out
    expect(asked("SELECT sum(quantity) FILTER (WHERE uom = 'kg') AS kilos, sum(quantity) FILTER (WHERE uom = 'pcs') AS pieces FROM order_line")).toEqual(['kilos: kg, pieces: pcs'])
    expect(asked('SELECT sum(weight), avg(weight), sum(weight) / count(*) AS each, sum(net) / sum(weight) AS price FROM order_line')).toEqual(['Weight: kg, Weight: kg, each: kg, price: EUR'])
    expect(asked('SELECT sum(weight) / 1000 AS tonnes FROM order_line')).toEqual(['tonnes: -'])
  })
  test('over several units is refused, and hears how to ask', () => {
    const how = "For one unit write WHERE uom = 'kg', and for all of them one line for each: GROUP BY uom."
    for (const query of ['SELECT sum(quantity) FROM order_line', 'SELECT max(quantity) FROM order_line', 'SELECT article_no, sum(quantity) FROM order_line GROUP BY article_no', 'SELECT sum(quantity - open_quantity) FROM order_line', 'SELECT sum(quantity * 2) FROM order_line', 'SELECT article_no FROM order_line GROUP BY article_no HAVING sum(quantity) > 5'])
      expect([query, refused(query)]).toEqual([query, `${OPEN} ${how}`])
    for (const query of ['SELECT count(*) FROM order_line WHERE quantity > 100', 'SELECT count(*) FROM order_line WHERE quantity BETWEEN 5 AND 10']) expect([query, refused(query)]).toEqual([query, `${OPEN} Say which one is meant: uom = 'kg' AND ….`])
    expect(refused('SELECT sum(weight) + sum(grams) FROM order_line')).toBe(`wrong_unit: "Weight" is counted in kg, and "Weight in grams" in g. ${NEVER} Show both beside each other, each in a column of its own.`)
    expect(refused("SELECT sum(quantity) FILTER (WHERE uom = 'kg') + sum(quantity) FILTER (WHERE uom = 'pcs') AS both FROM order_line")).toBe(`wrong_unit: "Quantity" is counted in kg, and "Quantity" in pcs. ${NEVER} Show both beside each other, each in a column of its own.`)
    expect(refused('SELECT sum(quantity + weight) FROM order_line')).toBe(`wrong_unit: "Quantity" is counted in the unit that "uom" names in each row, and "Weight" in kg. ${NEVER} Say which one is meant: uom = 'kg' AND ….`)
    expect(refused('SELECT sum(net) + sum(weight) FROM order_line')).toStartWith('wrong_unit: "Weight" is counted in kg, and what stands beside it is an amount of money.')
  })
  test('compares what stands in one row, and with nothing at all', () => {
    for (const where of ['quantity > open_quantity', 'quantity > 0', "uom = 'kg' AND quantity > 100", 'weight > 100']) expect([where, asked(`SELECT count(*) AS lines FROM order_line WHERE ${where}`)]).toEqual([where, ['lines: -']])
    expect(asked("SELECT count(*) AS lines FROM order_line WHERE uom = 'kg' AND quantity > weight")).toEqual(['lines: -'])
    expect(refused("SELECT count(*) FROM order_line WHERE uom = 'pcs' AND quantity > weight")).toStartWith(`wrong_unit: "Quantity" is counted in pcs, and "Weight" in kg. ${NEVER}`)
    expect(asked('SELECT sum(weight + boxes) AS both FROM order_line')).toEqual(['both: -', '"Weight" is counted in kg, and nobody has said in what "Boxes" is counted. So what is worked out of both can be wrong.'])
  })
  test('finds the unit in the table that the map names: the store is counted as each article is', () => {
    const JOIN = 'FROM stock JOIN article ON article.article_no = stock.article_no'
    expect(asked(`SELECT sum(on_hand) ${JOIN} WHERE article.base_unit = 'kg'`)).toEqual(['On hand: kg', LEFT_OUT('kg', 'Stocks')])
    expect(asked(`SELECT article.base_unit, sum(on_hand) ${JOIN} GROUP BY 1`)).toEqual(['Base unit: -, On hand: by t1.base_unit'])
    expect(refused(`SELECT sum(on_hand) ${JOIN}`)).toEndWith("For one unit write WHERE article.base_unit = 'kg', and for all of them one line for each: GROUP BY article.base_unit.")
    expect(refused('SELECT sum(on_hand) FROM stock')).toContain('"article" does not stand in this query: bring it in with JOIN.')
  })
  test('a list of rows says where the unit stands, when it does not show it', () => {
    expect(asked('SELECT line_no, quantity FROM order_line LIMIT 5')).toEqual(['line_no: -, Quantity: by t0.uom', 'Each line of "Quantity" has a unit of its own, and this answer does not show it: it stands in uom.'])
    expect(asked('SELECT line_no, quantity, uom FROM order_line LIMIT 5')).toEqual(['line_no: -, Quantity: by t0.uom, Unit: -'])
    expect(asked('SELECT line_no, quantity, uom FROM order_line ORDER BY quantity DESC LIMIT 5').slice(1)).toEqual(['The lines are in the order of "Quantity", whatever unit each of them has. So the first one need not be the most.'])
    expect(asked("SELECT line_no, quantity FROM order_line WHERE uom = 'kg' ORDER BY quantity DESC LIMIT 5")).toEqual(['line_no: -, Quantity: kg'])
    expect(asked('SELECT line_no, uom FROM order_line ORDER BY quantity DESC LIMIT 5').slice(1)).toEqual(['The lines are in the order of "Quantity", whatever unit each of them has. So the first one need not be the most.'])
  })
  test('over several systems puts only what is counted in one unit together, however each of them writes it', () => {
    expect(asked('SELECT region, kilos_sold, sent_weight, kilos_sold - sent_weight AS open FROM customer GROUP BY region')).toEqual(['region: -, Kilos sold: kg, Weight sent: KGM, open: kg'])
    expect(asked('SELECT not_sent, pieces_sold, lines')).toEqual(['Not sent yet: kg, Pieces sold: pieces, Lines: lines'])
    expect(refused('SELECT region, pieces_sold + sent_weight FROM customer GROUP BY region')).toStartWith('wrong_unit: "Pieces sold" is counted in pcs, and "Weight sent" in KGM.')
    expect(refused('SELECT region, kilos_sold FROM customer GROUP BY region HAVING kilos_sold > tonnes')).toStartWith('wrong_unit: "Kilos sold" is counted in kg, and "Tonnes" in t.')
    expect(refused('SELECT region, kilos_sold + turnover FROM customer GROUP BY region')).toStartWith('wrong_unit: "Kilos sold" is counted in kg, and what stands beside it is an amount of money.')
  })
  test('the model reads it beside each number', () => {
    const { text: all } = tellTables(askable(), ['What did we sell?'])
    for (const words of ['quantity (number in the unit that uom names;', 'weight (number in kg;', 'grams (whole number in g;', 'on_hand (number in the unit that article.base_unit names;', 'kilos_sold (in kg)', 'not_sent (in kg)']) expect(all).toContain(words)
  })
})

describe('a map that says nothing of units', () => {
  const plain = JSON.parse(JSON.stringify(MAP.objects, (key, value: unknown) => (key === 'unit' || key === 'unit_field' ? undefined : value))) as Made['objects']
  const silent = askable({ ...MAP, objects: plain, numbers: {} as Made['numbers'] })
  const AS_IT_STANDS = '"Quantity" of "Order lines" is added up as it stands, whatever unit "Unit" of "Order lines" names.'
  test('refuses nothing, and says with a sum that a column beside it names several units', () => {
    expect(asked('SELECT sum(quantity) FROM order_line', silent)).toEqual(['Quantity: -', AS_IT_STANDS])
    expect(asked('SELECT sum(quantity) + sum(weight) AS both FROM order_line', silent)).toEqual(['both: -', AS_IT_STANDS])
    for (const query of ["SELECT sum(quantity) FROM order_line WHERE uom = 'kg'", 'SELECT uom, sum(quantity) FROM order_line GROUP BY uom', 'SELECT sum(weight) FROM order_line', 'SELECT sum(boxes) FROM order_line', 'SELECT sum(quantity * boxes) FROM order_line', 'SELECT count(*) FROM order_line'])
      expect([query, asked(query, silent).slice(1)]).toEqual([query, []])
  })
  test('names the column, so that somebody can look how many units there are', () => {
    const found = check('SELECT sum(quantity) FROM order_line', silent)
    expect(found.ok && asItStandsIn('SELECT sum(quantity) FROM order_line', found.question, silent)).toEqual([{ note: AS_IT_STANDS, says: 'unit', saidIn: { table: 'order_line', column: 'uom' } }])
  })
})

describe('what is worked out of the lines of an answer', () => {
  const lined = (query: string) => asked(query, askable(), { overLines: 500 })
  const no = (query: string) => refused(query, askable(), { overLines: 500 })
  const MONTH = "date_trunc('month', ordered_on)"

  test('keeps the unit of the lines, and a share has none', () => {
    expect(lined(`SELECT avg(q) AS usual FROM (SELECT ${MONTH} AS m, sum(weight) AS q FROM order_line GROUP BY 1) x`)).toEqual(['usual: kg'])
    expect(lined(`SELECT ${MONTH} AS m, 100 * sum(weight) / sum(sum(weight)) OVER () AS share FROM order_line GROUP BY 1`)).toEqual(['m: -, share: %'])
    expect(lined(`SELECT sum(a) / sum(b) AS price FROM (SELECT ${MONTH} AS m, turnover AS a, sum(weight) AS b FROM order_line GROUP BY 1) x`)).toEqual(['price: EUR'])
    expect(lined(`SELECT sum(a) / sum(b) AS each FROM (SELECT ${MONTH} AS m, turnover AS a, lines AS b FROM order_line GROUP BY 1) x`)).toEqual(['each: EUR'])
  })
  test('adds up the lines of one unit alone', () => {
    expect(lined(`SELECT ${MONTH} AS m, uom, sum(quantity) AS q, sum(sum(quantity)) OVER (PARTITION BY uom ORDER BY ${MONTH}) AS so_far FROM order_line GROUP BY 1, 2`)).toEqual(['m: -, Unit: -, q: by t0.uom, so_far: by t0.uom'])
    const open = 'has a unit of its own, and nobody adds up or compares kilograms and pieces.'
    expect(no('SELECT sum(q) AS q FROM (SELECT uom, sum(quantity) AS q FROM order_line GROUP BY uom) x')).toStartWith(`wrong_unit: Each line of "q" ${open}`)
    expect(no('SELECT uom, 100 * sum(quantity) / sum(sum(quantity)) OVER () AS share FROM order_line GROUP BY uom')).toStartWith(`wrong_unit: Each line of "Quantity" ${open}`)
    expect(no(`SELECT sum(a) + sum(b) AS both FROM (SELECT ${MONTH} AS m, sum(weight) AS a, sum(grams) AS b FROM order_line GROUP BY 1) x`)).toStartWith(`wrong_unit: "a" is counted in kg, and "b" in g. ${NEVER}`)
  })
})
