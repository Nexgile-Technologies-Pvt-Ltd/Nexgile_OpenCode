/** "credit_note" and 102.00 without a minus: "What did we invoice?" adds it to the turnover, and the number looks right. */
import { describe, expect, test } from 'bun:test'
import { link, object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, ADDED_ALIKE, addedAlike, askableOf, checkQuestion, TAKEN_OFF_TWICE, takenOff, withAlike, withTakenOff } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const key = (title: string): Field => text(title, { agents_may: ['show', 'group', 'join'] })
const decimal = (title: string, more: Field = {}): Field => ({ type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'], ...more })
const ROW = { no: key('Number'), kind: text('Kind'), customer: key('Customer'), day: text('Day', { format: 'date' }), net: decimal('Net amount'), paid: decimal('Paid amount') }
const LINE = { no: key('Number'), pos: { type: 'integer', title: 'Line', agents_may: ['show'] }, article: text('Article'), net: decimal('Net amount') }
const world = (row: Record<string, Field> = ROW, line: Record<string, Field> = LINE): Askable =>
  askableOf({ objects: { invoice: object('invoice', 'erp', ['no'], row), 'invoice-line': object('invoice-line', 'erp', ['no', 'pos'], line) }, links: { a: link('a', 'invoice-line', 'no', 'invoice', 'no') }, numbers: {}, things: {}, matches: {}, examples: {} } as never, ['invoice', 'invoice-line'], () => true, ['sales'])
const asked = (query: string, askable: Askable) => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return addedAlike(query, found.question, askable)
}
const ALL = 'select sum(net) from invoice'
const NOTE = '"Net amount" of "Invoices" is added up without a minus, whatever "Kind" of "Invoices" says.'
/** What the answer says when these values stand in a column with this name, each with 10 rows and this sum. */
const said = (name: string, totals: Record<string, number>, more: Field = {}): string | null => {
  const at = /^[a-z_]+$/i.test(name) ? name : 'c1'
  const [one] = asked(ALL, world({ no: ROW.no, [at]: text(name, more), net: ROW.net }))
  return one === undefined ? 'not asked' : withAlike(one, Object.entries(totals).map(([value, total]) => [value, '10', String(total)]), true)
}
const isSaid = (name: string, values: string[], more: Field = {}): boolean => said(name, Object.fromEntries(values.map((value, at) => [value, 100 + at])), more)?.includes(ADDED_ALIKE) === true

describe('amounts that count the other way round in some rows', () => {
  test('are asked about when a question adds them up', () => {
    for (const query of [ALL, 'select round(sum(net), 0) from invoice', "select sum(net) from invoice where day >= '2026-12-01'", 'select customer, sum(net) from invoice group by customer', 'select avg(net) from invoice']) {
      const [one, ...others] = asked(query, world())
      expect([query, one?.note.replaceAll('Invoices', 'invoice').replaceAll('"invoice"', '"Invoices"'), others.length, one?.values?.columns.map(({ title }) => title), one?.mixed !== null]).toEqual([query, one!.note, 0, ['value', 'n', 'total'], query.includes('group by')])
    }
  })
  test('and not when the query looks at the kind, or adds up nothing of it', () => {
    for (const query of [
      "select sum(net) from invoice where kind = 'invoice'", "select sum(net) filter (where kind <> 'credit_note') - sum(net) filter (where kind = 'credit_note') from invoice", 'select kind, sum(net) from invoice group by kind', "select sum(net) filter (where kind <> 'refund') from invoice",
      'select count(*) from invoice', 'select no, net from invoice', 'select max(net) from invoice', "select count(*) from invoice where net > 100",
    ]) expect([query, asked(query, world())]).toEqual([query, []])
  })
  test('one sentence for two amounts of one table, and the lines of a credit note are those of a credit note', () => {
    expect(asked('select sum(net), sum(paid) from invoice', world()).length).toBe(1)
    const [one] = asked('select article, sum(net) from invoice_line group by article', world())
    expect([one!.note.includes('"Kind"'), one!.values!.tables.length, one!.mixed !== null]).toEqual([true, 2, true])
    expect(asked("select sum(l.net) from invoice_line l join invoice i on l.no = i.no where i.kind = 'invoice'", world())).toEqual([])
  })
  test('the source is asked, and only rows without a minus are said', () => {
    const [one] = asked(ALL, world())
    const note = one!.note
    expect(note).toBe(NOTE.replaceAll('Invoices', /of "(.+?)" is/.exec(note)![1]!))
    expect(withAlike(one!, [['invoice', '1200', '500000.00'], ['credit_note', '54', '9000.50']], true)).toBe(`${note.slice(0, -1)}: "invoice" 1200 and "credit_note" 54.`)
    for (const rows of [
      [['invoice', '1200', '500000'], ['credit_note', '54', '-9000']], [['invoice', '1200', '500000']], [['credit_note', '54', '9000']], [['invoice', '1200', '500000'], ['down payment', '3', '9000']], [], [['invoice', '12', '5'], [null, '4', '9']],
      [['invoice', '12', '5'], ['credit_note', '4', '0']], [['invoice', '12', '5'], ['credit_note', '4', null]],
    ]) expect([rows, withAlike(one!, rows, true)]).toEqual([rows, null])
    // each line of the answer has one kind alone, and nobody could ask
    expect(withAlike(one!, [['invoice', '1200', '500000'], ['credit_note', '54', '9000']], false)).toBeNull()
    expect(withAlike(one!, null, true)).toBeNull()
    expect(withAlike({ ...one!, values: null }, [['invoice', '1200', '500000'], ['credit_note', '54', '9000']], true)).toBe(note)
  })
  test('by the words of many systems and languages', () => {
    for (const [name, values] of [
      ['kind', ['invoice', 'credit_note']], ['type', ['INVOICE', 'CREDIT MEMO']], ['document_type', ['Invoice', 'CreditMemo']], ['move_type', ['out_invoice', 'out_refund']], ['move_type', ['out_invoice', 'in_invoice']], ['transaction_type', ['sale', 'refund', 'tax']],
      ['payment_type', ['payment', 'refund']], ['Belegart', ['Rechnung', 'Gutschrift']], ['Rechnungsart', ['Rechnung', 'Stornorechnung']], ['type de document', ['facture', 'avoir']], ['tipo', ['factura', 'nota de crédito']], ['tipo documento', ['fattura', 'nota di credito']],
      ['tipo', ['fatura', 'devolução']], ['伝票区分', ['売上', '返品']], ['구분', ['매출', '환불']], ['单据类型', ['发票', '红字发票']],
      ['direction', ['in', 'out']], ['movement_type', ['receipt', 'issue', 'transfer']], ['movement_type', ['goods_receipt', 'goods_issue']], ['Bewegungsart', ['Zugang', 'Abgang']], ['Bewegungsart', ['Wareneingang', 'Warenausgang']], ['sens', ['entrée', 'sortie']], ['入出庫区分', ['入庫', '出庫']],
      ['type', ['income', 'expense']], ['type', ['deposit', 'withdrawal']], ['side', ['buy', 'sell']], ['side', ['B', 'S', 'buy', 'sell']], ['entry_type', ['debit', 'credit']], ['debit_credit', ['D', 'C']], ['dc_indicator', ['DR', 'CR']], ['SHKZG', ['S', 'H']], ['DRCRK', ['S', 'H']],
      ['Soll/Haben', ['S', 'H']], ['Soll/Haben', ['Soll', 'Haben']], ['借贷方向', ['借', '贷']], ['貸借区分', ['借方', '貸方']], ['sign', ['+', '-']], ['Vorzeichen', ['1', '-1']],
    ] as const) expect([name, values, isSaid(name, [...values])]).toEqual([name, values, true])
  })
  test('and not where a word only looks like it', () => {
    for (const [name, values] of [
      ['kind', ['invoice', 'down payment']], ['type', ['A', 'B']], ['type', ['S', 'H']], ['status', ['paid', 'refunded']], ['status', ['in', 'out']], ['payment_method', ['debit', 'credit']], ['card_type', ['debit', 'credit']], ['payment_type', ['credit', 'cash']], ['payment_type', ['credit', 'debit', 'cash']],
      ['customer_type', ['business', 'return']], ['country', ['IN', 'DE']], ['Zahlungsart', ['Lastschrift', 'Gutschrift']], ['kind', ['in']], ['direction', ['north', 'south']], ['sign', ['+']], ['remark', ['invoice', 'credit_note']], ['type', ['retail', 'wholesale']],
    ] as const) expect([name, values, isSaid(name, [...values])]).toEqual([name, values, false])
  })
  test('what the map lists decides before anybody is asked', () => {
    expect(said('remark', { a: 1 })).toBe('not asked')
    expect(said('kind', { a: 1 }, { enum: ['invoice', 'proforma'] })).toBe('not asked')
    expect(isSaid('remark', ['invoice', 'credit_note'], { enum: ['invoice', 'credit_note'] })).toBe(true)
    // SAP with an explanation
    for (const description of ['S: debit. H: credit.', 'S = Soll, H = Haben', '"S" is a debit, "H" is a credit']) expect([description, isSaid('bookkey', ['S', 'H'], { description, enum: ['S', 'H'] })]).toEqual([description, true])
    expect(isSaid('bookkey', ['S', 'H'], { enum: ['S', 'H'] })).toBe(false)
    // the map says already that it is taken off, and that sentence stands below the number (looks-past.ts)
    expect(said('kind', { G: 1, R: 1 }, { enum: ['R', 'G'], description: 'R: an invoice. G: a credit note, its amount is taken off.' })).toBe('not asked')
  })
  test('an amount that says by its name that it has its sign is believed', () => {
    for (const name of ['net_signed', 'signed_amount', 'amountTotalSigned']) expect([name, asked(`select sum(${name}) from invoice`, world({ no: ROW.no, kind: ROW.kind, [name]: decimal('Amount') }))]).toEqual([name, []])
    for (const name of ['assigned_amount', 'quantity', 'amount']) expect([name, asked(`select sum(${name}) from invoice`, world({ no: ROW.no, kind: ROW.kind, [name]: decimal(name) })).length]).toEqual([name, 1])
  })
  test('a column that nobody may see or group by is not asked', () => {
    for (const more of [{ agents_may: ['show'] }, { agents_may: ['group'] }, { personal: true }]) expect([more, asked(ALL, world({ ...ROW, kind: text('Kind', more) }))]).toEqual([more, []])
  })
})

describe('what is taken off', () => {
  const row = { ...ROW, cost: decimal('Cost'), discount: decimal('Discount given') }
  const off = (query: string) => { const found = checkQuestion(query, world(row), { today: '2026-12-31', limit: 500 }); if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`); return takenOff(found.question, world(row)) }
  test('is asked for when its name or its rows say what it is', () => {
    for (const [query, amounts] of [
      ["select sum(net) filter (where kind <> 'credit_note') - sum(net) filter (where kind = 'credit_note') from invoice", ['Net amount']], ["select sum(net) - 2 * 1 - sum(net) filter (where kind in ('refund', 'credit memo')) from invoice", ['Net amount']],
      ["select sum(case when kind = 'credit_note' then -net else net end) from invoice", ['Net amount']], ["select sum(case when kind = 'invoice' then 1 when kind = 'refund' then -1 else 0 end * net) from invoice", ['Net amount']],
      ['select sum(net) - sum(cost) from invoice', ['Cost']], ['select (sum(net) - coalesce(sum(cost), 0)) / sum(net) from invoice', ['Cost']], ['select sum(net - cost) from invoice', ['Cost']], ['select sum(net - discount - cost) from invoice', ['Cost', 'Discount given']],
      ["select customer, sum(net) filter (where kind = 'in') - sum(net) filter (where kind = 'out') from invoice group by customer", ['Net amount']],
    ] as const) expect([query, off(query).map(({ note }) => /^"(.+?)"/.exec(note)![1])]).toEqual([query, [...amounts]])
  })
  test('and not a year before, another amount, or what comes in', () => {
    for (const query of [
      "select sum(net) filter (where day >= '2026-01-01') - sum(net) filter (where day < '2026-01-01') from invoice", 'select sum(net) - sum(paid) from invoice', "select sum(net) filter (where kind = 'invoice') - sum(net) filter (where kind = 'down payment') from invoice",
      "select sum(net) - sum(net) filter (where kind <> 'credit_note') from invoice", 'select sum(net) + sum(cost) from invoice', 'select sum(cost) from invoice',
    ]) expect([query, off(query)]).toEqual([query, []])
  })
  test('and said when it is below zero', () => {
    const [one] = off("select customer, sum(net) - sum(net) filter (where kind = 'refund') from invoice where day >= '2026-01-01' group by customer having sum(net) > 5 order by customer")
    expect([one!.note.endsWith(TAKEN_OFF_TWICE), one!.total.keys, one!.total.columns.length, one!.total.where !== null, one!.total.having, one!.total.order]).toEqual([true, [], 1, true, null, []])
    expect(withTakenOff(one!, [['-9000.50']])).toBe(one!.note)
    for (const rows of [[['9000.50']], [['0']], [[null]], [], null]) expect([rows, withTakenOff(one!, rows)]).toEqual([rows, null])
  })
})
