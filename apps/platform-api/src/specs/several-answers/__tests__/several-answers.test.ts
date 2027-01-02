/** NXT-2, without a database: who is asked, what it costs, what of a long text the models read, and how links are written. */
import { describe, expect, test } from 'bun:test'
import type { OfferedModel, PricedOffer } from '../../../modules/ai-settings/model-words.ts'
import { linked, named, severalInWords } from '../links.ts'
import { chosenAmong, eachOnce, sameModel, strongestFirst, usualModels } from '../models.ts'
import { bestParts, tellingWords } from '../parts.ts'
import { mostOfSeveral, priceOfOne, priceOfSeveral, WRITTEN } from '../price.ts'
import { lineOf, NOTHING_SAID, stepOf, type Course, type SeveralRow } from '../store.ts'

const of = (model: string, connection = 'main'): OfferedModel => ({ connection, connectionName: connection.toUpperCase(), model, isDirect: true, hasNoPrice: false })
const offer = (models: OfferedModel[], first = models[0]): PricedOffer => ({ models, default: first ? { connection: first.connection, model: first.model } : null, connections: new Map() })
const names = (models: ReadonlyArray<{ model: string } | null>) => models.map((m) => m?.model ?? null)
const all = () => true

describe('which models are asked', () => {
  test('one model behind two connections is one', () => {
    for (const [one, other] of [
      ['claude-opus-4-8', 'us.anthropic.claude-opus-4-8-20260401-v1:0'],
      ['claude-opus-4-8', 'anthropic/claude-opus-4.8'],
      ['gpt-5.5', 'openai/gpt-5.5'],
      ['gpt-5.5', 'gpt-5.5-2026-03-01'],
      ['deepseek-chat', 'pi/deepseek-chat'],
      ['mistral-large-latest', 'mistral-large'],
    ] as const) expect(sameModel(one)).toBe(sameModel(other))
    for (const [one, other] of [['claude-opus-4-8', 'claude-opus-4-7'], ['gpt-5.5', 'gpt-5.5-mini'], ['deepseek-chat', 'deepseek-reasoner']] as const) expect(sameModel(one)).not.toBe(sameModel(other))
    expect(eachOnce([of('claude-opus-4-8'), of('anthropic/claude-opus-4.8', 'second'), of('gpt-5.5')]).map((m) => [m.connection, m.model])).toEqual([['main', 'claude-opus-4-8'], ['main', 'gpt-5.5']])
  })

  test('three strong ones of different makers, as long as there are enough makers', () => {
    const models = [of('claude-opus-4-8'), of('claude-sonnet-4-6'), of('gpt-5.5'), of('gemini-3-pro'), of('claude-haiku-4-5'), of('deepseek-chat')]
    expect(names(usualModels(models))).toEqual(['claude-opus-4-8', 'gpt-5.5', 'gemini-3-pro'])
    expect(names(usualModels([of('claude-opus-4-8'), of('claude-sonnet-4-6'), of('gpt-5.5')]))).toEqual(['claude-opus-4-8', 'gpt-5.5', 'claude-sonnet-4-6'])
    expect(names(usualModels([of('claude-opus-4-8'), of('claude-sonnet-4-6')]))).toEqual(['claude-opus-4-8', 'claude-sonnet-4-6'])
    expect(usualModels([])).toEqual([])
  })

  test('a small model of another maker does not go before a second strong one', () => {
    expect(names(usualModels([of('claude-opus-4-8'), of('claude-sonnet-4-6'), of('gpt-5.5-mini'), of('gemini-3-pro')]))).toEqual(['claude-opus-4-8', 'gemini-3-pro', 'claude-sonnet-4-6'])
  })

  test('what an admin put behind Strong goes first; what they do not allow is not there', () => {
    const o = offer([of('claude-haiku-4-5'), of('claude-opus-4-8'), of('gpt-5.5')])
    const words = { strong: { connection: 'main', model: 'gpt-5.5' }, recommended: { connection: 'main', model: 'claude-opus-4-8' }, quick: { connection: 'main', model: 'claude-haiku-4-5' } }
    expect(names(strongestFirst(o, words, all))[0]).toBe('gpt-5.5')
    expect(names(strongestFirst(o, words, (m) => m.model !== 'gpt-5.5'))).not.toContain('gpt-5.5')
    expect(names(strongestFirst(o, null, all)).at(-1)).toBe('claude-haiku-4-5')
    expect(strongestFirst(offer([]), null, all)).toEqual([])
  })

  test('a chosen model is found, also under the name that its second connection has for it, and nothing else is', () => {
    const o = offer([of('claude-opus-4-8'), of('anthropic/claude-opus-4.8', 'second'), of('gpt-5.5')])
    const onOffer = { offer: o, models: strongestFirst(o, null, all) }
    const chosen = chosenAmong(onOffer, [{ connection: 'second', model: 'anthropic/claude-opus-4.8' }, { connection: 'main', model: 'gpt-5.5' }, { connection: 'main', model: 'gemini-3-pro' }, { connection: 'other', model: 'gpt-5.5' }])
    expect(names(chosen)).toEqual(['claude-opus-4-8', 'gpt-5.5', null, null])
  })
})

