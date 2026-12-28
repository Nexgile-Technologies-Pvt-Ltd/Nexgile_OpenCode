/**
 * LNG-1.3, meaning.ts: which questions are asked by meaning, the codes a question names, one list from two by reciprocal
 * rank, and the question's vector, in time or not at all.
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { EmbedUnavailable } from '@nexgile/text-vectors/embedder'
import { asksForMeaning, codesOf, createQuestionReader, holdsCode, mergeHits, type MergeInput } from '../meaning.ts'

describe('asksForMeaning', () => {
  test('words, a question and other scripts', () => {
    for (const q of ['refund', 'How much is paid back?', 'Wie lange gilt das?', '返金', '返品の期限', 'возврат денег', 'คืนเงิน', 'refund or return', 'What does ERR-4711 mean?', "the customer's limit", 'refund 30 days', '「返金」の期限']) expect([q, asksForMeaning(q, 'all')]).toEqual([q, true])
  })

  test('a phrase in quotes, an excluded word, and what has no meaning by itself: words only', () => {
    for (const q of ['"refund limit"', 'limit "gift card"', 'refund -partial', 'refund -"gift card"', 'ERR-4711', 'err-4711', '4711', '12.5 %', '🚀🚀', '???', '-', '"', 'x', '＂返金＂', 'SKU12 SKU13']) expect([q, asksForMeaning(q, 'all')]).toEqual([q, false])
  })

  test("an agent's text is no search a person typed: its quotes and dashes say nothing", () => {
    expect(asksForMeaning('Refunds "gift cards" - how -we- pay back', 'any')).toBe(true)
    expect(asksForMeaning('4711', 'any')).toBe(false)
  })
})

describe('codes', () => {
  test('letters and digits put together as nobody writes a word', () => {
    expect(codesOf('What does ERR-4711 mean, and err-4711?')).toEqual(['err-4711'])
    expect(codesOf('SKU12, v2.4.1, RE-2024-17, 2026-12-22 and ＥＲＲ－５００３')).toEqual(['sku12', 'v2.4.1', 're-2024-17', '2026-12-22', 'err-5003'])
    expect(codesOf('within 30 days, a 90-day limit, Q3, 24/7, the 3rd time, 4711, e-mail')).toEqual([])
    expect(codesOf('')).toEqual([])
  })

  test('held whole, not as a part of a longer one', () => {
    expect(holdsCode('The error ERR-4711: no stock.', ['err-4711'])).toBe(true)
    expect(holdsCode('(err-4711)', ['err-4711'])).toBe(true)
    expect(holdsCode('ERR-47110 and XERR-4711', ['err-4711'])).toBe(false)
    expect(holdsCode('ERR-47110, then ERR-4711', ['err-4711'])).toBe(true)
    expect(holdsCode('ERR-5003', ['err-4711', 'err-5003'])).toBe(true)
    expect(holdsCode('anything', [])).toBe(false)
  })
})

describe('mergeHits', () => {
  const merge = (input: Partial<MergeInput<string>>) =>
    // `file:passage`
    mergeHits<string>({ words: [], meaning: [], key: (h) => h, file: (h) => h.split(':')[0]!, prefer: [], code: () => false, perFile: 2, limit: 8, ...input }).map(({ hit, match }) => `${hit} ${match}`)

  test('a passage in both lists comes before one that is first in either', () => {
    expect(merge({ words: ['a:1', 'b:1'], meaning: ['c:1', 'b:1'] })).toEqual(['b:1 both', 'a:1 words', 'c:1 meaning'])
  })

  test('its score is the sum of 1 / (60 + rank)', () => {
    const [b, a] = mergeHits({ words: ['a', 'b'], meaning: ['c', 'b'], key: String, file: String, prefer: [], code: () => false, perFile: 2, limit: 8 })
    expect(b!.score).toBeCloseTo(2 / 62, 10)
    expect(a!.score).toBeCloseTo(1 / 61, 10)
  })

  test('one list alone keeps its order, and the same passage twice in it counts once', () => {
    expect(merge({ meaning: ['a:1', 'b:1', 'c:1'] })).toEqual(['a:1 meaning', 'b:1 meaning', 'c:1 meaning'])
    expect(merge({ words: ['a:1', 'b:1', 'a:1'] })).toEqual(['a:1 words', 'b:1 words'])
    expect(merge({})).toEqual([])
  })

  test('at most two of a file, and the limit counts what is left', () => {
    expect(merge({ meaning: ['a:1', 'a:2', 'a:3', 'b:1', 'c:1'], limit: 3 })).toEqual(['a:1 meaning', 'a:2 meaning', 'b:1 meaning'])
  })

  test('a passage with the code comes first, wherever it was; one of a linked file before it', () => {
    const code = (h: string) => h === 'd:1' || h === 'e:1'
    expect(merge({ words: ['a:1', 'd:1'], meaning: ['a:1', 'b:1', 'e:1'], code })).toEqual(['d:1 words', 'e:1 meaning', 'a:1 both', 'b:1 meaning'])
    expect(merge({ words: ['a:1', 'd:1'], meaning: ['a:1', 'b:1'], code, prefer: ['b', 'zzz'] })).toEqual(['b:1 meaning', 'd:1 words', 'a:1 both'])
  })
})

describe('the vector of a question', () => {
  const vector = new Float32Array([1, 0])
  /** A model that takes this long, or fails. */
  const model = (ms: number, answer: Float32Array | null | Error = vector) => {
    const asked: string[] = []
    return {
      asked,
      model: 'm',
      embed: async (_kind: string, texts: readonly string[]) => {
        asked.push(...texts)
        await Bun.sleep(ms)
        if (answer instanceof Error) throw answer
        return [answer]
      },
    }
  }

  test('in time; the same question again is not asked again', async () => {
    const m = model(1)
    const reader = createQuestionReader(m)
    expect(await reader.read('refund')).toEqual({ vector })
    expect(await reader.read('refund')).toEqual({ vector })
    expect(m.asked).toEqual(['refund'])
  })

  test('too late: none, at the moment it is late; it is there for the next time', async () => {
    const m = model(120)
    const reader = createQuestionReader(m, { withinMs: 20 })
    const started = performance.now()
    expect(await reader.read('refund')).toEqual({ without: 'slow' })
    expect(performance.now() - started).toBeLessThan(100)
    await Bun.sleep(150)
    expect(await reader.read('refund')).toEqual({ vector })
    expect(m.asked).toEqual(['refund'])
  })

  test('a model that fails, or gives none: none, and the next question asks again', async () => {
    for (const answer of [new EmbedUnavailable('no model'), new Error('anything'), null]) {
      const m = model(0, answer)
      const reader = createQuestionReader(m)
      expect(await reader.read('refund')).toEqual({ without: 'unavailable' })
      expect(await reader.read('refund')).toEqual({ without: 'unavailable' })
      expect(m.asked).toHaveLength(2)
    }
  })

  test('the last 200 questions are kept, the one asked longest ago goes first', async () => {
    const m = model(0)
    const reader = createQuestionReader(m)
    for (let i = 0; i < 200; i++) await reader.read(`q${i}`)
    await reader.read('q0')
    await reader.read('new')
    m.asked.length = 0
    await reader.read('q0')
    await reader.read('new')
    expect(m.asked).toEqual([])
    await reader.read('q1')
    expect(m.asked).toEqual(['q1'])
  })

  test('the database is looked at once a minute', async () => {
    let now = 0
    let looks = 0
    let created: string | null = null
    const tx = { sql: async () => (looks++, [{ created, offered: '1.0.0' }]) } as unknown as OrgTx
    const reader = createQuestionReader(model(0), { now: () => now })
    expect([await reader.ready(tx), await reader.ready(tx), looks]).toEqual([false, false, 1])
    created = '1.0.0'
    now = 61_000
    expect([await reader.ready(tx), await reader.ready(tx), looks]).toEqual([true, true, 2])
  })
})
