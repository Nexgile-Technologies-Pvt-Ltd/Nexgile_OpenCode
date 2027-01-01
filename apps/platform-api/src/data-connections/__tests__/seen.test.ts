import { describe, expect, test } from 'bun:test'
import type { DataHidden } from '@nexgile/platform-client'
import { behindView, markOf, keyOf, type KnownTable, type Rules, whatIsSeen } from '../seen.ts'

const table = (path: string, columns: Array<string | [name: string, madeOf: string]> = ['id', 'name', 'email'], more: Partial<KnownTable> = {}): KnownTable => {
  const [schema, name] = path.split('.') as [string, string]
  return { schema, name, kind: 'table', columns: columns.map((one) => (typeof one === 'string' ? { name: one, type: 'text', madeOf: null } : { name: one[0], type: 'text', madeOf: one[1] })), others: [], definition: null, uses: null, isPartOf: [], ...more }
}
const view = (path: string, uses: string[] | null, columns = ['id', 'contact'], own: string[] = []): KnownTable => table(path, columns, { kind: 'view', definition: `select … from ${uses?.join(', ')}`, uses: uses && { tables: uses.map((one) => one.split('.')), own } })
const hide = (column: string, shown: DataHidden['shown'] = 'nothing', where: { schema?: string; table?: string } = {}): DataHidden => ({ schema: where.schema ?? null, table: where.table ?? null, column, shown })
const EVERYONE: Rules['rowRules'] = { by: 'everyone', tables: [] }
const see = (tables: KnownTable[], rules: Partial<Rules> = {}) => {
  const seen = whatIsSeen(tables, { seen: { schemas: ['sales'], tables: [] }, hidden: [], trustedViews: [], rowRules: EVERYONE, ...rules })
  return Object.fromEntries([...seen].map(([key, { state, hidden, lost }]) => [key.replace('\0', '.'), lost.length > 0 ? [state, hidden, lost] : [state, hidden]]))
}

describe('which tables', () => {
  const tables = [table('sales.orders'), table('Sales.orders'), table('hr.people'), table('hr.offices')]
  test('those of a chosen schema and those that were chosen by name, exactly as they are written', () => {
    expect(see(tables)).toEqual({ 'sales.orders': ['seen', {}], 'Sales.orders': ['not_chosen', {}], 'hr.people': ['not_chosen', {}], 'hr.offices': ['not_chosen', {}] })
    expect(see(tables, { seen: { schemas: [], tables: [{ schema: 'hr', name: 'offices' }, { schema: 'HR', name: 'people' }] } })).toMatchObject({ 'hr.offices': ['seen', {}], 'hr.people': ['not_chosen', {}], 'sales.orders': ['not_chosen', {}] })
  })
  test('nothing was chosen: nothing is seen', () => expect(Object.values(see(tables, { seen: { schemas: [], tables: [] } })).every(([state]) => state === 'not_chosen')).toBe(true))
})

