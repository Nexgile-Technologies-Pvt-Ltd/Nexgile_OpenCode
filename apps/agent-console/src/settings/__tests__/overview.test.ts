import { describe, expect, test } from 'bun:test'
import { makeTexts } from '../../i18n/index.ts'
import { LOCALES } from '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { askedOf, type Look, pathToChanges, timeQuery, whichQuery } from '../overview/asked.ts'
import { changeIn, daysIn, differenceIn, filtersOf, labelsOf, lookWords, pointsIn, shareIn } from '../overview/words.ts'

const en = makeTexts('en', LOCALES.en)
const de = makeTexts('de', LOCALES.de)
const asked = (query = '') => askedOf(new URLSearchParams(query))

describe('what the address of the page asks for', () => {
  test('without anything the last 30 days, and with a filter alone the whole time', () => {
    expect(asked()).toEqual({ days: '30', from: '', to: '', search: '', name: '', person: '', result: '', before: '' })
    expect(asked('name=models.main').days).toBe('all')
    expect([timeQuery(asked()), timeQuery(asked('name=a')), timeQuery(asked('from=2026-12-01&to=2026-12-03'))]).toEqual([{ days: 30 }, {}, { from: '2026-12-01', to: '2026-12-03' }])
    expect(whichQuery(asked('name=a&result=refused&search=+x+'))).toEqual({ name: 'a', result: 'refused', search: 'x' })
  })

  test('takes nothing that somebody wrote into it by hand and that is no time and no filter', () => {
    for (const wrong of ['days=31', 'days=-1', 'from=2026-12-01', 'from=2026-02-30&to=2026-03-01', 'from=2026-12-03&to=2026-12-01', 'from=x&to=y', 'result=done']) expect({ wrong, ...asked(wrong) }).toEqual({ wrong, ...asked() })
  })

  test('each next address keeps what holds, and begins the list at its start', () => {
    const area = 'areas/sales/changes'
    expect(pathToChanges('sales', asked('before=17'))).toBe(area)
    expect(pathToChanges('sales', asked('days=90&before=17'), { result: 'refused' })).toBe(`${area}?days=90&result=refused`)
    // the usual time has to be said beside a filter, or it would mean the whole time
    expect(pathToChanges('sales', asked(), { name: 'models.main' })).toBe(`${area}?days=30&name=models.main`)
    expect(pathToChanges('sales', asked('days=7'), { from: '2026-12-01', to: '2026-12-01' })).toBe(`${area}?from=2026-12-01&to=2026-12-01`)
    expect(pathToChanges('sales', asked('from=2026-12-01&to=2026-12-01'), { days: '365' })).toBe(`${area}?days=365`)
    expect(pathToChanges('sales', asked('search=a%26b'), {}, ['print'])).toBe(`${area}/print?days=all&search=a%26b`)
    for (const query of ['', 'days=7', 'days=30&name=a', 'days=all', 'name=a&person=b&result=new&search=c&days=all', 'from=2026-12-01&to=2026-12-03&result=file']) {
      const one = asked(query)
      expect(askedOf(new URL(pathToChanges('sales', one), 'http://x').searchParams)).toEqual(one)
    }
  })
})

describe('the numbers in words', () => {
  test('nothing that is not quite all reads as all, and nothing that is there reads as nothing', () => {
    expect([shareIn(en, 9999, 10_000), shareIn(en, 1, 10_000), shareIn(en, 10, 10), shareIn(en, 0, 10), shareIn(en, 0, 0), shareIn(de, 1, 3)]).toEqual(['99.9%', '0.1%', '100%', '0%', '–', '33,3\u00A0%'])
  })

  test('against the time before: with a sign, and a number in place of a share of nothing', () => {
    expect([changeIn(en, 106, 100), changeIn(en, 3, 0), changeIn(en, 0, 4), changeIn(en, 4, 4), differenceIn(en, 41, 12), differenceIn(en, 1, 3)]).toEqual(['+6%', '+3', '−100%', '0%', '+29', '−2'])
    const sums = (all: number, refused: number) => ({ all, refused, outdated: 0, people: 1, settings: 1 })
    expect([pointsIn(en, sums(100, 3), sums(100, 2)), pointsIn(en, sums(0, 0), sums(1, 0))]).toEqual(['−1 points', null])
  })

  test('one day is no span', () => {
    expect([daysIn(en, '2026-12-04', '2026-12-04'), daysIn(en, '2026-12-04', '2026-12-10')]).toEqual(['4 Dec 2026', '4 – 10 Dec 2026'])
  })

  test('under a week stand its days, and under many bars a date here and there', () => {
    const times = (count: number) => Array.from({ length: count }, (_, at) => ({ from: new Date(Date.UTC(2026, 11, 1 + at)).toISOString().slice(0, 10), to: '', all: 0, notDone: 0 }))
    expect(labelsOf(en, { step: 'day', times: times(7) })).toEqual(['Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Mon'])
    expect(labelsOf(en, { step: 'day', times: times(30) }).filter((one) => one !== null)).toEqual(['3 Dec', '8 Dec', '13 Dec', '18 Dec', '23 Dec', '28 Dec'])
    // a date under the first bar begins at its left side, and would touch the next one in a narrow card
    expect(labelsOf(en, { step: 'day', times: times(30) })[0]).toBeNull()
  })
})

