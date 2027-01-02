import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type Before, type Card, CARDS, courseOf, filterOfCard, FEW, type Numbers, pathsOf, shownCard, timeBefore, USUAL_CARDS, withOf } from '../cards.ts'
import { addressOf, besideOf, type Filter, filterOf, HAS, hasBefore } from '../filter.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const plain = (text: string | null): string => (text ?? '').replace(/[\u00A0\u2009\u202F]/g, ' ')
const WEEK: Filter = { last: '7d' }

type Made = Partial<Pick<Numbers, 'runs' | 'errors' | 'costUsd' | 'priced' | 'timed' | 'half' | 'p95' | 'isComplete'>> & { more?: Numbers['more'] }
const made = ({ runs = 100, errors = 0, costUsd = '0', priced = runs, timed = runs, half = 1_000, p95 = 5_000, isComplete = true, more = {} }: Made = {}): Numbers => ({
  runs, errors, costUsd, priced, timed, half, p95, p99: p95, isComplete, more, completeFrom: null, timeZone: 'Europe/Berlin', from: '2026-12-23T23:00:00.000Z', to: '2026-12-30T10:00:00.000Z', per: 'day', of: runs, hasRuns: true, bars: [], at: '2026-12-30T10:00:00.000Z',
})
const week = (numbers: Made): Before => ({ is: 'known', numbers: made(numbers), time: { key: 'days', count: 7 } })
const card = (name: Card, now: Made, before: Made | Before, { filter = WEEK, texts = en } = {}) => {
  const { value, more, change, tone, says } = shownCard(texts, name, filter, made(now), 'is' in before ? (before as Before) : week(before))
  return { value: plain(value), more: plain(more), change: plain(change), tone, says: plain(says) }
}

