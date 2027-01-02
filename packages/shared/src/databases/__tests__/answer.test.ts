/** The card of an answer to a question about data (WIS-5): every number comes from the rows, and two ways of counting are held against each other. */
import { describe, expect, test } from 'bun:test'
import { ANSWER_LIMITS, type AnswerCard, type AnswerLook, type AnswerSource, cardOf, isSameNumber, type MadeAnswer, makeAnswer, nothingSaid, OWN_ROWS } from '../answer.ts'

const LOOK: AnswerLook = { question: 'How many active customers were there last week?', unit: 'customers', period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: null }
const source = (names: string[], rows: Array<Array<string | null>>, more: Partial<AnswerSource> & { isCut?: boolean } = {}): AnswerSource => {
  const { isCut = false, ...rest } = more
  return { id: 'aaaaaaaaaaaa', connection: 'sales', statement: 'select 1', at: '2026-12-31T08:00:00.000Z', tables: ['sales.orders'], bytes: 1_000, usd: null, rows: { columns: names.map((name) => ({ name, kind: 'text' })), rows, isCut }, ...rest }
}
const second = (names: string[], rows: Array<Array<string | null>>, more: Parameters<typeof source>[2] = {}) => source(names, rows, { id: 'bbbbbbbbbbbb', statement: 'select 2', ...more })
const make = (look: Partial<AnswerLook>, asked: AnswerSource, checked: AnswerSource | null = null, more: Partial<Parameters<typeof makeAnswer>[0]> = {}) => makeAnswer({ look: { ...LOOK, ...look }, asked, checked, notes: [], ...more })
const card = (made: MadeAnswer): AnswerCard => { if ('problem' in made) throw new Error(made.problem); return made.card }
const problem = (made: MadeAnswer): string => { if (!('problem' in made)) throw new Error('There is a card.'); return made.problem }

const WEEKS = [['W 50', '3110'], ['W 51', '3240'], ['W 52', '3184'], ['W 1', '2847']]

describe('two numbers', () => {
  test('are the same by their digits, and what was rounded or added up with a point that floats, too', () => {
    for (const [one, other] of [['42', '42.00'], ['007', '7'], ['-0', '0'], ['-0.0', '0'], ['12345678901234567890123', '12345678901234567890123.0'], ['0.3333333', '0.33333334'], ['1e3', '1000'], ['1.5E2', '150'], ['-3', '-3.0'], ['33.33', '33.3333333'], ['-33.34', '-33.3351'], ['1234567890.12', '1234567890.1199999'], ['5', '4.9999999999'], ['0.30000000000000004', '0.3']]) expect(isSameNumber(one!, other!)).toBe(true)
    for (const [one, other] of [['42', '43'], ['12345678901234567890123', '12345678901234567890124'], ['1000000000', '1000000001'], ['0.333', '0.334'], ['3', '-3'], ['0', '1'], ['0', '0.0001'], ['42', ''], ['42', 'NaN'], ['1234567890.12', '1234567890.13'], ['1234567890.12', '1234567990.12'], ['12345678901234567890.12', '12345678901234567891.12'], ['33.33', '33.34'], ['33.33', '33.3351'], ['0.3', '0.34'], ['1234567890', '1234567890.4'], ['5', '4.99']]) expect(isSameNumber(one!, other!)).toBe(false)
  })
})

