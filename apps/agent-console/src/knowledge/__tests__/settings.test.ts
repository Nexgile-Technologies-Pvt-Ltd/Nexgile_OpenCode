/** What a person writes about a base and about a document, and what of it is sent. */
import { describe, expect, test } from 'bun:test'
import { FIELD_LIMITS, isFieldName as takesName } from '@nexgile/agent-spec/documents'
import { fieldsOf, isFieldName, LONGEST_NAME, listOf, MOST_FIELDS, saidFields, valuesIn } from '../fields.ts'
import { basesPath, letInPath, newBasePath } from '../address.ts'
import { askedBase, changedIn, differentIn, firstWritten, idOf, rolesIn, settingsOf, stillAsked, type Written, wrongIn, writtenOf } from '../settings.ts'
import { forgetWanted, noteWanted, wantedBy } from '../wanted-by.ts'
import type { Base } from '../words.ts'

const BASE = { title: 'Travel rules', about: '', labels: ['staff', 'travel'], examples: ['Which hotel may I book?', 'Who pays the train?'], owner: 'hr', editors: ['clerk', 'editors'], searchers: ['employee'], agents: ['*'], writers: [], needsApproval: false, forTests: false, keepDays: 365 } as unknown as Base

describe('a new knowledge base', () => {
  test('gets a technical name from its title, or none', () => {
    expect(['Rules for refunds!', 'Übersicht über Verträge', '  2027: Prices ', 'Straße & Ørsted', 'Café', 'a--b__c', 'x'.repeat(90), `${'ab-'.repeat(21)}c`].map(idOf)).toEqual([
      'rules-for-refunds', 'uebersicht-ueber-vertraege', 'prices', 'strasse-orsted', 'cafe', 'a-b-c', 'x'.repeat(63), 'ab-'.repeat(21).slice(0, 62),
    ])
    expect(['', '规则', '123', '😀', 'مرحبا'].map(idOf)).toEqual(['', '', '', '', ''])
  })

  test('belongs at first to a role of the person that is no role of the Runtime', () => {
    expect([['administrator', 'finance-head'], ['administrator', 'approver'], []].map((roles) => firstWritten(roles).owner)).toEqual(['finance-head', '', ''])
    // everybody may have the first one: whoever makes the base says which of their roles answers for it
    expect(firstWritten(['administrator', 'employee', 'finance-head']).owner).toBe('')
  })

  test('says what is missing, field by field', () => {
    const written: Written = { ...firstWritten(['hr']), title: 'Travel rules' }
    expect(wrongIn(written, 'travel-rules')).toEqual({})
    expect(wrongIn({ ...written, title: '  ', owner: '', keepDays: '0' }, '')).toEqual({ title: 'missing', owner: 'missing', keepDays: 'days', id: 'id' })
    expect(['Travel', '-x', 'x-', 'a--b', '1a', 'x'.repeat(64)].map((id) => wrongIn(written, id).id)).toEqual(Array(6).fill('id'))
    expect(['HR', 'hr team', '1hr', 'x'.repeat(65)].map((owner) => wrongIn({ ...written, owner }).owner)).toEqual(Array(4).fill('role'))
    expect(['', '-1', '1.5', '3651', 'a year', '1e3'].map((keepDays) => wrongIn({ ...written, keepDays }).keepDays)).toEqual(Array(6).fill('days'))
    expect(['1', ' 30 ', '3650', '3,650', '3.650'].map((keepDays) => wrongIn({ ...written, keepDays }).keepDays)).toEqual(Array(5).fill(undefined))
    expect(settingsOf({ ...written, keepDays: '1,500' }).keepDays).toBe(1500)
  })
})

