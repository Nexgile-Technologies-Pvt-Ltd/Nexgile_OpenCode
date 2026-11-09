import { describe, expect, it } from 'bun:test'
import { computeShellLayout, isShellSide, oppositeSide, type ShellLayoutInput } from '../shell-layout'

const base: ShellLayoutInput = {
  sidebarPosition: 'left',
  editorPosition: 'right',
  hasSidebar: true,
  hasNavigator: true,
  editorOpen: false,
}

describe('computeShellLayout', () => {
  it('keeps the default arrangement: sidebar, list, panels, editor', () => {
    const layout = computeShellLayout({ ...base, editorOpen: true })
    expect(layout.sequence).toEqual(['sidebar', 'navigator', 'panels', 'editor'])
    expect(layout.leftmost).toBe('sidebar')
    expect(layout.rightmost).toBe('editor')
    expect(layout.navigatorJoin).toBe('first')
  })

  it('mirrors with the sidebar on the right: panels left of the list and sidebar', () => {
    const layout = computeShellLayout({ ...base, sidebarPosition: 'right' })
    expect(layout.sequence).toEqual(['panels', 'navigator', 'sidebar'])
    expect(layout.leftmost).toBe('panels')
    expect(layout.rightmost).toBe('sidebar')
    // The list now joins the last panel (the one beside it)
    expect(layout.navigatorJoin).toBe('last')
  })

  it('orders columns with CSS flex order so content panels (order 0) stay in stack order', () => {
    const left = computeShellLayout(base).order
    expect(left.sidebar).toBeLessThan(left.navigator)
    expect(left.navigator).toBeLessThan(left.panels)
    expect(left.panels).toBe(0)
    expect(left.editor).toBeGreaterThan(0)

    const right = computeShellLayout({ ...base, sidebarPosition: 'right', editorPosition: 'left' }).order
    expect(right.editor).toBeLessThan(right.panels)
    expect(right.panels).toBeLessThan(right.navigator)
    expect(right.navigator).toBeLessThan(right.sidebar)
  })

  it('places the editor on either side of the panels', () => {
    expect(computeShellLayout({ ...base, editorOpen: true, editorPosition: 'left' }).sequence)
      .toEqual(['sidebar', 'navigator', 'editor', 'panels'])
    expect(computeShellLayout({ ...base, sidebarPosition: 'right', editorOpen: true, editorPosition: 'left' }).sequence)
      .toEqual(['editor', 'panels', 'navigator', 'sidebar'])
    expect(computeShellLayout({ ...base, sidebarPosition: 'right', editorOpen: true }).sequence)
      .toEqual(['panels', 'editor', 'navigator', 'sidebar'])
  })

  it('does not join the list to a panel when the editor sits between them', () => {
    expect(computeShellLayout({ ...base, editorOpen: true, editorPosition: 'left' }).navigatorJoin).toBeNull()
    expect(computeShellLayout({ ...base, sidebarPosition: 'right', editorOpen: true }).navigatorJoin).toBeNull()
    // …but does when the editor is on the far side
    expect(computeShellLayout({ ...base, sidebarPosition: 'right', editorOpen: true, editorPosition: 'left' }).navigatorJoin).toBe('last')
  })

  it('finds the edge columns when the sidebar or list is hidden', () => {
    // Sidebar hidden on the left: the list is leftmost (it clears the floating toggle)
    expect(computeShellLayout({ ...base, hasSidebar: false }).leftmost).toBe('navigator')
    // Sidebar hidden on the right: the list is rightmost (it clears the window actions)
    expect(computeShellLayout({ ...base, sidebarPosition: 'right', hasSidebar: false }).rightmost).toBe('navigator')
    // Focus mode on the right with a left editor: editor leftmost, panels rightmost
    const focus = computeShellLayout({
      ...base, sidebarPosition: 'right', hasSidebar: false, hasNavigator: false, editorOpen: true, editorPosition: 'left',
    })
    expect(focus.sequence).toEqual(['editor', 'panels'])
    expect(focus.leftmost).toBe('editor')
    expect(focus.rightmost).toBe('panels')
    expect(focus.navigatorJoin).toBeNull()
  })

  it('validates and flips sides', () => {
    expect(isShellSide('left')).toBe(true)
    expect(isShellSide('right')).toBe(true)
    expect(isShellSide('top')).toBe(false)
    expect(isShellSide(null)).toBe(false)
    expect(oppositeSide('left')).toBe('right')
    expect(oppositeSide('right')).toBe('left')
  })
})