describe('the card', () => {
  test('of a number in several weeks has the last one, the change, the chart, and that it was counted in two ways', () => {
    const made = card(make({ labelColumn: 'week', period: '28 December to 3 January', dataUntil: 'today 6:00', checkedHow: 'from the payments' }, source(['week', 'customers'], WEEKS, { usd: 0.01 }), second(['WEEK', 'n'], WEEKS, { bytes: 500, usd: 0.02 }), { notes: [{ about: 'active customer', note: 'Paid in the last 90 days', by: 'Ana' }] }))
    expect(made).toMatchObject({
      kind: 'number', value: '2847', change: { percent: -10.6, value: '3184', label: 'W 52' }, bytes: 1_500, usd: 0.03, tables: ['sales.orders'], check: { state: 'same', statement: 'select 2', value: '2847', how: 'from the payments', because: null },
      points: { labels: ['W 50', 'W 51', 'W 52', 'W 1'], series: [{ name: '', values: ['3110', '3240', '3184', '2847'] }], isCut: false }, asked: 'aaaaaaaaaaaa', checked: 'bbbbbbbbbbbb', notes: [{ by: 'Ana' }],
    })
    // the second way may count the one number, too
    expect(card(make({ labelColumn: 'week' }, source(['week', 'customers'], WEEKS), second(['n'], [['2847']]))).check).toMatchObject({ state: 'same', value: '2847' })
    expect(card(make({ labelColumn: 'week', row: 'first' }, source(['week', 'customers'], [...WEEKS].reverse()), second(['n'], [['2847']]))).change).toEqual({ percent: -10.6, value: '3184', label: 'W 52' })
  })
  test('knows which of its lines are days of the week or months of every year, and a card from a file that says something else is none', () => {
    const days = [['1', '10'], ['7', '4']]
    const of = (kind: string, look: Partial<AnswerLook> = {}, rows: string[][] = days) => {
      const asked = source(['day', ...(rows[0]!.length > 2 ? ['region'] : []), 'n'], rows)
      return card(make({ labelColumn: 'day', valueColumn: 'n', row: 'all', because: 'x', ...look }, { ...asked, rows: { ...asked.rows, columns: asked.rows.columns.map((one) => (one.name === (look.seriesColumn ?? 'day') ? { ...one, kind } : one)) } }))
    }
    expect(of('weekday').points).toEqual({ of: 'weekday', labels: ['1', '7'], series: [{ name: '', values: ['10', '4'] }], isCut: false })
    expect(['month_of_year', 'quarter_of_year', 'integer', 'day_of_month', 'text'].map((kind) => of(kind).points!.of)).toEqual(['month_of_year', 'quarter_of_year', undefined, undefined, undefined])
    expect(of('weekday', { seriesColumn: 'region' }, [['2026-01', '1', '10'], ['2026-02', '1', '11']]).points).toMatchObject({ seriesOf: 'weekday', labels: ['2026-01', '2026-02'], series: [{ name: '1' }] })
    const kept = JSON.parse(JSON.stringify(of('weekday')))
    expect(cardOf(kept)).toEqual(kept)
    for (const wrong of ['century', 1, null, 'toString']) expect(cardOf({ ...kept, points: { ...kept.points, of: wrong } })).toBeNull()
  })
  test('keeps every digit, and a number alone has neither a chart nor a change', () => {
    const made = card(make({}, source(['total'], [['12345678901234567890.12']]), second(['total'], [['12345678901234567890.120']])))
    expect([made.value, made.points, made.change, made.check.state]).toEqual(['12345678901234567890.12', null, null, 'same'])
    expect(problem(make({}, source(['total'], [['12345678901234567890.12']]), second(['total'], [['12345678901234567891.12']])))).toContain('differ')
  })
  test('one row that no label names is the number, also when a model says that all rows are the answer', () => {
    const made = card(make({ row: 'all', unit: 'orders' }, source(['n'], [['548']]), second(['n'], [['548']])))
    expect([made.kind, made.value, made.unit, made.points, made.check.state]).toEqual(['number', '548', 'orders', null, 'same'])
    expect(problem(make({ row: 'all' }, source(['n'], [['548']]), second(['n'], [['549']])))).toContain('548 and 549')
    expect(problem(make({ row: 'all' }, source(['n'], [['548'], ['7']]), second(['n'], [['555']])))).toContain('label_column')
    expect(problem(make({ row: 'all' }, source(['n'], [[null]]), second(['n'], [['1']])))).not.toBe('')
  })
  test('says when its rows are only those of whoever asked, in the first way or in the second', () => {
    const own = (one: AnswerSource): AnswerSource => ({ ...one, rows: { ...one.rows, notes: [`${OWN_ROWS}: orders. There can be others, and nothing here counts them.`] } })
    const [asked, checked] = [source(['n'], [['5']]), second(['n'], [['5']])]
    expect([make({}, asked, checked), make({}, own(asked), checked), make({}, asked, own(checked))].map((one) => card(one).ownRows)).toEqual([undefined, true, true])
    expect([asked, own(asked)].map((one) => nothingSaid({ question: 'q', connection: 'sales', why: 'w', asked: one, notes: [] }).ownRows)).toEqual([undefined, true])
    const told = card(make({}, own(asked), checked))
    expect([cardOf(JSON.parse(JSON.stringify(told))), cardOf({ ...told, ownRows: 'yes' })]).toEqual([told, null])
  })
  test('says where two systems do not say the same about what it counts (ONE-5)', () => {
    const says = ['Credit limit: ERP says "20 EUR", and CRM says "9999 EUR". ERP counts.']
    const differing = (one: AnswerSource): AnswerSource => ({ ...one, rows: { ...one.rows, differs: says } })
    const [asked, checked] = [source(['n'], [['20']]), second(['n'], [['20']])]
    const told = card(make({}, differing(asked), checked))
    expect([told.differs, card(make({}, asked, differing(checked))).differs]).toEqual([says, undefined])
    expect([cardOf(JSON.parse(JSON.stringify(told))), cardOf({ ...told, differs: 'ERP' }), cardOf({ ...told, differs: [1] })]).toEqual([told, null, null])
    expect(card(make({}, { ...asked, rows: { ...asked.rows, differs: Array.from({ length: 30 }, (_, at) => String(at)) } }, checked)).differs).toHaveLength(20)
  })
  test('a change from zero has no percent, and one from NULL is none', () => {
    const only = { labelColumn: 'w', because: 'It is a try' }
    expect(card(make(only, source(['w', 'n'], [['1', '0'], ['2', '5']]))).change).toEqual({ percent: null, value: '0', label: '1' })
    expect(card(make(only, source(['w', 'n'], [['1', null], ['2', '5']]))).change).toBeNull()
    expect(card(make(only, source(['w', 'n'], [['1', '-10'], ['2', '-5']]))).change).toMatchObject({ percent: 50 })
    expect(card(make(only, source(['w', 'n'], [['2', '5']]))).change).toBeNull()
  })
  test('with several parts has a colour for each, also where one has no value', () => {
    const rows = [['W 1', 'DE', '5'], ['W 1', 'FR', '2'], ['W 2', 'DE', '6'], ['W 2', 'IT', '1']]
    const look = { labelColumn: 'week', seriesColumn: 'land', row: 'all' as const }
    const made = card(make(look, source(['week', 'land', 'n'], rows), second(['n'], [['14']])))
    expect(made).toMatchObject({ kind: 'rows', value: null, points: { labels: ['W 1', 'W 2'], series: [{ name: 'DE', values: ['5', '6'] }, { name: 'FR', values: ['2', null] }, { name: 'IT', values: [null, '1'] }] }, check: { state: 'same', value: '14' } })
    expect(problem(make(look, source(['week', 'land', 'n'], rows), second(['n'], [['15']])))).toContain('14 and 15')
    const many = Array.from({ length: ANSWER_LIMITS.series + 1 }, (_, n) => ['W 1', `L${n}`, '1'])
    expect(problem(make(look, source(['week', 'land', 'n'], many), second(['n'], [['9']])))).toContain('a chart with more than 8 colours cannot be read')
    expect(problem(make({ ...look, row: 'last' }, source(['week', 'land', 'n'], rows), second(['n'], [['14']])))).toContain('set row to "all"')
  })
  test('with more rows than a chart shows says that there are more', () => {
    const rows = Array.from({ length: ANSWER_LIMITS.points + 100 }, (_, n) => [`d${n}`, String(n)])
    const made = card(make({ labelColumn: 'day' }, source(['day', 'n'], rows), second(['n'], [[String(rows.length - 1)]])))
    expect([made.value, made.points!.labels.length, made.points!.isCut, made.change!.label]).toEqual(['599', 500, true, 'd598'])
  })
  test('says that it does not know, with the reason', () => {
    expect(nothingSaid({ question: 'Why were they sent back?', connection: 'sales', why: 'No table has the reason.', asked: null, notes: [] })).toMatchObject({ kind: 'nothing', value: null, why: 'No table has the reason.', statement: null, tables: [] })
  })
})

