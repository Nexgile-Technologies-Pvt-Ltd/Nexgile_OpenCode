import { describe, expect, test } from 'bun:test'
import type { ModelMessage } from '../../contracts/index.ts'
import { beginningOf, MOST_THINKING_TOKENS, mostInputTokens, mostOutputTokens } from '../highest-use.ts'
import { request } from './setup.ts'

const place = { connection: 'chat', model: 'made-up-main' }

describe('the most tokens of a call', () => {
  test('never fewer than the text has bytes, in any language', () => {
    for (const text of ['Hello', 'Überweisung über 500 €', '請求書を確認してください', '🧾'.repeat(100), 'नमस्ते', '\u0000\n\t']) {
      expect(mostInputTokens(request({ messages: [{ role: 'user', text }] }), place, null)).toBeGreaterThanOrEqual(Buffer.byteLength(text))
    }
  })

  test('instructions, tools and results of tools count', () => {
    const plain = mostInputTokens(request(), place, null)
    const long = 'x'.repeat(5_000)
    expect(mostInputTokens(request({ instructions: long }), place, null)).toBeGreaterThan(plain + 4_900)
    expect(mostInputTokens(request({ tools: [{ name: 't', description: long, input: { type: 'object' } }] }), place, null)).toBeGreaterThan(plain + 4_900)
    const messages: ModelMessage[] = [
      ...request().messages,
      { role: 'assistant', text: '', toolCalls: [{ callId: 'c1', name: 't', input: { text: long } }], vendor: null },
      { role: 'tool', callId: 'c1', name: 't', text: long, isError: false },
    ]
    expect(mostInputTokens(request({ messages }), place, null)).toBeGreaterThan(plain + 9_900)
  })

  test('no more than the model can read', () => {
    expect(mostInputTokens(request({ instructions: 'x'.repeat(50_000) }), place, 8_000)).toBe(8_000)
    expect(mostInputTokens(request(), place, 1_000_000)).toBeLessThan(2_000)
  })

  test('the beginning of a conversation has a name that every change changes', () => {
    const messages: ModelMessage[] = [{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }]
    const name = beginningOf(request({ messages }), 1)
    expect(beginningOf(request({ messages: [messages[0]!, { role: 'user', text: 'c' }] }), 1)).toBe(name)
    expect(beginningOf(request({ messages }), 2)).not.toBe(name)
    expect(beginningOf(request({ messages, instructions: 'x' }), 1)).not.toBe(name)
    expect(beginningOf(request({ messages, tools: [{ name: 't', description: '', input: {} }] }), 1)).not.toBe(name)
  })

  test('thinking comes on top of the answer, and a small maximum is raised to what the vendors take', () => {
    expect(mostOutputTokens(request({ maxOutputTokens: 500 }), false)).toBe(500)
    expect(mostOutputTokens(request({ maxOutputTokens: 500 }), true)).toBe(500 + MOST_THINKING_TOKENS)
    expect(mostOutputTokens(request({ maxOutputTokens: 1 }), false)).toBe(16)
  })
})
