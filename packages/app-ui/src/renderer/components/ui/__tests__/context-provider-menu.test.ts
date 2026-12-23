import { describe, expect, it } from 'bun:test'
import { findContextTokenUses, listContextProviders, type ChatContextProvider } from '@/lib/chat-context'
import { CODEBASE_ARGUMENT_PATTERN, codebaseMenuStatus } from '@/lib/context-providers'
import { contextMenuItems, parseContextArgumentTrigger } from '../context-provider-menu'

// KR-51: `#codebase` in the composer's # menu, with live index status and symbol suggestions.

const t = (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key)

describe('#codebase registration', () => {
  it('is registered with the other context providers', () => {
    const codebase = listContextProviders().find(provider => provider.id === 'codebase')
    expect(codebase?.descriptionKey).toBe('chatContext.codebase')
    expect(codebase?.argument?.required).toBe(false)
    expect(typeof codebase?.status).toBe('function')
    expect(typeof codebase?.suggestArguments).toBe('function')
  })

  it('takes identifiers, paths and quoted text as its argument, and leaves plain words to the message', () => {
    const uses = (message: string) => findContextTokenUses(message, ['codebase'], () => ({ required: false, pattern: CODEBASE_ARGUMENT_PATTERN }))
    expect(uses('#codebase parseConfig please')).toEqual([{ id: 'codebase', argument: 'parseConfig' }])
    expect(uses('#codebase max_retries')).toEqual([{ id: 'codebase', argument: 'max_retries' }])
    expect(uses('#codebase src/cart/discount.ts.')).toEqual([{ id: 'codebase', argument: 'src/cart/discount.ts' }])
    expect(uses('#codebase 2100-CALC-INTEREST. What does it round?')).toEqual([{ id: 'codebase', argument: '2100-CALC-INTEREST' }])
    for (const words of ['follow-up of a refund', 'Follow-up of a refund', '2024-12-31 was the last day', 'E- or paper mail']) expect(uses(`#codebase ${words}`)).toEqual([{ id: 'codebase' }])
    expect(uses('#codebase "discount code"')).toEqual([{ id: 'codebase', argument: 'discount code' }])
    expect(uses('#codebase how are discounts applied?')).toEqual([{ id: 'codebase' }])
    expect(uses('#codebase How are discounts applied?')).toEqual([{ id: 'codebase' }])
  })

  it('turns the index status into the menu row text', () => {
    expect(codebaseMenuStatus({ state: 'ready', itemCount: 3 })).toEqual({ descriptionKey: 'chatContext.codebaseReady', values: { count: 3 } })
    expect(codebaseMenuStatus({ state: 'preparing', itemCount: 0 })).toEqual({ descriptionKey: 'chatContext.codebaseIndexing', pending: true })
    expect(codebaseMenuStatus({ state: 'preparing', itemCount: 40 })?.pending).toBe(true)
    expect(codebaseMenuStatus({ state: 'unavailable', reason: 'no-working-directory' })).toEqual({ descriptionKey: 'chatContext.codebaseNeedsFolder', unavailable: true })
    expect(codebaseMenuStatus(null)).toBeNull()
  })
})

describe('contextMenuItems', () => {
  const providers: ChatContextProvider[] = [
    { id: 'git', descriptionKey: 'chatContext.gitDiff', insertText: 'git diff', resolve: () => null },
    { id: 'codebase', descriptionKey: 'chatContext.codebase', resolve: () => null },
  ]

  it('shows a live status where there is one, the description otherwise', () => {
    const items = contextMenuItems(providers, { codebase: { descriptionKey: 'chatContext.codebaseReady', values: { count: 3 } } }, t)
    expect(items).toEqual([
      { id: 'git', label: 'git diff', description: 'chatContext.gitDiff' },
      { id: 'codebase', description: 'chatContext.codebaseReady:{"count":3}' },
    ])
  })

  it('flags a provider that cannot be used right now', () => {
    const items = contextMenuItems(providers, { codebase: { descriptionKey: 'chatContext.codebaseNeedsFolder', unavailable: true } }, t)
    expect(items[1]).toEqual({ id: 'codebase', description: 'chatContext.codebaseNeedsFolder', unavailable: true })
  })
})

describe('parseContextArgumentTrigger', () => {
  const suggests = (id: string) => id === 'codebase'

  it('opens while typing after the token of a provider that suggests arguments', () => {
    expect(parseContextArgumentTrigger('#codebase pa', suggests)).toEqual({ providerId: 'codebase', query: 'pa', start: 10 })
    expect(parseContextArgumentTrigger('explain #codebase parseMen', suggests)).toEqual({ providerId: 'codebase', query: 'parseMen', start: 18 })
  })

  it('stays closed otherwise', () => {
    expect(parseContextArgumentTrigger('#codebase ', suggests)).toBeNull()
    expect(parseContextArgumentTrigger('#codebase p', suggests)).toBeNull()
    expect(parseContextArgumentTrigger('#codebase parse ', suggests)).toBeNull()
    expect(parseContextArgumentTrigger('#folder src', suggests)).toBeNull()
    expect(parseContextArgumentTrigger('issue#codebase parse', suggests)).toBeNull()
  })
})
