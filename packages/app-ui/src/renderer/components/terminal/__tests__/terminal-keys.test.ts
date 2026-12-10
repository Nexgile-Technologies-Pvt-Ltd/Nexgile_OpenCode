/**
 * WEB-08: the terminal reads the clipboard only from its paste key (Ctrl+Shift+V, or Ctrl+V on Windows) while it has
 * the keyboard: a spy on the read sees no call on mount, on focus, from a timer or from any other key. A refused read
 * pastes nothing and is told; a viewer's terminal reads nothing. Copy, Ctrl+C as SIGINT and the toggle are as before.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { createTerminalKeyHandler, type TerminalKeyEvent } from '../terminal-keys'

function key(k: string, over: Partial<TerminalKeyEvent> = {}): TerminalKeyEvent & { prevented: boolean } {
  const event = {
    type: 'keydown',
    key: k,
    code: k.length === 1 ? `Key${k.toUpperCase()}` : k,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    prevented: false,
    preventDefault() { event.prevented = true },
    ...over,
  }
  return event
}

function setup(over: { isMac?: boolean; isWindows?: boolean; mayType?: boolean; selection?: string; clipboard?: () => Promise<string> } = {}) {
  const reads: number[] = []
  const pasted: string[] = []
  const copied: string[] = []
  let denied = 0
  let cleared = 0
  const handle = createTerminalKeyHandler({
    isMac: over.isMac ?? false,
    isWindows: over.isWindows ?? false,
    mayType: () => over.mayType ?? true,
    hasSelection: () => !!over.selection,
    selection: () => over.selection ?? '',
    clearSelection: () => { cleared++ },
    writeClipboard: async (text) => { copied.push(text) },
    readClipboard: () => { reads.push(Date.now()); return (over.clipboard ?? (async () => 'echo pasted'))() },
    paste: (text) => { pasted.push(text) },
    onPasteDenied: () => { denied++ },
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))
  return { handle, reads, pasted, copied, settle, denied: () => denied, cleared: () => cleared }
}

describe('the terminal\'s clipboard', () => {
  test('read only from Ctrl+Shift+V: not on creation, a timer, or any other key', async () => {
    const t = setup()
    await new Promise(resolve => setTimeout(resolve, 20))
    for (const k of ['a', 'v', 'Enter', 'Tab', 'c']) expect(t.handle(key(k))).toBe(true)
    expect(t.handle(key('v', { ctrlKey: true }))).toBe(true)
    expect(t.handle(key('v', { metaKey: true }))).toBe(true)
    expect(t.handle(key('v', { ctrlKey: true, shiftKey: true, type: 'keyup' }))).toBe(true)
    await t.settle()
    expect(t.reads).toHaveLength(0)
    const paste = key('V', { ctrlKey: true, shiftKey: true })
    expect(t.handle(paste)).toBe(false)
    expect(paste.prevented).toBe(true)
    await t.settle()
    expect(t.reads).toHaveLength(1)
    expect(t.pasted).toEqual(['echo pasted'])
  })

  test('on Windows Ctrl+V pastes too', async () => {
    const t = setup({ isWindows: true })
    expect(t.handle(key('v', { ctrlKey: true }))).toBe(false)
    await t.settle()
    expect(t.pasted).toEqual(['echo pasted'])
  })

  test('on a Mac the browser\'s own paste event pastes: the clipboard is never read here', async () => {
    const t = setup({ isMac: true })
    expect(t.handle(key('v', { metaKey: true }))).toBe(true)
    expect(t.handle(key('v', { ctrlKey: true, shiftKey: true }))).toBe(true)
    await t.settle()
    expect(t.reads).toHaveLength(0)
  })

  test('a refused read pastes nothing and is told', async () => {
    const t = setup({ clipboard: async () => { throw new DOMException('Read permission denied.', 'NotAllowedError') } })
    t.handle(key('v', { ctrlKey: true, shiftKey: true }))
    await t.settle()
    expect(t.pasted).toEqual([])
    expect(t.denied()).toBe(1)
  })

  test('an empty clipboard pastes nothing', async () => {
    const t = setup({ clipboard: async () => '' })
    t.handle(key('v', { ctrlKey: true, shiftKey: true }))
    await t.settle()
    expect(t.pasted).toEqual([])
    expect(t.denied()).toBe(0)
  })

  test('a viewer\'s terminal reads nothing and pastes nothing; the key still stays from the shell', async () => {
    const t = setup({ mayType: false })
    expect(t.handle(key('v', { ctrlKey: true, shiftKey: true }))).toBe(false)
    await t.settle()
    expect(t.reads).toHaveLength(0)
    expect(t.pasted).toEqual([])
  })

  test('copy: Ctrl+Shift+C copies the selection; Ctrl+C copies only with one, else it is SIGINT; Ctrl+` stays with the app', async () => {
    const withSelection = setup({ selection: 'picked' })
    expect(withSelection.handle(key('C', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(withSelection.handle(key('c', { ctrlKey: true }))).toBe(false)
    await withSelection.settle()
    expect(withSelection.copied).toEqual(['picked', 'picked'])
    expect(withSelection.cleared()).toBe(1)
    const none = setup()
    expect(none.handle(key('c', { ctrlKey: true }))).toBe(true)
    expect(none.handle(key('`', { ctrlKey: true, code: 'Backquote' }))).toBe(false)
  })

  test('the panel reads the clipboard nowhere but through this handler', () => {
    const panel = readFileSync(join(import.meta.dir, '..', 'TerminalPanel.tsx'), 'utf8')
    expect(panel.match(/navigator\.clipboard\.readText/g)).toHaveLength(1)
    expect(panel).toContain('readClipboard: () => navigator.clipboard.readText()')
  })
})