describe('what a card says', () => {
  test('of the picture in the issue', () => {
    expect(card('runs', { runs: 1_284 }, { runs: 1_072 })).toEqual({ value: '1,284', more: '', change: '+ 212 (20%) · more', tone: 'neither', says: 'Runs: 1,284, 212 more than in the 7 days before, 20%' })
    expect(card('failed', { runs: 1_000, errors: 18 }, { runs: 1_000, errors: 9 })).toEqual({ value: '1.8%', more: '18 of 1,000', change: '▲ + 0.9 points · worse', tone: 'worse', says: 'Failed: 18, 9 more than in the 7 days before, worse' })
    expect(card('time', { half: 3_100, p95: 12_000 }, { half: 3_500 })).toEqual({ value: '3.1 s', more: '95% under 12 s', change: '▼ − 400 ms (11%) · better', tone: 'better', says: 'Middle time: 3.1 s, 400 ms less than in the 7 days before, 11%, better' })
    expect(card('first_word', { more: { firstWord: { runs: 90, half: 900, p95: 2_000 } } }, { more: { firstWord: { runs: 80, half: 900, p95: 1_500 } } })).toEqual({ value: '900 ms', more: '95% under 2 s', change: 'the same', tone: 'neither', says: 'First word: 900 ms, the same as in the 7 days before' })
    expect(card('tokens', { more: { tokens: { runs: 90, input: 3_900_000, output: 200_000 } } }, { more: { tokens: { runs: 90, input: 3_600_000, output: 200_000 } } })).toEqual({ value: '4.1m', more: '', change: '+ 300k (8%) · more', tone: 'neither', says: 'Tokens: 4.1 million, 300 thousand more than in the 7 days before, 8%' })
    expect(card('cost', { costUsd: '41.2' }, { runs: 3, costUsd: '0.9' })).toEqual({ value: 'USD 41.20', more: '', change: 'too few before', tone: 'neither', says: 'Cost: USD 41.20. There were too few in the 7 days before to compare' })
  })

  test('the sentence of the acceptance criterion', () => {
    expect(card('failed', { runs: 100, errors: 12 }, { runs: 100, errors: 8 }).says).toBe('Failed: 12, 4 more than in the 7 days before, worse')
    expect(card('failed', { runs: 100, errors: 12 }, { runs: 100, errors: 8 }, { texts: de }).says).toBe('Fehlgeschlagen: 12, 4 mehr als in den 7 Tagen davor, schlechter')
  })

  test('more failures of many more runs are better, and the sentence says why', () => {
    expect(card('failed', { runs: 1_000, errors: 18 }, { runs: 400, errors: 14 })).toEqual({ value: '1.8%', more: '18 of 1,000', change: '▼ − 1.7 points · better', tone: 'better', says: 'Failed: 18, 4 more than in the 7 days before, but a smaller part of the runs, 1.8% and not 3.5%, better' })
    expect(card('failed', { runs: 100, errors: 10 }, { runs: 1_000, errors: 14 })).toMatchObject({ change: '▲ + 8.6 points · worse', says: 'Failed: 10, 4 fewer than in the 7 days before, but a larger part of the runs, 10% and not 1.4%, worse' })
    expect(card('failed', { runs: 200, errors: 10 }, { runs: 400, errors: 10 })).toMatchObject({ tone: 'worse', says: 'Failed: 10, the same as in the 7 days before, but a larger part of the runs, 5% and not 2.5%, worse' })
    // as many of a hundred as before
    expect(card('failed', { runs: 200, errors: 20 }, { runs: 100, errors: 10 })).toMatchObject({ change: 'the same', tone: 'neither', says: 'Failed: 20, 10 more than in the 7 days before, the same part of the runs, 10%' })
    expect(card('failed', { runs: 200 }, { runs: 100 })).toMatchObject({ value: '0%', change: 'the same', says: 'Failed: 0, the same as in the 7 days before' })
  })

  test('whoever asks only for failed runs reads how many there are, and not that all of them failed', () => {
    const filter = { last: '7d', state: 'failed,overdue' }
    expect(card('failed', { runs: 30, errors: 30 }, { runs: 20, errors: 20 }, { filter })).toEqual({ value: '30', more: '', change: '▲ + 10 (50%) · worse', tone: 'worse', says: 'Failed: 30, 10 more than in the 7 days before, worse' })
  })

  test('good and bad: longer is worse, a lower score is worse, and more or less of the rest is neither', () => {
    const more = (n: number): Numbers['more'] => ({
      firstWord: { runs: 50, half: n * 1_000, p95: n * 2_000 }, waited: { runs: 50, half: n * 60_000, p95: n * 90_000 }, tokens: { runs: 50, input: n * 1_000, output: n }, talks: { runs: 50, talks: n * 10 }, people: { runs: 50, people: n * 10 },
      scores: { runs: 50, judged: 50, mean: n / 2 }, toolCalls: { runs: 50, calls: n * 20 }, saved: { runs: 50, usd: String(n) },
    })
    const tones = (from: number, to: number) => Object.fromEntries(CARDS.map((name) => [name, card(name, { runs: 100 * to, errors: 5 * to * to, costUsd: String(to), half: to * 1_000, more: more(to) }, { runs: 100 * from, errors: 5 * from * from, costUsd: String(from), half: from * 1_000, more: more(from) }).tone]))
    const neither = { runs: 'neither', tokens: 'neither', cost: 'neither', talks: 'neither', people: 'neither', tool_calls: 'neither', saved: 'neither' } as const
    expect(tones(2, 4)).toEqual({ ...neither, failed: 'worse', time: 'worse', first_word: 'worse', waited: 'worse', scores: 'better' })
    expect(tones(4, 2)).toEqual({ ...neither, failed: 'better', time: 'better', first_word: 'better', waited: 'better', scores: 'worse' })
    expect(card('scores', { more: more(8) }, { more: more(7) })).toMatchObject({ value: '4.0 of 5', more: '50 judged', change: '▲ + 0.5 · better', says: 'Scores: 4.0 of 5, 0.5 more than in the 7 days before, better' })
  })

  test('good and bad are words too, not only a colour and a sign', () => {
    for (const texts of [en, de]) for (const name of ['failed', 'time'] as const) {
      const words = texts === en ? /worse/ : /schlechter/
      const { change, says } = card(name, { errors: 30, half: 9_000 }, { errors: 10, half: 2_000 }, { texts })
      expect(change).toMatch(words)
      expect(says).toMatch(words)
    }
  })
})

