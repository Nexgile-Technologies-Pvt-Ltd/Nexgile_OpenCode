/** The fields that a company has added: their names here, what may be written into them, and what comes back. */
import { describe, expect, test } from 'bun:test'
import { BadInput, ownFieldsIn, timeFrom } from '../calls/index.ts'
import type { Json, JsonObject } from '../json.ts'
import { fieldNameOf, type RecordField, type RecordKind, seenFields, writtenFields } from '../run/index.ts'

describe('a name for packages', () => {
  test('is the one over there wherever that is possible', () => {
    for (const name of ['Contract_Level__c', 'cf_level', '_x', 'a'.repeat(64)]) expect(fieldNameOf(name)).toBe(name)
  })
  test('a number and a name with spaces get one that is easy to know again', () => {
    expect([360001234567, '42', 'Contract level', '2nd line'].map(fieldNameOf)).toEqual(['field_360001234567', 'field_42', 'Contract_level', 'field_2nd_line'])
  })
  test('one that loses signs gets a number, so that two stay two, and each fits', () => {
    const names = ['Größe', 'Grösse', 'Groesse', 'Preis (€)', 'Preis ($)', 'Preis', '数量', '価格', '', ' ', '😀', '"; DROP', 'a'.repeat(65), `${'a'.repeat(65)}b`, '-', '_'].map(fieldNameOf)
    expect(new Set(names).size).toBe(names.length)
    for (const name of names) expect(name).toMatch(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/)
    expect(fieldNameOf('Größe')).toStartWith('Gro_e_')
    // the same on every machine and each time
    expect(fieldNameOf('Größe')).toBe(fieldNameOf('Gr\u00f6\u00dfe'))
    // a name for a package is one already
    for (const name of names) expect(fieldNameOf(name)).toBe(name)
  })
})

describe('what comes back', () => {
  const own = { of: { kind: 'ticket' }, output: 'own' }
  test('only what the package names, by its names, and nothing that is not there', () => {
    const entry = { id: 1, Level__c: 'gold', 'Home port': null, Other: 'x' }
    expect(ownFieldsIn(entry, own, ['Level__c', 'Home_port', 'Missing'])).toEqual({ Level__c: 'gold', Home_port: null })
    expect(ownFieldsIn({ fields: entry }, { ...own, at: 'fields' }, ['id', 'Other'])).toEqual({ id: 1, Other: 'x' })
    expect(ownFieldsIn(entry, own, [])).toEqual({})
    for (const odd of [null, 7, 'x', [], {}] as Json[]) expect(ownFieldsIn(odd, { ...own, at: 'fields' }, ['a'])).toEqual({})
  })
  test('a list of names and values', () => {
    const how = { ...own, at: 'custom', named: { name: 'id', value: 'value' } }
    expect(ownFieldsIn({ custom: [{ id: 42, value: ['a'] }, { id: 43, value: null }, { id: 44 }, 'odd', { value: 1 }] }, how, ['field_42', 'field_43', 'field_44'])).toEqual({ field_42: ['a'], field_43: null })
    expect(ownFieldsIn({ custom: { id: 42, value: 1 } }, how, ['field_42'])).toEqual({})
  })
  test('nothing that every object has is a field', () => {
    expect(ownFieldsIn({}, own, ['constructor', '__proto__', 'toString'])).toEqual({})
  })
  test('a time in seconds, in thousandths, or with a zone without a colon becomes one of ours', () => {
    expect([1_806_403_200, 1_806_403_200_500, 0, '2027-03-30T10:40:00.000+0000', '2027-03-30T12:40:00+0200', '2027-03-30T10:40:00Z', '2027-03-30', 'soon', null, true].map((one) => timeFrom(one))).toEqual([
      '2027-03-30T10:40:00Z', '2027-03-30T10:40:00.500Z', '1970-01-01T00:00:00Z', '2027-03-30T10:40:00.000Z', '2027-03-30T12:40:00+02:00', '2027-03-30T10:40:00Z', '2027-03-30', 'soon', null, true,
    ])
    expect(timeFrom(1e300)).toBe(1e300)
    expect(timeFrom(undefined)).toBeUndefined()
  })
})

