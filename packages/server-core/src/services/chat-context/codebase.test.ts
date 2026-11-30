/**
 * `#codebase` resolver (issue #55, KR-51): the local codebase index of the session's project
 * folder, reached through the chat-context switch like `#folder` and `#docs`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureCodebaseIndexes, disposeAllCodebaseIndexes } from '@nexgile/shared/codebase-index'
import {
  chatContextStatus,
  codebaseFolder,
  codebaseQueryFromMessage,
  resolveChatContext,
  suggestChatContextArguments,
} from './index'

let base: string
let project: string

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'codebase-context-'))
  project = join(base, 'shop')
  mkdirSync(join(project, 'src', 'cart'), { recursive: true })
  mkdirSync(join(project, 'dist'), { recursive: true })
  writeFileSync(join(project, '.gitignore'), 'dist/\n')
  writeFileSync(join(project, 'src', 'cart', 'discount.ts'), [
    'export interface Cart { total: number }',
    '',
    '/** Applies a discount code to the cart total. */',
    'export function applyDiscountCode(cart: Cart, code: string): number {',
    "  const rate = code === 'WELCOME10' ? 0.1 : 0",
    '  return cart.total * (1 - rate)',
    '}',
  ].join('\n'))
  writeFileSync(join(project, 'src', 'cart', 'shipping.ts'), [
    'export function computeShippingRate(weightKg: number): number {',
    '  return 4.99 + weightKg * 1.25',
    '}',
  ].join('\n'))
  writeFileSync(join(project, 'dist', 'bundle.js'), 'function applyDiscountCode() { /* IGNORED_BUILD_OUTPUT */ }\n')
  configureCodebaseIndexes({ cacheDir: null, watch: false })
})

afterAll(() => {
  disposeAllCodebaseIndexes()
  rmSync(base, { recursive: true, force: true })
})

describe('#codebase', () => {
  it('adds the code matching the message, and nothing from ignored files', async () => {
    const result = await resolveChatContext(
      { provider: 'codebase', message: 'How is a discount code applied to the cart? #codebase' },
      { workingDirectory: project, sessionId: 's1' },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.item.body).toContain('### src/cart/discount.ts:1-7 (Cart, applyDiscountCode)')
    expect(result.item.body).toContain("const rate = code === 'WELCOME10' ? 0.1 : 0")
    expect(result.item.body).not.toContain('IGNORED_BUILD_OUTPUT')
    expect(result.item.label).toMatch(/^codebase \(\d+ snippets?, \d+ files?\)$/)
    expect(result.item.attrs?.path).toBe(project)
  })

  it('searches for the argument only when one is given', async () => {
    const result = await resolveChatContext(
      { provider: 'codebase', argument: 'computeShippingRate', message: 'explain #codebase computeShippingRate and discounts' },
      { workingDirectory: project },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.item.body.indexOf('src/cart/shipping.ts')).toBeGreaterThan(-1)
    expect(result.item.label.startsWith('codebase: computeShippingRate')).toBe(true)
    expect(result.item.attrs?.query).toBe('computeShippingRate')
  })

  it('reports why it adds nothing', async () => {
    const noFolder = await resolveChatContext({ provider: 'codebase', message: 'discount #codebase' }, {})
    expect(noFolder).toEqual({ ok: false, error: expect.stringContaining('no project folder') })
    const noQuery = await resolveChatContext({ provider: 'codebase', message: '#codebase' }, { workingDirectory: project })
    expect(noQuery).toEqual({ ok: false, error: expect.stringContaining('Write what to look for') })
    const noMatch = await resolveChatContext({ provider: 'codebase', argument: 'zzzQuxNothing' }, { workingDirectory: project })
    expect(noMatch).toEqual({ ok: false, error: expect.stringContaining('No code in shop matches') })
  })

  it('never indexes the session data folder of a session without a project folder', () => {
    expect(codebaseFolder(join(base, 'workspace', 'sessions', 's1'), 's1')).toBeUndefined()
    expect(codebaseFolder(project, 's1')).toBe(project)
    expect(codebaseFolder(undefined, 's1')).toBeUndefined()
  })

  it('searches with the message without its #tokens', () => {
    expect(codebaseQueryFromMessage('Review #codebase and #git diff: how are (#url) totals computed?')).toBe('Review and diff: how are () totals computed?')
  })

  it('reports index status for the # menu and suggests symbols', async () => {
    expect(await chatContextStatus({ provider: 'codebase' }, {})).toEqual({ state: 'unavailable', reason: 'no-working-directory' })
    // A search builds the index: in a random order (`bun test --randomize`) no other test may have run yet (DSK-13)
    await resolveChatContext({ provider: 'codebase', argument: 'computeShippingRate' }, { workingDirectory: project })
    const status = await chatContextStatus({ provider: 'codebase' }, { workingDirectory: project })
    expect(status?.state).toBe('ready')
    expect(status?.itemCount).toBe(2)
    expect(await chatContextStatus({ provider: 'folder' }, { workingDirectory: project })).toBeNull()

    const suggestions = await suggestChatContextArguments({ provider: 'codebase', query: 'computeShip' }, { workingDirectory: project })
    expect(suggestions[0]).toEqual({ value: 'computeShippingRate', label: 'computeShippingRate', detail: 'function · src/cart/shipping.ts:1' })
    expect(await suggestChatContextArguments({ provider: 'url', query: 'x' }, { workingDirectory: project })).toEqual([])
  })
})