describe('asked again', () => {
  const again = (look: Partial<AnswerLook>, asked: AnswerSource, checked: AnswerSource | null = null) => card(make({ period: 'last week', dataUntil: 'today 6:00', why: 'Fewer orders from Spain', ...look }, asked, checked, { isAgain: true }))
  test('what was said of the numbers of before is not said of the new ones, and the time is that of the row', () => {
    expect(again({ labelColumn: 'week' }, source(['week', 'n'], WEEKS))).toMatchObject({ value: '2847', period: 'W 1', dataUntil: null, why: null, check: { state: 'none' } })
    expect(again({ labelColumn: 'week', row: 'first' }, source(['week', 'n'], WEEKS)).period).toBe('W 50')
    expect(again({ labelColumn: 'week', row: 'all' }, source(['week', 'n'], WEEKS)).period).toBeNull()
  })
  test('without a label the words for the time hold only for a statement that has its dates in it', () => {
    const of = (statement: string) => again({}, source(['n'], [['1']], { statement })).period
    for (const statement of ["select count(*) from orders where day >= '2025-01-01' and day < '2026-01-01'", 'select count(*) from orders where year = 2025', 'select count(*) from orders_20250131']) expect(of(statement)).toBe('last week')
    for (const statement of ['select count(*) from orders', "select count(*) from orders where day > current_date - 7 and day > '2025-01-01'", "SELECT count(*) FROM o WHERE d > DATEADD(day, -7, GETDATE()) and y > 2020", "select n from w where y > 2020 and week = (select max(week) from w)", 'select n from t where d > now() -- 2025']) expect(of(statement)).toBeNull()
  })
  test('a second way that says nothing any more is one that does not say the same, and a number that is gone says why', () => {
    expect(again({}, source(['n'], [['5']]), second(['n'], [])).check).toMatchObject({ state: 'differs', value: null })
    const { look } = again({}, source(['n'], [['5']]))
    expect(look!.valueColumn).toBe('n')
    expect(makeAnswer({ look: look!, asked: source(['n'], [[null]]), checked: null, notes: [], isAgain: true })).toMatchObject({ code: 'no_value' })
    expect(makeAnswer({ look: look!, asked: source(['n'], []), checked: null, notes: [], isAgain: true })).toMatchObject({ code: 'no_rows' })
  })
})