describe('what is worth a look, in words', () => {
  const who = { kind: 'person', id: 'p-ada', name: 'Ada Okoro' } as const
  const common = { id: 'l-1', at: '2026-12-04T02:00:00Z', seen: null } as const
  const day = { day: '2026-12-04', from: '2026-12-04T02:00:00Z', until: '2026-12-04T03:00:00Z' } as const
  const times = timesIn('en', 'UTC', common.at, '2026-12-31T00:00:00Z')
  const LOOKS = [
    { ...common, kind: 'requests', who, ...day, count: 34, usual: 2 },
    { ...common, kind: 'refused', who, ...day, count: 3 },
    { ...common, kind: 'key', who: { kind: 'access_key', id: 'k', name: 'old-export' }, days: 214 },
    { ...common, kind: 'saved', who, ...day, count: 1 },
    { ...common, kind: 'night', who, ...day, count: 2 },
    { ...common, kind: 'right', right: 'role', what: 'approver', to: { kind: 'person', id: 'p-mia', name: 'Mia' }, by: who, count: 1 },
    { ...common, kind: 'right', right: 'key', what: 'operator', to: null, by: null, count: 7 },
    { ...common, kind: 'right', right: 'setting', what: 'models.main', to: null, by: who, count: 1 },
    { ...common, kind: 'sending', of: 'webhook', name: 'hooks.example.com', until: null, count: 1 },
    { ...common, kind: 'sending', of: 'receiver', name: 'record', until: '2026-12-05T02:00:00Z', count: 1 },
  ] as unknown as Look[]

  test('every line says what and why, in both languages', () => {
    expect(LOOKS.map((look) => lookWords(en, look, times)).map(({ what, why }) => `${what}: ${why}`)).toEqual([
      '34 requests of Ada Okoro were refused on Friday, 4 December 2026: usually 0 to 2 a day',
      '3 changes that Ada Okoro wanted were refused on Friday, 4 December 2026: by other administrators',
      'The access key “old-export” was used: first time after 7 months',
      'Runs were taken out as a file by Ada Okoro on Friday, 4 December 2026: none in the 4 weeks before',
      '2 changes by Ada Okoro in the night of Friday, 4 December 2026: seldom or never before',
      'Mia has the role Approver now: a right was widened by Ada Okoro',
      '7 new access keys with the role Operator: a right was widened',
      '“Model ‘main’” allows more than before: a right was widened by Ada Okoro',
      'The webhook to hooks.example.com is switched off: since 4 Dec 2026, 02:00',
      'The record did not reach your log system: from 4 Dec 2026, 02:00 until 5 Dec 2026, 02:00',
    ])
    for (const look of LOOKS) for (const word of Object.values(lookWords(de, look, times))) expect(word).not.toMatch(/\{\{|changes\.over/)
  })

  test('a line leads to its changes where the list has them', () => {
    expect(LOOKS.map((look) => filtersOf(look) !== null)).toEqual([false, true, false, false, false, false, false, true, false, false])
    expect(pathToChanges('sales', asked('days=90'), filtersOf(LOOKS[1]!)!)).toBe('areas/sales/changes?person=p-ada&result=refused&from=2026-12-04&to=2026-12-04')
    expect(pathToChanges('sales', asked('days=90'), filtersOf(LOOKS[7]!)!)).toBe('areas/sales/changes?days=all&name=models.main')
  })
})
