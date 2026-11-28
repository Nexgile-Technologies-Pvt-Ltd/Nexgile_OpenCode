import { describe, expect, it } from 'bun:test'
import { bringTabBack, EMPTY_DOCK_TABS, isTabInWindow, moveTabToWindow, type BrowserDockTabs } from '../browser-dock'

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
