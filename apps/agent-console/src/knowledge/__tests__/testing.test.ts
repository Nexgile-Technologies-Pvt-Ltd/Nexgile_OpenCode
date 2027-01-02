/** What the pages say about a search and a measurement (KBS-5): each number against a list made by hand, and each word of the Runtime with a sentence in both languages. */
import { describe, expect, test } from 'bun:test'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { draftingEnd, WHY_NOT } from '../known.ts'
import { ROW_PROBLEMS } from '../row-problems.ts'
import { scoreText } from '../score.ts'
import {
  type Answered, asOfRun, bodyOf, countBy, type Found, inOrder, isInOwnOrder, isOnly, isSame, lacksOf, measuredBeside, type Measurement, msText, ONLY, ownWayText, type Sent, shareText, triesOf, type Way, whyText,
} from '../testing.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const sent = (more: Partial<Sent> = {}): Sent => ({ question: 'What may it cost?', as: 'me', tries: {}, run: null, ...more })
const found = (...by: Array<Found['by']>): Found[] => by.map((one) => ({ by: one, words: [] }) as unknown as Found)

describe('what is sent', () => {
  test('is the question alone, until somebody says more', () => {
    expect(bodyOf(sent())).toEqual({ question: 'What may it cost?' })
    expect(bodyOf(sent({ as: 'nobody', tries: { limit: 3 } }))).toEqual({ question: 'What may it cost?', as: 'nobody', tries: { limit: 3 } })
    expect(bodyOf(sent({ as: { person: 'p-1' } }))).toEqual({ question: 'What may it cost?', as: { person: 'p-1' } })
  })

  test('has of a run all that the run has asked, and nothing that it has not', () => {
    const where = [{ field: 'country', is: 'equals' as const, values: ['DE'], today: false, orEmpty: false }]
    const age = { counts: 'much' as const, halfAfterDays: null, neverBelow: null, day: null, field: 'valid from' }
    expect(bodyOf(sent({ run: { version: 4, by: 'words', limit: 2, where, age, isForDecision: true } }))).toEqual({ question: 'What may it cost?', isForDecision: true, version: 4, by: 'words', limit: 2, where, ageAsRead: age })
    expect(bodyOf(sent({ run: { version: null, by: null, limit: null, where: [], age: null, isForDecision: false } }))).toEqual({ question: 'What may it cost?', isForDecision: false })
  })

  test('is never the length of the parts, which stands in the index, and never the money of a day', () => {
    expect(triesOf({ length: 400, shared: 50, draftUsd: '1', limit: 3, sort: true } as unknown as Parameters<typeof triesOf>[0])).toEqual({ limit: 3, sort: true })
    expect(isSame({ limit: 3, sort: true }, { sort: true, limit: 3 })).toBe(true)
    expect(isSame({ limit: 3 }, { limit: 3, sort: true })).toBe(false)
  })
})

test('a search of a run is asked for the same person where that is allowed, and else for the one who looks', () => {
  expect(asOfRun({ person: null }, 'me-1', false)).toEqual({ as: 'nobody', isOther: false })
  expect(asOfRun({ person: { id: 'me-1', name: 'Mia' } }, 'me-1', false)).toEqual({ as: 'me', isOther: false })
  expect(asOfRun({ person: { id: 'p-2', name: 'Ben' } }, 'me-1', true)).toEqual({ as: { person: 'p-2' }, isOther: false })
  expect(asOfRun({ person: { id: 'p-2', name: 'Ben' } }, 'me-1', false)).toEqual({ as: 'me', isOther: true })
})

