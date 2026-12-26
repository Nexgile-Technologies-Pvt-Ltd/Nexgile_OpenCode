import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { saveOnLeave } from '../use-save-on-leave'

function events() {
  const listeners = new Map<string, Set<() => void>>()
  return {
    addEventListener: (type: string, listener: () => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)) },
    removeEventListener: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener) },
    fire: (type: string) => { for (const listener of [...(listeners.get(type) ?? [])]) listener() },
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  }
}

describe('saving a sheet or a whiteboard before the page goes away (#1789)', () => {
  const before = { window: globalThis.window, document: globalThis.document }
  let page: { window: ReturnType<typeof events>; document: ReturnType<typeof events> & { visibilityState: string } }
  let saves: number
  let stop: () => void

  beforeEach(() => {
    page = { window: events(), document: { ...events(), visibilityState: 'visible' } }
    Object.assign(globalThis, page)
    saves = 0
    stop = saveOnLeave(() => { saves++ })
  })
  afterEach(() => { Object.assign(globalThis, before) })

  test('a reload saves while the connection is still open, before pagehide', () => {
    page.window.fire('beforeunload')
    expect(saves).toBe(1)
  })

  test('a page closed without beforeunload saves too', () => {
    page.window.fire('pagehide')
    expect(saves).toBe(1)
  })

  test('a hidden page saves, one that is shown again does not', () => {
    page.document.visibilityState = 'hidden'
    page.document.fire('visibilitychange')
    page.document.visibilityState = 'visible'
    page.document.fire('visibilitychange')
    expect(saves).toBe(1)
  })

  test('going to another page of the app saves and leaves no listener behind', () => {
    stop()
    expect(saves).toBe(1)
    expect(page.window.count() + page.document.count()).toBe(0)
  })

  test('the grid and the board save this way, not with listeners of their own', () => {
    for (const file of ['sheet/SheetGrid.tsx', 'whiteboard/WhiteboardBoard.tsx']) {
      const source = readFileSync(join(import.meta.dir, '../..', file), 'utf8')
      expect(source).toContain('useSaveOnLeave(')
      expect(source).not.toContain("addEventListener('pagehide'")
    }
  })
})
