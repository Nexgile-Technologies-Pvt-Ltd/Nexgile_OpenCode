/** The address of the company map's page (CMP-4). */
import { describe, expect, test } from 'bun:test'
import { ALL, filtersChosen, placeOf, queryOf, type EntriesPlace } from '../place'

const textOf = (place: EntriesPlace) => new URLSearchParams(Object.entries(queryOf(place)).flatMap(([name, value]) => (value === null ? [] : [[name, value]]))).toString()
const EMPTY: EntriesPlace = { filters: ALL, entry: null, page: null, make: null }

describe('the address of the company map', () => {
  test('begins with everything, and says nothing of it', () => {
    expect(placeOf('')).toEqual(EMPTY)
    expect(textOf(EMPTY)).toBe('')
  })

  test('comes back as it was written, with every filter and the open entry', () => {
    const places: EntriesPlace[] = [
      { ...EMPTY, filters: { ...ALL, state: 'open', kind: 'number', risk: 'high', owner: 'role:finance-lead', source: 'database crm', area: 'Sales & Service', search: 'net "amount" %' } },
      { ...EMPTY, filters: { ...ALL, kind: 'thing', area: 'none', owner: 'none' }, entry: { kind: 'word', id: 'turnover' } },
      { ...EMPTY, page: 'new' },
      { ...EMPTY, page: 'new', make: 'link' },
      { ...EMPTY, page: 'together' },
    ]
    for (const place of places) expect(placeOf(`?${textOf(place)}`)).toEqual(place)
  })

  test('leaves out what it cannot say', () => {
    expect(placeOf('?state=never&kind=variant&risk=huge&page=delete&make=number&entry=variant/a.b')).toEqual(EMPTY)
    expect(placeOf('?entry=number/')).toEqual(EMPTY)
    expect(placeOf(`?entry=number/${'x'.repeat(65)}`)).toEqual(EMPTY)
    expect(placeOf(`?area=${'x'.repeat(300)}`).filters.area).toHaveLength(60)
  })

  test('shows one thing beside the list: an entry, or a page', () => {
    expect(placeOf('?entry=rule/refund&page=new&make=rule')).toEqual({ ...EMPTY, entry: { kind: 'rule', id: 'refund' } })
    expect(textOf({ ...EMPTY, entry: { kind: 'rule', id: 'refund' }, page: 'new', make: 'rule' })).toBe('entry=rule%2Frefund')
    expect(textOf({ ...EMPTY, page: 'together', make: 'rule' })).toBe('page=together')
  })

  test('counts the filters that somebody chose', () => {
    expect(filtersChosen(ALL)).toBe(0)
    expect(filtersChosen({ ...ALL, area: 'Sales', risk: 'high' })).toBe(2)
  })
})