describe('too few for a statement', () => {
  test('three against one are no 200 percent', () => {
    expect(card('runs', { runs: 3 }, { runs: 1 })).toMatchObject({ value: '3', change: 'too few before' })
    expect(card('runs', { runs: 500 }, { runs: FEW - 1 })).toMatchObject({ change: 'too few before' })
    expect(card('runs', { runs: 500 }, { runs: FEW })).toMatchObject({ change: '+ 490 (4,900%) · more' })
    expect(card('runs', { runs: 0 }, { runs: 0 })).toMatchObject({ value: '0', change: 'too few before' })
    // fewer runs than before is something that one can say
    expect(card('runs', { runs: 3 }, { runs: 400 })).toMatchObject({ change: '− 397 (99%) · fewer', says: 'Runs: 3, 397 fewer than in the 7 days before, 99%' })
  })
  test('the time or the part of a few runs of now says nothing either', () => {
    expect(card('time', { runs: 4, timed: 4, half: 900 }, { timed: 400, half: 5_000 })).toMatchObject({ value: '900 ms', change: 'too few now', tone: 'neither', says: 'Middle time: 900 ms. There are too few now to compare' })
    expect(card('failed', { runs: 4, errors: 4 }, { runs: 400, errors: 4 })).toMatchObject({ value: '100%', change: 'too few now', tone: 'neither' })
  })
  test('a cost counts from the runs that have one, however many others there are', () => {
    expect(card('cost', { costUsd: '740700.25' }, {}).value).toBe('USD 740.7k')
    expect(card('cost', { priced: 0 }, { priced: 0 })).toEqual({ value: '–', more: '', change: 'nothing to count', tone: 'neither', says: 'Cost: nothing to count' })
    expect(card('tokens', { more: { tokens: { runs: 0, input: 0, output: 0 } } }, {})).toMatchObject({ value: '–', change: 'nothing to count' })
    // that nobody talked is a number, and it is the same as before. In an area without runs before it is nothing to compare
    const noTalk = { more: { talks: { runs: 0, talks: 0 } } }
    expect(card('talks', noTalk, noTalk)).toMatchObject({ value: '0', change: 'the same' })
    expect(card('talks', noTalk, { ...noTalk, runs: 3 })).toMatchObject({ value: '0', change: 'too few before' })
    expect(card('cost', { runs: 1_000, priced: 6, costUsd: '6' }, { runs: 1_000, priced: 2, costUsd: '2' })).toMatchObject({ change: 'too few before' })
    expect(card('tokens', { more: { tokens: { runs: 6, input: 6_000, output: 0 } } }, { runs: 1_000, more: { tokens: { runs: 2, input: 2_000, output: 0 } } })).toMatchObject({ change: 'too few before' })
  })
  test('of a few people or conversations it says how many more, and no percent', () => {
    expect(card('people', { more: { people: { runs: 300, people: 5 } } }, { more: { people: { runs: 200, people: 3 } } })).toMatchObject({ change: '+ 2 · more', says: 'People: 5, 2 more than in the 7 days before' })
  })
})

