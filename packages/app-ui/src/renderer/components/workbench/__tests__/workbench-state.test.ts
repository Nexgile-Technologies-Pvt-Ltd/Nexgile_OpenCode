import { describe, expect, it } from 'bun:test'
import {
  closeOtherTabs,
  closeTab,
  closeTabEverywhere,
  createInitialWorkbenchState,
  getActiveTab,
  getOpenFilePaths,
  getWorkbenchDragWidth,
  getWorkbenchPaneWidth,
  makeChatTab,
  makeFileTab,
  moveTab,
  normalizeWorkbenchState,
  openTab,
  splitTabRight,
  unsavedFilesLost,
  setSideWidth,
  showSideView,
  DEFAULT_SIDE_WIDTH,
  MAX_EDITOR_GROUPS,
  MAX_SIDE_WIDTH,
  MIN_SIDE_WIDTH,
  MIN_WORKBENCH_WIDTH,
} from '../workbench-state'

describe('workbench state', () => {
  it('opens tabs after the active one, reuses an open tab and shows the workbench', () => {
    let state = createInitialWorkbenchState()
    expect(state.open).toBe(false)
    state = openTab(state, makeFileTab('/a.ts'))
    state = openTab(state, makeFileTab('/b.ts'))
    state = openTab(state, makeFileTab('/a.ts'))
    expect(state.open).toBe(true)
    expect(state.groups[0]!.tabs.map(t => t.id)).toEqual(['file:/a.ts', 'file:/b.ts'])
    expect(getActiveTab(state)?.path).toBe('/a.ts')
    state = openTab(state, makeChatTab('s1'))
    expect(state.groups[0]!.tabs.map(t => t.id)).toEqual(['file:/a.ts', 'chat:s1', 'file:/b.ts'])
  })

  it('names the unsaved files that closing tabs would drop, and not one that another group still shows', () => {
    let state = createInitialWorkbenchState()
    for (const path of ['/a.ts', '/b.ts', '/c.ts']) state = openTab(state, makeFileTab(path))
    const group = state.groups[0]!.id
    const dirty = ['/a.ts', '/c.ts']
    expect(unsavedFilesLost(closeOtherTabs(state, group, 'file:/a.ts'), dirty)).toEqual(['/c.ts'])
    expect(unsavedFilesLost(closeTab(state, group, 'file:/b.ts'), dirty)).toEqual([])
    const split = splitTabRight(state, group, 'file:/c.ts')
    expect(unsavedFilesLost(closeTab(split, group, 'file:/c.ts'), dirty)).toEqual([])
  })

  it('activates the right neighbour when closing the active tab', () => {
    let state = createInitialWorkbenchState()
    for (const p of ['/a', '/b', '/c']) state = openTab(state, makeFileTab(p))
    const groupId = state.groups[0]!.id
    state = closeTab(state, groupId, 'file:/c')
    expect(getActiveTab(state)?.path).toBe('/b')
    state = openTab(state, makeFileTab('/a'))
    state = closeTab(state, groupId, 'file:/a')
    expect(getActiveTab(state)?.path).toBe('/b')
  })

  it('splits right up to the group limit and un-splits when a group empties', () => {
    let state = openTab(createInitialWorkbenchState(), makeFileTab('/a'))
    const first = state.groups[0]!.id
    state = splitTabRight(state, first, 'file:/a')
    expect(state.groups).toHaveLength(2)
    expect(state.activeGroupId).toBe(state.groups[1]!.id)
    for (let i = 0; i < 5; i++) state = splitTabRight(state, state.activeGroupId, 'file:/a')
    expect(state.groups).toHaveLength(MAX_EDITOR_GROUPS)
    const second = state.groups[1]!.id
    state = closeTab(state, second, 'file:/a')
    expect(state.groups).toHaveLength(MAX_EDITOR_GROUPS - 1)
    expect(getOpenFilePaths(state)).toEqual(['/a'])
  })

  it('moves tabs between groups and closes a resource everywhere', () => {
    let state = openTab(createInitialWorkbenchState(), makeFileTab('/a'))
    state = openTab(state, makeFileTab('/b'))
    const first = state.groups[0]!.id
    state = splitTabRight(state, first, 'file:/a')
    const second = state.groups[1]!.id
    state = moveTab(state, first, 'file:/b', second, 0)
    expect(state.groups[1]!.tabs.map(t => t.id)).toEqual(['file:/b', 'file:/a'])
    expect(state.groups[0]!.tabs.map(t => t.id)).toEqual(['file:/a'])
    state = closeTabEverywhere(state, 'file:/a')
    expect(state.groups).toHaveLength(1)
    expect(state.groups[0]!.tabs.map(t => t.id)).toEqual(['file:/b'])
  })

  it('normalizes persisted state', () => {
    expect(normalizeWorkbenchState(null).groups).toHaveLength(1)
    const state = normalizeWorkbenchState({
      open: true,
      width: 10,
      activeGroupId: 'missing',
      groups: [
        { id: 'g1', activeTabId: 'nope', tabs: [{ id: 'file:/x', kind: 'file', path: '/x' }, { id: 'bad', kind: 'file' }] },
        { id: 'g2', activeTabId: null, tabs: [] },
      ],
    })
    expect(state.open).toBe(true)
    expect(state.width).toBe(MIN_WORKBENCH_WIDTH)
    expect(state.groups).toHaveLength(1)
    expect(state.groups[0]!.tabs).toHaveLength(1)
    expect(state.groups[0]!.activeTabId).toBe('file:/x')
    expect(state.activeGroupId).toBe('g1')
    // Saved before the side panel existed: it stays hidden
    expect(state.sideView).toBeNull()
    expect(state.sideWidth).toBe(DEFAULT_SIDE_WIDTH)
  })
})