describe('which columns', () => {
  test('a rule for every table counts whatever the capitals are, also in those that come later', () => {
    expect(see([table('sales.a', ['EMAIL', 'id']), table('sales.b', ['Email']), table('sales.c', ['email_ok'])], { hidden: [hide('email')] })).toEqual({ 'sales.a': ['seen', { EMAIL: 'nothing' }], 'sales.b': ['seen', { Email: 'nothing' }], 'sales.c': ['seen', {}] })
  })
  test('the rule that names more holds, and of two equal ones the one that shows less', () => {
    const tables = [table('sales.a', ['email']), table('sales.b', ['email']), table('hr.a', ['email'])]
    const rules = [hide('email'), hide('email', 'behind_at', { schema: 'sales' }), hide('EMAIL', 'all', { schema: 'sales', table: 'b' })]
    const all = { schemas: ['sales', 'hr'], tables: [] }
    expect(see(tables, { seen: all, hidden: rules })).toEqual({ 'sales.a': ['seen', { email: 'behind_at' }], 'sales.b': ['seen', {}], 'hr.a': ['seen', { email: 'nothing' }] })
    expect(see(tables, { seen: all, hidden: rules.toReversed() })).toEqual(see(tables, { seen: all, hidden: rules }))
    expect(see([table('sales.a', ['email'])], { hidden: [hide('email', 'all'), hide('Email', 'behind_at'), hide('eMail', 'whether'), hide('email', 'last_four')] })).toEqual({ 'sales.a': ['seen', { email: 'whether' }] })
    // a table that is named alone, in every schema, is more than a schema
    expect(see(tables, { seen: all, hidden: [hide('email', 'all', { table: 'a' }), hide('email', 'nothing', { schema: 'hr' })] })).toMatchObject({ 'hr.a': ['seen', {}] })
  })
  test('a column that is made of a hidden one is hidden too', () => {
    const made = table('sales.a', ['id', 'email', ['host', "split_part(email, '@', 2)"], ['quoted', 'lower("email")'], ['other', 'lower(email_kind)'], ['unknown', ''], ['twice', 'id * 2']])
    expect(see([made], { hidden: [hide('EMAIL', 'last_four')] })).toEqual({ 'sales.a': ['seen', { email: 'last_four', host: 'nothing', quoted: 'nothing', unknown: 'nothing' }] })
    expect(see([made])).toEqual({ 'sales.a': ['seen', {}] })
    // somebody said that it may be seen
    expect(see([made], { hidden: [hide('email'), hide('host', 'all', { schema: 'sales', table: 'a' })] })).toMatchObject({ 'sales.a': ['seen', { email: 'nothing', quoted: 'nothing', unknown: 'nothing' }] })
    // one that the account may not read stands behind it
    expect(see([table('sales.a', ['id', ['host', 'lower(email)']], { others: ['email'] })], { hidden: [hide('email')] })).toEqual({ 'sales.a': ['seen', { host: 'nothing' }] })
  })
  test('a table that shares its rows with one above it has the rules of that one', () => {
    const tables = [table('sales.orders', ['id', 'email']), table('sales.orders_2026', ['id', 'email'], { isPartOf: [{ schema: 'sales', name: 'orders' }] }), table('sales.orders_2026_12', ['id', 'email'], { isPartOf: [{ schema: 'sales', name: 'orders_2026' }] }), table('sales.other', ['email'])]
    expect(see(tables, { hidden: [hide('email', 'last_four', { schema: 'sales', table: 'orders' })] })).toEqual({ 'sales.orders': ['seen', { email: 'last_four' }], 'sales.orders_2026': ['seen', { email: 'last_four' }], 'sales.orders_2026_12': ['seen', { email: 'last_four' }], 'sales.other': ['seen', {}] })
    // an exception for one below does not say more than the rule above it
    expect(see(tables, { hidden: [hide('email', 'nothing', { schema: 'sales', table: 'orders' }), hide('email', 'all', { schema: 'sales', table: 'orders_2026' })] })).toMatchObject({ 'sales.orders_2026': ['seen', { email: 'nothing' }] })
    // two that stand above each other, which no database has, do not hang
    expect(see([table('sales.a', ['email'], { isPartOf: [{ schema: 'sales', name: 'b' }] }), table('sales.b', ['email'], { isPartOf: [{ schema: 'sales', name: 'a' }] })], { hidden: [hide('email', 'whether', { table: 'a' })] })).toEqual({ 'sales.a': ['seen', { email: 'whether' }], 'sales.b': ['seen', { email: 'whether' }] })
  })
  test('a column that was hidden by the name of its table and is gone closes the table', () => {
    const rule = { hidden: [hide('email', 'nothing', { schema: 'sales', table: 'a' }), hide('phone', 'nothing', { table: 'A' })] }
    expect(see([table('sales.a', ['id', 'mail'])], rule)).toEqual({ 'sales.a': ['lost_rule', {}, ['email', 'phone']] })
    expect(see([table('sales.a', ['id', 'Email', 'phone'])], rule)).toEqual({ 'sales.a': ['seen', { Email: 'nothing', phone: 'nothing' }] })
    // the account may not read it any more: that is no other name
    expect(see([table('sales.a', ['id', 'email'], { others: ['PHONE'] })], rule)).toEqual({ 'sales.a': ['seen', { email: 'nothing' }] })
    // a rule for every table closes none, and neither does an exception
    expect(see([table('sales.a', ['id'])], { hidden: [hide('email'), hide('phone', 'nothing', { schema: 'sales' }), hide('fax', 'all', { schema: 'sales', table: 'a' })] })).toEqual({ 'sales.a': ['seen', {}] })
    expect(see([table('hr.a', ['id'])], rule)).toEqual({ 'hr.a': ['not_chosen', {}] })
  })
})