describe('what it costs', () => {
  const price = { read: 3, written: 15, cached: 0.3 }
  const at = (model: string) => ({ connection: 'main', model, price })

  test('three models cost more than three answers, and the price grows with the sources and with the models', () => {
    const three = priceOfSeveral([at('a'), at('b'), at('c')], 100_000)
    expect(three.all!).toBeGreaterThan(three.one! * 3)
    expect(three.all!).toBeLessThan(three.one! * 8)
    expect(priceOfSeveral([at('a'), at('b')], 100_000).all!).toBeLessThan(three.all!)
    expect(priceOfSeveral([at('a'), at('b'), at('c')], 10_000).all!).toBeLessThan(three.all!)
    expect(three.each).toHaveLength(3)
  })

  test('"one answer" is the average of the models that are asked, whoever stands first', () => {
    const dear = { connection: 'main', model: 'dear', price: { read: 12, written: 60, cached: 1.2 } }
    const [small, large] = [priceOfSeveral([at('a'), at('b')], 5_000).one!, priceOfSeveral([dear, dear], 5_000).one!]
    expect(large).toBeCloseTo(small * 4, 3)
    for (const models of [[at('a'), dear], [dear, at('a')]]) expect(priceOfSeveral(models, 5_000).one!).toBeCloseTo((small + large) / 2, 3)
    expect(priceOfSeveral([dear, { ...dear, price: null }], 5_000).one).toBe(large)
    expect(priceOfSeveral([{ ...dear, price: null }], 5_000).one).toBeNull()
  })

  test('a model without a price makes the whole unknown, not the others', () => {
    const named = priceOfSeveral([at('a'), { connection: 'main', model: 'own', price: null }], 5_000)
    expect(named.all).toBeNull()
    expect(named.each[0]).toBeGreaterThan(0)
    expect(named.each[1]).toBeNull()
    expect(named.one).toBeGreaterThan(0)
    expect(priceOfOne({ price: null }, 2, 100)).toBeNull()
    expect(priceOfSeveral([], 100)).toMatchObject({ each: [] })
  })

  test('longer answers cost more', () => {
    expect(priceOfSeveral([at('a'), at('b')], 5_000, { ...WRITTEN, answer: WRITTEN.answer * 2 }).all!).toBeGreaterThan(priceOfSeveral([at('a'), at('b')], 5_000).all!)
  })

  test('it is stopped above the named cost, never above what an agent job may cost, and never so low that a small one ends', () => {
    expect(mostOfSeveral(0.4, 5)).toBe(1)
    expect(mostOfSeveral(0.01, 5)).toBe(0.25)
    expect(mostOfSeveral(9, 5)).toBe(5)
    expect(mostOfSeveral(null, 5)).toBe(5)
    expect(mostOfSeveral(0.01, 0.1)).toBe(0.1)
  })
})

describe('what of a long text is read', () => {
  const chapter = (title: string, words: string) => `## ${title}\n\n${`${words} `.repeat(30)}\n`
  const long = ['# Handbook\n\nWhat holds for every shop.\n', chapter('Opening', 'doors keys morning'), chapter('Vouchers', 'voucher refund cash desk'), chapter('Staff', 'holiday sick shifts'), chapter('Returns', 'refund return receipt voucher'), chapter('Cleaning', 'floor windows')].join('\n')

  test('a short text is read as it is', () => {
    expect(bestParts('A short page.', tellingWords('page'), 100)).toBe('A short page.')
  })

  test('of a long one its beginning and what the question is about, in the order of the text, and what is missing is marked', () => {
    const read = bestParts(long, tellingWords('Can a voucher be paid out as a refund?'), 1_900)
    expect(read.length).toBeLessThanOrEqual(1_900)
    expect(read).toStartWith('# Handbook')
    expect(read.indexOf('## Vouchers')).toBeGreaterThan(0)
    expect(read.indexOf('## Returns')).toBeGreaterThan(read.indexOf('## Vouchers'))
    expect(read).not.toContain('## Cleaning')
    expect(read).toContain('[…]')
    expect(read).toEndWith('[…]')
  })

  test('a text without headings, without an end and in another script is cut, not lost', () => {
    for (const text of ['x'.repeat(50_000), 'слово '.repeat(9_000), '注文を取り消す。'.repeat(6_000), `${'a b c\n\n'.repeat(9_000)}voucher`]) {
      const read = bestParts(text, tellingWords('voucher 注文'), 2_000)
      expect(read.length).toBeLessThanOrEqual(2_000)
      expect(read.length).toBeGreaterThan(200)
    }
  })

  test('words that stand in every text say nothing', () => {
    expect([...tellingWords('What is the best way for us to do it, und warum?')]).toEqual(['best', 'way'])
    expect(tellingWords('').size).toBe(0)
  })
})

