/** USE-3: what is said when the company map changed, and where that day stands in a chart. */
import { describe, expect, test } from 'bun:test'
import i18next from 'i18next'
import en from '../../i18n/locales/en.json'
import type { AnswerCard } from '../answer'
import { type MapChange, mapChangesInWords, markIn, mayHaveLost, noteInLine, olderInWords, withOlder } from '../answer-words'

const words = i18next.createInstance()
await words.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
const say = (key: string, values: Record<string, unknown>) => { expect(Object.hasOwn(en, key) || key.endsWith('.more'), key).toBe(true); return String(words.t(key, values)) }
const change = (over: Partial<MapChange> = {}): MapChange => ({ kind: 'number', title: 'Turnover', became: 'changed', number: 32, at: '2027-01-01T09:00:00.000Z', note: 'Cancelled orders no longer count.', ...over })

describe('what changed, a sentence each', () => {
  test('a number, with its version, its day and the note beside it', () => {
    expect(mapChangesInWords({ changes: [change()], after: 'anew' }, say, 'en-GB', 'UTC')).toEqual(['The number “Turnover” changed in version 32 of the company map on 1 January 2027: Cancelled orders no longer count.', 'Older values were worked out anew.'])
  })
  test('without the number of the version for whoever does not see all of the map, and without a note', () => {
    expect(mapChangesInWords({ changes: [change({ number: null, note: ' \n ' })], after: 'differs' }, say, 'en-GB', 'UTC')).toEqual(['The number “Turnover” changed in the company map on 1 January 2027.', 'So this number can differ from those of before.'])
  })
  test('another kind, one that is gone and one that was stopped, and how many more there are', () => {
    const all = (more: number) => mapChangesInWords({ changes: [change({ kind: 'thing', title: 'Customer', note: null }), change({ became: 'gone', note: null }), change({ became: 'outdated', note: null, number: null })], moreChanges: more, after: 'before' }, say, 'en-GB', 'UTC')
    expect(all(0)).toEqual(['“Customer” changed in version 32 of the company map on 1 January 2027.', '“Turnover” was taken out in version 32 of the company map on 1 January 2027.', '“Turnover” was stopped in the company map on 1 January 2027.', 'The numbers here are of before that.'])
    expect([all(1)[3], all(4)[3]]).toEqual(['One more entry of the map that it goes by changed too.', '4 more entries of the map that it goes by changed too.'])
  })
  test('nothing when nothing changed', () => {
    expect([mapChangesInWords({ after: 'anew' }, say, 'en'), mapChangesInWords({ changes: [], moreChanges: 3, after: 'anew' }, say, 'en')]).toEqual([[], []])
  })
  test('the day is the one of the time zone', () => {
    expect(mapChangesInWords({ changes: [change({ at: '2026-12-31T23:30:00.000Z', note: null })], after: 'anew' }, say, 'en-GB', 'Europe/Berlin')[0]).toContain('on 1 January 2027')
  })
  test('a note is one line, never longer than asked, and has no full stop of its own', () => {
    expect([noteInLine('One.\n\nTwo. . '), noteInLine('...'), noteInLine(null), noteInLine('a'.repeat(20), 5)]).toEqual(['One. Two', null, null, 'aaaa…'])
  })
})

describe('where a day stands among the times of a chart', () => {
  const months = ['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01']
  test('at the beginning of the time in which it lies, and at its end where the newest stands first', () => {
    expect(markIn(months, '2026-12-16T10:00:00.000Z')).toEqual({ at: 2, side: 'start' })
    expect(markIn(months.toReversed(), '2026-12-16T10:00:00.000Z')).toEqual({ at: 1, side: 'end' })
    expect([markIn(months, '2026-10-01T00:00:00.000Z'), markIn(months, '2027-01-31T23:59:00.000Z')]).toEqual([{ at: 0, side: 'start' }, { at: 3, side: 'start' }])
  })
  test('quarters, weeks, years, days and moments', () => {
    expect(markIn(['2026-Q3', '2026-Q4', '2027-Q1'], '2026-12-31T10:00:00Z')).toEqual({ at: 1, side: 'start' })
    expect(markIn(['2026-W52', '2026-W53', '2027-W01'], '2027-01-03T10:00:00Z')).toEqual({ at: 1, side: 'start' })
    expect(markIn(['2026-W52', '2026-W53', '2027-W01'], '2027-01-04T10:00:00Z')).toEqual({ at: 2, side: 'start' })
    expect(markIn(['2025', '2026'], '2026-12-31T10:00:00Z')).toEqual({ at: 1, side: 'start' })
    expect(markIn(['2026-12-30', '2026-12-31', '2027-01-01'], '2026-12-31T23:59:00Z')).toEqual({ at: 1, side: 'start' })
    expect(markIn(['2026-02-01 00:00:00', '2026-03-01 00:00:00'], '2026-03-31T10:00:00Z')).toEqual({ at: 1, side: 'start' })
  })
  test('nowhere before the first, after the last, without times, in no order, or with one time alone', () => {
    for (const [labels, at] of [[months, '2026-09-30'], [months, '2027-02-10'], [['North', 'South'], '2026-12-16'], [['2026-12-01', 'later'], '2026-12-16'], [['2026-10-01', '2026-12-01', '2026-11-01'], '2026-11-16'], [['2026-12-01', '2026-12-01'], '2026-12-01'], [['2026-12-01'], '2026-12-16'], [[], '2026-12-16'], [['2026-13-01', '2026-14-01'], '2026-12-16']] as const) expect(markIn(labels, `${at}T10:00:00Z`), labels.join()).toBeNull()
  })
})