describe('views', () => {
  const tables = [table('sales.customers'), table('sales.orders', ['id']), table('hr.people', ['id', 'email'])]
  const state = (more: KnownTable[], rules: Partial<Rules> = { hidden: [hide('email')] }) => { const all = see([...tables, ...more], rules); return more.map((one) => all[`${one.schema}.${one.name}`]![0]) }
  test('one over a hidden column is looked at first, however deep it stands and wherever its table is', () => {
    expect(state([view('sales.v', ['sales.customers'])])).toEqual(['look_at_view'])
    expect(state([view('sales.v', ['CUSTOMERS'])])).toEqual(['look_at_view'])
    expect(state([view('sales.v', ['main.sales.customers'])])).toEqual(['look_at_view'])
    expect(state([view('sales.v', ['hr.people'])])).toEqual(['look_at_view'])
    expect(state([view('sales.v', ['sales.orders'])])).toEqual(['seen'])
    expect(state([view('sales.top', ['sales.mid', 'sales.orders']), view('sales.mid', ['sales.low']), view('sales.low', ['customers'])])).toEqual(['look_at_view', 'look_at_view', 'look_at_view'])
    expect(state([view('sales.v', ['hr.w']), view('hr.w', ['hr.people'])])).toEqual(['look_at_view', 'not_chosen'])
  })
  test('one of which nobody can say what is behind it is looked at first', () => {
    expect(state([view('sales.v', null)])).toEqual(['look_at_view'])
    expect(state([view('sales.v', ['elsewhere.t'])])).toEqual(['look_at_view'])
    expect(state([view('sales.v', ['orders', 'newest'], ['id'], ['newest'])])).toEqual(['seen'])
    // a table with the name of what the view makes: nobody can say which is meant
    expect(state([view('sales.v', ['customers'], ['id'], ['customers'])])).toEqual(['look_at_view'])
    expect(state([view('sales.a', ['sales.b']), view('sales.b', ['sales.a'])])).toEqual(['look_at_view', 'look_at_view'])
  })
  test('where nothing is hidden, none has to be looked at', () => {
    expect(state([view('sales.v', null), view('sales.w', ['sales.customers'])], {})).toEqual(['seen', 'seen'])
    expect(state([view('sales.v', null)], { hidden: [hide('email', 'all')] })).toEqual(['seen'])
  })
  test('one that somebody looked at is seen, as long as it stays what it was', () => {
    const v = view('sales.v', ['sales.customers'])
    const trustedViews = [{ schema: 'sales', name: 'v', mark: markOf(v) }]
    const rules = { hidden: [hide('email')], trustedViews }
    expect(state([v], rules)).toEqual(['seen'])
    expect(state([{ ...v, definition: 'select …, email as contact' }], rules)).toEqual(['look_at_view'])
    expect(state([{ ...v, columns: [...v.columns, { name: 'e2', type: 'text', madeOf: null }] }], rules)).toEqual(['look_at_view'])
    // and what stands on it is clear too, while another one over the same table is not
    expect(state([v, view('sales.over', ['sales.v']), view('sales.beside', ['sales.customers'])], rules)).toEqual(['seen', 'seen', 'look_at_view'])
    // its own columns follow the rules as in a table
    expect(see([...tables, view('sales.v', ['sales.customers'], ['id', 'email'])], rules)['sales.v']).toEqual(['look_at_view', { email: 'nothing' }])
  })
  test('what is behind it is said', () => {
    const all = [...tables, view('sales.v', ['sales.customers', 'orders', 'elsewhere.t', 'x'], ['id'], ['x']), view('sales.over', ['sales.v'])]
    const standings = whatIsSeen(all, { seen: { schemas: ['sales'], tables: [] }, hidden: [hide('email')], trustedViews: [], rowRules: EVERYONE })
    expect(behindView(all[3]!, all, standings)).toEqual([{ schema: 'sales', name: 'customers' }, { schema: 'elsewhere', name: 't' }])
    expect(behindView(all[4]!, all, standings)).toEqual([{ schema: 'sales', name: 'v' }])
    expect(standings.get(keyOf({ schema: 'sales', name: 'over' }))!.state).toBe('look_at_view')
  })
})

