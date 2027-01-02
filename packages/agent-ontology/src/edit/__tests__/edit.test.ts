/** Each thing that somebody can do with the map in the picture, one by one, with the corner cases of #2452. */
import { describe, expect, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { withOtherNames, fieldsOfFormula } from '../formula.ts'
import { join, joined, type Joined } from '../join.ts'
import type { Plan } from '../plan.ts'
import { halves, split } from '../split.ts'
import { change, joinStep, make, newId, rename, splitStep, takeOutStep } from '../steps.ts'
import { takeOut } from '../take-out.ts'
import type { MapText, MapTexts, Step } from '../types.ts'
import { afterSave, apply, done, isWork, mapAfter, netOf, NO_WORK, redo, takenBack, undo, type Work } from '../work.ts'
import { COMPANY, inputsOf, mapOf, packageOf, text, TWO_THINGS } from './made-up.ts'

const ONLY_OBJECTS: MapTexts = new Map([...COMPANY].filter(([key]) => !key.startsWith('thing/') && !key.startsWith('link/') && !key.startsWith('word/') && !['number/credit-given', 'number/depots-in-use', 'number/freight-cost', 'number/freight-share'].includes(key)))
const into = (map: MapTexts, one: string, other: string): Joined => { const both = joined(map, { into: one, from: other }); if (typeof both === 'string') throw new Error(both); return both }
const thing = (id: string, content: Record<string, unknown>): MapText => text('thing', id, content)
const lines = ({ effects }: Plan) => Object.fromEntries(effects.map(({ key, becomes, why, choices }) => [key, [becomes, why, choices.join(' ')].filter((one) => one !== undefined).join(', ')]))
const errors = (map: MapTexts) => checkPackage(packageOf(map)).findings.filter(({ severity }) => severity === 'error').map(({ code, file }) => `${code} ${file}`)
const contentIn = (map: MapTexts, key: string) => map.get(key)?.content

describe('a formula with other names', () => {
  test('only the fields get another name, and everything else stays as it is written', () => {
    expect(withOtherNames('sum(net_amount)  /  count_different( order_no )', (field) => (field === 'net_amount' ? 'amount' : field))).toBe('sum(amount)  /  count_different( order_no )')
    expect(withOtherNames('state != "state" and not region == "DE"', (field) => (field === 'state' ? 'status' : field))).toBe('status != "state" and not region == "DE"')
    // a word of the language is written so that it stays a field
    expect(withOtherNames('region == "DE"', () => 'in')).toBe('${row.in} == "DE"')
  })
  test('of a number over a thing, the name of a table stands in front of a field and is one with it', () => {
    const formula = { over: 'thing', isFormula: true } as const
    expect(fieldsOfFormula('sum(invoice.net_amount * 2) / turnover', formula)).toEqual(['invoice.net_amount'])
    expect(withOtherNames('sum(invoice.net_amount) / sum(net_amount)', (name) => (name === 'invoice.net_amount' ? 'bill.amount' : name), formula)).toBe('sum(bill.amount) / sum(net_amount)')
    // another number has the same name as a field
    expect(withOtherNames('sum(net_amount) / net_amount', () => 'amount', formula)).toBe('sum(amount) / net_amount')
    // over one table no other one is named
    expect(fieldsOfFormula('sum(invoice.net_amount)')).toBeNull()
  })
  test('what nobody can read is said, and not guessed', () => expect([withOtherNames('sum(', (field) => field), fieldsOfFormula('sum(a')]).toEqual([null, null]))
})

describe('joining two objects', () => {
  test('makes a thing with both as its parts, the first one leads, and it says what it said before', () => {
    const both = into(ONLY_OBJECTS, 'object/account', 'object/kna1')
    expect(both).toEqual({
      into: null, gone: null,
      content: { title: 'Accounts of the CRM', in: { crm: { object: 'account', key: 'account_no' }, erp: { object: 'kna1', key: 'kunnr' } }, leading: 'crm', leads: { country: 'crm', account_manager: 'crm' } },
    })
  })
  test('a link to one of them stays as it is, or means the whole thing with the rule of that part', () => {
    const map = new Map([...ONLY_OBJECTS, ...mapOf(text('link', 'for', { title: 'for', from: { object: 'invoice', fields: ['customer_no'] }, to: { object: 'kna1', fields: ['kunnr'] }, many: 'from' }), text('link', 'by-name', { title: 'by name', from: { object: 'client', fields: ['name'] }, to: { object: 'kna1', fields: ['name'] }, many: 'from' }))])
    const made = { into: 'object/account', from: 'object/kna1', thing: thing('customer', { title: 'Customer', in: { crm: { object: 'account', key: 'account_no', strip: 'C-', zeros: 'none' }, erp: { object: 'kna1', key: 'kunnr', zeros: 'none' } }, leading: 'crm' }) }
    const plan = join(map, made)
    // by the name is not by the key, so nobody can choose there
    expect(lines(plan)).toEqual({ 'link/for': 'same, stays follows' })
    expect(plan.put.map(({ id }) => id)).toEqual(['customer'])
    const follows = apply(map, [join(map, { ...made, choices: { 'link/for': 'follows' } })])
    expect(contentIn(follows, 'link/for')).toEqual({ id: 'for', title: 'for', from: { object: 'invoice', fields: ['customer_no'], key_rule: { zeros: 'none' } }, to: { thing: 'customer' }, many: 'from' })
    expect(errors(follows)).toEqual([])
  })
  test('a link that means the whole thing takes the rule for its key and nothing about its rows, and what people matched by hand has no rule', () => {
    const link = text('link', 'by-no', { title: 'for', from: { object: 'invoice', fields: ['customer_no'] }, to: { object: 'kna1', fields: ['kunnr'] }, many: 'from' })
    const map = new Map([...ONLY_OBJECTS, ...mapOf(link)])
    const made = (about: object) => ({ into: 'object/account', from: 'object/kna1', thing: thing('customer', { title: 'Customer', in: { crm: { object: 'account', key: 'account_no' }, erp: { object: 'kna1', key: 'kunnr', ...about } }, leading: 'crm' }), choices: { 'link/by-no': 'follows' as const } })
    for (const about of [{ zeros: 'none', moved_to: 'name1' }, { zeros: 'none', first_by: 'name1' }]) {
      expect(contentIn(apply(map, [join(map, made(about))]), 'link/by-no')).toMatchObject({ from: { object: 'invoice', fields: ['customer_no'], key_rule: { zeros: 'none' } }, to: { thing: 'customer' } })
      expect(Object.keys((contentIn(apply(map, [join(map, made(about))]), 'link/by-no')!.from as { key_rule: object }).key_rule)).toEqual(['zeros'])
    }
    expect(contentIn(apply(map, [join(map, made({ match: 'customers' }))]), 'link/by-no')).toMatchObject({ to: { object: 'kna1' } })
  })
  test('a key of several fields keeps its order and its rules, whichever way the link names them', () => {
    const map = new Map([...ONLY_OBJECTS, ...mapOf(text('link', 'line', { title: 'line', from: { object: 'invoice', fields: ['line_ref', 'order_ref'] }, to: { object: 'order-line', fields: ['line_no', 'order_no'] }, many: 'from' }))])
    const made = { into: 'object/order-line', from: 'object/parcel', thing: thing('line', { title: 'Line', in: { erp: { object: 'order-line', key: ['order_no', 'line_no'], join: '-', by_field: { line_no: { zeros: 'none' } } }, freight: { object: 'parcel', key: 'ref' } }, leading: 'erp' }) }
    const follows = apply(map, [join(map, { ...made, choices: { 'link/line': 'follows' } })])
    expect(contentIn(follows, 'link/line')!.from).toEqual({ object: 'invoice', fields: ['order_ref', 'line_ref'], key_rule: { join: '-', by_field: { line_ref: { zeros: 'none' } } } })
  })
})

describe('joining with a thing', () => {
  test('an object is one more part, and the numbers over the thing give what they gave', () => {
    const map = new Map(COMPANY)
    // the customer without the support, as it is before the client is joined
    const { support: _support, ...rest } = (COMPANY.get('thing/customer')!.content.in as Record<string, object>)
    map.set('thing/customer', { ...COMPANY.get('thing/customer')!, content: { ...COMPANY.get('thing/customer')!.content, in: rest } })
    for (const [one, other] of [['thing/customer', 'object/client'], ['object/client', 'thing/customer']] as const) {
      const both = into(map, one, other)
      expect([both.into, both.gone, Object.keys(both.content.in as object), both.content.leading]).toEqual(['thing/customer', null, ['crm', 'erp', 'support'], map.get('thing/customer')!.content.leading])
      const plan = join(map, { into: one, from: other, thing: thing('customer', both.content) })
      expect(lines(plan)['number/credit-given']).toBe('same, stays')
      const after = apply(map, [plan])
      expect(inputsOf(after, after.get('number/credit-given')!)).toBe(inputsOf(map, map.get('number/credit-given')!))
    }
  })
  test('another part that leads changes its numbers, and the page says so before', () => {
    const both = into(COMPANY, 'thing/customer', 'object/depot')
    const plan = join(COMPANY, { into: 'thing/customer', from: 'object/depot', thing: thing('customer', { ...both.content, leading: 'freight' }) })
    expect(lines(plan)['number/credit-given']).toBe('changes, other_leader, stays')
  })
  const CLIENT = thing('client', { title: 'Client', in: { support: { object: 'client', key: 'ref', only: 'digits', zeros: 'none', fields: { mood: 'happy' } } } })
  const before = (...more: MapText[]): MapTexts => {
    const { support: _support, ...rest } = COMPANY.get('thing/customer')!.content.in as Record<string, object>
    return new Map([...COMPANY, ['thing/customer', { ...COMPANY.get('thing/customer')!, content: { ...COMPANY.get('thing/customer')!.content, in: rest } }], ...mapOf(CLIENT, ...more)])
  }
  const all = (map: MapTexts, choices = {}) => join(map, { into: 'thing/customer', from: 'thing/client', thing: thing('customer', into(map, 'thing/customer', 'thing/client').content), choices })

  test('two things are one: links, words and numbers of the one that goes follow it', () => {
    const map = before(
      text('link', 'about', { title: 'about', from: { object: 'parcel', fields: ['ref'] }, to: { thing: 'client' }, many: 'from' }),
      text('link', 'same-as', { title: 'the same?', from: { thing: 'client' }, to: { thing: 'customer' }, many: 'none' }),
      text('link', 'went-to-client', { title: 'went to', from: { object: 'invoice', fields: ['customer_no'] }, to: { thing: 'client' }, many: 'from' }),
      text('word', 'client', { title: 'Client', description: 'Whoever asks the support.', stands_for: { thing: 'client' } }),
      text('number', 'mood', { title: 'Mood', thing: 'client', formula: 'count_different(mood)', where: 'country == "DE"', known: { is: '3', where: 'mood == 1' } }),
    )
    const plan = all(map)
    expect(lines(plan)).toMatchObject({ 'link/about': 'follows, follows out', 'link/same-as': 'out, between, out follows', 'link/went-to-client': 'out, twice, out follows', 'word/client': 'follows, follows', 'number/mood': 'same, keeps follows out' })
    expect(plan.out.toSorted()).toEqual(['link/same-as', 'link/went-to-client', 'thing/client'])
    const after = apply(map, [plan])
    expect(contentIn(after, 'link/about')!.to).toEqual({ thing: 'customer' })
    expect(contentIn(after, 'word/client')!.stands_for).toEqual({ thing: 'customer' })
    // it goes on counting the clients of the support, by the names that the fields have there
    expect(contentIn(after, 'number/mood')).toEqual({ id: 'mood', title: 'Mood', object: 'client', formula: 'count_different(happy)', where: 'country == "DE"', known: { is: '3', where: 'happy == 1' } })
    expect(inputsOf(after, after.get('number/mood')!)).toBe(inputsOf(map, map.get('number/mood')!))
    expect(errors(after)).toEqual([])
    // or it counts all customers, and the page has said that it changes
    const counts = all(map, { 'number/mood': 'follows', 'link/same-as': 'follows' })
    expect(lines(counts)['number/mood']).toBe('changes, counts_all, keeps follows out')
    expect(contentIn(apply(map, [counts]), 'number/mood')).toMatchObject({ thing: 'customer', formula: 'count_different(mood)' })
    expect(contentIn(apply(map, [counts]), 'link/same-as')).toMatchObject({ from: { thing: 'customer' }, to: { thing: 'customer' } })
  })
  test('a number follows the one that goes with every name in its formula, and keeps the rest', () => {
    const map = before(text('number', 'mood', { title: 'Mood', thing: 'customer', formula: 'count_different(client.mood) / freight_cost', where: 'client.mood > 1 and key_account == true', known: { is: '3', where: 'client.mood == 1' } }))
    const plan = all(map)
    // the formula names the freight too, so it is no number over one table and cannot keep that
    expect(lines(plan)['number/mood']).toEqual(expect.stringMatching(/^(changes|follows).* follows out$/))
    const after = contentIn(apply(map, [plan]), 'number/mood')!
    const name = Object.entries((contentIn(apply(map, [plan]), 'thing/customer')!.in as Record<string, { fields?: Record<string, string> }>)).flatMap(([, { fields = {} }]) => Object.entries(fields)).find(([, own]) => own === 'happy')![0]
    expect(after).toMatchObject({ thing: 'customer', formula: `count_different(customer.${name}) / freight_cost`, where: `customer.${name} > 1 and key_account == true`, known: { is: '3', where: `customer.${name} == 1` } })
  })
  test('two parts in the same source have two names, and each says where it lies', () => {
    const map = before(thing('buyer', { title: 'Buyer', in: { erp: { object: 'invoice', key: 'customer_no' }, freight: { object: 'parcel', key: 'ref' } }, leading: 'erp', leads: { country: 'erp' } }))
    const both = into(map, 'thing/customer', 'thing/buyer')
    expect(both.content.in).toMatchObject({ erp: { object: 'kna1' }, 'erp-2': { source: 'erp', object: 'invoice', key: 'customer_no' }, freight: { object: 'parcel' } })
    // what the customer says about the country counts on
    expect((both.content.leads as Record<string, string>).country).toBe((COMPANY.get('thing/customer')!.content.leads as Record<string, string>).country!)
    expect(errors(apply(map, [join(map, { into: 'thing/customer', from: 'thing/buyer', thing: thing('customer', both.content) })]))).toEqual([])
  })
  test('the same object in both is one part', () => {
    const map = before(thing('twin', { title: 'Twin', in: { erp: { object: 'kna1', key: 'kunnr' } } }))
    expect(Object.keys(into(map, 'thing/customer', 'thing/twin').content.in as object)).toEqual(['crm', 'erp'])
  })
  test('what cannot be one is refused', () => {
    expect([joined(COMPANY, { into: 'thing/customer', from: 'thing/customer' }), joined(COMPANY, { into: 'thing/customer', from: 'object/kna1' }), joined(COMPANY, { into: 'thing/customer', from: 'word/customer' }), joined(COMPANY, { into: 'thing/customer', from: 'thing/nobody' })]).toEqual(['same_box', 'is_part', 'not_these', 'not_these'])
  })
})

describe('a number that is made of others', () => {
  const freight = contentIn(COMPANY, 'number/freight-cost')!
  const named = (...more: MapText[]): MapTexts => new Map([...COMPANY, ...mapOf(...more)])
  const costOf = (thing: string): MapText => text('number', 'cost-of-lines', { ...freight, title: 'Cost of the lines', thing, formula: 'sum(order_line.cost)' })

  test('goes with each of them, and with what has a field in its formula', () => {
    expect(lines(takeOut(COMPANY, ['number/turnover']))).toMatchObject({ 'number/freight-share': 'out, needs_it, out' })
    expect(lines(takeOut(named(costOf('customer')), ['thing/order-line']))).toMatchObject({ 'number/freight-cost': 'out, needs_it, out', 'number/freight-share': 'out, needs_it, out', 'number/cost-of-lines': 'out, needs_it, out' })
    expect(lines(takeOut(COMPANY, ['object/rate']))).toMatchObject({ 'number/freight-cost': 'out, needs_it, out', 'number/freight-share': 'out, needs_it, out' })
  })
  test('gives something else when one of them does', () => {
    // the parcels say which lines there are, so the cost is another one
    const both = into(named(text('object', 'pallet', { ...contentIn(COMPANY, 'object/parcel')!, title: 'Pallets' })), 'thing/order-line', 'object/pallet')
    const map = named(text('object', 'pallet', { ...contentIn(COMPANY, 'object/parcel')!, title: 'Pallets' }))
    const plan = join(map, { into: 'thing/order-line', from: 'object/pallet', thing: thing('order-line', { ...both.content, leading: 'parcels' }) })
    expect(lines(plan)).toMatchObject({ 'number/freight-cost': expect.stringMatching(/^changes, /), 'number/freight-share': 'changes, other_number, stays' })
  })
})

describe('splitting a thing', () => {
  const two = (parts: string[], map = COMPANY) => { const both = halves(map, { thing: 'thing/customer', parts }); if (typeof both === 'string') throw new Error(both); return { thing: 'thing/customer', stays: thing('customer', both.stays), goes: thing('client', { ...both.goes, title: 'Client' }) } }
  test('the parts that go make the new thing, and what hangs on it stays where its fields are', () => {
    const given = two(['support'])
    expect([Object.keys(given.stays.content.in as object), given.goes.content.in, given.goes.content.leading, given.goes.content.leads]).toEqual([['crm', 'erp'], { support: (COMPANY.get('thing/customer')!.content.in as Record<string, object>).support! }, undefined, undefined])
    const plan = split(COMPANY, given)
    // the plant that delivers and the credit limit are fields of the ERP alone, so the new thing cannot have them
    expect(lines(plan)).toMatchObject({ 'link/customer-plant': 'same, stays out', 'link/invoice-customer': 'same, stays follows out', 'number/credit-given': 'same, stays out', 'word/customer': 'same, stays follows' })
    expect(errors(apply(COMPANY, [plan]))).toEqual([])
    expect(contentIn(apply(COMPANY, [split(COMPANY, { ...given, choices: { 'link/invoice-customer': 'follows', 'word/customer': 'follows' } })]), 'link/invoice-customer')!.to).toEqual({ thing: 'client' })
  })
  test('a number that needs fields of both cannot go on', () => {
    // it asks for a key account of the CRM and the credit limit of the ERP
    expect(lines(split(COMPANY, two(['crm'])))['number/credit-given']).toBe('out, no_field, out')
  })
  test('a number that is worked out from other numbers stays, whichever fields go', () => {
    const map = new Map([...COMPANY, ...mapOf(text('number', 'claims', { title: 'Claims', object: 'invoice', formula: 'count()' }), text('number', 'share', { title: 'Share', thing: 'customer', formula: '1000 * claims / 2' }))])
    // it goes with the part that says which ones there are, like every other number
    expect([['crm'], ['erp'], ['support']].map((parts) => lines(split(map, two(parts, map)))['number/share'])).toEqual(['follows, follows stays out', 'same, stays follows out', 'same, stays follows out'])
  })
  test('there has to be something on each side', () => {
    const say = (parts: string[], of = 'thing/customer') => halves(COMPANY, { thing: of, parts })
    expect([say([]), say(['crm', 'erp', 'support']), say(['crm'], 'thing/plant'), say(['crm'], 'object/kna1'), say(['nobody'])].map((one) => (typeof one === 'string' ? one : 'two'))).toEqual(['none_goes', 'all_go', Object.keys(COMPANY.get('thing/plant')!.content.in as object).length === 1 ? 'one_part' : 'none_goes', 'no_thing', 'none_goes'])
  })
})

describe('taking out', () => {
  test('a thing that 12 numbers use goes with all of them, and a word stays without it', () => {
    const numbers = Array.from({ length: 12 }, (_, at) => text('number', `n${at}`, { title: `Number ${at}`, thing: 'customer', formula: 'count_different(name)' }))
    const map = new Map([...COMPANY, ...mapOf(...numbers)])
    const plan = takeOut(map, ['thing/customer'])
    for (const { id } of numbers) expect(lines(plan)[`number/${id}`]).toBe('out, needs_it, out')
    expect(lines(plan)).toMatchObject({ 'link/customer-plant': 'out, needs_it, out', 'word/customer': 'changes, without_it, stays' })
    expect(contentIn(apply(map, [plan]), 'word/customer')).not.toHaveProperty('stands_for')
    expect(errors(apply(map, [plan]))).toEqual([])
    expect(takeOutStep(map, 'thing/customer', '1').what).toEqual({ do: 'take_out', kind: 'thing', title: 'Customer', more: plan.out.length - 1 })
  })
  test('a number goes with the numbers that are worked out from it, and not with a number over a field of the same name', () => {
    const number = (id: string, formula: string) => text('number', id, { title: id, thing: 'customer', formula })
    const map = new Map([...COMPANY, ...mapOf(number('claims', 'count()'), number('share', '1000 * claims / 2'), number('twice', '2 * share'), number('name', 'count()'), number('names', 'count_different(name)'))])
    expect(lines(takeOut(map, ['number/claims']))).toEqual({ 'number/share': 'out, needs_it, out', 'number/twice': 'out, needs_it, out' })
    expect(lines(takeOut(map, ['number/name']))).toEqual({})
    // the object goes, and with it nothing that only names other numbers
    expect(lines(takeOut(map, ['object/kna1']))['number/twice']).toBe('same, stays')
  })
  test('an object leaves the thing with its other parts, another one leads, and what needs its fields goes', () => {
    const plan = takeOut(COMPANY, ['object/kna1'])
    const after = apply(COMPANY, [plan])
    expect(Object.keys(contentIn(after, 'thing/customer')!.in as object)).toEqual(['crm', 'support'])
    expect(lines(plan)).toMatchObject({ 'thing/customer': 'changes, without_it, stays', 'number/credit-given': 'out, no_field, out', 'link/customer-plant': 'out, no_field, out' })
    expect(errors(after)).toEqual([])
  })
  test('a lookup never gets a source by a step: it says when the part that leads lies in one that it does not ask', () => {
    const map = new Map([...COMPANY, ...mapOf(text('read', 'one', { title: 'one', connection: 'crm', call: { question: [], things: ['customer'], across: ['support'], limit: 10 } }), text('read', 'all', { title: 'all', connection: 'crm', call: { question: [], things: ['customer'], across: ['erp', 'support'], limit: 10 } }))])
    // the account of the CRM leads. Without it the customer of the ERP does
    const plan = takeOut(map, ['object/account'])
    expect(lines(plan)).toMatchObject({ 'read/one': 'unused, not_asked, stays' })
    expect(Object.keys(lines(plan))).not.toContain('read/all')
    expect(contentIn(apply(map, [plan]), 'read/one')!.call).toMatchObject({ across: ['support'] })
  })
  test('a lookup over several sources goes on without a thing, goes with the last one, and asks for the one that two things have become', () => {
    const ask = (id: string, call: object) => text('read', id, { title: id, connection: 'crm', call: { ...call, across: ['erp', 'support'], limit: 10 } })
    const map = new Map([...TWO_THINGS, ...mapOf(ask('one', { question: [], things: ['client', 'customer'] }), ask('two', { question: ['invoice'], things: ['client'] }), ask('three', { question: [], things: ['client'] }))])
    const without = takeOut(map, ['thing/client'])
    expect(lines(without)).toMatchObject({ 'read/one': 'changes, without_it, stays', 'read/two': 'changes, without_it, stays', 'read/three': 'out, needs_it, out' })
    const after = apply(map, [without])
    expect([contentIn(after, 'read/one')!.call, contentIn(after, 'read/two')!.call]).toEqual([{ question: [], things: ['customer'], across: ['erp', 'support'], limit: 10 }, { question: ['invoice'], across: ['erp', 'support'], limit: 10 }])
    const both = into(map, 'thing/customer', 'thing/client')
    const plan = join(map, { into: 'thing/customer', from: 'thing/client', thing: thing('customer', both.content) })
    expect(lines(plan)).toMatchObject({ 'read/one': 'follows, follows', 'read/two': 'follows, follows', 'read/three': 'follows, follows' })
    const joined = apply(map, [plan])
    for (const id of ['one', 'two', 'three']) expect(contentIn(joined, `read/${id}`)!.call).toMatchObject({ things: ['customer'] })
  })
  test('lookups go on without an object that they only name, and go with the last one that they ask', () => {
    const read = (id: string, call: object, more: object = {}) => text('read', id, { title: id, connection: 'erp', call, ...more })
    const map = new Map([...COMPANY, ...mapOf(read('one', { question: ['depot'], limit: 10 }), read('two', { question: ['depot', 'plant'], limit: 10 }), read('three', { query: 'select 1' }, { object: 'depot' }), text('example', 'ask', { title: 'Ask', question: 'Where?', query: 'SELECT town FROM depot' }), text('example', 'other', { title: 'Other', question: 'Who?', query: 'SELECT name FROM plant' }))])
    const plan = takeOut(map, ['object/depot'])
    expect(lines(plan)).toMatchObject({ 'read/one': 'out, needs_it, out', 'read/two': 'changes, without_it, stays', 'read/three': 'changes, without_it, stays', 'example/ask': 'unused, in_its_query, stays' })
    expect(lines(plan)).not.toHaveProperty('example/other')
    const after = apply(map, [plan])
    expect([contentIn(after, 'read/two')!.call, Object.hasOwn(contentIn(after, 'read/three')!, 'object'), after.has('read/one')]).toEqual([{ question: ['plant'], limit: 10 }, false, false])
  })
  test('what goes takes along what hangs on that', () => {
    const map = new Map([...COMPANY, ...mapOf(text('action', 'pay', { title: 'Pay', object: 'kna1', effect: 'reversible', undo: 'pay-back' }), text('action', 'pay-back', { title: 'Pay back', object: 'account', effect: 'reversible', undo: 'pay' }), text('action', 'look', { title: 'Look', object: 'account', undo: null, check: { read: 'r' } }), text('read', 'r', { title: 'R', call: { question: ['kna1'] } }))])
    expect(takeOut(map, ['object/kna1']).out.filter((key) => /^(action|read)/.test(key)).toSorted()).toEqual(['action/look', 'action/pay', 'action/pay-back', 'read/r'])
  })
  test('an entry that is not there takes nothing out', () => expect(takeOut(COMPANY, ['thing/nobody'])).toEqual({ put: [], out: [], effects: [] }))
})

describe('an amount whose currency stands in another table', () => {
  const line = (holder: string, may = ['show', 'add_up']) => { const { content } = COMPANY.get('object/order-line')!; return text('object', 'order-line', { ...content, fields: { ...(content.fields as object), customs_duty: { type: 'string', format: 'decimal', currency_field: holder, agents_may: may } } }) }
  const number = (id: string, over: Record<string, string>, formula: string) => text('number', id, { title: id, ...over, formula })
  const duty = (map: MapTexts) => (contentIn(map, 'object/order-line')!.fields as Record<string, unknown>).customs_duty
  const after = (map: MapTexts, plan: Plan): MapTexts => { const now = apply(map, [plan]); const had = errors(map); expect(errors(now).filter((one) => !had.includes(one))).toEqual([]); return now }

  test('is added up by nobody when that table goes, and its numbers go with what stands for them', () => {
    const map = new Map([...COMPANY, ...mapOf(
      line('parcel.currency'), number('duty', { object: 'order-line' }, 'sum(customs_duty)'), number('lines', { object: 'order-line' }, 'count()'), number('duty-of-all', { thing: 'customer' }, '2 * duty + lines'),
      text('word', 'zoll', { title: 'Zoll', description: 'What the customs want.', stands_for: { number: 'duty' } }),
    )])
    const plan = takeOut(map, ['object/parcel'])
    expect(lines(plan)).toMatchObject({ 'object/order-line': 'changes, without_it, stays', 'number/duty': 'out, needs_it, out', 'number/duty-of-all': 'out, needs_it, out', 'word/zoll': 'changes, without_it, stays' })
    expect(lines(plan)).not.toHaveProperty(['number/lines'])
    expect(duty(after(map, plan))).toEqual({ type: 'string', format: 'decimal', agents_may: ['show'] })
    const only = new Map([...map, ...mapOf(line('parcel.currency', ['add_up']))])
    expect(duty(after(only, takeOut(only, ['object/parcel'])))).toEqual({ type: 'string', format: 'decimal' })
    // the amount goes with its own table, and nothing is said of it twice
    expect(lines(takeOut(map, ['object/parcel', 'object/order-line']))).not.toHaveProperty(['object/order-line'])
  })
  test('and so is a quantity whose unit stood there', () => {
    const { content } = COMPANY.get('object/order-line')!
    const withPieces = (holder: string) => text('object', 'order-line', { ...content, fields: { ...(content.fields as object), pieces: { type: 'integer', unit_field: holder, agents_may: ['show', 'add_up'] } } })
    const map = new Map([...COMPANY, ...mapOf(withPieces('parcel.currency'), number('boxes', { object: 'order-line' }, 'max(pieces)'))])
    const plan = takeOut(map, ['object/parcel'])
    expect(lines(plan)).toMatchObject({ 'object/order-line': 'changes, without_it, stays', 'number/boxes': 'out, needs_it, out' })
    expect((contentIn(apply(map, [plan]), 'object/order-line')!.fields as Record<string, unknown>).pieces).toEqual({ type: 'integer', agents_may: ['show'] })
  })
  test('follows a thing that is joined with another one, and the one that gets its part', () => {
    const map = new Map([...TWO_THINGS, ...mapOf(line('client.label'))])
    const both = into(map, 'thing/customer', 'thing/client')
    const plan = join(map, { into: 'thing/customer', from: 'thing/client', thing: thing('customer', both.content) })
    expect(lines(plan)['object/order-line']).toBe('follows, follows')
    const joinedMap = after(map, plan)
    const names = (contentIn(joinedMap, 'thing/customer')!.in as Record<string, { fields?: Record<string, string> }>).support!.fields!
    const name = Object.entries(names).find(([, own]) => own === 'name')?.[0] ?? 'name'
    expect(duty(joinedMap)).toMatchObject({ currency_field: `customer.${name}`, agents_may: ['show', 'add_up'] })
    const two = halves(joinedMap, { thing: 'thing/customer', parts: ['support'] })
    if (typeof two === 'string') throw new Error(two)
    const apartPlan = (fields: Record<string, string>) => split(joinedMap, { thing: 'thing/customer', stays: thing('customer', two.stays), goes: thing('caller', { ...two.goes, title: 'Caller', in: { support: { ...(two.goes.in as Record<string, object>).support, fields } } }) })
    // a name that only the one that goes has
    const own = new Map([...joinedMap, ...mapOf(line('customer.mood'))])
    expect(duty(apply(own, [split(own, { thing: 'thing/customer', stays: thing('customer', two.stays), goes: thing('caller', { ...two.goes, title: 'Caller' }) })]))).toMatchObject({ currency_field: 'caller.mood' })
    // both halves can have it: then it stays with the thing that it named
    expect(duty(after(joinedMap, apartPlan(names)))).toMatchObject({ currency_field: expect.stringMatching(/^(customer|caller)\./) })
  })
  test('goes on with the name that a new thing has for the field, when that one is called like the table', () => {
    const map = new Map([...ONLY_OBJECTS, ...mapOf(line('parcel.currency'))])
    const made = (fields: Record<string, string>) => join(map, { into: 'object/parcel', from: 'object/invoice', thing: thing('parcel', { title: 'Parcel', in: { freight: { object: 'parcel', key: 'ref', fields }, erp: { object: 'invoice', key: 'invoice_no' } }, leading: 'freight' }) })
    expect(duty(after(map, made({ money: 'currency' })))).toMatchObject({ currency_field: 'parcel.money' })
    expect(lines(made({}))).not.toHaveProperty(['object/order-line'])
  })
  test('that led nowhere before stays as it is', () => {
    const map = new Map([...COMPANY, ...mapOf(line('nobody.currency'))])
    expect(lines(takeOut(map, ['object/parcel']))).not.toHaveProperty(['object/order-line'])
  })
  test('is one more thing that a step is built on', () => {
    const parcel = COMPANY.get('object/parcel')!
    const box = { ...parcel, id: 'box', content: { ...parcel.content, id: 'box' } }
    const steps = [make(COMPANY, box, 'a')]
    const work = done(done(NO_WORK, steps[0]!), change(apply(COMPANY, steps), 'object/order-line', line('box.currency'), 'b'))
    expect(takenBack(COMPANY, work, 'object/box').gone.map(({ id }) => id)).toEqual(['a', 'b'])
  })
})

describe('the steps of a person', () => {
  const name = (map: MapTexts, title: string, id: string): Step => rename(map, 'thing/customer', title, id)
  const two = (): Work => { const first = name(COMPANY, 'Buyer', '1'); return done(done(NO_WORK, first), rename(apply(COMPANY, [first]), 'number/turnover', 'Sales', '2')) }
  test('say what they did, with the names of the entries', () => {
    expect(name(COMPANY, 'Buyer', '1').what).toEqual({ do: 'rename', kind: 'thing', title: 'Buyer', was: 'Customer' })
    expect(change(COMPANY, 'thing/customer', { content: { ...COMPANY.get('thing/customer')!.content, description: 'Another one.' }, area: 'Sales' }, '1')).toMatchObject({ what: { do: 'change', title: 'Customer' }, put: [{ area: 'Sales' }] })
    expect(make(COMPANY, text('link', 'l', { title: 'is about', from: { object: 'invoice', fields: ['order_ref'] }, to: { thing: 'customer' } }), '1').what).toEqual({ do: 'link', title: 'is about', from: 'Invoices', to: 'Customer' })
    const both = into(COMPANY, 'thing/customer', 'thing/plant')
    expect(joinStep(COMPANY, { into: 'thing/customer', from: 'thing/plant', thing: thing('customer', both.content) }, '1').what).toEqual({ do: 'join', from: 'Plant', into: 'Customer' })
  })
  test('a new entry gets an id that is free', () => {
    expect([newId(COMPANY, 'thing', 'Customer'), newId(COMPANY, 'thing', 'Größe'), newId(COMPANY, 'thing', '顧客'), newId(COMPANY, 'object', 'Customer'), newId(COMPANY, 'thing', 'Customer', ['customer-2'])]).toEqual(['customer-2', 'groesse', 'thing', 'customer-2', 'customer-3'])
  })
  test('back and forward, and a new step after going back leaves the old ones behind', () => {
    const work = two()
    expect([contentIn(mapAfter(COMPANY, undo(work)), 'number/turnover')!.title, contentIn(mapAfter(COMPANY, redo(undo(work))), 'number/turnover')!.title]).toEqual(['Turnover', 'Sales'])
    expect([undo(NO_WORK), redo(work)]).toEqual([NO_WORK, work])
    const other = done(undo(work), name(COMPANY, 'Client', '3'))
    expect([other.steps.map(({ id }) => id), redo(other)]).toEqual([['1', '3'], other])
  })
  test('a name there and back again is no change', () => {
    const first = name(COMPANY, 'Buyer', '1')
    expect(netOf(COMPANY, done(done(NO_WORK, first), name(apply(COMPANY, [first]), 'Customer', '2')))).toEqual([])
    expect(netOf(COMPANY, two()).map(({ key, before, after }) => [key, before!.content.title, after!.content.title])).toEqual([['thing/customer', 'Customer', 'Buyer'], ['number/turnover', 'Turnover', 'Sales']])
    const made = make(COMPANY, text('word', 'w', { title: 'W' }), '1')
    expect(netOf(COMPANY, done(done(NO_WORK, made), takeOutStep(apply(COMPANY, [made]), 'word/w', '2')))).toEqual([])
  })
  test('what somebody leaves to another person goes with everything that was built on it', () => {
    const left = (work: Work, key: string) => { const { work: after, gone } = takenBack(COMPANY, work, key); return [after.at, after.steps.map(({ id }) => id), gone.map(({ id }) => id)] }
    expect([left(two(), 'thing/customer'), left(undo(two()), 'number/turnover'), left(two(), 'object/nobody')]).toEqual([[1, ['2'], ['1']], [1, ['1'], ['2']], [2, ['1', '2'], []]])
    // a thing of two parts is split, the new one gets a link, and the link goes with the split
    const both = halves(COMPANY, { thing: 'thing/customer', parts: ['erp'] }) as Exclude<ReturnType<typeof halves>, string>
    const halved = splitStep(COMPANY, { thing: 'thing/customer', stays: text('thing', 'customer', both.stays), goes: text('thing', 'client', { ...both.goes, title: 'Client' }) }, 's')
    const map = apply(COMPANY, [halved])
    const linked = make(map, text('link', 'new', { title: 'pays', from: { thing: 'client' }, to: { thing: 'customer' } }), 'l')
    const work = done(done(done(NO_WORK, name(COMPANY, 'Buyer', '0')), make(COMPANY, text('word', 'w', { title: 'W' }), 'w')), halved)
    expect(left(done(work, linked), 'thing/customer')).toEqual([1, ['w'], ['0', 's', 'l']])
  })
  test('after a save only later steps are left, and they follow the ids that the map gave', () => {
    const made = make(COMPANY, text('thing', 'factory', { title: 'Factory', in: { erp: { object: 'plant' } } }), 'a')
    const map = apply(COMPANY, [made])
    const linked = make(map, text('link', 'makes', { title: 'makes', from: { thing: 'factory' }, to: { thing: 'customer' } }), 'b')
    const ids = new Map([['thing/factory', 'factory-2']])
    const saved = apply(COMPANY, [{ put: [{ ...made.put[0]!, id: 'factory-2' }], out: [] }])
    const first = done(NO_WORK, made)
    expect(afterSave(COMPANY, first, ['a'], saved, ids)).toEqual(NO_WORK)
    const went = afterSave(COMPANY, done(first, linked), ['a'], saved, ids)
    expect([went.at, went.steps.map(({ id }) => id), went.steps[0]!.put[0]!.content.from]).toEqual([1, ['b'], { thing: 'factory-2' }])
    // taken back while nobody knew that it was saved: the next save takes it out again
    const back = afterSave(COMPANY, undo(first), ['a'], saved, ids)
    expect([back.at, back.steps.map(({ put, out }) => [put, out])]).toEqual([1, [[[], ['thing/factory-2']]]])
    expect(mapAfter(saved, back)).toEqual(COMPANY)
  })
  test('only what a browser kept of it is taken for it', () => {
    expect([two(), NO_WORK].map((one) => isWork(JSON.parse(JSON.stringify(one))))).toEqual([true, true])
    expect([null, [], {}, { steps: [], at: 1 }, { steps: [], at: -1 }, { steps: [{}], at: 0 }, { steps: [{ id: '1', what: { do: 'make' }, put: [{ kind: 'thing', id: 'a' }], out: [] }], at: 0 }].map(isWork)).toEqual([false, false, false, false, false, false, false])
  })
})
