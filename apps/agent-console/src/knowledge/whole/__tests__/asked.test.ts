/** What the address says about the whole graph (KNW-5): it can be sent to somebody else, and nobody gets an error page for one that is written wrong. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../../i18n/all.ts'
import { askedIn, daysAgo, daysOf, EVERYTHING, type Filter, isEverything, queryOf, wordsOfAsked } from '../asked.ts'
import { filterLine, filterTexts, relationName } from '../filter-words.ts'
import { listedIn, listedWords, listIn } from '../listed.ts'
import { MAP } from './given.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const said = (address: string) => askedIn(new URLSearchParams(address))
const filterOf = (change: Partial<Filter>): Filter => ({ ...EVERYTHING, ...change })
const TODAY = '2026-12-31'

describe('the address', () => {
  test('without a word is one thing and all facts, and says so with no word', () => {
    expect(said('')).toEqual({ view: 'one', filter: EVERYTHING, thing: null, start: null, end: null })
    expect(Object.values(wordsOfAsked(said(''))).filter((word) => word !== '' && word !== null)).toEqual([])
  })
  test('keeps all that somebody has chosen, there and back', () => {
    const all = 'view=whole&kind=pump,order&link=waits&document=order-book&since=2026-12-01&until=2026-12-24&sure=70&confirmed=person&thing=12&start=3&end=4'
    const words = Object.entries(wordsOfAsked(said(all))).map(([name, word]) => [name, String(word)])
    expect(new URLSearchParams(words).toString()).toBe(new URLSearchParams(all).toString())
  })
  test('that is written wrong is one without the wrong words', () => {
    expect(said('view=all&sure=700&since=yesterday&until=2026-13-45&confirmed=maybe&thing=1;drop&start=-4&end=0x1&kind=,,pump,pump')).toEqual({ view: 'one', filter: filterOf({ kinds: ['pump'] }), thing: null, start: null, end: null })
    expect(said('sure=70.5').filter.sure).toBeNull()
  })
  test('says which part of a list is shown', () => {
    const asked = new URLSearchParams('list=things&place=pump.a4&of=pump&search=P-1&sort=name&from=order&to=pump&after=x9')
    expect([listIn(asked), listIn(new URLSearchParams('list=others'))]).toEqual(['things', 'kinds'])
    expect(listedWords('things', listedIn(asked))).toEqual(Object.fromEntries(asked))
    expect(listedWords('kinds')).toEqual({ list: '', sort: '' })
    expect(listedIn(asked)).toEqual({ place: 'pump.a4', of: 'pump', search: 'P-1', sort: 'name', from: 'order', to: 'pump', after: 'x9' })
    expect(listedIn(new URLSearchParams('sort=size'))).toEqual({ place: null, of: null, search: '', sort: 'facts', from: null, to: null, after: null })
  })
})

describe('the filters', () => {
  test('ask the Runtime only for what is chosen', () => {
    expect([queryOf(EVERYTHING), isEverything(EVERYTHING), isEverything(filterOf({ confirmed: 'rule' }))]).toEqual([{}, true, false])
    expect(queryOf(filterOf({ kinds: ['pump', 'order'], links: ['waits'], document: 'a', since: '2026-01-01', until: '2026-02-01', sure: 90, confirmed: 'no' }))).toEqual({ kind: 'pump,order', link: 'waits', document: 'a', since: '2026-01-01', until: '2026-02-01', sure: 90, confirmed: 'no' })
  })
  test('count the last days by the calendar, with today', () => {
    expect([daysAgo(TODAY, 1), daysAgo(TODAY, 7), daysAgo('2026-03-01', 2), daysAgo(TODAY, 365)]).toEqual([TODAY, '2026-12-25', '2026-02-28', '2026-01-01'])
    expect([daysOf({ since: '2026-12-25', until: null }, TODAY), daysOf({ since: '2026-12-24', until: null }, TODAY), daysOf({ since: '2026-12-25', until: TODAY }, TODAY), daysOf(EVERYTHING, TODAY)]).toEqual([7, null, null, null])
  })
  test('say on their buttons what they do', () => {
    const words = (texts: typeof en, change: Partial<Filter>) => Object.values(filterTexts(texts, MAP, filterOf(change), TODAY))
    expect(words(en, {})).toEqual(['Kind: all', 'Relation: all', 'Document', 'Time', 'Sure', 'Approved'])
    expect(words(en, { kinds: ['pump'], links: ['waits', 'delivers'], document: 'order-book', since: '2026-12-25', sure: 70, confirmed: 'person' })).toEqual(['Kind: Pump', 'Relation: 2', 'Document: order-book', 'Last 7 days', 'Sure: 70% or more', 'Approved by a person'])
    expect(words(de, { since: '2026-12-01', until: '2026-12-24', sure: 70 }).slice(3, 5)).toEqual(['01.12.2026 bis 24.12.2026', 'Sicher: ab 70\u00a0%'])
    expect([words(en, { since: '2026-12-01' })[3], words(en, { until: '2026-12-01' })[3]]).toEqual(['Since 1 Dec 2026', 'Until 1 Dec 2026'])
  })
  test('stand below a picture that somebody takes along', () => {
    expect(filterLine(en, MAP, EVERYTHING, TODAY)).toBe('Approved')
    expect(filterLine(en, MAP, filterOf({ kinds: ['pump'], sure: 90, confirmed: 'all' }), TODAY)).toBe('Kind: Pump · Sure: 90% or more · Approved or waiting')
  })
})

test('a relation is named with both of its ends, because two of them can have the same words', () => {
  expect(relationName(MAP, MAP.links[0]!)).toBe('Order waits for Pump')
})