describe('whose rows', () => {
  const own = (name: string, column: string | null = 'email') => ({ schema: 'sales', name, sees: 'own' as const, column, is: column === null ? null : ('address' as const), field: null })
  const open = (name: string) => ({ schema: 'sales', name, sees: 'all' as const, column: null, is: null, field: null })
  const tables = [table('sales.orders'), table('sales.cities'), table('sales.notes'), table('hr.people')]
  const states = (rules: Partial<Rules>, of = tables) => Object.fromEntries(Object.entries(see(of, rules)).map(([name, [state]]) => [name, state]))

  test('a table of which nobody has said it is closed, and one that nobody chose stays what it is', () => {
    expect(states({ rowRules: { by: 'column', tables: [own('orders'), open('cities')] } })).toEqual({ 'sales.orders': 'own_rows', 'sales.cities': 'seen', 'sales.notes': 'rows_not_set', 'hr.people': 'not_chosen' })
    for (const by of ['database', 'own_account'] as const) expect(states({ rowRules: { by, tables: [own('orders', null), open('cities')] } })).toEqual({ 'sales.orders': 'own_rows', 'sales.cities': 'seen', 'sales.notes': 'rows_not_set', 'hr.people': 'not_chosen' })
    // what stands there from another choice counts for nothing
    expect(states({ rowRules: { by: 'everyone', tables: [own('orders')] } })['sales.orders']).toBe('seen')
  })
  test('without its column a table is closed, and the names count as they are written', () => {
    expect(states({ rowRules: { by: 'column', tables: [own('orders', 'owner'), own('cities', 'EMAIL'), own('Notes')] } })).toMatchObject({ 'sales.orders': 'rows_not_set', 'sales.cities': 'rows_not_set', 'sales.notes': 'rows_not_set' })
  })
  test('a view and a part of a table with a rule say nothing by themselves, so they are closed', () => {
    const all = [...tables, view('sales.v', ['sales.orders']), table('sales.orders_2026', undefined, { isPartOf: [{ schema: 'sales', name: 'orders' }] })]
    expect(states({ rowRules: { by: 'column', tables: [own('orders')] } }, all)).toMatchObject({ 'sales.v': 'rows_not_set', 'sales.orders_2026': 'rows_not_set' })
  })
  test('what holds a table back for another reason is said first', () => {
    const rowRules: Rules['rowRules'] = { by: 'column', tables: [own('orders'), own('v', 'contact')] }
    expect(states({ rowRules, hidden: [hide('email'), hide('gone', 'nothing', { schema: 'sales', table: 'orders' })] }, [...tables, view('sales.v', ['sales.cities'])])).toMatchObject({ 'sales.orders': 'lost_rule', 'sales.v': 'look_at_view' })
  })
  test('a hidden column can say whose a row is', () => {
    expect(see(tables, { rowRules: { by: 'column', tables: [own('orders')] }, hidden: [hide('email')] })['sales.orders']).toEqual(['own_rows', { email: 'nothing' }])
  })
})

test('ten thousand tables and five hundred rules take less than a second', () => {
  const tables = Array.from({ length: 10_000 }, (_, at) => (at % 10 === 0 ? view(`s${at % 50}.v${at}`, [`s${(at + 1) % 50}.t${at + 1}`]) : table(`s${at % 50}.t${at}`, Array.from({ length: 30 }, (__, n) => `c${n}`))))
  const hidden = Array.from({ length: 500 }, (_, at) => hide(`c${at % 40}`, 'nothing', at % 2 ? { schema: `s${at % 50}`, table: `t${at}` } : { schema: `s${at % 50}` }))
  const begun = performance.now()
  const seen = whatIsSeen(tables, { seen: { schemas: ['s1', 's2'], tables: [] }, hidden, trustedViews: [], rowRules: EVERYONE })
  expect(seen.size).toBe(10_000)
  expect(performance.now() - begun).toBeLessThan(1_000)
})
