import { describe, expect, it } from 'bun:test'
import {
  addPendingContext,
  buildMessageWithContext,
  expandChatContext,
  findContextTokens,
  getPendingContexts,
  registerContextProvider,
  removePendingContext,
  type ChatContextItem,
} from '../chat-context'

const item = (over: Partial<ChatContextItem> = {}): ChatContextItem => ({
  id: 'i1', provider: 'code', label: 'a.ts:2-3', body: 'const x = 1', attrs: { file: '/w/a.ts', lines: '2-3', language: 'typescript' }, ...over,
})

describe('chat context', () => {
  it('finds known #tokens only, once each', () => {
    expect(findContextTokens('explain #code and #current, then #code again #nope', ['code', 'current'])).toEqual(['code', 'current'])
    expect(findContextTokens('issue#code or #codex', ['code'])).toEqual([])
    expect(findContextTokens('(#code)', ['code'])).toEqual(['code'])
  })

  it('appends context blocks covered by collapsed badges', () => {
    const { message, badges } = buildMessageWithContext('Why?', [item()])
    expect(message.startsWith('Why?\n\n<context provider="code" file="/w/a.ts" lines="2-3" language="typescript">')).toBe(true)
    expect(message).toContain('```typescript\nconst x = 1\n```')
    expect(badges).toHaveLength(1)
    expect(message.slice(badges[0]!.start, badges[0]!.end)).toBe(badges[0]!.rawText)
    expect(badges[0]!.collapsedLabel).toBe('a.ts:2-3')
  })

  it('uses a longer fence when the body contains one', () => {
    const { message } = buildMessageWithContext('', [item({ body: 'a\n```\nb' })])
    expect(message).toContain('````typescript\na\n```\nb\n````')
  })

  it('expands pending items and providers, and reports empty providers', async () => {
    const offA = registerContextProvider({ id: 'testa', descriptionKey: 'x', resolve: () => item({ id: 'p', provider: 'testa', label: 'A' }) })
    const offB = registerContextProvider({ id: 'testb', descriptionKey: 'x', resolve: () => null })
    addPendingContext('s1', item({ id: 'pending1' }))
    addPendingContext('s1', item({ id: 'pending2', label: 'b.ts:1' }))
    removePendingContext('s1', 'pending2')
    const result = await expandChatContext('s1', 'use #testa and #testb')
    expect(result.badges.map(b => b.label)).toEqual(['a.ts:2-3', 'A'])
    expect(result.empty).toEqual(['testb'])
    expect(getPendingContexts('s1')).toEqual([])
    offA()
    offB()
  })
})
