import { describe, expect, it } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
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
  withoutIgnoredFiles,
  type ChatContextItem,
} from '../chat-context'

setupI18n()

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
    expect(result.badges.map(b => b.label)).toEqual(['a.ts:2-3', 'A', '#testb not added'])
    // The person reads why on the badge, also after the notice is gone
    expect(result.badges.map(b => b.detail)).toEqual([undefined, undefined, 'Nothing to attach for #testb'])
    // The model is told, or it answers about something else it finds
    expect(result.message).toContain('#testb is not part of this message: there was nothing to add.')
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
      expect(result.badges.map(b => b.label)).toEqual(['a.dev', '#testurl not added', '#testurl bad.dev not added'])
      expect(result.badges.at(-1)!.detail).toBe(result.failed[0]!.error)
      expect(result.message).toContain('#testurl bad.dev is not part of this message: answered 404.')
      expect(result.failed).toEqual([{ token: '#testurl bad.dev', error: 'answered 404' }])
      expect(result.empty).toEqual(['testurl'])
      offUrl()
    })
  })

  describe('editor content and the agent ignore files (QA 2026-11-10 F2)', () => {
    const secret = item({ id: 's', provider: 'current', label: 'key.txt', body: 'QA-SECRET-VALUE-12345', attrs: { file: '/w/secret/key.txt' } })
    const code = item({ id: 'c', provider: 'code', label: 'app.ts:1', attrs: { file: '/w/src/app.ts', lines: '1' } })
    const terminal = item({ id: 't', provider: 'terminal', label: 'Terminal', attrs: {} })

    it('drops #current / #code items whose file is excluded, naming the rule', async () => {
      const asked: string[][] = []
      const result = await withoutIgnoredFiles('s1', [secret, code, terminal], async ({ paths }) => {
        asked.push(paths)
        return paths.map(p => (p.includes('/secret/') ? { source: '.nexgileignore', pattern: 'secret/**' } : null))
      })
      expect(asked).toEqual([['/w/secret/key.txt', '/w/src/app.ts']])
      expect(result.items.map(i => i.id)).toEqual(['c', 't'])
      expect(result.failed).toEqual([{ token: '#current', error: 'key.txt is excluded by .nexgileignore (pattern secret/**), so it was not added. Files the agent ignore files exclude are never sent to the model.', forModel: 'the agent ignore files exclude that file' }])
    })

    it('drops file items when the check fails (a file that was not checked is not sent)', async () => {
      const result = await withoutIgnoredFiles('s1', [secret, terminal], async () => { throw new Error('Connection lost') })
      expect(result.items.map(i => i.id)).toEqual(['t'])
      expect(result.failed[0]!.error).toContain('could not be checked (Connection lost)')
    })

    it('expandChatContext leaves an excluded pending selection out of the message', async () => {
      addPendingContext('s-ignore', secret)
      const result = await expandChatContext('s-ignore', 'What is this?', async ({ paths }) => paths.map(() => ({ source: '.nexgileignore', pattern: 'secret/**' })))
      expect(result.message).toStartWith('What is this?\n\n<context provider="current" missing="true">')
      expect(result.message).toContain('#current is not part of this message: the agent ignore files exclude that file.')
      // Neither what is in the file, nor its name, nor the rule that hides it
      for (const hidden of ['QA-SECRET', 'key.txt', 'secret']) expect(result.message).not.toContain(hidden)
      expect(result.failed).toHaveLength(1)
    })
  })
})