describe('there is no card', () => {
  test('without a second way, or with the same statement once more', () => {
    expect(problem(make({}, source(['n'], [['1']])))).toContain('Count it in a second way first')
    expect(card(make({ because: 'There is only one table' }, source(['n'], [['1']]))).check).toEqual({ state: 'none', statement: null, value: null, how: null, because: 'There is only one table' })
    expect(problem(make({ because: 'x' }, source(['n'], [['1']], { statement: 'SELECT count(*)\n  FROM t;' }), second(['n'], [['1']], { statement: 'select count(*) from t' })))).toContain('the second one proves nothing')
  })
  test('when the two ways differ, until somebody says why', () => {
    const [one, other] = [source(['n'], [['2847']]), second(['n'], [['2901']])]
    expect(problem(make({}, one, other))).toContain('The two ways of counting differ: 2847 and 2901.')
    expect(card(make({ because: 'The second one has the customers of tests' }, one, other)).check).toMatchObject({ state: 'differs', value: '2901', because: 'The second one has the customers of tests' })
    // a page that asks again shows it, because nobody is there who could say why
    expect(card(make({}, one, other, { isAgain: true })).check).toMatchObject({ state: 'differs', value: '2901', because: null })
    // each row is held against its own
    const weeks = second(['week', 'n'], [['W 50', '3110'], ['W 51', '3241'], ['W 52', '3184'], ['W 2', '1']])
    expect(problem(make({ labelColumn: 'week' }, source(['week', 'customers'], WEEKS), weeks))).toContain('3 of the rows differ, for example W 51: 3240 and 3241; W 1: 2847 and nothing; W 2: nothing and 1')
  })
  test('without a row, for NULL, for a text, and when it is not clear which column or row', () => {
    const because = 'There is only one table'
    expect(problem(make({ because }, source(['n'], [])))).toContain('gave no row')
    // the sum of no row: the column is right, and there is no number for it
    expect(problem(make({ because }, source(['n'], [[null]])))).toContain('The number is NULL, so the database has none')
    expect(problem(make({ because, labelColumn: 'region' }, source(['region', 'n'], [['North', null]])))).toContain('The number is NULL')
    // what stands beside the rows says why, and the model reads it here too
    const from = source(['n'], [[null]]);
    const note = '"n" has no number, because what it has changed from is 0 or less there, and from that nothing changes by a percentage. Say so, and do not write 0.';
    expect(problem(make({ because }, { ...from, rows: { ...from.rows, notes: ['Amounts in USD were changed into EUR with the rates of "Rates".', note] } }))).toBe('The number is NULL, so the database has none: what it has changed from is 0 or less there, and from that nothing changes by a percentage. Ask in another way, or say with does_not_say what is missing.')
    expect(problem(make({ because }, source(['n', 'm'], [[null, null]])))).toContain('No column of the question has numbers')
    expect(problem(make({ because }, source(['name'], [['North']])))).toContain('No column of the question has numbers')
    expect(problem(make({ because, valueColumn: 'n' }, source(['n'], [[null]])))).toContain('The number is NULL')
    expect(problem(make({ because, valueColumn: 'n' }, source(['n'], [['many']])))).toContain('is no number: "many"')
    expect(problem(make({ because }, source(['n', 'm'], [['1', '2']])))).toContain('Several columns of the question have numbers: "n", "m"')
    expect(card(make({ because, valueColumn: 'M' }, source(['n', 'm'], [['1', '2']]))).value).toBe('2')
    expect(problem(make({ because, valueColumn: 'x' }, source(['n', 'm'], [['1', '2']])))).toContain('There is no column "x"')
    expect(problem(make({ because }, source(['n'], [['1'], ['2']])))).toContain('There are 2 rows')
    expect(problem(make({ because, labelColumn: 'w' }, source(['w', 'n'], WEEKS, { isCut: true })))).toContain('the last one here is not the last')
    expect(card(make({ because, labelColumn: 'w', row: 'first' }, source(['w', 'n'], WEEKS, { isCut: true }))).points!.isCut).toBe(true)
    for (const [rows, words] of [[[], 'gave no row'], [[[null]], 'The second question gave NULL, so it proves nothing'], [[['1'], ['2']], 'several rows without the label_column']] as Array<[Array<Array<string | null>>, string]>) expect(problem(make({}, source(['n'], [['1']]), second(['n'], rows)))).toContain(words)
    expect(problem(make({ checkColumn: 'n' }, source(['n'], [['1']]), second(['n'], [[null]])))).toContain('gave NULL')
    expect(problem(make({ labelColumn: 'w', row: 'all' }, source(['w', 'n'], WEEKS, { isCut: true }), second(['n'], [['1']])))).toContain('their sum says nothing')
  })
  test('a second question in the names of the company map may give the parts: their sum is the second way', () => {
    const parts = (rows: Array<Array<string | null>>, more: { isCut?: boolean } = {}): AnswerSource => ({ ...second(['region', 'n'], rows, more), across: { id: 'bbbbbbbbbbbb' } })
    const one = source(['n'], [['12.50']])
    expect(card(make({}, one, parts([['North', '10.25'], ['South', null], [null, '2.25']]))).check).toMatchObject({ state: 'same', value: '12.50', because: null })
    expect(problem(make({}, one, parts([['North', '10.25'], ['South', '2.26']])))).toContain('12.50 and 12.51, which is the sum of the 2 rows of the second one')
    expect(card(make({ because: 'Two regions overlap' }, one, parts([['North', '10.25'], ['South', '2.26']]))).check).toMatchObject({ state: 'differs', value: '12.51', because: 'Two regions overlap' })
    // not all of them are here, or which column it is stays open
    expect(problem(make({}, one, parts([['North', '10.25'], ['South', '2.25']], { isCut: true })))).toContain('several rows without the label_column')
    expect(problem(make({}, one, { ...second(['n', 'm'], [['1', '2'], ['3', '4']]), across: { id: 'b' } }))).toContain('Several columns of the second question have numbers')
  })
  test('a second question to another source says which one: the number stands in two systems', () => {
    const from = (...names: string[]) => ({ from: names.map((name) => ({ source: name, about: 'Orders', rows: 1, at: '2027-01-01T08:00:00.000Z' })) })
    const of = (base: AnswerSource, ...names: string[]): AnswerSource => ({ ...base, rows: { ...base.rows, ...from(...names) } })
    const [one, same, other] = [source(['n'], [['12']]), second(['n'], [['12']]), second(['n'], [['13']])]
    expect(card(make({}, of(one, 'ERP'), of(same, 'CRM', 'ERP', 'CRM'))).check).toEqual({ state: 'same', statement: 'select 2', value: '12', how: null, because: null, sources: ['CRM'] })
    expect(card(make({ because: 'The CRM has the tests too' }, of(one, 'ERP'), of(other, 'CRM'))).check).toMatchObject({ state: 'differs', value: '13', sources: ['CRM'] })
    // the same source in another statement is no other system, and a number that was counted once has no second one
    for (const check of [card(make({}, of(one, 'ERP', 'CRM'), of(same, 'CRM'))).check, card(make({}, one, same)).check, card(make({ because: 'There is one table' }, of(one, 'ERP'), null)).check]) expect(check).not.toHaveProperty('sources')
    const whole = card(make({}, of(one, 'ERP'), of(same, 'CRM')))
    expect(cardOf(JSON.parse(JSON.stringify(whole)))).toEqual(whole)
    for (const sources of ['CRM', [5], null]) expect(cardOf({ ...JSON.parse(JSON.stringify(whole)), check: { ...whole.check, sources } })).toBeNull()
  })
  test('the sum of rows keeps its digits, with cents and below zero', () => {
    const look = { labelColumn: 'w', row: 'all' as const }
    expect(card(make(look, source(['w', 'n'], [['a', '0.10'], ['b', '0.2'], ['c', '-0.05'], ['d', null]]), second(['n'], [['0.25']]))).check.state).toBe('same')
    expect(card(make(look, source(['w', 'n'], [['a', '9007199254740993'], ['b', '-1']]), second(['n'], [['9007199254740992']]))).check.state).toBe('same')
    expect(problem(make(look, source(['w', 'n'], [['a', '9007199254740993'], ['b', '-1']]), second(['n'], [['9007199254740993']])))).toContain('9007199254740992 and 9007199254740993')
    expect(card(make(look, source(['w', 'n'], [['a', '-0.5'], ['b', '-0.25']]), second(['n'], [['-0.75']]))).check.state).toBe('same')
    expect(card(make(look, source(['w', 'n'], [['a', '1e2'], ['b', '5']]), second(['n'], [['105']]))).check.state).toBe('same')
  })
})