describe('workbench side panel', () => {
  it('starts hidden', () => {
    const state = createInitialWorkbenchState()
    expect(state.sideView).toBeNull()
    expect(state.sideWidth).toBe(DEFAULT_SIDE_WIDTH)
  })

  it('shows a view, opening the workbench, and hides it when its button is chosen again', () => {
    let state = createInitialWorkbenchState()
    state = showSideView(state, 'search')
    expect(state.open).toBe(true)
    expect(state.sideView).toBe('search')
    state = showSideView(state, 'search', true)
    expect(state.sideView).toBeNull()
    state = showSideView(state, 'search', true)
    expect(state.sideView).toBe('search')
    // A shortcut (no toggle) never hides it
    expect(showSideView(state, 'search').sideView).toBe('search')
  })

  it('keeps the chosen view and its width in range across a reload', () => {
    const saved = { ...createInitialWorkbenchState(), sideView: 'explorer', sideWidth: 5000 }
    const state = normalizeWorkbenchState(JSON.parse(JSON.stringify(saved)))
    expect(state.sideView).toBe('explorer')
    expect(normalizeWorkbenchState({ ...saved, sideView: null }).sideView).toBeNull()
    expect(state.sideWidth).toBe(MAX_SIDE_WIDTH)
    expect(setSideWidth(state, 10).sideWidth).toBe(MIN_SIDE_WIDTH)
    expect(setSideWidth(state, MAX_SIDE_WIDTH)).toBe(state)
  })
})

describe('workbench pane width', () => {
  it('clamps the saved width to the room there is', () => {
    expect(getWorkbenchPaneWidth(500, 800)).toBe(500)
    expect(getWorkbenchPaneWidth(900, 800)).toBe(800)
    expect(getWorkbenchPaneWidth(100, 800)).toBe(MIN_WORKBENCH_WIDTH)
  })

  it('keeps a floor for its title row at the window edge, over the saved width and the room there is', () => {
    // At the window's right edge on Windows: the title-bar controls' corner plus the row itself
    expect(getWorkbenchPaneWidth(330, 800, 420)).toBe(420)
    expect(getWorkbenchPaneWidth(500, 360, 420)).toBe(420)
    expect(getWorkbenchPaneWidth(500, 800, 420)).toBe(500)
    // Never below the pane's own minimum
    expect(getWorkbenchPaneWidth(100, 800, 200)).toBe(MIN_WORKBENCH_WIDTH)
  })

  it('grows when its chat-facing edge is dragged towards the chat, on either side', () => {
    // Right of the chat: the left edge is the resize edge — dragging left widens it
    expect(getWorkbenchDragWidth('right', 500, 1000, 900, 2000)).toBe(600)
    expect(getWorkbenchDragWidth('right', 500, 1000, 1100, 2000)).toBe(400)
    // Left of the chat: the right edge is the resize edge — dragging right widens it
    expect(getWorkbenchDragWidth('left', 500, 500, 600, 2000)).toBe(600)
    expect(getWorkbenchDragWidth('left', 500, 500, 400, 2000)).toBe(400)
    // Never past the room there is
    expect(getWorkbenchDragWidth('left', 500, 500, 2000, 700)).toBe(700)
  })
})
