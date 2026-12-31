/** `check-edits` (SHW-5): what the agent hears about the changes by hand, and that it is told when some are on the page only. */
import { describe, expect, test } from 'bun:test'
import type { PageEditCheck } from '@nexgile/protocol/page-edits'
import { executeBrowserToolCommand, getBrowserToolHelp } from '../browser-tool-runtime.ts'
import type { BrowserPaneFns } from '../browser-tools.ts'
import { BROWSER_READ_ONLY_COMMANDS } from '../../modes/browser-modes.ts'

const check = (what: PageEditCheck['edit']['what'], rest: Partial<PageEditCheck>): PageEditCheck =>
  ({ edit: { id: what, url: 'http://a.test/', target: { path: [{ selector: 'h1' }], tagName: 'h1', name: 'Your basket' }, what, from: '1', to: '2' }, isSame: false, ...rest })
const fns = (pageEdits?: BrowserPaneFns['pageEdits']) =>
  ({ evaluate: async () => 'Garden shop', ...(pageEdits && { pageEdits }) }) as unknown as BrowserPaneFns
const run = async (command: string | string[], pageEdits?: BrowserPaneFns['pageEdits']) => (await executeBrowserToolCommand({ command, fns: fns(pageEdits), sessionId: 's' })).output

describe('check-edits', () => {
  test('says which changes the code has now, and what the page has instead of the others', async () => {
    const output = await run('check-edits', { onPage: async () => 0, check: async () => [check('font-size', { isSame: true, now: '24px', wanted: '24px' }), check('color', { now: '#111111', wanted: '#00897b' }), check('words', {})] })
    expect(output).toBe('1 of 3 changes by hand are in the code. The page was loaded again for this.\n1. ok: h1 "Your basket": font-size\n2. not yet: h1 "Your basket": color: the page has "#111111", wanted is "#00897b"\n3. not yet: h1 "Your basket": words: the element was not found on the page')
    expect(await run('check-edits', { onPage: async () => 0, check: async () => [check('gap', { isSame: true })] })).toStartWith('All 1 changes by hand are in the code')
    expect(await run('check-edits', { onPage: async () => 0, check: async () => null })).toBe('No changes by hand were sent from this browser.')
    await expect(run('check-edits')).rejects.toThrow('check-edits is not available here')
    expect(getBrowserToolHelp()).toContain('  check-edits ')
    expect(BROWSER_READ_ONLY_COMMANDS.has('check-edits')).toBe(true)
  })

  test('a look at a page with changes by hand on it says so; other commands and a page without them do not', async () => {
    const edits = (count: number) => ({ onPage: async () => count, check: async () => null })
    expect(await run(['evaluate', 'document.title'], edits(2))).toContain('A person changed 2 things by hand on this page and has not sent them yet.')
    expect(await run(['evaluate', 'document.title'], edits(1))).toContain('A person changed one thing by hand on this page and has not sent it yet.')
    const plain = await run(['evaluate', 'document.title'], edits(0))
    expect(plain).not.toContain('by hand')
    expect(await run(['evaluate', 'document.title'])).toBe(plain)
    expect(await run('--help', edits(2))).not.toContain('A person changed')
  })
})