describe('with the company map (ACR-3)', () => {
  const ofMap = (rows: Array<Array<string | null>>, more: Partial<AnswerSource> = {}): AnswerSource => ({ ...source([], rows), rows: { columns: [{ name: 'region', kind: 'text', unit: null }, { name: 'turnover', kind: 'decimal', unit: 'EUR' }], rows, isCut: false }, connection: 'crm, erp', across: { id: 'whole-id' }, ...more })
  test('the card keeps the question over several sources, and the unit that the map says', () => {
    const made = card(make({ unit: 'dollars', because: 'one way' }, ofMap([['North', '10.5']])))
    expect(made).toMatchObject({ value: '10.5', unit: 'EUR', across: { id: 'whole-id' }, connection: 'crm, erp', look: { unit: 'EUR', valueColumn: 'turnover' } })
    // without a unit in the map it is what the agent said
    expect(card(make({ unit: 'customers', because: 'one way', valueColumn: 'n' }, { ...ofMap([['5']]), rows: { columns: [{ name: 'n', kind: 'integer', unit: null }], rows: [['5']], isCut: false } })).unit).toBe('customers')
    expect(nothingSaid({ question: 'q', connection: 'c', why: 'w', asked: ofMap([]), notes: [] }).across).toEqual({ id: 'whole-id' })
  })
  test('one that the agent wrote itself says so, and only with the right words in the file', () => {
    const own = card(make({ because: 'one way' }, source(['n'], [['5']], { outsideMap: true })))
    expect(own.outsideMap).toBe(true)
    expect(card(make({ because: 'one way' }, source(['n'], [['5']])))).not.toHaveProperty('outsideMap')
    const read = (more: object) => cardOf({ ...JSON.parse(JSON.stringify(own)) as object, ...more })
    expect(read({})).toEqual(own)
    for (const wrong of [{ outsideMap: 'yes' }, { outsideMap: false }, { across: 'x' }, { across: { id: 5 } }, { across: null }]) expect(read(wrong)).toBeNull()
  })
})

