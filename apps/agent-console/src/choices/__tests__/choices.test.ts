/** What a start says about its connections, what is missing before it may go, and what becomes of the setting when somebody adds, changes or takes away a choice. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { choiceKey, type FormChoices, missingIn, nameOfChoices, said, usualOf } from '../chosen.ts'
import { lostNames, problemsOfChosen, saidWords, withUsual } from '../later.ts'
import { type ChoicesValue, draftOf, isSameFor, keyFrom, problemsOf, settingOf, valueIn, withChoice, withoutChoice } from '../setting.ts'
import { leadsApart, leadsToWords, whoWords } from '../words.ts'

const choice = (key: string, isForYou = true) => ({ key, title: key.toUpperCase(), leadsTo: null, for: null, isForYou })
const SUPPLIER = { name: 'supplier', title: 'Supplier', usual: null, choices: [choice('north'), choice('south'), choice('west', false)] } as unknown as FormChoices
const LEDGER = { name: 'ledger', title: null, usual: 'de', choices: [choice('de'), choice('at')] } as unknown as FormChoices
const ALL = [SUPPLIER, LEDGER]

describe('a start', () => {
  test('has the usual one before anybody has chosen, and nothing where there is none', () => {
    expect(usualOf(ALL)).toEqual({ ledger: 'de' })
    // the usual one of others is not chosen for somebody who may not choose it
    expect(usualOf([{ ...SUPPLIER, usual: 'west' }])).toEqual({})
    expect(usualOf([{ ...SUPPLIER, usual: 'gone' }])).toEqual({})
  })

  test('says which name still waits, also when the chosen one is not there any more or is not for this person', () => {
    const waiting = (chosen: Record<string, string>) => missingIn(ALL, chosen).map(({ name }) => name)
    expect(waiting({})).toEqual(['supplier', 'ledger'])
    expect(waiting({ supplier: 'south', ledger: 'at' })).toEqual([])
    expect(waiting({ supplier: 'west', ledger: 'de' })).toEqual(['supplier'])
    expect(waiting({ supplier: 'south', ledger: 'gone' })).toEqual(['ledger'])
  })

  test('sends only names that the form has', () => {
    expect(said(ALL, { supplier: 'south', gone: 'x' })).toEqual({ supplier: 'south' })
    expect(choiceKey({ package: 'orders', name: 'supplier', key: 'south' })).toBe('orders/supplier:south')
    expect([nameOfChoices(SUPPLIER), nameOfChoices(LEDGER)]).toEqual(['Supplier', 'ledger'])
  })
})

describe('something that starts when nobody is there', () => {
  test('takes the usual one for what it does not say', () => {
    expect(withUsual(ALL, { supplier: 'south' })).toEqual({ ledger: 'de', supplier: 'south' })
    expect([...problemsOfChosen(ALL, {})]).toEqual([['supplier', 'starts.form.choice.missing']])
    expect([...problemsOfChosen(ALL, { supplier: 'gone', ledger: 'at' })]).toEqual([['supplier', 'starts.form.choice.wrong']])
    expect(problemsOfChosen(ALL, { supplier: 'north' })).toEqual([])
  })

  test('keeps a name that the workflow has no more until somebody takes it out', () => {
    expect(lostNames(ALL, { supplier: 'south', gone: 'x' })).toEqual(['gone'])
    expect(lostNames([], {})).toEqual([])
  })

  test('is said in one line, whatever stands in the setting', () => {
    const en = textsOf('en')
    expect(saidWords(en, { supplier: 'south', ledger: { key: 'de' } })).toBe('for “supplier” with “south”; for “ledger” with “de”')
    expect(saidWords(en, { supplier: { from: 'body.branch', keys: { a: 'south', b: 'north' } } })).toBe('for “supplier”, the word at body.branch says which one, with 2 known words')
    for (const nothing of [undefined, null, {}, 'south', 3]) expect(saidWords(en, nothing)).toBeNull()
  })
})

describe('the setting', () => {
  const VALUE: ChoicesValue = { title: 'Supplier', usual: 'north', starts: { 'orders.order.mail': 'south' }, choices: { north: { title: 'North', connection: 'acme-north' }, south: { connection: 'acme-south', for: { roles: ['buyer'] } } } }

  test('has a name of its package and its connection, and the value of the page before that of the file', () => {
    expect(settingOf({ package: 'orders', connection: 'supplier' })).toBe('connectionChoices.orders_supplier')
    expect(valueIn(null)).toEqual({ choices: {} })
    expect(valueIn({ value: null, file: VALUE } as never)).toBe(VALUE)
  })

  test('a choice comes back the same when nobody changes it', () => {
    for (const key of ['north', 'south']) expect(withChoice(VALUE, draftOf(VALUE, key))).toEqual(VALUE)
  })

  test('another usual one, other people, and a start of an app that moves to it: everything else stays', () => {
    const next = withChoice(VALUE, { ...draftOf(VALUE, 'south'), isUsual: true, isForSome: false, title: ' South ' })
    expect(next).toEqual({ ...VALUE, usual: 'south', choices: { north: VALUE.choices.north!, south: { title: 'South', connection: 'acme-south' } } })
    const moved = withChoice(VALUE, { ...draftOf(VALUE, 'north'), isUsual: false, starts: ['orders.order.mail'] })
    expect(moved).toEqual({ title: 'Supplier', starts: { 'orders.order.mail': 'north' }, choices: VALUE.choices })
  })

  test('a new one, and the last one that goes', () => {
    const draft = { ...draftOf({ choices: {} }, null), key: 'west', connection: 'west-api', asks: 'Supplier', isForSome: true, keys: ['key-1'] }
    const one = withChoice({ choices: {} }, draft)
    expect(one).toEqual({ title: 'Supplier', choices: { west: { connection: 'west-api', for: { keys: ['key-1'] } } } })
    expect(withoutChoice(one, 'west')).toBeNull()
    // with the usual one goes what said so, and with a choice go the starts that led to it
    expect(withoutChoice(VALUE, 'north')).toEqual({ title: 'Supplier', starts: { 'orders.order.mail': 'south' }, choices: { south: VALUE.choices.south! } })
    expect(withoutChoice(VALUE, 'south')).toEqual({ title: 'Supplier', usual: 'north', choices: { north: VALUE.choices.north! } })
  })

  test('a role that the area does not know yet is written once, beside those that are ticked', () => {
    const draft = { ...draftOf(VALUE, null), key: 'west', connection: 'west-api', isForSome: true, roles: ['buyer'], otherRole: ' purchasing-head ' }
    expect(problemsOf(VALUE, null, draft)).toEqual({})
    expect(withChoice(VALUE, draft).choices.west).toEqual({ connection: 'west-api', for: { roles: ['buyer', 'purchasing-head'] } })
    expect(withChoice(VALUE, { ...draft, otherRole: 'buyer' }).choices.west).toEqual({ connection: 'west-api', for: { roles: ['buyer'] } })
    expect(withChoice(VALUE, { ...draft, isForSome: false }).choices.west).toEqual({ connection: 'west-api' })
  })

  test('what is wrong stands at its field', () => {
    const draft = { ...draftOf(VALUE, null), key: 'west', connection: 'west-api' }
    expect(problemsOf(VALUE, null, draft)).toEqual({})
    for (const key of ['', 'West', '-west', 'w_est', 'süd', 'a'.repeat(64)]) expect([key, problemsOf(VALUE, null, { ...draft, key }).key]).toEqual([key, 'key'])
    expect(problemsOf(VALUE, null, { ...draft, key: 'south' }).key).toBe('taken')
    expect(problemsOf(VALUE, 'south', { ...draft, key: 'south' })).toEqual({})
    expect(problemsOf(VALUE, null, { ...draft, connection: '', isForSome: true })).toEqual({ connection: 'connection', for: 'nobody' })
    for (const otherRole of ['Purchasing head', 'einkäufer', '-head', 'a'.repeat(65)]) expect([otherRole, problemsOf(VALUE, null, { ...draft, isForSome: true, otherRole })]).toEqual([otherRole, { otherRole: 'role' }])
    // nobody sees the field then
    expect(problemsOf(VALUE, null, { ...draft, isForSome: false, otherRole: 'Not A Role' })).toEqual({})
  })

  test('a key out of a name, which a program can send', () => {
    expect(['South, Germany', 'Süd  & Straße', '  ', 'Łódź 2', '日本', 'A'.repeat(80)].map(keyFrom)).toEqual(['south-germany', 'sud-strasse', '', 'odz-2', '', 'a'.repeat(63)])
  })
})

describe('in words', () => {
  const [en, de] = [textsOf('en'), textsOf('de')]
  test('where a choice leads, and who may choose it', () => {
    expect(leadsToWords(en, { connection: 'acme-south', kind: 'mcp', host: 'mcp.south.example', state: 'works' })).toBe('MCP server mcp.south.example')
    expect(leadsToWords(en, { connection: 'acme-south', kind: null, host: null, state: 'gone' })).toBe('acme-south: this area has no such connection any more')
    // two accounts at one address are told apart by the name of the connection
    const at = (connection: string, host: string) => ({ connection, kind: 'sql', host, state: 'works' }) as const
    const all = [at('warehouse', 'db.example:5432'), at('warehouse-south', 'db.example:5432'), at('warehouse-west', 'west.example:5432')]
    expect(all.map(leadsApart(en, all))).toEqual(['Database, connection warehouse', 'Database, connection warehouse-south', 'Database west.example:5432'])
    expect(whoWords(en, null)).toBeNull()
    expect(whoWords(en, { roles: ['purchasing-head'], keys: [] })).toBe('Only the role “purchasing head”')
    expect(whoWords(en, { roles: ['purchasing-head', 'buyer'], keys: [{ id: 'k', name: 'ERP' }, { id: 'x', name: null }] })).toContain('ERP')
    expect(whoWords(de, { roles: [], keys: [{ id: 'k', name: 'ERP' }] })).toContain('ERP')
  })
})

test('a newer setting takes nothing from a dialog when what it shows is the same: another choice was added, and the order of the starts does not count', () => {
  const before: ChoicesValue = { title: 'Supplier', starts: { a: 'north', b: 'north' }, choices: { north: { connection: 'shop-north' } } }
  const added: ChoicesValue = { ...before, starts: { b: 'north', a: 'north' }, choices: { ...before.choices, south: { connection: 'shop-south' } } }
  expect([isSameFor(null, before, added), isSameFor('north', before, added)]).toEqual([true, true])
  const north = { ...added, choices: { ...added.choices, north: { connection: 'shop-west' } } }
  expect([isSameFor(null, before, north), isSameFor('south', added, north), isSameFor('north', before, north)]).toEqual([true, true, false])
  // the word for all, the usual one and what the starts say stand in each dialog
  for (const next of [{ ...added, title: 'Shop' }, { ...added, usual: 'south' }, { ...added, starts: { a: 'south', b: 'north' } }]) expect([isSameFor(null, before, next), isSameFor('north', before, next)]).toEqual([false, false])
})