describe('numbers of the time before, where the sources do not have all rows any more', () => {
  const MONTHS = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']
  const ALL = ['1', '2', '3', '4', '5', '6']
  type One = { askedAt: string | null; unit: string | null; points: AnswerCard['points']; older?: AnswerCard['older']; counted?: AnswerCard['counted'] }
  const card = (values: Array<string | null>, { labels = MONTHS.slice(-values.length), askedAt = '2027-01-01T13:00:00.000Z', unit = 'EUR' as string | null, name = '', ...more }: { labels?: string[]; askedAt?: string; unit?: string | null; name?: string; older?: AnswerCard['older'] } = {}): One => ({ askedAt, unit, points: { labels, series: [{ name, values }], isCut: false }, ...more })
  const shown = ({ points, older }: One) => [points!.labels, points!.series[0]!.values, older?.labels, older?.at]
  const KEPT = card(['1', '2', '3', '4', '4.9'], { labels: MONTHS.slice(0, 5), askedAt: '2026-11-28T08:00:00.000Z' })
  const YEAR = [{ from: '2026-01-01', to: '2026-12-31' }]

  test('stand where there is none now, and where only a part of the time is left, and the card says which and from when', () => {
    // it keeps 90 days: nothing until September, and October only from the third on
    expect(shown(withOlder(card(['3.5', '5', '6']), KEPT, YEAR, '2026-10-03'))).toEqual([MONTHS, ALL, MONTHS.slice(0, 4), '2026-11-28T08:00:00.000Z'])
    // the same when the times stand there without a number, and with the newest first
    expect(shown(withOlder(card([null, null, null, '3.5', '5', '6']), KEPT, YEAR, '2026-10-03'))).toEqual([MONTHS, ALL, MONTHS.slice(0, 4), '2026-11-28T08:00:00.000Z'])
    expect(shown(withOlder(card(['6', '5', '3.5'], { labels: MONTHS.slice(3).toReversed() }), KEPT, [], '2026-10-03'))).toEqual([MONTHS.toReversed(), ALL.toReversed(), MONTHS.slice(0, 4), '2026-11-28T08:00:00.000Z'])
    // one time alone is left
    expect(shown(withOlder(card(['6']), card(ALL.slice(0, 5), { labels: MONTHS.slice(0, 5), askedAt: '2026-12-02T08:00:00.000Z' }), YEAR, '2026-12-01'))[1]).toEqual(ALL)
  })
  test('what its sources still have whole is counted now, whatever it was before', () => {
    expect(shown(withOlder(card(['40', '50', '60']), KEPT, YEAR, '2026-10-01'))).toEqual([MONTHS, ['1', '2', '3', '40', '50', '60'], MONTHS.slice(0, 3), '2026-11-28T08:00:00.000Z'])
    for (const since of ['2026-07-01', '2024-01-01']) { const now = card(['40', '50', '60']); expect(withOlder(now, KEPT, YEAR, since)).toBe(now) }
    // nobody divided by something in September, and nothing is lost: it has no number then and now
    const now = card(['10', '20', null, '40', '50', '60'])
    expect(withOlder(now, KEPT, YEAR, '2026-01-02')).toBe(now)
  })
  test('a time that was not over then is no number of it, and stays as it is', () => {
    const half = card(['1', '2', '3', '2.2'], { labels: MONTHS.slice(0, 4), askedAt: '2026-10-15T08:00:00.000Z' })
    expect(shown(withOlder(card(['3.5', '5', '6']), half, YEAR, '2026-10-03')).slice(1, 3)).toEqual([['1', '2', '3', '3.5', '5', '6'], MONTHS.slice(0, 3)])
    // in the night to the first it is not over everywhere
    const at = (askedAt: string) => shown(withOlder(card(['3.5', '5', '6']), card(['9', '9'], { labels: ['2026-08', '2026-09'], askedAt }), YEAR, '2026-10-03'))[2]
    expect([at('2026-10-01T08:00:00.000Z'), at('2026-10-01T12:00:00.000Z')]).toEqual([['2026-08'], ['2026-08', '2026-09']])
  })
  test('a source that began in the middle of a month has lost nothing, unless the same way to count says another number', () => {
    const by = (approvedAt: string) => ({ counted: [{ kind: 'number', id: 'turnover', title: 'Turnover', approvedAt }] })
    const [then, now] = [{ ...KEPT, ...by('2026-07-01') }, card(['10', '20', '30', '40', '50', '60'])]
    // it means something else since, and July has all that it ever had
    const other = { ...now, ...by('2026-12-01') }
    expect(withOlder(other, then, YEAR, '2026-07-15')).toBe(other)
    expect(shown(withOlder({ ...card(['20', '30', '40', '50', '60']), ...by('2026-12-01') }, then, YEAR, '2026-07-15'))[0]).toEqual(MONTHS.slice(1))
    // as it was counted then: a part of July is gone
    expect(shown(withOlder({ ...card(['0.5', '2', '3', '4', '4.9', '6']), ...by('2026-07-01') }, then, YEAR, '2026-07-15')).slice(1, 3)).toEqual([['1', '2', '3', '4', '4.9', '6'], ['2026-07']])
    // July is gone, so a part of August is too, also when it means something else
    expect(shown(withOlder({ ...card(['19', '30', '40', '50', '60']), ...by('2026-12-01') }, then, YEAR, '2026-08-15')).slice(1, 3)).toEqual([['1', '2', '30', '40', '50', '60'], MONTHS.slice(0, 2)])
  })
  test('times of which the question does not ask any more are not there', () => {
    expect(shown(withOlder(card(['3.5', '5', '6']), KEPT, [{ from: '2026-09-01', to: '2026-12-31' }], '2026-10-03')).slice(0, 2)).toEqual([MONTHS.slice(2), ALL.slice(2)])
    expect(mayHaveLost(card(['4', '5', '6']), KEPT, [{ from: '2026-10-01', to: '2026-12-31' }])).toBe(false)
  })
  test('taken over again they are as old as they were', () => {
    const second = card(['2', '3', '4', '5', '6', '7'], { labels: [...MONTHS.slice(1), '2027-01'], askedAt: '2027-02-02T08:00:00.000Z', older: { labels: MONTHS.slice(1, 4), at: '2026-11-28T08:00:00.000Z' } })
    expect(shown(withOlder(card(['5.5', '7', '8'], { labels: ['2026-12', '2027-01', '2027-02'], askedAt: '2027-03-02T13:00:00.000Z' }), second, [{ from: '2026-09-01', to: '2027-02-28' }], '2026-12-02')))
      .toEqual([[...MONTHS.slice(2), '2027-01', '2027-02'], ['3', '4', '5', '6', '7', '8'], MONTHS.slice(2), '2026-11-28T08:00:00.000Z'])
  })
  test('somebody has to look since when there are rows only when a time has none, or the first one has another number', () => {
    const lost = (values: Array<string | null>) => mayHaveLost(card(values), KEPT, YEAR)
    expect([lost(['4', '5', '6']), lost([null, null, null, '4', '5', '6']), lost(['0.5', '2', '3', '4', '5', '6'])]).toEqual([true, true, true])
    expect([lost(ALL), lost(['1', '2', '3', '40', '50', '60'])]).toEqual([false, false])
  })
  test('nothing where it is not the same: no times, another unit, another part, no numbers, or not all of them', () => {
    const now = card(['3.5', '5', '6'])
    const regions = card(['1', '2'], { labels: ['North', 'South'] })
    for (const other of [card(ALL, { unit: 'USD' }), card(ALL, { name: 'North' }), { ...KEPT, points: null }, { ...KEPT, askedAt: null }, card(['1'], { labels: ['2026-07'] }), regions]) expect([withOlder(now, other, YEAR, '2026-10-03') === now, mayHaveLost(now, other, YEAR)]).toEqual([true, false])
    for (const none of [{ ...now, points: null }, { ...now, points: { ...now.points!, isCut: true } }, card([null, '2'], { labels: ['North', 'South'] })]) expect([withOlder(none, KEPT, YEAR, '2026-10-03') === none, withOlder(none, regions, YEAR, '2026-10-03') === none, mayHaveLost(none, KEPT, YEAR)]).toEqual([true, true, false])
  })
  test('each part by its name', () => {
    const two = (labels: string[], a: Array<string | null>, b: Array<string | null>, askedAt: string): One => ({ askedAt, unit: null, points: { labels, series: [{ name: 'North', values: a }, { name: 'South', values: b }], isCut: false } })
    const made = withOlder(two(MONTHS.slice(2), ['3', '4', '5', '6'], ['29', '40', '50', '60'], '2027-01-01T13:00:00.000Z'), two(MONTHS.slice(0, 4), ['1', '2', '3.1', '4'], [null, '20', '30', '40'], '2026-11-02T13:00:00.000Z'), YEAR, '2026-09-10')
    expect([made.points!.labels, ...made.points!.series.map(({ values }) => values)]).toEqual([MONTHS, ['1', '2', '3.1', '4', '5', '6'], [null, '20', '30', '40', '50', '60']])
  })
  test('in words: one, and from the first to the last', () => {
    const said = (labels: string[]) => { const { key, values } = olderInWords({ labels, at: '2026-11-03T08:00:00.000Z' }, 'en-GB', 'UTC'); return say(key, values) }
    expect([said(MONTHS.slice(0, 1)), said(MONTHS.slice(0, 4))]).toEqual(['The sources no longer have everything from 2026-07. That number was counted on 3 November 2026, as the company map said it then.', 'The sources no longer have everything from 2026-07 to 2026-10. Those numbers were counted on 3 November 2026, as the company map said it then.'])
  })
})