describe('what of the company map counted (USE-1)', () => {
  const AT = '2026-12-01T08:00:00.000Z'
  const uses = [{ kind: 'object', id: 'order', title: 'Order', approvedAt: AT, sources: 1, isPart: true as const }, { kind: 'thing', id: 'customer', title: 'Customer', approvedAt: AT, sources: 3 }, { kind: 'link', id: 'order-customer', title: 'Buys', approvedAt: AT, sources: 2 }, { kind: 'number', id: 'turnover', title: 'Turnover', approvedAt: AT, sources: 1 }]
  const ofMap = (number: string | null, more: Partial<AnswerSource> = {}): AnswerSource => ({ ...source([], []), rows: { columns: [{ name: 'Turnover', kind: 'decimal', unit: 'EUR', number }], rows: [['412300.50']], isCut: false }, across: { id: 'q' }, mapAt: AT, uses, ...more })
  const complaint = { about: 'Open complaint', note: 'Not closed', by: null, entry: 'word/open-complaint' }
  test('the numbers first, then things and words; no table of a thing, no link, and nothing twice', () => {
    const made = card(make({}, ofMap('turnover'), null, { notes: [complaint, { about: 'Turnover', note: 'Without tax', by: null, entry: 'number/turnover' }, { about: 'bundle', note: 'in one box', by: 'Ana' }] }))
    expect(made.counted).toEqual([{ kind: 'number', id: 'turnover', title: 'Turnover', approvedAt: AT, sources: 1 }, { kind: 'thing', id: 'customer', title: 'Customer', approvedAt: AT, sources: 3 }, { kind: 'word', id: 'open-complaint', title: 'Open complaint' }])
    expect([made.mapAt, made.notes.length]).toEqual([AT, 3])
    expect(nothingSaid({ question: 'q', connection: 'c', why: 'w', asked: ofMap('turnover'), notes: [] }).counted).toHaveLength(2)
    // what else the record knows of an entry, such as the card of a number, stays there: nobody reads a card with a field that they do not know
    const withMore = { ...ofMap('turnover'), uses: ofMap('turnover').uses!.map((use) => ({ ...use, number: { formula: 'sum(amount)' } })) }
    const { counted } = nothingSaid({ question: 'q', connection: 'c', why: 'w', asked: withMore, notes: [] })
    expect(counted).toHaveLength(2)
    for (const one of counted!) expect(Object.keys(one).toSorted()).toEqual(['approvedAt', 'id', 'kind', 'sources', 'title'])
  })
  test('an approved number as it stands there is a checked one and needs no second way, and one that was worked out beside it is none', () => {
    const made = make({}, ofMap('turnover'))
    expect(card(made)).toMatchObject({ checkedNumber: 'turnover', check: { state: 'none', because: null } })
    expect((made as { words: string }).words).toContain('approved number')
    for (const number of [null, undefined]) expect(problem(make({}, ofMap(number as null)))).toContain('second way')
    expect(card(make({ because: 'one way' }, ofMap(null)))).not.toHaveProperty('checkedNumber')
  })
  test('a statement of the agent has nothing of it, also when its second way or a note is out of the map', () => {
    const made = card(make({}, source(['n'], [['412300.50']], { outsideMap: true }), ofMap('turnover', { statement: 'from order | take turnover' }), { notes: [complaint], notTaken: { numbers: [{ id: 'turnover', title: 'Turnover' }], why: 'It is without tax.' } }))
    expect(made).toMatchObject({ outsideMap: true, notTaken: { numbers: [{ id: 'turnover' }], why: 'It is without tax.' }, notes: [complaint] })
    for (const none of ['counted', 'checkedNumber', 'mapAt']) expect(made).not.toHaveProperty(none)
  })
  test('is read from the file of a card as it was written, and not with something else in it', () => {
    const made = { ...card(make({}, ofMap('turnover'))), notTaken: { numbers: [{ id: 'x', title: 'X' }], why: null } }
    const read = (more: object) => cardOf({ ...(JSON.parse(JSON.stringify(made)) as object), ...more })
    expect(read({})).toEqual(made)
    expect(read({ counted: [{ kind: 'number', id: 'a', title: 'A', isNew: true }] })).not.toBeNull()
    for (const wrong of [
      { checkedNumber: 5 }, { checkedNumber: true }, { mapAt: 5 }, { counted: 'x' }, { counted: [5] }, { counted: [{ kind: 'number', id: 'a' }] }, { counted: [{ kind: 'number', id: 'a', title: 'A', sources: 'many' }] }, { counted: [{ kind: 'number', id: 'a', title: 'A', isNew: 'yes' }] },
      { counted: [{ kind: 'number', id: 'a', title: 'A', approvedAt: 5 }] }, { notTaken: [] }, { notTaken: { numbers: [] } }, { notTaken: { numbers: [{ id: 'x' }], why: null } }, { notTaken: { numbers: [{ id: 'x', title: 'X' }], why: 5 } },
    ]) expect(read(wrong)).toBeNull()
  })
})

