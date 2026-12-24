import { describe, expect, it } from 'bun:test'
import { createStore } from 'jotai'
import { bringTabBack, BROWSER_DOCK_TABS_KEY, EMPTY_DOCK_TABS, isTabInWindow, moveTabToWindow, type BrowserDockTabs } from '../browser-dock'

describe('a reload of the page', () => {
  it("brings the panel's tabs back: they are kept in this window's session storage", async () => {
    const kept = new Map<string, string>()
    const before = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
    const sessionStorage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) }
    Object.defineProperty(globalThis, 'sessionStorage', { value: sessionStorage, configurable: true })
    try {
      const tabs: BrowserDockTabs = { tabs: ['task', 'mine'], active: 'mine', expanded: false }
      // A query makes it a module of its own; the type check knows no file with one in its name
      const page = async (nr: number) => await import(`../browser-dock?page=${nr}`) as typeof import('../browser-dock')
      const first = await page(1)
      createStore().set(first.browserDockTabsAtom, { 'chat-1': tabs })
      expect(kept.has(BROWSER_DOCK_TABS_KEY)).toBe(true)
      // The page again: new modules, the same window
      const second = await page(2)
      expect(createStore().get(second.browserDockTabsAtom)).toEqual({ 'chat-1': tabs })
    } finally {
      if (before) Object.defineProperty(globalThis, 'sessionStorage', before)
      else delete (globalThis as { sessionStorage?: unknown }).sessionStorage
    }
  })
})

describe('Open window and Bring back (BRW-13)', () => {
  const dock: BrowserDockTabs = { ...EMPTY_DOCK_TABS, tabs: ['task', 'mine', 'docs'], active: 'mine' }

  it('Open window takes the tab out of the panel and keeps it as in a window', () => {
    const next = moveTabToWindow(dock, 'mine')
    expect(next.tabs).toEqual(['task', 'docs'])
    // The neighbour on the right shows next, as when a tab closes
    expect(next.active).toBe('docs')
    expect(next.windowed).toEqual(['mine'])
    expect(isTabInWindow(next, 'mine')).toBe(true)
    expect(isTabInWindow(next, 'task')).toBe(false)
    // Twice is the same as once
    expect(moveTabToWindow(next, 'mine').windowed).toEqual(['mine'])
  })

  it('the last tab can go to a window: nothing shows, the window is remembered', () => {
    const next = moveTabToWindow({ ...EMPTY_DOCK_TABS, tabs: ['task'], active: 'task' }, 'task')
    expect(next.tabs).toEqual([])
    expect(next.active).toBeNull()
    expect(next.windowed).toEqual(['task'])
  })

  it('Bring back makes it a tab again and the one showing', () => {
    const back = bringTabBack(moveTabToWindow(dock, 'mine'), 'mine')
    expect(back.tabs).toEqual(['task', 'docs', 'mine'])
    expect(back.active).toBe('mine')
    expect(back.windowed).toEqual([])
    expect(isTabInWindow(back, 'mine')).toBe(false)
  })

  it('Bring back of a session the panel never had (opened in a window by the agent) adds it', () => {
    const back = bringTabBack(dock, 'agent-window')
    expect(back.tabs).toEqual(['task', 'mine', 'docs', 'agent-window'])
    expect(back.active).toBe('agent-window')
  })

  it('an older saved dock without windowed reads as nothing in a window', () => {
    expect(isTabInWindow(undefined, 'x')).toBe(false)
    expect(isTabInWindow(dock, 'mine')).toBe(false)
  })
})
