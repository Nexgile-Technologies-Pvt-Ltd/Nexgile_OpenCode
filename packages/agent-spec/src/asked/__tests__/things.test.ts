/** A thing that lies in several sources as a table of a question: which fields it has, which part has each of them, and how the links of the map lead to it. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { MapThing } from '../../schema/things.ts'
import { namesOfKey } from '../things.ts'
import { askableOf, checkQuestion, type MapEntries, type PairedPart, QUERY_RULES, rulesFor, tellNamed, tellTables, withMatches } from '../index.ts'

const COMPANY = fixture('one-customer')
/** Two of its things have the id of an object, and a name in a question means one of the two. */
const ALL = Object.keys(COMPANY.objects).filter((id) => !Object.hasOwn(COMPANY.things, id))
const ACROSS = { things: ['customer', 'plant', 'order-line'], connections: ['crm', 'erp', 'support', 'freight'] }
const NOW = () => true
const ROLES = [...new Set(Object.values(COMPANY.objects).flatMap(({ questions }) => (questions?.rows ?? []).map(({ who }) => who.replace('role:', ''))))]
const world = (change: Partial<MapEntries> = {}, across = ACROSS, ids = ALL, roles: string[] | undefined = ROLES) => askableOf({ ...COMPANY, ...change }, ids, NOW, roles, across)
const customerOf = (askable = world()) => askable.tables.find(({ id }) => id === 'customer')!
const thing = (change: object): Partial<MapEntries> => ({ things: { ...COMPANY.things, customer: { ...COMPANY.things!.customer!, ...change } } })
const asks = (sql: string, askable = world()) => checkQuestion(sql, askable, { today: '2027-01-15', limit: 10 })