describe('a card from a file', () => {
  const good = () => JSON.parse(JSON.stringify(card(make({ labelColumn: 'week' }, source(['week', 'customers'], WEEKS), second(['n'], [['2847']]))))) as Record<string, unknown>
  test('comes back as it was made', () => {
    expect(cardOf(good())).toEqual(good() as never)
    expect(cardOf(JSON.parse(JSON.stringify(nothingSaid({ question: 'q', connection: 'c', why: 'w', asked: null, notes: [] }))))).not.toBeNull()
  })
  test('is none when somebody wrote something else into it', () => {
    for (const other of [
      null, 'x', [], {}, { ...good(), version: 2 }, { ...good(), kind: 'html' }, { ...good(), question: 5 }, { ...good(), value: '<b>5</b>' }, { ...good(), value: null }, { ...good(), change: 'up' }, { ...good(), change: { percent: '5', value: '1', label: 'x' } },
      { ...good(), points: { labels: ['a'], series: [{ name: '', values: ['1', '2'] }], isCut: false } }, { ...good(), points: { labels: ['a'], series: [{ name: '', values: ['x'] }], isCut: false } }, { ...good(), points: { labels: 'abc', series: [], isCut: false } },
      { ...good(), check: null }, { ...good(), check: { state: 'sure', statement: null, value: null, how: null, because: null } }, { ...good(), tables: [5] }, { ...good(), notes: [{ about: 'x' }] }, { ...good(), notes: [{ about: 'x', note: 'y', by: null, entry: 5 }] }, { ...good(), look: { question: 'x' } }, { ...good(), bytes: 'many' }, { ...good(), usd: null, statement: {} },
    ]) expect(cardOf(other)).toBeNull()
  })
})