describe('what is not there', () => {
  test('nothing to count, no time before, a time before that comes, that is lost, and one that is not counted yet', () => {
    expect(card('time', { runs: 0, timed: 0, half: null, p95: null }, {})).toEqual({ value: '–', more: '', change: 'nothing to count', tone: 'neither', says: 'Middle time: nothing to count' })
    expect(card('runs', { runs: 40 }, { is: 'none' } as Before)).toEqual({ value: '40', more: '', change: '', tone: 'neither', says: 'Runs: 40' })
    expect(card('runs', { runs: 40 }, { is: 'coming' } as Before)).toMatchObject({ value: '40', change: 'coming' })
    expect(card('runs', { runs: 40 }, { is: 'lost' } as Before)).toMatchObject({ value: '40', change: 'not known now' })
    expect(card('runs', { runs: 40 }, { runs: 400, isComplete: false })).toMatchObject({ value: '40', change: 'still being counted' })
    // the answer is still the one of before another card was chosen
    expect(card('waited', {}, {})).toEqual({ value: '…', more: '', change: '', tone: 'neither', says: 'Waited for a person: coming' })
    expect(card('time', { half: 900 }, { timed: 0, half: null })).toMatchObject({ change: 'too few before' })
  })
  test('one very long run is told in days', () => {
    expect(card('time', { half: 40 * 86_400_000 }, { half: 1_000 }).value).toBe('40 d')
  })
  test('small amounts keep their digits, and a loss of the cache its sign', () => {
    expect(card('cost', { costUsd: '0.00071' }, { costUsd: '0.0005' })).toMatchObject({ value: 'USD 0.0007', change: '+ USD 0.0002 (42%) · more' })
    expect(card('cost', { costUsd: '0.0000071' }, { costUsd: '0' })).toMatchObject({ value: 'USD 0.000007', change: '+ USD 0.000007 · more' })
    expect(card('saved', { more: { saved: { runs: 20, usd: '-0.02' } } }, { more: { saved: { runs: 20, usd: '0.5' } } })).toMatchObject({ value: '-USD 0.02', change: '− USD 0.52 (104%) · less' })
  })
})

describe('what the cards ask for', () => {
  test('only what the chosen ones need', () => {
    expect(withOf(USUAL_CARDS)).toBe('firstWord,tokens')
    expect(withOf(['runs', 'failed', 'time', 'cost'])).toBeUndefined()
    expect(withOf(CARDS)).toBe('firstWord,people,saved,scores,talks,tokens,toolCalls,waited')
  })
  test('a press asks for the runs that a card counts, and keeps the rest of the filter', () => {
    const filter: Filter = { from: '2026-12-01', package: 'refunds', agent: 'clerk' }
    expect(filterOfCard('failed', filter)).toEqual({ ...filter, state: 'failed,overdue' })
    expect(filterOfCard('failed', { ...filter, state: 'overdue' })).toEqual({ ...filter, state: 'overdue' })
    expect(filterOfCard('runs', filter)).toEqual(filter)
    // nothing at the top counts runs with files, those with questions over several sources, what is left in other systems, or answers that nothing carries: for these there is only the filter
    expect(CARDS.flatMap((name) => filterOfCard(name, {}).has ?? []).toSorted()).toEqual(HAS.filter((one) => !['file', 'left', 'half_done', 'came_again'].includes(one) && !/^(sources|answers)/.test(one)).toSorted())
  })
  test('the time before stands in the address, and a wrong word there is as if it were not', () => {
    const address = addressOf({ last: '30d', has: 'wait' }, { against: 'year_ago', isPale: true })
    expect(address).toBe('?last=30d&has=wait&against=year_ago&lines=both')
    expect(besideOf(new URLSearchParams(address))).toEqual({ against: 'year_ago', isPale: true })
    expect(filterOf(new URLSearchParams(address))).toEqual({ last: '30d', has: 'wait' })
    expect(besideOf(new URLSearchParams('against=ever&lines=1'))).toEqual({ against: 'before', isPale: false })
    expect(filterOf(new URLSearchParams('has=luck'))).toEqual({ last: '7d' })
    expect(addressOf({ last: '7d' }, { against: 'before', isPale: false })).toBe('')
  })
  test('a time without a beginning has none before it, and one that is still to come neither, on the day of the area', () => {
    const now = Date.parse('2026-12-30T23:30:00Z')
    expect([{ last: '24h' }, { from: '2026-12-01' }, { from: '2026-12-31' }, { from: '2026-12-30T23:00:00.000Z' }].map((filter) => hasBefore(filter, 'Europe/Berlin', now))).toEqual([true, true, true, true])
    expect([{}, { to: '2026-12-01' }, { from: '2027-01-01' }, { from: '2026-12-31T00:00:00.000Z' }].map((filter) => hasBefore(filter, 'Europe/Berlin', now))).toEqual([false, false, false, false])
    expect(hasBefore({ from: '2026-12-31' }, 'America/New_York', now)).toBe(false)
  })
  test('what the time before is called', () => {
    expect(timeBefore({ last: '24h' }, 'before', { days: 1 })).toEqual({ key: 'hours', count: 24 })
    expect(timeBefore({ from: '2026-12-30' }, 'before', { days: 1 })).toEqual({ key: 'day', count: 1 })
    expect(timeBefore({ from: '2026-12-01' }, 'before', { months: 1 })).toEqual({ key: 'month', count: 1 })
    expect(timeBefore({ from: '2026-10-01' }, 'before', { months: 3 })).toEqual({ key: 'months', count: 3 })
    expect(timeBefore({ from: '2026-12-30T09:00:00.000Z' }, 'before', { ms: 3_600_000 })).toEqual({ key: 'time', count: 1 })
    expect(timeBefore({ last: '7d' }, 'year_ago', { months: 12 })).toEqual({ key: 'year', count: 1 })
    for (const texts of [en, de]) for (const time of [{ key: 'hours', count: 24 }, { key: 'day', count: 1 }, { key: 'days', count: 7 }, { key: 'month', count: 1 }, { key: 'months', count: 3 }, { key: 'time', count: 1 }, { key: 'year', count: 1 }] as const) {
      expect(plain(shownCard(texts, 'runs', WEEK, made({ runs: 40 }), { is: 'known', numbers: made({ runs: 30 }), time }).says)).toMatchSnapshot()
    }
  })
})