describe('a thing as a table', () => {
  test('has the fields of its parts, each from the part that counts', () => {
    const { fields, thing: own, key, connection, place } = customerOf()
    expect([key, connection, place]).toEqual([['account_no'], 'crm', 'accounts'])
    expect(own!.parts.map(({ name, table }) => `${name}: ${table.id}`)).toEqual(['crm: account', 'erp: kna1', 'support: client'])
    expect(Object.fromEntries(Object.entries(own!.from).map(([name, { part, field }]) => [name, `${part}.${field}`]))).toMatchObject({
      account_no: 'crm.account_no', name: 'crm.account_name', country: 'erp.country', credit_limit: 'erp.credit_limit', happy: 'support.happy', key_account: 'crm.key_account',
    })
    expect(Object.keys(fields)).not.toContain('account_name')
    expect(own!.open).toEqual({})
  })
  test('is there only beside the source that leads, and without the parts that nobody may ask today', () => {
    const names = (askable: ReturnType<typeof world>) => customerOf(askable)?.thing!.parts.map(({ name }) => name)
    expect(names(world({}, { ...ACROSS, connections: ['crm', 'support'] }))).toEqual(['crm', 'support'])
    expect(names(world({}, { ...ACROSS, connections: ['erp', 'support'] }))).toBeUndefined()
    const { client, account, ...rest } = COMPANY.objects
    expect(names(world({ objects: rest }))).toBeUndefined()
    expect(names(world({ objects: { ...rest, account: account! } }))).toEqual(['crm', 'erp'])
    expect(names(world({ objects: { ...COMPANY.objects, client: { ...client!, fields: { ...client!.fields, ref: { ...client!.fields.ref!, agents_may: ['show'] } } } } }))).toEqual(['crm', 'erp'])
    // as before there were things: one database, and nothing of this kind
    expect(askableOf(COMPANY, ALL, NOW, ROLES).tables.map(({ id }) => id)).toEqual(ALL)
  })
  test('a field of which nobody hears anything when its part is closed for the person, and a part without which there is nothing', () => {
    const closed = (id: string) => world({ objects: { ...COMPANY.objects, [id]: { ...COMPANY.objects[id]!, questions: { ...COMPANY.objects[id]!.questions!, rows: [{ who: 'role:nobody', all: true }] } } } } as Partial<MapEntries>)
    expect(Object.keys(customerOf(closed('client')).fields)).not.toContain('happy')
    expect(asks('select happy from customer', closed('client'))).toMatchObject({ ok: false, problems: [{ code: 'unknown_field' }] })
    const without = asks('select name from customer', closed('account'))
    expect(without).toMatchObject({ ok: false, problems: [{ code: 'no_rows' }] })
  })
  test('where several parts have a field and nobody decided, it takes the first one and says so; a part that counts and is not there gives none', () => {
    expect(customerOf(world(thing({ leads: undefined }))).thing).toMatchObject({ open: { name: ['crm', 'erp', 'support'], country: ['crm', 'erp', 'support'] }, from: { name: { part: 'crm' } } })
    expect(Object.keys(customerOf(world({}, { ...ACROSS, connections: ['crm', 'support'] })).fields)).not.toContain('country')
  })
  test('the number by which the parts know each other, also under one name, is none of which somebody has to decide', () => {
    const { crm, erp, support } = COMPANY.things!.customer!.in
    const both = (field: string) => customerOf(world(thing({ leads: undefined, in: { crm, erp: { ...erp, fields: { ...erp!.fields, account_no: field } }, support } }))).thing!
    expect([both(erp!.key as string).open, both(erp!.key as string).shared].map((one) => Object.hasOwn(one, 'account_no'))).toEqual([false, false])
    expect(both(erp!.key as string).from.account_no).toEqual({ part: 'crm', field: 'account_no' })
    // another number of the ERP that is called the same is another one
    expect(both('country').open).toHaveProperty('account_no', ['crm', 'erp'])
  })
  test('money comes with the currency of its own row', () => {
    const { kna1, account } = COMPANY.objects
    const money = (currency_field: string) => ({ ...kna1!.fields, credit_limit: { ...kna1!.fields.credit_limit!, currency: undefined, currency_field }, currency: { type: 'string', title: 'Currency', agents_may: ['show', 'group'] } })
    const both = { ...COMPANY.objects, kna1: { ...kna1!, fields: money('currency') }, account: { ...account!, fields: { ...account!.fields, currency: { type: 'string', title: 'Currency', agents_may: ['show', 'group'] } } } } as unknown as MapEntries['objects']
    // the currency of the CRM counts for the thing, so nobody knows that of the credit limit
    expect(Object.keys(customerOf(world({ objects: both })).fields)).not.toContain('credit_limit')
    expect(customerOf(world({ objects: both, ...thing({ leads: { ...COMPANY.things!.customer!.leads, currency: 'erp' } }) })).fields.credit_limit).toMatchObject({ currency_field: 'currency' })
  })
  test('an amount with the tax and one without it are two amounts, and nobody holds them against each other', () => {
    const { client, account, kna1 } = COMPANY.objects
    const worth = (object: typeof client, tax?: string) => ({ ...object!, fields: { ...object!.fields, worth: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Worth', agents_may: ['show'], ...(tax !== undefined && { tax }) } } })
    const own = (crm?: string, erp?: string, support?: string, leads = {}) =>
      customerOf(world({ objects: { ...COMPANY.objects, account: worth(account, crm), kna1: worth(kna1, erp), client: worth(client, support) } as unknown as MapEntries['objects'], ...thing({ leads: { ...COMPANY.things!.customer!.leads, ...leads } }) })).thing!
    const parts = (of: ReturnType<typeof own>) => [[...(of.open.worth ?? [])], (of.shared.worth ?? []).map(({ part }) => part)]
    expect(parts(own('excluded', 'excluded', 'excluded'))).toEqual([['crm', 'erp', 'support'], ['crm', 'erp', 'support']])
    expect(parts(own('excluded', 'included', 'excluded'))).toEqual([['crm', 'support'], ['crm', 'support']])
    expect(parts(own('excluded', 'included', 'included'))).toEqual([[], []])
    // the part that counts says which amount it is
    expect(parts(own('excluded', 'included', 'included', { worth: 'erp' }))).toEqual([[], ['erp', 'support']])
    // what nobody has said is held against each of them, as before
    expect(parts(own(undefined, 'included', 'excluded'))).toEqual([['crm', 'erp', 'support'], ['crm', 'erp', 'support']])
  })
  test('a part whose partners a match finds is none of a package', () => {
    const { crm, erp } = COMPANY.things!.customer!.in
    expect(customerOf(world(thing({ in: { crm, erp, support: { object: 'client', key: 'ref', match: 'by-name' } } }))).thing!.parts.map(({ name }) => name)).toEqual(['crm', 'erp'])
  })
})

describe('what a model is told', () => {
  test('a thing brings several systems together, and a question over several sources has rules of its own', () => {
    const { text } = tellTables(world(), ['how much did our customers buy'], 1_000_000)
    expect(text).toContain('## customer: Customer\nA company that buys from us. Each system has its own number for it, and all of them mean the same one. One row for each account_no. It brings together what crm, erp and support say about it.')
    expect(text).toContain('- invoice JOIN customer ON invoice.customer_no = customer.account_no: several rows of invoice for one of customer')
    expect(rulesFor(world())).toContain('only behind FROM and behind EXISTS')
    // two of them, and three about numbers of several systems where the company has one
    const { numbers } = COMPANY
    expect(rulesFor(world({ numbers: {} })).split('\n')).toHaveLength(QUERY_RULES.split('\n').length + 2)
    expect(Object.values(numbers).some((number) => number.thing !== undefined)).toBe(true)
    expect(rulesFor(world()).split('\n')).toHaveLength(QUERY_RULES.split('\n').length + 5)
    expect(rulesFor(askableOf(COMPANY, ALL, NOW, ROLES))).toBe(QUERY_RULES)
    expect(tellNamed(world(), ['plant']).text).toContain('It brings together what erp and freight say about it.')
  })
})

describe('the links of a thing', () => {
  const linkTo = (askable: ReturnType<typeof world>, id: string) => askable.links.filter((link) => link.id === id)
  test('a link to it goes by the common key, with the rule of each side', () => {
    expect(linkTo(world(), 'invoice-customer').filter(({ to }) => to.table === 'customer')).toEqual([{
      id: 'invoice-customer', from: { table: 'invoice', fields: ['customer_no'] }, to: { table: 'customer', fields: ['account_no'] }, many: 'from', when: null,
      keys: { from: { fields: ['customer_no'], rule: {} }, to: { fields: ['account_no'], rule: { strip: 'C-', zeros: 'none' } } },
    }])
    // two fields here, and two there
    expect(linkTo(world(), 'invoice-order-line')[0]).toMatchObject({ from: { fields: ['order_ref', 'line_ref'] }, to: { table: 'order-line', fields: ['order_no', 'line_no'] }, keys: { from: { rule: { join: '-' } }, to: { rule: { join: '-' } } } })
  })
  test('it goes to each object that is a part of the thing too, also where only that object has the name', () => {
    const askable = world()
    const parts = askable.tables.find(({ id }) => id === 'customer')!.thing!.parts
    expect(linkTo(askable, 'invoice-customer').map(({ to, keys }) => [to.table, keys!.to])).toEqual([['customer', parts[0]!.key], ...parts.map(({ table, key }) => [table.id, key] as [string, typeof key]).sort(([a], [b]) => Object.values(COMPANY.things!.customer!.in).findIndex(({ object }) => object === a) - Object.values(COMPANY.things!.customer!.in).findIndex(({ object }) => object === b))])
    // the thing is not to be named here at all, so neither are its parts by it
    expect(linkTo(world({}, { ...ACROSS, things: [] }), 'invoice-customer')).toEqual([])
    // the names of things and objects can be the same, and a question then means the object
    const named = world({}, { ...ACROSS, things: ['customer', 'order-line'] }, [...ALL, 'order-line'])
    expect(named.tables.find(({ id }) => id === 'order-line')!.thing).toBeUndefined()
    expect(linkTo(named, 'invoice-order-line').map(({ to }) => to.table)).toContain('order-line')
    // several rows of an object can be one of the thing, when its own key is another one
    const client = { ...COMPANY.objects.client!, key: ['name'] }
    expect(linkTo(world({ objects: { ...COMPANY.objects, client } as MapEntries['objects'] }), 'invoice-customer').map(({ to, many }) => [to.table, many]).filter(([table]) => table === 'client' || table === 'customer')).toEqual([['customer', 'from'], ['client', 'both']])
  })
  test('what links a part of a thing with another thing links the whole with it', () => {
    const from = (field: string) => linkTo(world(object('account-plant', { object: 'account', fields: [field] }, { thing: 'plant' })), 'account-plant').filter(({ to }) => to.table === 'plant').map((link) => link.from)
    expect(from('account_name')).toEqual([{ table: 'account', fields: ['account_name'] }, { table: 'customer', fields: ['name'] }])
    // the customer has the country of another source, and that is not what the link speaks of
    expect(from('country')).toEqual([{ table: 'account', fields: ['country'] }])
  })
  test('any number of a customer names the customer, whichever source it is from', () => {
    const askable = world()
    const ask = (on: string) => asks(`select c.name from invoice i join customer c on ${on}`, askable)
    const first = ask('c.account_no = i.customer_no')
    expect(first.ok).toBe(true)
    for (const name of ['kunnr', 'ref']) { const other = ask(`i.customer_no = c.${name}`); expect([name, other.ok && { ...other.question, notes: [] }]).toEqual([name, first.ok && { ...first.question, notes: [] }]) }
    expect(ask('c.name = i.customer_no')).toMatchObject({ ok: false, problems: [{ code: 'unknown_link' }] })
  })
  const object = (id: string, from: object, to: object, more: object = {}): Partial<MapEntries> => ({ links: { ...COMPANY.links, [id]: { ...COMPANY.links['customer-plant']!, id, from, to, many: 'from', missing: undefined, ...more } } }) as unknown as Partial<MapEntries>
  const customers = (change: Partial<MapEntries>) => world(change, { ...ACROSS, things: ['customer'] })
  test('a link to one of its parts leads to the whole of it', () => {
    // by the key of the part that leads: its own values
    expect(linkTo(customers(object('parcel-account', { object: 'parcel', fields: ['ref'] }, { object: 'account', fields: ['account_no'] })), 'parcel-account')).toEqual([
      { id: 'parcel-account', from: { table: 'parcel', fields: ['ref'] }, to: { table: 'account', fields: ['account_no'] }, many: 'from', when: null },
      { id: 'parcel-account', from: { table: 'parcel', fields: ['ref'] }, to: { table: 'customer', fields: ['account_no'] }, many: 'from', when: null },
    ])
    // by the key of another part: the common one, and no source more
    expect(linkTo(customers(object('parcel-kna1', { object: 'parcel', fields: ['ref'] }, { object: 'kna1', fields: ['kunnr'] })), 'parcel-kna1')[1]).toMatchObject({ to: { table: 'customer', fields: ['account_no'] }, keys: { from: { fields: ['ref'], rule: { zeros: 'none' } } } })
    // a link that somebody made for the thing comes first
    expect(linkTo(customers(object('invoice-account', { object: 'invoice', fields: ['order_ref'] }, { object: 'account', fields: ['account_no'] })), 'invoice-account').map(({ to }) => to.table)).toEqual(['account'])
    // and the other way round
    expect(linkTo(customers(object('account-parcel', { object: 'account', fields: ['account_no'] }, { object: 'parcel', fields: ['ref'] })), 'account-parcel')[1]).toMatchObject({ from: { table: 'customer', fields: ['account_no'] }, to: { table: 'parcel' } })
    // the condition of a link names a field of the object, and not one of the thing
    expect(linkTo(customers(object('account-parcel', { object: 'account', fields: ['account_no'] }, { object: 'parcel', fields: ['ref'] }, { when: { field: 'country', equals: 'DE' } })), 'account-parcel')).toHaveLength(1)
  })
  test('of two things whose parts are linked, the one leads to the other', () => {
    const both = (to: object, more: object = {}) => linkTo(world(object('parcel-of', { object: 'parcel', fields: ['ref'] }, to, more), { ...ACROSS, things: ['customer', 'order-line'] }), 'parcel-of').filter((link) => link.from.table === 'order-line' && link.to.table === 'customer')
    // by the key of a part of the customer: the common one, made by its rule out of what stands in the parcel
    expect(both({ object: 'kna1', fields: ['kunnr'] })).toEqual([{
      id: 'parcel-of', from: { table: 'order-line', fields: ['ref'] }, to: { table: 'customer', fields: ['account_no'] }, many: 'from', when: null,
      keys: { from: { fields: ['ref'], rule: { zeros: 'none' } }, to: { fields: ['account_no'], rule: { strip: 'C-', zeros: 'none' } } },
    }])
    // by the key of the part that leads: as it stands there
    expect(both({ object: 'account', fields: ['account_no'] })).toEqual([{ id: 'parcel-of', from: { table: 'order-line', fields: ['ref'] }, to: { table: 'customer', fields: ['account_no'] }, many: 'from', when: null }])
    // the condition of a link names a field of the parcel, and not one of the line
    expect(both({ object: 'kna1', fields: ['kunnr'] }, { when: { field: 'country', equals: 'DE' } })).toEqual([])
    // from which share of rows without a partner on there is no number any more
    expect(both({ object: 'account', fields: ['account_no'] }, { missing: { no_number: 40 } })[0]).toMatchObject({ missing: { no_number: 40 } })
    // and where the link has no such border, that of the part over which it goes
    const withBorder = { ...COMPANY.things, customer: { ...COMPANY.things.customer!, in: Object.fromEntries(Object.entries(COMPANY.things.customer!.in).map(([name, part]) => [name, part.object === 'kna1' ? { ...part, missing: { beside: 1 } } : part])) } } as MapEntries['things']
    const over = (more: object = {}) => linkTo(world({ ...object('parcel-of', { object: 'parcel', fields: ['ref'] }, { object: 'kna1', fields: ['kunnr'] }, more), things: withBorder }), 'parcel-of').find((link) => link.to.table === 'customer')!.missing
    expect([over(), over({ missing: { no_number: 40 } })]).toEqual([{ beside: 1 }, { no_number: 40 }])
    // two parts of one thing are one thing
    expect(linkTo(world(object('account-kna1', { object: 'account', fields: ['account_no'] }, { object: 'kna1', fields: ['kunnr'] })), 'account-kna1').filter((link) => link.from.table === link.to.table)).toEqual([])
  })
  test('by a number that this part alone has, which the thing then has too', () => {
    const askable = customers(object('parcel-client', { object: 'parcel', fields: ['ref'] }, { object: 'client', fields: ['name'] }))
    const named = { ...COMPANY.objects, client: { ...COMPANY.objects.client!, fields: { ...COMPANY.objects.client!.fields, name: { ...COMPANY.objects.client!.fields.name!, agents_may: ['show', 'join'] } } } } as MapEntries['objects']
    expect(linkTo(askable, 'parcel-client').map(({ to }) => to.table)).toEqual(['client'])
    const open = customers({ ...object('parcel-client', { object: 'parcel', fields: ['ref'] }, { object: 'client', fields: ['name'] }), objects: named })
    expect(linkTo(open, 'parcel-client')[1]).toEqual({ id: 'parcel-client', from: { table: 'parcel', fields: ['ref'] }, to: { table: 'customer', fields: ['support_name'] }, many: 'from', when: null })
    expect(customerOf(open).thing!.from.support_name).toEqual({ part: 'support', field: 'name' })
  })
  test('a question follows it, and holds the keys of both sides', () => {
    const found = asks('select c.name, sum(i.net_amount) from invoice i join customer c on c.account_no = i.customer_no group by 1')
    if (!found.ok) throw new Error(found.problems[0]!.message)
    expect(found.question.tables[1]).toEqual({ as: 't1', id: 'customer', isOptional: false, on: { finds: 'own', link: 'invoice-customer', pairs: [['t1.account_no', 't0.customer_no']], keys: { own: { fields: ['account_no'], rule: { strip: 'C-', zeros: 'none' } }, other: { fields: ['customer_no'], rule: {} } }, only: null } })
    expect(asks('select c.name from invoice i join customer c on c.name = i.customer_no')).toMatchObject({ ok: false, problems: [{ code: 'unknown_link' }] })
  })
})

describe('a part and its thing', () => {
  const partsOf = (askable: ReturnType<typeof world>) => askable.links.filter(({ id }) => id === 'thing/customer')
  test('"which clients are no customer of ours" asks the clients: each part but the one that leads has a link to the whole, by the rule of its key', () => {
    const customer = customerOf()
    const { key } = customer.thing!.parts[2]!
    expect(partsOf(world()).map(({ from, to, many }) => [from.table, from.fields, to.table, to.fields, many])).toEqual([['kna1', ['kunnr'], 'customer', ['account_no'], 'from'], ['client', ['ref'], 'customer', ['account_no'], 'from']])
    expect(partsOf(world())[1]!.keys).toEqual({ from: key, to: { fields: ['account_no'], rule: { strip: 'C-', zeros: 'none' } } })
    for (const sql of ['select count(*) from client x where not exists (select 1 from customer c where c.account_no = x.ref)', 'select count(*) from client x left join customer c on c.ref = x.ref where c.account_no is null']) {
      const asked = asks(sql)
      // nobody wrote this link down, and the answer rests on the thing
      expect([sql, asked.ok ? asked.question.used.links : asked.problems]).toEqual([sql, ['thing/customer']])
    }
    expect(asks('select count(*) from account x where not exists (select 1 from customer c where c.account_no = x.account_no)')).toMatchObject({ ok: false, problems: [{ code: 'unknown_link' }] })
    expect(tellNamed(world(), ['client']).text).toContain('- client JOIN customer ON client.ref = customer.account_no: several rows of client for one of customer')
  })
  test('the border that stands at the part holds here too: from which share of rows without a partner on there is no number any more', () => {
    const { crm, erp, ...others } = COMPANY.things!.customer!.in
    const things = { ...COMPANY.things, customer: { ...COMPANY.things!.customer!, in: { crm: { ...crm!, missing: { no_number: 5 } }, erp: { ...erp!, missing: { beside: 30, no_number: 60 } }, ...others } } } as MapEntries['things']
    expect(partsOf(world({ things })).map(({ from, missing }) => [from.table, missing])).toEqual([['kna1', { beside: 30, no_number: 60 }], ['client', { beside: 10, no_number: 30 }]])
    const asked = asks('select count(*) from kna1 k join customer c on c.account_no = k.kunnr', world({ things }))
    expect(asked.ok ? asked.question.tables[1]!.on!.missing : asked.problems).toEqual({ beside: 30, no_number: 60 })
  })
  test('one link that somebody wrote down between the two is enough, and without the thing or the part there is none', () => {
    expect(partsOf(world({}, { ...ACROSS, things: ['plant', 'order-line'] }))).toEqual([])
    expect(partsOf(world({}, ACROSS, ALL.filter((id) => id !== 'client'))).map(({ from }) => from.table)).toEqual(['kna1'])
  })
})

describe('the matches of the map', () => {
  const { account, client, kna1 } = COMPANY.objects
  const may = (object: typeof client, name: string) => ({ ...object!, fields: { ...object!.fields, [name]: { type: 'integer', title: 'Number', agents_may: ['show', 'join'] } }, key: [name] })
  const objects = { ...COMPANY.objects, client: may(client, 'id') } as unknown as MapEntries['objects']
  const BY_NAME = { id: 'by-name', title: 'Clients and accounts', from: { object: 'client' }, to: { object: 'account' } }
  const { in: parts } = COMPANY.things!.customer!
  const paired = (matches: Parameters<typeof withMatches>[1], change: Record<string, object> = {}, all = objects) =>
    (withMatches({ customer: { ...COMPANY.things!.customer!, in: { ...parts, ...change } } as MapThing }, matches, all).customer!.in) as Record<string, PairedPart>
  const shown = (one: Record<string, PairedPart>) => Object.fromEntries(Object.entries(one).flatMap(([name, { paired: by }]) => (by ? [[name, `${by.match} ${by.side} ${by.own} ${by.isOnly ? 'only' : 'too'} ${by.partner.object}.${by.partner.key.fields.join('+')}`]] : [])))

  test('the part whose records have no number in common has them from its partner, whichever way the match was written', () => {
    expect(shown(paired([BY_NAME]))).toEqual({ support: 'by-name from id too account.account_no' })
    expect(shown(paired([{ ...BY_NAME, from: BY_NAME.to, to: BY_NAME.from }]))).toEqual({ support: 'by-name to id too account.account_no' })
    expect(shown(paired([]))).toEqual({})
    // the rule of the part stays as it is, and the map itself is not touched
    expect(paired([BY_NAME]).support).toMatchObject(parts.support!)
    expect(COMPANY.things!.customer!.in.support).not.toHaveProperty('paired')
  })
  test('a part with a match in place of a rule is there when its match is, and only then', () => {
    const only = { support: { object: 'client', key: 'id', match: 'by-name' } }
    expect(shown(paired([BY_NAME], only))).toEqual({ support: 'by-name from id only account.account_no' })
    expect(shown(paired([{ ...BY_NAME, id: 'another' }], only))).toEqual({})
    const things = withMatches({ customer: { ...COMPANY.things!.customer!, in: { ...parts, ...only } } as MapThing }, [BY_NAME], objects)
    const askable = world({ things, objects } as Partial<MapEntries>)
    expect(customerOf(askable).thing!.parts.map(({ name }) => name)).toEqual(['crm', 'erp', 'support'])
    // its own number names nobody else's record, so no question may use it for the number of the customer
    expect(namesOfKey(customerOf(askable))).toEqual([['account_no'], ['kunnr']])
  })
  test('a record that is named by two fields, or by one that nobody may join by, has no partner', () => {
    expect(shown(paired([BY_NAME], {}, { ...objects, client: { ...objects.client!, key: ['id', 'name'] } }))).toEqual({})
    expect(shown(paired([BY_NAME], {}, { ...objects, client: { ...objects.client!, fields: { ...objects.client!.fields, id: { ...objects.client!.fields.id!, agents_may: ['show'] } } } } as never))).toEqual({})
    expect(shown(paired([BY_NAME], {}, { ...objects, account: { ...account!, key: [] } } as never))).toEqual({})
    const { client: _gone, ...rest } = objects
    expect(shown(paired([BY_NAME], {}, rest))).toEqual({})
  })
  test('the match with the part that leads goes before one with another part, and nobody has the partner of a partner', () => {
    const debtors = { id: 'a-debtors', title: 'Clients and debtors', from: { object: 'client' }, to: { object: 'kna1' } }
    expect(shown(paired([debtors, BY_NAME]))).toEqual({ support: 'by-name from id too account.account_no' })
    expect(shown(paired([debtors]))).toEqual({ support: 'a-debtors from id too kna1.kunnr' })
    // the ERP finds its account by a match, and Support its debtor: of the second one nobody knows the number
    const both = [{ id: 'erp-crm', title: 'Debtors and accounts', from: { object: 'kna1' }, to: { object: 'account' } }, debtors]
    expect(shown(paired(both, {}, { ...objects, kna1: may(kna1, 'kunnr') } as never))).toEqual({ erp: 'erp-crm from kunnr too account.account_no' })
    // a match about things that are no parts of this one says nothing here
    expect(shown(paired([{ id: 'x', title: 'X', from: { object: 'parcel' }, to: { object: 'account' } }, { id: 'y', title: 'Y', from: { object: 'account' }, to: { object: 'account' } }]))).toEqual({})
  })
})
