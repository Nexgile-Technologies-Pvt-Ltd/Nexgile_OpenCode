import { describe, expect, test } from 'bun:test'
import { mayHoldAnything, rightInFile } from '../index.ts'

describe('a column of a file that a person adds', () => {
  const right = (name: string, type: Parameters<typeof rightInFile>[0]['type'], isKey = false) => rightInFile({ name, type }, isKey).join(' ')
  test('is added up when it is an amount or counts something, and never when it names something', () => {
    for (const name of ['Target (EUR)', 'Umsatz', 'Net amount']) expect(right(name, 'decimal')).toBe('show add_up')
    for (const name of ['New customers', 'Anzahl', 'Stück', 'Number of visits', 'No. of days']) expect(right(name, 'whole')).toBe('show add_up')
    for (const name of ['Customer number', 'Kunden-Nr.', 'ID', 'PLZ', 'Year', 'Quarter', 'Priority']) expect(right(name, 'whole')).toBe('show group join')
    expect(right('Discount rate', 'decimal')).toBe('show')
    expect(right('Pieces', 'whole', true)).toBe('show group join')
  })
  test('puts rows together by a text, a day and a yes or no', () => {
    expect([right('Country', 'text'), right('Agreed on', 'date'), right('Final', 'boolean')]).toEqual(['show group join', 'show group', 'show group'])
  })
  test('holds anything when people write there what they want', () => {
    expect(['Remarks', 'Internal comment', 'Bemerkung', 'Country'].map(mayHoldAnything)).toEqual([true, true, true, false])
  })
})
