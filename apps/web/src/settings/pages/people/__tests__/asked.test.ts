/** What the list of the members shows (SEE-5): the address of the page, what the route is asked, and the columns that a browser remembers. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PEOPLE_COLUMNS, PEOPLE_COLUMNS_ALWAYS, PEOPLE_USUAL_COLUMNS, PeopleQuery } from '@nexgile/platform-client'
import { askedOf, columnsThere, isFiltered, keepColumns, keptColumns, personOf, pressHead, requestOf, ruleOf, searchOfPerson, searchWith, sortBy, USUAL, withFilter, type Asked } from '../asked'

const PERSON = '0197a000-0000-7000-8000-00000000000a'
const FULL: Asked = { q: 'ada & bo', group: 'never', filters: [{ column: 'role', rule: 'viewer' }, { column: 'cost', rule: '10+' }], sort: 'cost', down: true }

describe('the address', () => {
  test('holds what somebody chose, and gives it back; what is usual is left out, and what else stands there stays', () => {
    const search = searchWith('?back=1', FULL)
    expect(askedOf(search)).toEqual(FULL)
    expect(new URLSearchParams(search).get('back')).toBe('1')
    expect(searchWith(search, USUAL)).toBe('?back=1')
    expect(searchWith('', USUAL)).toBe('')
    expect(askedOf('')).toEqual(USUAL)
  })
  test('what cannot be read is as if it were not there', () => {
    expect(askedOf('?group=everybody&where=salary:10%2B&sort=salary&down=yes')).toEqual(USUAL)
    expect(askedOf(`?q=${'x'.repeat(500)}`).q).toHaveLength(200)
    expect(askedOf('?where=cost:10%2B,cost:20%2B').filters).toEqual([])
  })
  test('a person has the whole page, and the list behind keeps what was chosen', () => {
    const search = searchOfPerson(searchWith('', FULL), PERSON)
    expect(personOf(search)).toBe(PERSON)
    expect(askedOf(search)).toEqual(FULL)
    expect(searchOfPerson(search, null)).toBe(searchWith('', FULL))
    for (const wrong of ['?person=', '?person=../../x', '?person=1']) expect(personOf(wrong)).toBeNull()
  })
  test('the route takes every one of them', () => {
    expect(PeopleQuery.parse(requestOf(FULL))).toMatchObject({ q: 'ada & bo', group: 'never', where: 'role:viewer,cost:10+', sort: 'cost', down: true })
    expect(requestOf(USUAL)).toEqual({})
    expect(requestOf({ ...USUAL, q: '   ' })).toEqual({})
  })
})

describe('filters and order', () => {
  test('one filter for a column; another one takes its place, and the others stay', () => {
    const asked = withFilter(FULL, 'role', 'editor')
    expect(ruleOf(asked, 'role')).toBe('editor')
    expect(asked.filters).toHaveLength(2)
    expect(ruleOf(withFilter(asked, 'role', null), 'role')).toBe('')
    expect(ruleOf(withFilter(asked, 'role', null), 'cost')).toBe('10+')
    expect(FULL.filters).toHaveLength(2)
    expect([isFiltered(USUAL), isFiltered({ ...USUAL, sort: 'cost' }), isFiltered({ ...USUAL, group: 'seats' }), isFiltered({ ...USUAL, q: ' ' })]).toEqual([false, false, true, false])
  })
  test('numbers and days begin with the most and the newest, words with A; the same head once more turns it', () => {
    expect(sortBy(USUAL, 'cost')).toMatchObject({ sort: 'cost', down: true })
    expect(sortBy(USUAL, 'signed_in')).toMatchObject({ down: true })
    expect(sortBy(FULL, 'role')).toMatchObject({ sort: 'role', down: false })
    expect(pressHead(pressHead(USUAL, 'cost'), 'cost')).toMatchObject({ sort: 'cost', down: false })
    expect(pressHead(USUAL, 'name')).toMatchObject({ sort: 'name', down: true })
  })
})

describe('the columns', () => {
  const kept = new Map<string, string>()
  const before = (globalThis as { window?: unknown }).window
  beforeEach(() => {
    kept.clear()
    ;(globalThis as { window?: unknown }).window = { localStorage: { getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => void kept.set(name, value), removeItem: (name: string) => void kept.delete(name) } }
  })
  afterEach(() => { (globalThis as { window?: unknown }).window = before })

  test('a browser remembers them, in the order of the list, without those that it does not know', () => {
    expect(keptColumns()).toEqual(PEOPLE_USUAL_COLUMNS)
    keepColumns(['cost', 'role'])
    expect(keptColumns()).toEqual(['role', 'cost'])
    kept.set([...kept.keys()][0]!, 'salary,tries')
    expect(keptColumns()).toEqual(['tries'])
    kept.set([...kept.keys()][0]!, 'salary')
    expect(keptColumns()).toEqual(PEOPLE_USUAL_COLUMNS)
    keepColumns(['cost'])
    keepColumns(null)
    expect(kept.size).toBe(0)
  })
  test('a browser that keeps nothing shows the usual ones', () => {
    (globalThis as { window?: unknown }).window = { get localStorage(): never { throw new Error('refused') } }
    keepColumns(['cost'])
    expect(keptColumns()).toEqual(PEOPLE_USUAL_COLUMNS)
  })
  test('nothing about single people where the organisation shows it to nobody, and runs only when a Runtime tells them', () => {
    expect(columnsThere({ shown: true, hasRuns: true })).toEqual(PEOPLE_COLUMNS)
    expect(columnsThere({ shown: true, hasRuns: false })).not.toContain('runs')
    expect(columnsThere({ shown: false, hasRuns: true })).toEqual(PEOPLE_COLUMNS_ALWAYS)
  })
})