describe('a page that knows what is missing leads to the form (#2087)', () => {
  const queryOf = (path: string) => new URL(path, 'https://console.test').searchParams
  test('for a base with exactly the technical name that a release needs, and with those who will ask', () => {
    expect(newBasePath('it-service', 'help-desk', ['employee', 'it-on-call'])).toBe('areas/it-service/knowledge-bases?new=help-desk&let=employee%2Cit-on-call')
    expect(askedBase(queryOf(newBasePath('it-service', 'help-desk', ['employee', 'it-on-call'])))).toEqual({ id: 'help-desk', title: 'Help desk', searchers: ['employee', 'it-on-call'], release: null })
    expect(newBasePath('it-service', 'rules')).toBe('areas/it-service/knowledge-bases?new=rules')
    expect(askedBase(queryOf(newBasePath('it-service', 'rules')))).toEqual({ id: 'rules', title: 'Rules', searchers: [], release: null })
  })
  test('the list leaves those words in the address until the base is there, so that the form opens again after a new load', () => {
    const query = queryOf(newBasePath('it-service', 'help-desk', ['employee', 'visitor'], '01a2cd57-6ca9'))
    expect(stillAsked(query, [{ id: 'other' }])).toEqual({ new: 'help-desk', let: 'employee,visitor', for: '01a2cd57-6ca9' })
    expect(basesPath('it-service', { search: '', ...stillAsked(query, []) })).toBe(newBasePath('it-service', 'help-desk', ['employee', 'visitor'], '01a2cd57-6ca9'))
    expect([stillAsked(query, [{ id: 'help-desk' }]), stillAsked(queryOf('?search=desk'), []), stillAsked(queryOf('?new=Not%20a%20name'), [])]).toEqual([{}, {}, {}])
  })
  test('and the page of the base leads back to that release, in this tab and to no other place (#2211)', () => {
    const path = newBasePath('it-service', 'rules', [], '01a2cd57-6ca9')
    expect(path).toBe('areas/it-service/knowledge-bases?new=rules&for=01a2cd57-6ca9')
    expect(askedBase(queryOf(path))?.release).toBe('01a2cd57-6ca9')
    for (const bad of ['', '//evil.example', '../people', 'a/b', 'x'.repeat(101)]) expect([bad, askedBase(new URLSearchParams({ new: 'rules', for: bad }))?.release]).toEqual([bad, null])

    const kept = new Map<string, string>()
    const storage = () => ({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) })
    noteWanted('it-service', 'rules', '01a2cd57-6ca9', storage)
    expect([wantedBy('it-service', 'rules', storage), wantedBy('it-service', 'other', storage), wantedBy('finance', 'rules', storage)]).toEqual(['01a2cd57-6ca9', null, null])
    for (const key of kept.keys()) kept.set(key, 'https://evil.example/')
    expect(wantedBy('it-service', 'rules', storage)).toBeNull()
    forgetWanted('it-service', 'rules', storage)
    expect(kept.size).toBe(0)
    // a browser that forbids it
    const forbidden = () => { throw new DOMException('no', 'SecurityError') }
    noteWanted('it-service', 'rules', '1', forbidden)
    expect(wantedBy('it-service', 'rules', forbidden)).toBeNull()
  })
  test('for those who may not search yet', () => {
    expect(rolesIn(queryOf(letInPath('it-service', 'help-desk', ['employee'])).get('let'))).toEqual(['employee'])
    expect(letInPath('it-service', 'help-desk', ['employee'])).toBe('areas/it-service/knowledge-bases/help-desk/who?let=employee')
  })
  test('an address that somebody has written themselves fills in nothing odd', () => {
    for (const id of ['', 'Help desk', '-x', '1st', 'a'.repeat(64), '<b>', '../x']) expect([id, askedBase(new URLSearchParams({ new: id }))]).toEqual([id, null])
    expect(rolesIn(null)).toEqual([])
    expect(rolesIn('employee,,employee,Employee,<b>,a b,person:mia@acme.test,it-lead')).toEqual(['employee', 'it-lead'])
    expect(rolesIn(Array.from({ length: 50 }, (_, index) => `r${index}`).join(','))).toHaveLength(20)
  })
})

