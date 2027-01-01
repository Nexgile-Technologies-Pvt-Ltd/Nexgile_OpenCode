/** What of the fields of a company leaves its network (CNX-8): names, kinds and choices, each within its limit, and nothing that a system adds later. */
import { describe, expect, test } from 'bun:test'
import { CompanyChoices, CompanyFields, CompanyKinds, FIELDS_LIMITS as L } from '@nexgile/agent-spec/studio-link'
import { choicesFor, fieldsFor, kindsFor, systemsForStudio } from '../studio-fields.ts'

const list = <T>(count: number, make: (n: number) => T): T[] => Array.from({ length: count }, (_, n) => make(n))
const kind = (fields: Parameters<typeof fieldsFor>[1]['fields']) => fieldsFor('Desk', { kind: 'Case', title: 'Case', number: 'Id', page: 'cases', fields })

describe('the fields of one kind', () => {
  test('come with what a person needs to choose, and with nothing else that the Runtime knows', () => {
    const found = kind([
      { name: 'Level__c', key: 'Level', title: ' Contract\n level ', type: 'choice', choices: [{ value: 'gold', title: 'Gold', goesWith: '1' }], isNeeded: true, about: '  What they pay for.\nAsk sales. ' },
      { name: 'Customer', title: '', type: 'record', to: [{ kind: 'contacts', key: 'customerid_contact', says: 'contact' }] }, { name: 'Words', title: 'In words', type: 'text', wordsOf: 'Level__c', isFixed: true, most: 255 },
    ])
    expect(found).toEqual({ system: 'Desk', kind: 'Case', title: 'Case', more: 0, fields: [
      { name: 'Level__c', title: 'Contract level', type: 'choice', choices: [{ value: 'gold', title: 'Gold' }], isNeeded: true, about: 'What they pay for.\nAsk sales.' },
      { name: 'Customer', title: 'Customer', type: 'record', to: ['contacts'] }, { name: 'Words', title: 'In words', type: 'text', isFixed: true, most: 255 },
    ] })
    expect(CompanyFields.parse(found)).toEqual(found)
  })

  test('have room in the message however many there are, and say what is missing', () => {
    const choices = (count: number) => list(count, (n) => ({ value: `v${n}`, title: '' }))
    const many = kind([...list(L.fields + 7, (n) => ({ name: `f${n}`, title: 'ü'.repeat(L.name + 1), type: 'choice' as const, choices: choices(n < 60 ? L.choices + 1 : 2), about: 'z'.repeat(L.about + 1) }))])
    expect([CompanyFields.safeParse(many).success, many.fields.length, many.more]).toEqual([true, L.fields, 7])
    expect([many.fields[0]!.choices!.length, many.fields[0]!.hasMoreChoices, many.fields[0]!.title.length, many.fields[0]!.about!.length]).toEqual([L.choices, true, L.name, L.about])
    expect(many.fields.reduce((sum, one) => sum + one.choices!.length, 0)).toBe(L.allChoices)
    // a list that lost some says so, also when nothing of it had room
    expect(many.fields.at(-1)).toMatchObject({ choices: [], hasMoreChoices: true })
    expect(many.fields[0]!.choices![0]).toEqual({ value: 'v0', title: 'v0' })
  })

  test('of which nobody could use the value or the name are left out', () => {
    const found = kind([{ name: 'x'.repeat(L.name + 1), title: 'Long', type: 'text' }, { name: 'Level', title: 'Level', type: 'choice', choices: [{ value: '', title: '--' }, { value: 'x'.repeat(L.value + 1), title: 'Long' }, { value: 'a', title: 'A' }] }])
    expect(found.fields).toEqual([{ name: 'Level', title: 'Level', type: 'choice', choices: [{ value: 'a', title: 'A' }], hasMoreChoices: true }])
  })
})

test('the kinds of records are cut to what has room, and none is cut in its name', () => {
  const found = kindsFor('Desk', [{ kind: 'x'.repeat(L.name + 1), title: 'Long' }, ...list(L.kinds + 2, (n) => ({ kind: `k${n}`, title: ' ' }))])
  expect([CompanyKinds.safeParse(found).success, found.kinds.length, found.more, found.kinds[0]]).toEqual([true, L.kinds, 2, { kind: 'k0', title: 'k0' }])
})

test('what a company has set up is cut to what has room, and says how much is missing', () => {
  const asked = { of: 'state', within: { project: 'PAY' } }
  const all = [
    { value: 'x'.repeat(L.value + 1), title: 'Long' }, { value: '', title: 'Empty' }, { value: '17', title: ' In \n progress ', about: ' Shop\nWebsite ' }, { value: 'Done', title: ' ', about: ' ' },
    ...list(L.listed, (n) => ({ value: `v${n}`, title: 'ü'.repeat(L.name + 1), about: 'z'.repeat(L.about + 1), color: 'red' })),
  ]
  const found = choicesFor('Tracker', asked, all)
  expect([CompanyChoices.safeParse(found).success, found.choices.length, found.more, found.of, found.within]).toEqual([true, L.listed, 2, 'state', { project: 'PAY' }])
  expect(found.choices.slice(0, 2)).toEqual([{ value: '17', title: 'In progress', about: 'Shop Website' }, { value: 'Done', title: 'Done' }])
  expect([Object.keys(found.choices[2]!), found.choices[2]!.title.length, found.choices[2]!.about!.length]).toEqual([['value', 'title', 'about'], L.name, L.about])
})

test('only ready connections that sign in by themselves are named, and only in an area for tests', () => {
  const settings = (app: string, sign_in: unknown = 'key', fields = {}) => ({ app, sign_in, ...fields })
  const all = [
    { name: 'desk', kind: 'app', settings: settings('intercom', 'key', { fields: { region: 'api' } }) }, { name: 'sales', kind: 'app', settings: settings('hubspot') }, { name: 'mine', kind: 'app', settings: settings('hubspot', { person: { client_id: 'x' } }) },
    { name: 'to-dos', kind: 'app', settings: settings('todoist') }, { name: 'gone', kind: 'app', settings: settings('nobody-knows-it') }, { name: 'shop', kind: 'http', settings: { url: 'https://shop.example.com' } },
  ]
  const now = { of: () => ({ all }) } as never
  expect(systemsForStudio(now, { id: 'sales', forTests: true })).toEqual([{ connection: 'desk', app: 'intercom', choices: [] }, { connection: 'sales', app: 'hubspot', choices: ['kind', 'pipeline', 'stage', 'list', 'form', 'campaign', 'quote-template', 'tax-rate'] }])
  expect(systemsForStudio(now, { id: 'sales', forTests: false })).toEqual([])
})