describe('the small line', () => {
  const bars = [{ runs: 10, errors: 1 }, { runs: 0, errors: 0 }, { runs: 20, errors: 4 }].map((one) => ({ ...made(one), half: one.runs === 0 ? null : one.runs * 100 }))
  const numbers = { ...made(), bars }
  test('has a gap where there was nothing to count', () => {
    expect(courseOf('runs', WEEK, numbers)).toEqual([0.5, 0, 1])
    expect(courseOf('failed', WEEK, numbers)).toEqual([0.5, null, 1])
    expect(courseOf('failed', { state: 'failed' }, numbers)).toEqual([0.25, 0, 1])
    expect(courseOf('time', WEEK, numbers)).toEqual([0.5, null, 1])
    expect(courseOf('runs', WEEK, { ...numbers, bars: [] })).toEqual([])
  })
  test('goes below nothing where the cache has cost more', () => {
    const saved = ['-1', '0', '3'].map((usd) => made({ more: { saved: { runs: 1, usd } } }))
    expect(courseOf('saved', WEEK, { ...numbers, bars: saved.map((one) => ({ ...one })) })).toEqual([0, 0.25, 1])
    // a day without a cost beside days that have one, and a time in which nothing has a cost
    expect(courseOf('cost', WEEK, { ...numbers, bars: ['2', '0', '4'].map((costUsd) => ({ ...numbers.bars[0]!, costUsd, priced: Number(costUsd) })) })).toEqual([0.5, 0, 1])
    expect(courseOf('cost', WEEK, { ...numbers, bars: numbers.bars.map((one) => ({ ...one, costUsd: '0', priced: 0 })) })).toEqual([null, null, null])
  })
  test('a value that stands alone is a point', () => {
    expect(pathsOf([1, 2, null, 3], (value) => value, 5)).toEqual({ lines: 'M10 1L30 2', points: 'M70 3L70 3' })
  })
})
