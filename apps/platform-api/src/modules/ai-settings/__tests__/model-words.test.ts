import { describe, expect, test } from 'bun:test'
import { modelKindFor, runModelKindFor } from '@nexgile/platform-client'
import { canChoose, fitting, gone, nextAfter, standing, suggestWords, type Offer } from '../model-words.ts'

const offer = (models: string[], first: string | null = models[0] ?? null, connection = 'main'): Offer => ({
  models: models.map((model) => ({ connection, connectionName: 'Main', model, isDirect: true, hasNoPrice: false })),
  default: first === null ? null : { connection, model: first },
})
const names = (o: Offer) => {
  const words = suggestWords(o)
  return words && [words.strong.model, words.recommended.model, words.quick.model]
}

describe('which kind of model a piece of work takes', () => {
  test('Recommended decides by the work, the other two words do not', () => {
    expect((['build', 'check', 'read', 'sort', 'summary', 'other'] as const).map((work) => modelKindFor('recommended', work))).toEqual(['strong', 'strong', 'quick', 'quick', 'quick', 'middle'])
    expect(modelKindFor('quick', 'build')).toBe('quick')
    expect(modelKindFor('strong', 'summary')).toBe('strong')
  })
  test('the agents of a run: builder and checker strong, readers and tester in the middle, the summary quick', () => {
    const of = (word: 'recommended' | 'strong' | 'quick') => (['builder', 'checker', 'readers', 'tester', 'summary'] as const).map((role) => runModelKindFor(word, role))
    expect(of('recommended')).toEqual(['strong', 'strong', 'middle', 'middle', 'quick'])
    expect(new Set(of('strong'))).toEqual(new Set(['strong']))
    expect(new Set(of('quick'))).toEqual(new Set(['quick']))
  })
})