describe('what is written', () => {
  const field = (name: string, type: RecordField['type'], more: Partial<RecordField> = {}): RecordField => ({ name, title: name.replaceAll('_', ' '), type, ...more })
  const kind: RecordKind = {
    kind: 'Case',
    title: 'Case',
    fields: [
      field('Subject', 'text', { most: 255, isNeeded: true }), field('Level__c', 'choice', { choices: [{ value: 'gold', title: 'Gold' }, { value: 'none', title: 'None' }] }), field('Colours__c', 'choices', { choices: [{ value: 'red', title: 'Red' }, { value: 'blue', title: 'Blue' }] }),
      field('Count__c', 'integer'), field('Sum__c', 'decimal'), field('Is_VIP__c', 'boolean'), field('Day__c', 'date'), field('At__c', 'date-time'), field('Boss__c', 'record'), field('Place__c', 'other'), field('Number', 'text', { isFixed: true }), field('Owner', 'record', { isNeeded: true, isFixed: true }),
      field('Home_port', 'text', { key: 'Home port' }),
    ],
  }
  const write = (values: JsonObject, isNew = false, given?: string[]) => writtenFields(kind, values, { isNew, given })
  const refused = (values: JsonObject, isNew = false): string => {
    try {
      write(values, isNew)
    } catch (error) {
      if (error instanceof BadInput) return error.message
      throw error
    }
    return 'taken'
  }

  test('each value as the system takes it, by the name over there', () => {
    expect(write({ Subject: 'x', Level__c: 'gold', Colours__c: ['red', 'blue'], Count__c: 3, Sum__c: '1234.50', Is_VIP__c: false, Day__c: '2027-03-31', At__c: '2027-03-31T08:00:00Z', Boss__c: '005', Home_port: 'Kiel' })).toEqual({
      Subject: 'x', Level__c: 'gold', Colours__c: ['red', 'blue'], Count__c: 3, Sum__c: 1234.5, Is_VIP__c: false, Day__c: '2027-03-31', At__c: '2027-03-31T08:00:00Z', Boss__c: '005', 'Home port': 'Kiel',
    })
    expect(write({ Colours__c: 'red', Count__c: '3', Subject: 7, Sum__c: -0.5 })).toEqual({ Colours__c: ['red'], Count__c: 3, Subject: '7', Sum__c: -0.5 })
  })
  test('null empties a field, and nothing else does', () => {
    expect(write({ Level__c: null, Count__c: null })).toEqual({ Level__c: null, Count__c: null })
    expect(refused({ Level__c: '' })).toBe('"Level__c" has to be one of "gold", "none".')
  })
  test('a text at the limit fits, and one sign more is refused, not cut', () => {
    expect(write({ Subject: 'ä'.repeat(255) }).Subject).toBe('ä'.repeat(255))
    expect(write({ Subject: '😀'.repeat(255) }).Subject).toHaveLength(510)
    expect(refused({ Subject: 'ä'.repeat(256) })).toBe('"Subject" has at most 255 characters.')
  })
  test.each<[JsonObject, string]>([
    [{ Level: 'gold' }, '"Case" has no field "Level", or the account may not see it. Did you mean "Level__c"?'],
    [{ level__c: 'gold' }, 'Did you mean "Level__c"?'],
    [{ 'Home port': 'x' }, 'Did you mean "Home_port"?'],
    [{ constructor: 'x' }, 'has no field "constructor"'],
    [{ Number: '1' }, 'The account may not write the field "Number" of "Case".'],
    [{ Level__c: 'Gold' }, '"Level__c" has to be one of "gold", "none".'],
    [{ Colours__c: ['red', 'green'] }, '"Colours__c" has to be one of "red", "blue".'],
    [{ Count__c: 1.5 }, '"Count__c" has to be a whole number.'], [{ Count__c: 'many' }, 'whole number'], [{ Count__c: true }, 'whole number'], [{ Count__c: '9007199254740993' }, 'more digits than a number can hold'],
    [{ Sum__c: '12,50' }, '"Sum__c" has to be a number.'], [{ Sum__c: '0.1234567' }, 'has to be a number'], [{ Sum__c: '123456789012345678.12' }, 'more digits'], [{ Sum__c: '9007199254740993.00' }, 'more digits'],
    [{ Is_VIP__c: 'yes' }, 'true or false'], [{ Day__c: '31.3.2027' }, 'such as "2027-03-31"'], [{ Day__c: '2027-13-31' }, 'such as "2027-03-31"'], [{ At__c: '2027-03-31T08:00:00' }, 'a time with its zone'],
    [{ Place__c: 'x' }, 'cannot be written from here'], [{ Subject: { a: 1 } }, 'takes one value'], [{ Subject: ['a'] }, 'takes one value'],
  ])('%p is refused with its name', (values, words) => {
    expect(refused(values)).toContain(words)
  })
  test('no refusal repeats the value', () => {
    for (const name of ['Subject', 'Level__c', 'Count__c', 'Sum__c', 'Is_VIP__c', 'Day__c', 'At__c', 'Place__c', 'Number']) expect(refused({ [name]: `NOT-SAID ${'x'.repeat(300)}` })).not.toContain('NOT-SAID')
  })
  test('a new record needs what it needs, and a change does not', () => {
    expect(refused({ Level__c: 'gold' }, true)).toBe('A new "Case" needs "Subject" here.')
    expect([refused({ Subject: '' }, true), refused({ Subject: null }, true)]).toEqual(Array(2).fill('A new "Case" needs "Subject" here.'))
    expect(write({ Level__c: 'gold' }, true, ['Subject'])).toEqual({ Level__c: 'gold' })
    expect(write({ Level__c: 'gold' })).toEqual({ Level__c: 'gold' })
  })
  test('a long list of choices is not said whole', () => {
    const many = { ...kind, fields: [field('Country', 'choice', { choices: Array.from({ length: 249 }, (_, index) => ({ value: `C${index}`, title: 'x' })) })] }
    expect(() => writtenFields(many, { Country: 'X' }, { isNew: false })).toThrow('"C19" and 229 more')
  })
  test('those that are not there are left out of a question', () => {
    expect(seenFields(kind, ['Subject', 'Nothing', 'Home_port', 'toString']).map(({ name }) => name)).toEqual(['Subject', 'Home_port'])
  })
})