describe('the links of what they say', () => {
  const sources = [{ key: 'S1', name: 'Handbook [2024]', marker: '[doc:1]' }, { key: 'S2', name: 'orders.ts (old)', marker: null }, { key: 'S12', name: 'Notes', marker: '[kb:12]' }]
  test('each key becomes its link or its name; one that there is not goes', () => {
    expect(linked('It is so [S1], and so [S1, S12]. Code: [S2]. Nothing [S9].', sources)).toBe('It is so [doc:1], and so [doc:1] [kb:12]. Code: (orders.ts old). Nothing .')
    expect(linked('[1] and [S] and S7 and (S1, S7) stay', sources)).toBe('[1] and [S] and S7 and (S1, S7) stay')
  })

  test('nobody who reads it knows the keys: also where a sentence has one as a word it becomes the link, and in a line without links the name', () => {
    expect(linked("S1 says so (S12), and S1's rule; both S1 and S12.", sources)).toBe("[doc:1] says so [kb:12], and [doc:1]'s rule; both [doc:1] and [kb:12].")
    expect(linked('It is there (S1 and S12), [S1 and S12].', sources)).toBe('It is there [doc:1] [kb:12], [doc:1] [kb:12].')
    expect(named('Uses S12, not the rule (S1, S12)', sources)).toBe('Uses “Notes”, not the rule (“Handbook [2024]”, “Notes”)')
    // no key: a part of a longer word, of an address or of code
    for (const text of ['PS1', 'S1a', 'S1_x', '`S1`', 'https://x.test/S1', 'doc:S1']) expect(linked(text, sources)).toBe(text)
  })

  test('a word that the project has itself, such as S3 for a store of files, is a key only in square brackets', () => {
    const own = [{ key: 'S3', name: 'Cost of storage', marker: '[doc:3]', isWord: true as const }, ...sources]
    expect(linked('Keep the files in S3 (S3 is cheap) [S3].', own)).toBe('Keep the files in S3 (S3 is cheap) [doc:3].')
    expect(linked('In S3, says S1.', own)).toBe('In S3, says [doc:1].')
    expect(linked('S1은 그렇다. 根据S1处理。', own)).toBe('[doc:1]은 그렇다. 根据[doc:1]处理。')
    expect(named('Files in S3', own)).toBe('Files in S3')
  })

  test('what the agent is told of it holds the risks and who said what, and no empty list', () => {
    const words = severalInWords({ sources, said: { recommendation: 'Pay out.', agree: ['Within 14 days [S1]'], differ: [{ about: 'A gift card', says: [{ key: 'A', what: 'yes' }, { key: 'B', what: 'no' }], why: 'The handbook is silent.' }], risks: ['Twice paid'], nobody: [], lines: {} } })
    expect(words).toContain('- Within 14 days [doc:1]')
    expect(words).toContain('- A gift card: A: yes B: no The handbook is silent.')
    expect(words).toContain('What can go wrong:\n- Twice paid')
    expect(words).not.toContain('None of them could say')
    expect(words).not.toContain('Pay out.')
  })
})

describe('the line in the chat', () => {
  const answer = (text: string | null, costUsd = 0.1) => ({ said: text === null ? null : { headline: text, points: [], text }, reason: text === null ? ('timeout' as const) : null, costUsd })
  const judged = { said: { places: { A: 1, B: 2 }, why: '', wrong: [], nobody: [] }, reason: null, costUsd: 0.02 }
  const row = (course: Partial<Course>, more: Partial<SeveralRow> = {}) =>
    ({
      id: crypto.randomUUID(), state: 'working', reason: null, models: ['A', 'B', 'C'].map((key) => ({ key, connection: 'main', connectionName: 'Main', model: `m-${key}` })), course: { ...NOTHING_SAID, ...course }, costUsd: 0, namedUsd: 0.5,
      createdAt: new Date(0), startedAt: null, endedAt: null, ...more,
    }) as SeveralRow

  test('each step, with one that failed', () => {
    expect(stepOf(row({}))).toBe('answering')
    expect(lineOf(row({}))).toMatchObject({ models: 3, answered: 0, failed: 0, judged: 0, costUsd: null, namedUsd: 0.5 })
    expect(stepOf(row({ answers: { A: answer('a'), B: answer(null) } }))).toBe('answering')
    const two = { answers: { A: answer('a'), B: answer(null), C: answer('c') } }
    expect(stepOf(row(two))).toBe('judging')
    expect(lineOf(row(two))).toMatchObject({ answered: 2, failed: 1, costUsd: 0.3 })
    // the one that failed is not waited for a second time
    expect(stepOf(row({ ...two, judgements: { A: judged, C: judged } }))).toBe('joining')
  })

  test('money that was paid before it began anew counts while it works; once it is over the job says it', () => {
    expect(lineOf(row({ answers: { A: answer('a') } }, { costUsd: 0.2 })).costUsd).toBe(0.3)
    expect(lineOf(row({ answers: { A: answer('a') } }, { state: 'stopped', costUsd: 0.2, endedAt: new Date(1) })).costUsd).toBe(0.2)
    expect(lineOf(row({}, { state: 'failed', reason: 'timeout', endedAt: new Date(1) })).costUsd).toBe(0)
  })
})