describe('a start worked out from the names of the models', () => {
  test('three sizes of one family', () => {
    expect(names(offer(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5']))).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5'])
  })
  test('the default in the middle does not become the strong one while a larger one is there', () => {
    expect(names(offer(['claude-sonnet-5-5', 'claude-haiku-4-5', 'claude-opus-4-1', 'claude-opus-5-5']))).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5'])
  })
  test('the default keeps the work that its size fits, also when a newer one is there', () => {
    expect(names(offer(['claude-opus-4-1', 'claude-opus-5-5', 'claude-haiku-4-5']))![0]).toBe('claude-opus-4-1')
  })
  test('the largest and dearest is taken only where there is no large one', () => {
    expect(names(offer(['claude-sonnet-5-5', 'claude-fable-5', 'claude-opus-5-5']))![0]).toBe('claude-opus-5-5')
    expect(names(offer(['claude-sonnet-5-5', 'claude-fable-5']))![0]).toBe('claude-fable-5')
  })
  test('names that say nothing about the size: the default does everything, unless a small one is known', () => {
    expect(names(offer(['our-house-model', 'another-one']))).toEqual(['our-house-model', 'our-house-model', 'our-house-model'])
    expect(names(offer(['gpt-5.5', 'gpt-5.5-mini']))).toEqual(['gpt-5.5', 'gpt-5.5', 'gpt-5.5-mini'])
  })
  test('one model stands behind all three words, and there is nothing to choose', () => {
    const one = offer(['claude-sonnet-5-5'])
    expect(names(one)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5'])
    expect(canChoose(one)).toBe(false)
    expect(canChoose(offer(['a', 'b']))).toBe(true)
  })
  test('no connection, no words', () => {
    expect(suggestWords({ models: [], default: null })).toBeNull()
    expect(standing('strong', { models: [], default: null }, null)).toBeNull()
    expect(canChoose({ models: [], default: null })).toBe(false)
  })
  test('without a default connection the best on offer is named', () => {
    expect(names({ ...offer(['claude-haiku-4-5', 'claude-opus-5-5']), default: null })).toEqual(['claude-opus-5-5', 'claude-opus-5-5', 'claude-haiku-4-5'])
  })
  test('a model for speech, pictures or vectors never stands behind a word', () => {
    const o = offer(['gpt-5.5', 'gpt-4o-mini-tts', 'text-embedding-3-small', 'gpt-realtime-mini'])
    expect(names(o)).toEqual(['gpt-5.5', 'gpt-5.5', 'gpt-5.5'])
    expect(canChoose(o)).toBe(false)
  })
  test('"gemini" is no "mini" and "promo" no "pro"', () => {
    expect(names(offer(['gemini-3-pro', 'gemini-3-flash']))).toEqual(['gemini-3-pro', 'gemini-3-pro', 'gemini-3-flash'])
  })
  test('the connection of the default goes before another one with the same size', () => {
    const two: Offer = { ...offer(['claude-sonnet-5-5']), models: [{ connection: 'aaa', connectionName: 'Aaa', model: 'claude-opus-9', isDirect: true, hasNoPrice: false }, { connection: 'main', connectionName: 'Main', model: 'claude-sonnet-5-5', isDirect: true, hasNoPrice: false }, { connection: 'main', connectionName: 'Main', model: 'claude-opus-5-5', isDirect: true, hasNoPrice: false }] }
    expect(suggestWords(two)!.strong).toEqual({ connection: 'main', model: 'claude-opus-5-5' })
  })
})

describe('what a word stands for now', () => {
  const chosen = { strong: { connection: 'main', model: 'claude-opus-5-5' }, recommended: { connection: 'main', model: 'claude-sonnet-5-5' }, quick: { connection: 'main', model: 'claude-haiku-4-5' } }

  test('the chosen model while it is offered', () => {
    const o = offer(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-4-1', 'claude-haiku-4-5'])
    expect(standing('strong', o, chosen)).toEqual({ kind: 'strong', connection: 'main', connectionName: 'Main', model: 'claude-opus-5-5', insteadOf: null })
    expect(gone(chosen, o)).toEqual([])
  })
  test('one that is no longer offered: the next that fits, and the name of the one it stands in for', () => {
    const o = offer(['claude-sonnet-5-5', 'claude-opus-4-1', 'claude-opus-4-5', 'claude-haiku-4-5'])
    expect(standing('strong', o, chosen)).toMatchObject({ model: 'claude-opus-4-5', insteadOf: 'claude-opus-5-5' })
    expect(standing('quick', o, chosen)).toMatchObject({ model: 'claude-haiku-4-5', insteadOf: null })
    expect(gone(chosen, o)).toEqual(['strong'])
  })
  test('the same name of another connection is another model', () => {
    const o = offer(['claude-opus-5-5', 'claude-sonnet-5-5'], 'claude-sonnet-5-5', 'other')
    expect(standing('strong', o, chosen)).toMatchObject({ connection: 'other', model: 'claude-opus-5-5', insteadOf: 'claude-opus-5-5' })
    expect(gone(chosen, o)).toEqual(['recommended', 'strong', 'quick'])
  })
  test('nothing on offer: nothing stands there', () => {
    expect(standing('strong', { models: [], default: null }, chosen)).toBeNull()
    expect(gone(chosen, { models: [], default: null })).toEqual(['recommended', 'strong', 'quick'])
  })
  test('the next to ask is another one, and none when there is no other', () => {
    const o = offer(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5'])
    expect(nextAfter(standing('strong', o, chosen)!, o)).toEqual({ connection: 'main', model: 'claude-sonnet-5-5' })
    expect(nextAfter(standing('quick', o, chosen)!, o)).toEqual({ connection: 'main', model: 'claude-sonnet-5-5' })
    const one = offer(['claude-opus-5-5'])
    expect(nextAfter(standing('strong', one, chosen)!, one)).toBeNull()
  })
  test('the same chat goes on with a model of the same kind of connection only; an agent that begins a chat of its own takes the best', () => {
    const o = offer(['claude-opus-5-5', 'claude-haiku-4-5'])
    const house = { connection: 'house', connectionName: 'House', model: 'claude-opus-4-1', isDirect: false, hasNoPrice: false }
    const both: Offer = { ...o, models: [...o.models, house] }
    const now = standing('strong', both, chosen)!
    expect(nextAfter(now, both)).toEqual({ connection: 'house', model: 'claude-opus-4-1' })
    expect(nextAfter(now, both, { goesOn: true })).toEqual({ connection: 'main', model: 'claude-haiku-4-5' })
    expect(nextAfter(now, { ...o, models: [o.models[0]!, house] }, { goesOn: true })).toBeNull()
  })
  test('of two that are as large, the one of the same family goes on, also when the other is newer', () => {
    const o = offer(['claude-opus-5-5', 'x-large-9', 'claude-opus-4-1'])
    expect(nextAfter(standing('strong', o, chosen)!, o)).toEqual({ connection: 'main', model: 'claude-opus-4-1' })
  })
  test('the order in which models fit does not depend on the order in which they are listed', () => {
    const list = ['x-large-2', 'x-large-3', 'x-medium-1', 'x-small-1', 'plain']
    const a = fitting('strong', offer(list).models, null).map((m) => m.model)
    expect(a).toEqual(['x-large-3', 'x-large-2', 'x-medium-1', 'plain', 'x-small-1'])
    expect(fitting('strong', offer([...list].reverse()).models, null).map((m) => m.model)).toEqual(a)
  })

  test('thousands of models on offer do not hold up everybody else: each name is read once', () => {
    const makers = ['gpt-6', 'claude-opus-5', 'gemini-4-flash', 'llama-4-70b-instruct', 'qwen-3-8b', 'some-house-model', 'mistral-large']
    const list = Array.from({ length: 5_000 }, (_, i) => `${makers[i % makers.length]}.${i}`)
    const began = performance.now()
    for (const kind of ['strong', 'middle', 'quick'] as const) expect(fitting(kind, offer(list).models, null)).toHaveLength(list.length)
    // 0.1 seconds; it was 1.6, when each comparison looked for all the words in both names
    expect(performance.now() - began).toBeLessThan(700)
  })
})
