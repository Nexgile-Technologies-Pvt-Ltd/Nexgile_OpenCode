/** 1,200 invoices for "How many invoices do we have?", of which 100 are marked as deleted and 109 as a test: the number looks right, and the source says itself that it is not (#2481). */
import { describe, expect, test } from 'bun:test'
import { link, number, object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion, countsNeverMeant, markedToo, markOf, withMarked } from '../index.ts'

type Field = Record<string, unknown>
const text = (title: string, more: Field = {}): Field => ({ type: 'string', title, agents_may: ['show', 'group', 'join'], ...more })
const yes = (title: string, more: Field = {}): Field => ({ type: 'boolean', title, agents_may: ['show', 'group'], ...more })
const ROW = { no: text('Number'), customer: text('Customer'), net: { type: 'string', format: 'decimal', title: 'Net amount', agents_may: ['show', 'add_up'] }, deleted: yes('Deleted') }
const CUSTOMER = { no: text('Number'), town: text('Town'), active: yes('Active') }
const world = (invoice: Record<string, Field> = ROW, customer: Record<string, Field> = CUSTOMER, numbers: Record<string, unknown> = {}): Askable => askableOf({
  objects: { invoice: object('invoice', 'erp', ['no'], invoice), customer: object('customer', 'erp', ['no'], customer) }, links: { a: link('a', 'invoice', 'customer', 'customer', 'no') }, numbers, things: {}, matches: {}, examples: {},
} as never, ['invoice', 'customer'], () => true, ['sales'], { things: [], connections: ['erp'] })
const asked = (query: string, askable: Askable = world()) => {
  const found = checkQuestion(query, askable, { today: '2027-01-02', limit: 500 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return { marked: markedToo(query, found.question, askable), notes: found.question.notes }
}
const said = (query: string, askable?: Askable): string[] => asked(query, askable).marked.map((one) => one.said)
const ALL = 'select count(*) from invoice'
const [DELETED, ACTIVE] = ['"Deleted" of "Invoices" is yes', '"Active" of "Customers" is no']

describe('what the name of a column says of a row', () => {
  const means = (name: string, title = name) => { const mark = markOf(name, { title }, { name: 'account', title: 'Customer' }); return mark === null ? null : `${mark.isMeant} ${mark.isWith ? 'yes' : 'no'}` }
  test('that nobody means it, with yes', () => {
    for (const name of [
      'deleted', 'is_deleted', 'isDeleted', 'IS_DELETED', 'deletion_flag', 'soft_deleted', 'cancelled', 'canceled', 'is_void', 'is_test', 'test_account', 'is_test_customer', 'duplicate', 'is_draft', 'is_internal', 'gelöscht', 'geloescht', 'ist_storniert', 'Löschkennzeichen gelöscht', 'supprimé', 'est_annulée',
      'eliminado', 'anulada', 'annullato', 'cancelada', 'excluído', '削除済み', '削除フラグ', 'テスト', '삭제여부', '취소', '已删除', '作废', '是否测试'.slice(2),
    ]) expect([name, means(name)]).toEqual([name, name === 'Löschkennzeichen gelöscht' ? null : 'never yes'])
    // a name of a system says nothing, and its title does
    expect([means('xloek', 'Deleted'), means('c_17', 'Is a test')]).toEqual(['never yes', 'never yes'])
  })
  test('that it is over, which somebody can mean', () => {
    for (const name of ['inactive', 'is_archived', 'disabled', 'hidden', 'expired', 'deaktiviert', 'archivé', 'inactivo', 'archiviata', 'desativado', '無効', '비활성', '已停用']) expect([name, means(name)]).toEqual([name, 'perhaps yes'])
    for (const name of ['active', 'is_active', 'isActive', 'currently_active', 'enabled', 'is_valid', 'aktiv', 'gültig', 'actif', 'vigente', 'attivo', 'ativa', '有効', '활성', '启用', '有效']) expect([name, means(name)]).toEqual([name, 'perhaps no'])
  })
  test('and nothing where another word turns it round or says more', () => {
    for (const name of ['not_deleted', 'nicht_gelöscht', 'test_passed', 'email_valid', 'has_active_contract', 'can_be_deleted', 'deleted_by_customer', 'invoice_cancelled', 'internal_sales', 'blocked', 'closed', 'paid', 'open', 'is_company', 'newsletter', 'tested', 'contest', 'latest_order_paid', '未削除', '非公開'])
      expect([name, means(name)]).toEqual([name, null])
  })
})

describe('rows that nobody means and that count', () => {
  test('are asked about wherever they count, or other rows are found by them', () => {
    for (const query of [ALL, 'select sum(net) from invoice', 'select customer, count(*) from invoice group by customer', "select count(*) from invoice where no <> 'deleted'"]) expect([query, said(query)]).toEqual([query, [DELETED]])
    expect(said('select count(*) from customer')).toEqual([ACTIVE])
    // an invoice of a customer who is not active any more is an invoice
    expect(said('select c.town, count(*) from invoice i join customer c on i.customer = c.no group by c.town')).toEqual([DELETED])
    const [, one] = asked('select count(*) from customer c where exists (select 1 from invoice i where i.customer = c.no)').marked
    // of rows that are only looked for nobody can say how many of them count, so it is how many there are
    expect([one!.said, one!.values, one!.all]).toEqual([DELETED, null, { table: 'invoice', column: 'deleted' }])
  })
  test('and where a question only lists rows, because no line of it says that it is deleted', () => {
    for (const query of ['select no from invoice', 'select no, net from invoice order by net desc limit 10', 'select i.no, c.town from customer c join invoice i on i.customer = c.no']) expect([query, said(query)]).toEqual([query, [DELETED]])
    const [one] = asked("select no from invoice where no like 'R%' limit 10").marked
    expect([one!.values?.isGrouped, one!.values?.where !== null]).toEqual([true, true])
    // whoever wants to know which towns there are lists no customers
    for (const query of ['select distinct town from customer', 'select no, deleted from invoice', 'select no from invoice where not deleted']) expect([query, said(query)]).toEqual([query, []])
  })
  test('and not when the query looks at the column, in whatever way', () => {
    for (const query of [`${ALL} where not deleted`, `${ALL} where deleted = false`, `${ALL} where deleted`, 'select deleted, count(*) from invoice group by deleted', 'select count(*) filter (where not deleted) from invoice', 'select no, deleted from invoice']) expect([query, said(query)]).toEqual([query, []])
  })
  test('for three columns of a table at most, also where 1 and 0 stand for yes and no', () => {
    const many = world({ ...ROW, is_test: yes('Test'), void: { type: 'integer', title: 'Void', agents_may: ['show', 'group'] }, draft: yes('Draft') })
    expect(said(ALL, many)).toEqual([DELETED, '"Test" of "Invoices" is yes', '"Void" of "Invoices" is yes'])
    // a text with this name is a code, which has its own sentence (unexplained.ts)
    expect(said(ALL, world({ ...ROW, deleted: text('Deleted', { maxLength: 1, agents_may: ['show', 'group'] }) }))).toEqual([])
    expect(asked(ALL, world({ ...ROW, deleted: text('Deleted', { maxLength: 1, agents_may: ['show', 'group'] }) })).notes).toEqual(['Nobody has explained "Deleted" of "Invoices", and every row counts here, whatever stands there.'])
  })
  test('and not twice: what most numbers of the company leave out is said as that, and what a number says itself is decided', () => {
    const count = (id: string, more: object) => ({ [id]: number(id, { object: 'invoice', formula: 'count()', ...more } as never) })
    const usual = world(ROW, CUSTOMER, { ...count('invoices', { where: 'not deleted' }), ...count('bills', { where: 'not deleted' }) })
    expect([said(ALL, usual), asked(ALL, usual).notes.filter((one) => one.includes('deleted')).length]).toEqual([[], 1])
    const decided = world(ROW, CUSTOMER, count('everything', { description: 'Every invoice, also the deleted ones.' }))
    expect(said('select everything from invoice', decided)).toEqual([])
    expect(said('select everything from invoice', world(ROW, CUSTOMER, count('everything', {})))).toEqual([DELETED])
  })
  test('nobody hears of a column that they may not see, and one that may only be shown is said without a number', () => {
    expect(said(ALL, world({ ...ROW, deleted: yes('Deleted', { agents_may: 'never' }) }))).toEqual([])
    const [one] = asked(ALL, world({ ...ROW, deleted: yes('Deleted', { agents_may: ['show'] }) })).marked
    expect([one!.said, one!.values, one!.all]).toEqual([DELETED, null, null])
  })
})

describe('the sentence, once the source was asked', () => {
  const [one] = asked(ALL).marked
  const [other] = asked('select count(*) from customer').marked
  test('has how many they are, and is none where there is no such row', () => {
    expect(asked(ALL).notes).toEqual([one!.note])
    expect([withMarked(one!, null, 'these'), withMarked(other!, null, 'all')]).toEqual(['Nothing here looks at whether "Deleted" of "Invoices" is yes, and every row counts.', 'Nothing here looks at whether "Active" of "Customers" is no, and all of them count.'])
    for (const [no, of] of [['false', 'true'], ['f', 't'], ['0', '1'], ['0', '-1'], ['N', 'Y']] as const) expect(withMarked(one!, [[no, '1100'], [of, '100'], [null, '7']], 'these')).toBe('"Deleted" of "Invoices" is yes for 100 of these rows, and they count here too.')
    expect(withMarked(one!, [['true', '100']], 'all')).toBe('"Deleted" of "Invoices" is yes for 100 of all its rows, and nothing here leaves them out.')
    expect([withMarked(other!, [['true', '333'], ['false', '67']], 'these'), withMarked(other!, [['true', '333'], ['false', '67']], 'all')]).toEqual(['"Active" of "Customers" is no for 67 of these rows, and they count here like the others.', '"Active" of "Customers" is no for 67 of all its rows, and nothing here looks at that.'])
    for (const rows of [[], [['false', '1200']], [[null, '1200']], [['', '3']]]) expect([rows, withMarked(one!, rows, 'these')]).toEqual([rows, null])
  })
  test('is none where the numbers that stand there are days and no yes and no', () => {
    expect(withMarked(one!, [['0', '1100'], ['20261231', '100']], 'these')).toBeNull()
    expect(withMarked(one!, [['1', '12'], ['2', '100']], 'all')).toBeNull()
  })
  test('tells a model of those alone that nobody means', () => {
    const notes = (of: typeof one) => [of!.note, withMarked(of!, [['true', '5'], ['false', '6']], 'these')!, withMarked(of!, [['true', '5'], ['false', '6']], 'all')!]
    expect([notes(one).map(countsNeverMeant), notes(other).map(countsNeverMeant)]).toEqual([[true, true, true], [false, false, false]])
    expect(countsNeverMeant('The map says of "State" of "Job": "void: a mistake" Nothing here looks at that, and every row counts.')).toBe(false)
  })
})
