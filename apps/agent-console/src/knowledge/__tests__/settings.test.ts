/** What a person writes about a base and about a document, and what of it is sent. */
import { describe, expect, test } from 'bun:test'
import { FIELD_LIMITS, isFieldName as takesName } from '@nexgile/agent-spec/documents'
import { BASE_ID } from '@nexgile/agent-runtime/knowledge-bases'
import { fieldsOf, isFieldName, LONGEST_NAME, listOf, MOST_FIELDS, saidFields, valuesIn } from '../fields.ts'
import { changedIn, differentIn, firstWritten, idOf, settingsOf, type Written, wrongIn, writtenOf } from '../settings.ts'
import type { Base } from '../words.ts'

const BASE = { title: 'Travel rules', about: '', owner: 'hr', editors: ['clerk', 'editors'], searchers: ['employee'], agents: ['*'], needsApproval: false, forTests: false, keepDays: 365 } as unknown as Base

describe('a new knowledge base', () => {
  test('gets a technical name from its title that the Runtime takes, or none', () => {
    expect(['Rules for refunds!', 'Übersicht über Verträge', '  2027: Prices ', 'Straße & Ørsted', 'Café', 'a--b__c', 'x'.repeat(90), `${'ab-'.repeat(21)}c`].map(idOf)).toEqual([
      'rules-for-refunds', 'uebersicht-ueber-vertraege', 'prices', 'strasse-orsted', 'cafe', 'a-b-c', 'x'.repeat(63), 'ab-'.repeat(21).slice(0, 62),
    ])
    for (const title of ['Rules for refunds!', 'Übersicht', `${'ab-'.repeat(21)}c`, 'Ünïcödé 😀 names']) expect(idOf(title)).toMatch(BASE_ID)
    expect(['', '规则', '123', '😀', 'مرحبا'].map(idOf)).toEqual(['', '', '', '', ''])
  })

  test('belongs at first to a role of the person that is no role of the Runtime', () => {
    expect([['administrator', 'finance-head'], ['administrator', 'approver'], []].map((roles) => firstWritten(roles).owner)).toEqual(['finance-head', '', ''])
  })

  test('says what is missing, field by field', () => {
    const written: Written = { ...firstWritten(['hr']), title: 'Travel rules' }
    expect(wrongIn(written, 'travel-rules')).toEqual({})
    expect(wrongIn({ ...written, title: '  ', owner: '', keepDays: '0' }, '')).toEqual({ title: 'missing', owner: 'missing', keepDays: 'days', id: 'id' })
    expect(['Travel', '-x', 'x-', 'a--b', '1a', 'x'.repeat(64)].map((id) => wrongIn(written, id).id)).toEqual(Array(6).fill('id'))
    expect(['HR', 'hr team', '1hr', 'x'.repeat(65)].map((owner) => wrongIn({ ...written, owner }).owner)).toEqual(Array(4).fill('role'))
    expect(['', '-1', '1.5', '3651', 'a year', '1e3'].map((keepDays) => wrongIn({ ...written, keepDays }).keepDays)).toEqual(Array(6).fill('days'))
    expect(['1', ' 30 ', '3650'].map((keepDays) => wrongIn({ ...written, keepDays }).keepDays)).toEqual([undefined, undefined, undefined])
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