describe('numbers', () => {
  test('the parts are counted by what has found them, and what has found none is left out', () => {
    expect(countBy(found('meaning', 'both', 'meaning', 'words', 'both', 'meaning', 'meaning', 'meaning'))).toEqual([{ by: 'meaning', count: 5 }, { by: 'words', count: 1 }, { by: 'both', count: 2 }])
    expect(countBy(found('words'))).toEqual([{ by: 'words', count: 1 }])
    expect(countBy([])).toEqual([])
  })

  test('an order that is not the one of the scores is said only where words alone have made it', () => {
    const order = (by: Found['by'][], scores: number[], sortedBy: string | null = null) => isInOwnOrder({ sortedBy, parts: scores.map((score, at) => ({ by: by[at] ?? by[0]!, score })) })
    expect([order(['words'], [0.3, 0.1, 0.2]), order(['words'], [0.3, 0.2, 0.2]), order(['words'], [0.3]), order(['words'], [])]).toEqual([true, false, false, false])
    expect([order(['words', 'both', 'words'], [0.3, 0.1, 0.2]), order(['words'], [0.1, 0.2], 'a model')]).toEqual([false, false])
  })

  test('a score is never said higher than it is', () => {
    expect([0, 0.001, 0.4, 0.404, 0.7, 0.29, 0.57, 0.996, 0.9999, 1].map((score) => scoreText(en, score))).toEqual(['0.00', '0.00', '0.40', '0.40', '0.70', '0.29', '0.57', '0.99', '0.99', '1.00'])
    expect(scoreText(de, 0.914)).toBe('0,91')
  })

  test('a share says all only of all, and none only of none', () => {
    const shares: Array<[number, number, string]> = [[48, 50, '96%'], [31, 50, '62%'], [199, 200, '99%'], [299, 300, '99%'], [200, 200, '100%'], [1, 300, '1%'], [0, 300, '0%'], [1, 3, '33%'], [2, 3, '67%'], [1, 1, '100%'], [0, 0, '–']]
    for (const [count, of, says] of shares) expect([count, of, shareText(en, count, of)]).toEqual([count, of, says])
    expect(shareText(de, 48, 50)).toBe('96\u00A0%')
  })

  test('a time is in milliseconds, and from ten seconds on in seconds', () => {
    expect([null, 0, 96, 9_999, 10_000, 12_340].map((ms) => msText(en, ms))).toEqual(['–', '0 ms', '96 ms', '9,999 ms', '10 s', '12.3 s'])
    expect(msText(de, 12_340)).toBe('12,3 s')
  })
})

test('why a part is there: by the meaning, by which words, or by both', () => {
  const why = (by: Found['by'], ...words: string[]) => [en, de].map((texts) => whyText(texts, { by, words }))
  expect(why('meaning')).toEqual(['by meaning', 'nach Bedeutung'])
  expect(why('both', 'network', 'laptop')).toEqual(['by meaning, by words: network, laptop', 'nach Bedeutung, nach Wörtern: network, laptop'])
  // the name of a document has been met, of which no word stands in the text
  expect(why('words')).toEqual(['by words', 'nach Wörtern'])
})

describe('the ways side by side', () => {
  const way = (tries: Way['tries'], settings: object | null = { by: 'both', draft: false, sort: false }): Way => ({ tries, settings, numbers: {} }) as Way
  test('are the words alone and the meaning alone, then what the base has, and then what somebody compares', () => {
    const ways = [way(null), way({ limit: 8 }), way({ by: 'words' }), way({ by: 'meaning' }), way({ by: 'words', limit: 8 })] as Measurement['ways']
    expect(inOrder(ways).map(({ at }) => at)).toEqual([2, 3, 0, 1, 4])
    expect(inOrder([way(null)]).map(({ at }) => at)).toEqual([0])
  })

  test('have the name of what the base does', () => {
    const said = (settings: object | null) => ownWayText(en, settings as Way['settings'])
    expect(said({ by: 'both', draft: false, sort: true })).toBe('Both: meaning and words, then sorted again')
    expect(said({ by: 'both', draft: true, sort: true })).toBe('Both: meaning and words, with a draft of an answer, then sorted again')
    // by words alone nobody writes a draft, whatever the switch says
    expect(said({ by: 'words', draft: true, sort: false })).toBe('By words only')
    expect(said(null)).toBe('As before there were settings')
  })
})

