/** Actual figures beside the budget, three versions of one plan, an offer beside its invoice: "What was our turnover?" adds all of them up, and the number looks right. */
import { describe, expect, test } from 'bun:test'
import { link, object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion, SAME_AGAIN, sameAgain, withSameAgain } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })
const decimal = (title: string, more: Field = {}): Field => ({ type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'], ...more })
const day = text('Day', { format: 'date' })
const FIGURE = { id: key('Number'), account: text('Account'), month: text('Month'), scenario: text('Scenario'), amount: decimal('Amount') }
const entries = (objects: Record<string, unknown>, links: Record<string, unknown> = {}): Askable => askableOf({ objects, links, numbers: {}, things: {}, matches: {}, examples: {} } as never, Object.keys(objects), '2026-12-31')
const world = (fields: Record<string, Field> = FIGURE, keys: string[] = ['id'], name = 'figure'): Askable => entries({ [name]: object(name, 'erp', keys, fields) })
const asked = (query: string, askable: Askable) => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return { all: sameAgain(query, found.question, askable), notes: found.question.notes }
}
const ALL = 'select sum(amount) from figure'
/** What the answer says when these values stand in a column with this name, each with 10 rows. */
const said = (name: string, values: string[], more: Field = {}, { keys = ['id'], table = 'figure', twice = true }: { keys?: string[]; table?: string; twice?: boolean } = {}): string | null => {
  const at = /^[a-z_]+$/i.test(name) ? name : 'c1'
  const askable = world({ id: FIGURE.id, account: FIGURE.account, [at]: text(name, more), amount: FIGURE.amount }, keys.map((one) => (one === name ? at : one)), table)
  const { all } = asked(`select sum(amount) from ${table}`, askable)
  if (all.length === 0) return 'not asked'
  return all.map((one) => withSameAgain(one, values.map((value) => [value, '10', '500']), true, twice)).find((one) => one !== null) ?? null
}
const isSaid = (...all: Parameters<typeof said>): boolean => said(...all)?.includes(SAME_AGAIN) === true

describe('what stands in one table several times', () => {
  test('is asked about when a question adds it up, and said with what stands there', () => {
    for (const query of [ALL, 'select round(sum(amount), 0) from figure', "select sum(amount) from figure where month = '2026-01'", 'select account, sum(amount) from figure group by account', 'select avg(amount) from figure']) {
      const { all: [one, ...others], notes } = asked(query, world())
      expect([query, others.length, one?.values?.columns.map(({ title }) => title), one?.mixed !== null, one?.twice, notes.includes(one!.note)]).toEqual([query, 0, ['value', 'n', 'total'], query.includes('group by'), null, true])
    }
    const [one] = asked(ALL, world()).all
    expect(one!.note).toMatch(/^"Amount" of "\w+" is added up over every "Scenario" of "\w+", and the same can be in it more than once\.$/)
    expect(withSameAgain(one!, [['Actual', '240', '900'], ['Budget', '240', '950.50'], ['Forecast', '120', '480']], true, true)).toBe(`${one!.note.slice(0, -1)}: "Actual" 240, "Budget" 240 and "Forecast" 120.`)
    // one alone, nobody filled in the plan, nobody could ask, and each line of the answer has one
    for (const [rows, mixed] of [[[['Actual', '240', '900']], true], [[['Actual', '240', '900'], ['Budget', '240', '0']], true], [[['Actual', '240', '900'], [null, '3', '9']], true], [[], true], [null, true], [[['Actual', '240', '900'], ['Budget', '240', '950']], false]] as const) {
      expect([rows, withSameAgain(one!, rows, mixed, true)]).toEqual([rows, null])
    }
    expect(withSameAgain({ ...one!, values: null }, [['Actual', '240', '900'], ['Budget', '240', '950']], true, true)).toBe(one!.note)
  })
  test('and not when the query looks there, or adds up nothing', () => {
    for (const query of [
      "select sum(amount) from figure where scenario = 'Actual'", "select sum(amount) filter (where scenario = 'Actual') - sum(amount) filter (where scenario = 'Budget') from figure", 'select scenario, sum(amount) from figure group by scenario',
      'select count(*) from figure', 'select id, amount from figure', 'select max(amount) from figure',
    ]) expect([query, asked(query, world()).all]).toEqual([query, []])
  })
  test('plan beside actual, by the words of many systems and languages', () => {
    for (const [name, values] of [
      ['scenario', ['Actual', 'Budget', 'Forecast']], ['scenario', ['A', 'B']], ['scenario', ['base', 'optimistic']], ['Szenario', ['IST', 'PLAN']], ['plan_ist', ['I', 'P']], ['ist_plan_kz', ['1', '2']], ['PlanIst', ['Plan', 'Ist']], ['Soll/Ist', ['S', 'I']],
      ['WRTTP', ['01', '04']], ['value_type', ['actual', 'plan']], ['Wertart', ['Ist', 'Budget']], ['Datenart', ['IST', 'Hochrechnung']], ['type', ['Actuals', 'Forecast']], ['record_type', ['ACT', 'BUD']], ['version', ['Actual', 'Budget 2026', 'Forecast 2 2026']],
      ['category', ['Budget', 'Forecast']], ['scénario', ['Réel', 'Prévu']], ['type', ['réalisé', 'budget']], ['escenario', ['Real', 'Presupuesto']], ['tipo', ['consuntivo', 'previsione']], ['cenário', ['Realizado', 'Orçado']],
      ['シナリオ', ['実績', '予算']], ['情景', ['实际', '预算']], ['시나리오', ['실적', '예산']],
    ] as const) expect([name, values, isSaid(name, [...values])]).toEqual([name, values, true])
  })
  test('a mark with yes and no, and figures that are whole numbers', () => {
    const mark = (name: string) => asked(ALL, world({ id: FIGURE.id, [name]: { type: 'boolean', title: name, agents_may: ['show', 'group'] }, amount: { type: 'integer', title: 'Heads', agents_may: ['show', 'add_up'] } })).all
    for (const name of ['is_budget', 'ist_plan', 'forecast', 'plan_flag']) expect([name, mark(name).map((one) => withSameAgain(one, [['true', '3', '9'], ['false', '3', '8']], true, true)!.endsWith('"true" 3 and "false" 3.'))]).toEqual([name, [true]])
    // a repair that was planned is there once
    for (const name of ['planned', 'is_planned', 'is_open', 'on_budget']) expect([name, mark(name)]).toEqual([name, []])
  })
  test('the steps of one sale in one table', () => {
    for (const [name, values] of [
      ['document_type', ['quote', 'order', 'invoice']], ['type', ['ORDER', 'INVOICE', 'CREDIT_MEMO']], ['Belegart', ['Angebot', 'Auftrag', 'Lieferschein', 'Rechnung']], ['type de document', ['devis', 'facture']], ['tipo documento', ['pedido', 'factura']],
      ['tipo', ['preventivo', 'fattura']], ['kind', ['estimate', 'invoice']], ['doc_type', ['sales_order', 'sales_invoice']], ['伝票種類', ['見積', '受注', '請求']], ['单据类型', ['报价', '订单', '发票']],
    ] as const) expect([name, values, isSaid(name, [...values])]).toEqual([name, values, true])
  })
  test('the books of two standards', () => {
    for (const [name, values] of [['RLDNR', ['0L', '2L']], ['ledger', ['0L', '2L']], ['ledger', ['HGB', 'IFRS']], ['AFABE', ['01', '15', '30']], ['Bewertungsbereich', ['Handelsrecht', 'Steuerrecht']], ['depreciation_area', ['book', 'tax']]] as const) {
      expect([name, values, isSaid(name, [...values])]).toEqual([name, values, true])
    }
  })
  test('and nothing is said where a word only looks like it', () => {
    for (const [name, values] of [
      ['type', ['plan', 'add-on']], ['type', ['estimated', 'actual']], ['type', ['planned', 'unplanned']], ['kind', ['invoice', 'down payment']], ['type', ['order', 'return']], ['type', ['product', 'delivery']], ['category', ['target', 'retail']],
      ['scenario', ['Actual']], ['scenario', ['Budget 2025', 'Budget 2026']], ['version', ['Budget 2025', 'Budget 2026']], ['version', ['1.2', '1.3']], ['app_version', ['Budget', 'Actual']], ['ledger', ['sales', 'purchases']], ['customer_type', ['quote', 'invoice']],
      ['status', ['quote', 'invoice']], ['reference_type', ['order', 'invoice']], ['plan', ['basic', 'pro']], ['Soll/Haben', ['Soll', 'Haben']], ['remark', ['Actual', 'Budget']], ['test_scenario', ['login', 'logout']], ['plan_ist_abweichung', ['1', '2']],
    ] as const) expect([name, values, isSaid(name, [...values])]).toEqual([name, values, false])
  })
  test('what is paid for an order and for an invoice is paid once', () => {
    for (const table of ['payment', 'receipt', 'message']) expect([table, isSaid('type', ['order', 'invoice'], {}, { table })]).toEqual([table, false])
  })
  test('of two columns that may say it, both are looked at', () => {
    const { all } = asked(ALL, world({ id: FIGURE.id, type: text('Type'), value_type: text('Value type'), amount: FIGURE.amount }))
    expect(all.map((one) => withSameAgain(one, one.note.includes('"Type"') ? [['rent', '5', '9'], ['energy', '5', '8']] : [['Plan', '5', '9'], ['Actual', '5', '8']], true, true) !== null).toSorted()).toEqual([false, true])
  })
  test('what the map lists decides before anybody is asked, and what it explains is read', () => {
    expect(said('scenario', ['x'], { enum: ['Actual'] })).toBe('not asked')
    expect(said('type', ['x'], { enum: ['rent', 'transport'] })).toBe('not asked')
    expect(isSaid('type', ['10', '20'], { enum: ['10', '20'], description: '10: actual. 20: budget.' })).toBe(true)
    expect(said('type', ['10', '20'], { enum: ['10', '20'] })).toBe('not asked')
    // nobody may see it or group by it
    for (const more of [{ agents_may: ['show'] }, { agents_may: ['group'] }, { personal: true }]) expect([more, said('scenario', ['Actual', 'Budget'], more)]).toEqual([more, 'not asked'])
  })
})

describe('several versions of one plan', () => {
  const plan = { account: text('Account'), month: text('Month', { format: 'date' }), version: text('Version'), amount: decimal('Amount') }
  const BUDGET = 'select sum(amount) from budget'
  test('are said in a table of plans, and elsewhere where the key says that a thing has several', () => {
    expect(isSaid('version', ['1', '2', 'final'], {}, { table: 'budget' })).toBe(true)
    expect(isSaid('budget_version', ['1', '2'])).toBe(true)
    expect(isSaid('revision', ['1', '2'], {}, { table: 'quote' })).toBe(true)
    expect(isSaid('revision', ['1', '2'], {}, { keys: ['id', 'revision'] })).toBe(true)
    // each has one version alone, whatever its number is
    expect(isSaid('revision', ['1', '2'], {}, { keys: ['id', 'revision'], twice: false })).toBe(false)
    expect(isSaid('revision', ['1', '2'])).toBe(false)
  })
  test('the source is asked for one thing that is there in two versions', () => {
    const askable = world(plan, ['account', 'month', 'version'], 'budget')
    const { all: [one] } = asked(`${BUDGET} where month >= '2026-01-01'`, askable)
    expect([one!.twice!.keys, one!.twice!.limit, one!.twice!.columns.length, one!.twice!.having !== null, one!.twice!.where !== null]).toEqual([[{ kind: 'field', field: 't0.account' }, { kind: 'field', field: 't0.month' }], 1, 1, true, true])
    for (const query of [`${BUDGET} where version = 'final'`, 'select version, sum(amount) from budget group by version']) expect([query, asked(query, askable).all]).toEqual([query, []])
  })
  test('a number that counts how often a row was changed is no version of a plan', () => {
    const lock = { ...plan, version: { type: 'integer', title: 'Version', agents_may: ['show', 'group'] } }
    expect(asked('select sum(amount) from payment', world({ id: FIGURE.id, ...lock }, ['id'], 'payment')).all).toEqual([])
    expect(asked(BUDGET, world({ id: FIGURE.id, ...lock }, ['id'], 'budget')).all.length).toBe(1)
  })
  test('scenario and version are two things, and a query can look at one of them', () => {
    const both = world({ ...plan, scenario: text('Scenario') }, ['account', 'month', 'scenario', 'version'], 'budget')
    expect(asked(BUDGET, both).all.map(({ readings }) => readings.at(-1)!.why)).toEqual(['planned', 'version'])
    expect(asked(`${BUDGET} where scenario = 'Budget'`, both).all.map(({ readings }) => readings.at(-1)!.why)).toEqual(['version'])
  })
})

describe('where it stands in another table', () => {
  const fact = { id: key('Number'), scenario_key: key('Scenario key'), day, amount: decimal('Amount') }
  const star = (scenario: Record<string, Field> = { scenario_key: key('Key'), scenario_name: text('Scenario name') }, name = 'scenario', connection = 'erp'): Askable =>
    entries({ figure: object('figure', 'erp', ['id'], fact), [name]: object(name, connection, ['scenario_key'], scenario) }, { a: link('a', 'figure', 'scenario_key', name, 'scenario_key') })
  test('a table of its own for the scenarios, as a warehouse has it', () => {
    const { all: [one] } = asked(ALL, star())
    expect([one!.values!.tables.length, one!.note.includes('"Scenario name"'), one!.all]).toEqual([2, true, 'SELECT b."scenario_name" AS value, count(*) AS n, sum(a."amount") AS total FROM "figure" a LEFT JOIN "scenario" b ON a."scenario_key" = b."scenario_key" GROUP BY b."scenario_name" ORDER BY n DESC'])
    expect(withSameAgain(one!, [['Actual', '5', '9'], ['Budget', '5', '8']], true, true)).toContain(SAME_AGAIN)
    expect(asked(ALL, star({ scenario_key: key('Key'), name: text('Name') })).all.length).toBe(1)
    for (const query of [`${ALL} where scenario_key = '1'`, "select sum(f.amount) from figure f join scenario s on f.scenario_key = s.scenario_key where s.scenario_name = 'Actual'"]) expect([query, asked(query, star()).all]).toEqual([query, []])
    // the name of something else
    expect(asked(ALL, star({ scenario_key: key('Key'), name: text('Name') }, 'branch')).all).toEqual([])
    // the number of the scenario is a part of the key, as it is where each figure stands there once for each of them
    const figure = object('figure', 'erp', ['account', 'scenario_key'], { ...fact, account: text('Account') })
    const inKey = entries({ figure, scenario: object('scenario', 'erp', ['scenario_key'], { scenario_key: key('Key'), name: text('Name') }) }, { a: link('a', 'figure', 'scenario_key', 'scenario', 'scenario_key') })
    expect(asked(ALL, inKey).all.map(({ values }) => values!.tables.length)).toEqual([2])
    // another source has the names, so the rows say it with their number
    expect(asked(ALL, star(undefined, 'scenario', 'crm')).all.map(({ note, values }) => [note.includes('"Scenario key"'), values!.tables.length])).toEqual([[true, 1]])
  })
  test('the lines of an offer are those of an offer', () => {
    const line = { no: key('Number'), pos: { type: 'integer', title: 'Line', agents_may: ['show'] }, net: decimal('Net amount') }
    const askable = entries({ document: object('document', 'erp', ['no'], { no: key('Number'), kind: text('Kind') }), 'document-line': object('document-line', 'erp', ['no', 'pos'], line) }, { a: link('a', 'document-line', 'no', 'document', 'no') })
    const { all: [one] } = asked('select sum(net) from document_line', askable)
    expect([one!.readings.at(-1)!.why, one!.values!.tables.length, withSameAgain(one!, [['quote', '5', '9'], ['invoice', '5', '8']], true, true)?.endsWith('"quote" 5 and "invoice" 5.')]).toEqual(['step', 2, true])
    expect(asked("select sum(l.net) from document_line l join document d on l.no = d.no where d.kind = 'invoice'", askable).all).toEqual([])
  })
})
