import { describe, expect, it } from 'bun:test'
import {
  addPendingContext,
  buildMessageWithContext,
  expandChatContext,
  findContextTokens,
  findContextTokenUses,
  readTokenArgument,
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

  // Issue #56: providers that take an argument (#url <link>, #folder <path>, #git diff).
  describe('token arguments', () => {
    const specs: Record<string, { required: boolean; pattern?: RegExp }> = {
      url: { required: true },
      folder: { required: true },
      git: { required: false, pattern: /^(diff|staged)$/i },
    }
    const uses = (message: string) => findContextTokenUses(message, ['url', 'folder', 'git', 'repository'], id => specs[id])

    it('reads the word or quoted text after a token', () => {
      expect(readTokenArgument(' https://a.dev/x, then')).toBe('https://a.dev/x')
      expect(readTokenArgument(' "My Folder/sub" please')).toBe('My Folder/sub')
      expect(readTokenArgument(" 'a b'")).toBe('a b')
      expect(readTokenArgument('\nnext line')).toBeUndefined()
      expect(readTokenArgument('')).toBeUndefined()
    })

    it('pairs each token with its argument and keeps repeated tokens with different arguments', () => {
      expect(uses('compare #url https://a.dev and #url b.dev/docs. Also #repository')).toEqual([
        { id: 'url', argument: 'https://a.dev' },
        { id: 'url', argument: 'b.dev/docs' },
        { id: 'repository' },
      ])
      expect(uses('#folder "src/my dir" and #folder "src/my dir"')).toEqual([{ id: 'folder', argument: 'src/my dir' }])
    })

    it('takes a following word only when it matches the pattern', () => {
      expect(uses('review #git diff please')).toEqual([{ id: 'git', argument: 'diff' }])
      expect(uses('review #git staged')).toEqual([{ id: 'git', argument: 'staged' }])
      expect(uses('what does #git say')).toEqual([{ id: 'git' }])
    })

    it('passes the argument to the provider, reports missing arguments as empty and failures with their reason', async () => {
      const seen: (string | undefined)[] = []
      const offUrl = registerContextProvider({
        id: 'testurl', descriptionKey: 'x', argument: { required: true },
        resolve: ({ argument }) => {
          seen.push(argument)
          if (argument === 'bad.dev') throw new Error('answered 404')
          return item({ id: `u-${argument}`, provider: 'testurl', label: argument! })
        },
      })
      const result = await expandChatContext('s2', 'read #testurl a.dev and #testurl bad.dev, plus #testurl')
      expect(seen).toEqual(['a.dev', 'bad.dev'])
      expect(result.badges.map(b => b.label)).toEqual(['a.dev'])
      expect(result.failed).toEqual([{ token: '#testurl bad.dev', error: 'answered 404' }])
      expect(result.empty).toEqual(['testurl'])
      offUrl()
    })
  })
})