describe('the words of the Runtime', () => {
  const none = { withoutMeaning: null, notSorted: null, notDrafted: null } as Pick<Answered, 'withoutMeaning' | 'notSorted' | 'notDrafted'>
  test('for what a model did not do have a sentence each, also one that this Console does not know yet', () => {
    expect(lacksOf(none)).toEqual([])
    expect(lacksOf({ withoutMeaning: 'late', notSorted: 'away', notDrafted: 'no_money' } as typeof none)).toEqual(['bases.test.without.late', 'bases.test.notSorted.away', 'bases.test.notDrafted.noMoney'])
    for (const code of ['something_new', 'constructor', 'toString']) expect(lacksOf({ withoutMeaning: code, notSorted: code, notDrafted: code } as unknown as typeof none)).toEqual(['bases.test.without.away', 'bases.test.notSorted.away', 'bases.test.notDrafted.away'])
    expect([null, 'stopped', 'no_price', 'something_new'].map((why) => draftingEnd({ why }))).toEqual([null, 'bases.known.drafting.stopped', 'bases.known.drafting.noModel', 'bases.known.drafting.away'])
  })

  test('for what stays out have another sentence each, in both languages', () => {
    for (const language of LANGUAGES) {
      const { t } = textsOf(language)
      const rows = Object.values(ROW_PROBLEMS).map((key) => t(key, { document: 'rules' }))
      // without any words and without any question there is no question
      expect(new Set(rows).size).toBe(Object.keys(ROW_PROBLEMS).length - 1)
      expect(new Set(Object.values(WHY_NOT).map((key) => t(key))).size).toBe(3)
      expect(new Set(ONLY.map((one) => t(`bases.measured.only.${one}`))).size).toBe(ONLY.length)
    }
  })

  test('in an address are taken only when they are one of these', () => {
    expect(['all', 'lost', 'constructor', '', null].map(isOnly)).toEqual([true, true, false, false, false])
  })
})

describe('what a measurement says of other settings, before somebody keeps them', () => {
  const settings = { by: 'both', meaning: 0.7, limit: 5, sort: false, others: 0 } as unknown as Parameters<typeof measuredBeside>[1]['now']
  const words = { ...settings, by: 'words' as const }
  const way = (of: typeof settings | null, among: number, counted = 7) => ({ settings: of, numbers: { counted, among } }) as unknown as Way
  const measurement = (more: Partial<Measurement> = {}) => ({ version: 4, state: 'done', ways: [way(settings, 7), way(words, 5)], ...more }) as unknown as Measurement

  test('has the numbers of both from the same measurement', () => {
    expect(measuredBeside({ newest: measurement(), complete: null }, { now: settings, wanted: words })).toEqual({ version: 4, counted: 7, wanted: 5, now: 7 })
    expect(measuredBeside({ newest: measurement(), complete: null }, { now: words, wanted: settings })).toEqual({ version: 4, counted: 7, wanted: 7, now: 5 })
  })

  test('takes the last complete one while a newer one runs or was stopped', () => {
    for (const state of ['open', 'stopped'] as const) expect(measuredBeside({ newest: measurement({ state, version: 5, ways: [] } as never), complete: measurement() }, { now: settings, wanted: words })).toMatchObject({ version: 4 })
    expect(measuredBeside({ newest: measurement({ state: 'open' } as never), complete: null }, { now: settings, wanted: words })).toBeNull()
  })

  test('says that they were not measured, and nothing where nothing was measured or no question counts', () => {
    expect(measuredBeside({ newest: null, complete: null }, { now: settings, wanted: words })).toBeNull()
    expect(measuredBeside({ newest: measurement(), complete: null }, { now: settings, wanted: { ...settings, limit: 3 } })).toBe('not_yet')
    expect(measuredBeside({ newest: measurement(), complete: null }, { now: { ...settings, limit: 3 }, wanted: words })).toBe('not_yet')
    expect(measuredBeside({ newest: measurement({ ways: [way(settings, 0, 0), way(words, 0, 0)] } as never), complete: null }, { now: settings, wanted: words })).toBeNull()
  })

  test('by words alone the weight of the meaning says nothing, and by both it does', () => {
    expect(measuredBeside({ newest: measurement(), complete: null }, { now: settings, wanted: { ...words, meaning: 1 } })).toMatchObject({ wanted: 5 })
    expect(measuredBeside({ newest: measurement(), complete: null }, { now: settings, wanted: { ...settings, meaning: 1 } })).toBe('not_yet')
  })
})