describe('a changed one', () => {
  test('is the same when nobody writes anything', () => {
    expect(changedIn(BASE, writtenOf(BASE))).toBeNull()
    expect(settingsOf(writtenOf(BASE))).toEqual(BASE)
    expect(settingsOf(writtenOf({ ...BASE, agents: ['refunds'] }))).toMatchObject({ agents: ['refunds'] })
  })

  test('sends only what the person has changed, and the order of roles is no change', () => {
    const written = writtenOf(BASE)
    expect(changedIn(BASE, { ...written, editors: ['editors', 'clerk'], title: ' Travel rules ' })).toBeNull()
    expect(changedIn(BASE, { ...written, needsApproval: true, searchers: [] })).toEqual({ searchers: [], needsApproval: true })
    expect(changedIn(BASE, { ...written, isForAll: false })).toEqual({ agents: [] })
    expect(differentIn(BASE, { ...BASE, owner: 'legal', keepDays: 30 })).toEqual(['owner', 'keepDays'])
  })

  test('has labels as somebody writes them, and one question on each line', () => {
    const written = writtenOf(BASE)
    expect([written.labels, written.examples]).toEqual(['staff, travel', 'Which hotel may I book?\nWho pays the train?'])
    expect(changedIn(BASE, { ...written, labels: ' Travel ; #staff,,travel ', examples: '\n  Who pays the train?\n\nWhich hotel may I book?\nWho pays the train?' })).toBeNull()
    expect(changedIn(BASE, { ...written, labels: 'travel, Customer  Service' })).toEqual({ labels: ['customer-service', 'travel'] })
    expect(changedIn(BASE, { ...written, labels: '', examples: '' })).toEqual({ labels: [], examples: [] })
  })

  test('says what is wrong with labels and questions as the Runtime would', () => {
    const written = writtenOf(BASE)
    const wrong = (more: Partial<Written>) => wrongIn({ ...written, ...more })
    const labels = (count: number) => Array.from({ length: count }, (_, at) => `label-${at}`).join(',')
    expect([wrong({}), wrong({ labels: labels(10) }), wrong({ examples: Array.from({ length: 10 }, (_, at) => `Question ${at}?`).join('\n') })]).toEqual([{}, {}, {}])
    for (const bad of ['1st', 'Übersicht', 'a--b', 'a_b', '-a', 'x'.repeat(64)]) expect({ bad, wrong: wrong({ labels: bad }) }).toEqual({ bad, wrong: { labels: 'label' } })
    expect(wrong({ labels: labels(11) })).toEqual({ labels: 'labels' })
    expect([wrong({ examples: 'x'.repeat(301) }), wrong({ examples: Array.from({ length: 11 }, (_, at) => `Question ${at}?`).join('\n') }), wrong({ examples: 'x'.repeat(300) })]).toEqual([{ examples: 'examples' }, { examples: 'examples' }, {}])
  })

  test('names each package that brings documents, and a package that searches is none of them', () => {
    expect(firstWritten(['hr']).writers).toEqual([])
    expect(changedIn(BASE, { ...writtenOf(BASE), writers: ['closed-tickets'] })).toEqual({ writers: ['closed-tickets'] })
    expect(changedIn({ ...BASE, writers: ['closed-tickets', 'refunds'] }, { ...writtenOf(BASE), writers: ['refunds', 'closed-tickets'] })).toBeNull()
    expect(changedIn({ ...BASE, writers: ['closed-tickets'] }, writtenOf(BASE))).toEqual({ writers: [] })
    expect(changedIn(BASE, { ...writtenOf(BASE), isForAll: false, packages: ['refunds'] })).toEqual({ agents: ['refunds'] })
  })
})

describe('the fields of a document', () => {
  test('are written with commas, and a value with a comma or a quote in it comes back as it was', () => {
    for (const values of [['DE', 'AT'], ['Berlin, Mitte', 'Köln'], ['5" pipe'], ['say "hi", Bob', 'x'], ['"'], ['a"b'], [',']]) expect(valuesIn(listOf(values))).toEqual(values)
    expect([valuesIn(' DE ,, AT , DE '), valuesIn(''), valuesIn(' , '), valuesIn('"never closed, x'), valuesIn('""'), valuesIn('"a" b, c')]).toEqual([['DE', 'AT'], [], [], ['"never closed', 'x'], [], ['"a" b', 'c']])
  })

  test('are those that somebody has said, and not those of the file', () => {
    expect(saidFields({ fields: { country: ['DE', 'AT'], owner: ['Mia'] }, said: ['country'] })).toEqual([{ name: 'country', values: 'DE, AT' }])
  })

  test('name the first line that the Runtime would not take', () => {
    const lacks = (...written: Array<[string, string]>) => fieldsOf(written.map(([name, values]) => ({ name, values }))).lacks
    expect([lacks(), lacks(['country', 'DE'], ['', '']), lacks(['country', 'DE'], ['', 'x']), lacks(['country', '']), lacks(['', ''], ['Country', 'DE'], ['country', 'AT']), lacks(['1st', 'x']), lacks(['a', 'x'.repeat(201)]), lacks(['a', Array.from({ length: 51 }, (_, at) => at).join()])]).toEqual([null, null, 1, 0, 2, 0, 0, 0])
    expect(fieldsOf([{ name: ' valid from ', values: '2027-01-01' }, { name: '', values: ' ' }]).fields).toEqual({ 'valid from': ['2027-01-01'] })
  })

  test('have the limits of the Runtime', () => {
    expect([MOST_FIELDS, LONGEST_NAME]).toEqual([FIELD_LIMITS.fields, FIELD_LIMITS.name])
    for (const name of ['country', 'gültig ab', 'a.b_c-d', '1st', '', '_x', 'x'.repeat(60), 'x'.repeat(61), 'a/b', 'a:b', '国']) expect({ name, is: isFieldName(name) }).toEqual({ name, is: takesName(name) })
  })
})
