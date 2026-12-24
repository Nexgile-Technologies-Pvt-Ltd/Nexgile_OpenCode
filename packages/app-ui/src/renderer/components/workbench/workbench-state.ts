/**
 * Workbench layout model: editor groups (split view) holding tabs for files and chats.
 *
 * Pure functions over a plain state object so they can be unit tested and persisted.
 * File contents live in Monaco models (see file-models.ts); this only tracks what is open where.
 */

export type WorkbenchTabKind = 'file' | 'chat'

export interface WorkbenchTab {
  /** Stable id: `file:<path>` or `chat:<sessionId>` (one tab per resource per group) */
  id: string
  kind: WorkbenchTabKind
  /** Absolute file path (file tabs) */
  path?: string
  /** Session shown in the tab (chat tabs) */
  sessionId?: string
}

export interface EditorGroup {
  id: string
  tabs: WorkbenchTab[]
  activeTabId: string | null
}

export interface WorkbenchState {
  open: boolean
  /** Left-to-right editor groups; more than one means split view */
  groups: EditorGroup[]
  activeGroupId: string
  /** Pane width in px */
  width: number
  /** View shown in the side panel at the editor's left (side-views.tsx); null when it is hidden */
  sideView: string | null
  /** Side panel width in px */
  sideWidth: number
}

/** Most groups side by side; more would be unusably narrow beside the chat. */
export const MAX_EDITOR_GROUPS = 3
export const DEFAULT_WORKBENCH_WIDTH = 640
export const MIN_WORKBENCH_WIDTH = 320
export const DEFAULT_SIDE_WIDTH = 240
export const MIN_SIDE_WIDTH = 160
export const MAX_SIDE_WIDTH = 600

export function fileTabId(path: string): string {
  return `file:${path}`
}

export function chatTabId(sessionId: string): string {
  return `chat:${sessionId}`
}

export function makeFileTab(path: string): WorkbenchTab {
  return { id: fileTabId(path), kind: 'file', path }
}

export function makeChatTab(sessionId: string): WorkbenchTab {
  return { id: chatTabId(sessionId), kind: 'chat', sessionId }
}

let groupCounter = 0
function newGroupId(): string {
  groupCounter += 1
  return `group-${Date.now().toString(36)}-${groupCounter}`
}

export function createInitialWorkbenchState(): WorkbenchState {
  const id = newGroupId()
  return {
    open: false,
    groups: [{ id, tabs: [], activeTabId: null }],
    activeGroupId: id,
    width: DEFAULT_WORKBENCH_WIDTH,
    // Hidden until chosen from the activity strip or a shortcut, so files open at full width
    sideView: null,
    sideWidth: DEFAULT_SIDE_WIDTH,
  }
}

function activeGroup(state: WorkbenchState): EditorGroup {
  return state.groups.find(g => g.id === state.activeGroupId) ?? state.groups[0]!
}

function replaceGroup(state: WorkbenchState, group: EditorGroup): WorkbenchState {
  return { ...state, groups: state.groups.map(g => (g.id === group.id ? group : g)) }
}

/**
 * Open a tab (or focus it if that group already has it) and show the workbench.
 * `groupId` targets a group; otherwise the active group.
 */
export function openTab(state: WorkbenchState, tab: WorkbenchTab, groupId?: string): WorkbenchState {
  const group = (groupId && state.groups.find(g => g.id === groupId)) || activeGroup(state)
  const exists = group.tabs.some(t => t.id === tab.id)
  const activeIndex = group.tabs.findIndex(t => t.id === group.activeTabId)
  const tabs = exists
    ? group.tabs
    : [...group.tabs.slice(0, activeIndex + 1), tab, ...group.tabs.slice(activeIndex + 1)]
  return { ...replaceGroup(state, { ...group, tabs, activeTabId: tab.id }), activeGroupId: group.id, open: true }
}

export function activateTab(state: WorkbenchState, groupId: string, tabId: string): WorkbenchState {
  const group = state.groups.find(g => g.id === groupId)
  if (!group || !group.tabs.some(t => t.id === tabId)) return state
  return { ...replaceGroup(state, { ...group, activeTabId: tabId }), activeGroupId: groupId }
}

/**
 * Close a tab. The neighbour to the right (else left) becomes active. An emptied group is
 * removed when other groups remain, so closing the last tab of a split un-splits it.
 */
export function closeTab(state: WorkbenchState, groupId: string, tabId: string): WorkbenchState {
  const group = state.groups.find(g => g.id === groupId)
  if (!group) return state
  const index = group.tabs.findIndex(t => t.id === tabId)
  if (index === -1) return state
  const tabs = group.tabs.filter(t => t.id !== tabId)
  let activeTabId = group.activeTabId
  if (activeTabId === tabId) activeTabId = (tabs[index] ?? tabs[index - 1])?.id ?? null
  if (tabs.length === 0 && state.groups.length > 1) {
    const groups = state.groups.filter(g => g.id !== groupId)
    const removedIndex = state.groups.findIndex(g => g.id === groupId)
    const nextActive = state.activeGroupId === groupId ? (groups[Math.max(0, removedIndex - 1)] ?? groups[0]!).id : state.activeGroupId
    return { ...state, groups, activeGroupId: nextActive }
  }
  return replaceGroup(state, { ...group, tabs, activeTabId })
}

/** Close every tab showing this resource (e.g. a deleted file or session), in every group. */
export function closeTabEverywhere(state: WorkbenchState, tabId: string): WorkbenchState {
  let next = state
  for (const group of state.groups) {
    if (group.tabs.some(t => t.id === tabId)) next = closeTab(next, group.id, tabId)
  }
  return next
}

export function closeOtherTabs(state: WorkbenchState, groupId: string, keepTabId: string): WorkbenchState {
  const group = state.groups.find(g => g.id === groupId)
  if (!group) return state
  return replaceGroup(state, { ...group, tabs: group.tabs.filter(t => t.id === keepTabId), activeTabId: keepTabId })
}

/**
 * Split: open the tab in a new group to the right of `groupId` (VS Code "Split Editor Right").
 * At the group limit, the tab opens in the right-most group instead.
 */
export function splitTabRight(state: WorkbenchState, groupId: string, tabId: string): WorkbenchState {
  const index = state.groups.findIndex(g => g.id === groupId)
  const source = state.groups[index]
  const tab = source?.tabs.find(t => t.id === tabId)
  if (!source || !tab) return state
  if (state.groups.length >= MAX_EDITOR_GROUPS) {
    const last = state.groups[state.groups.length - 1]!
    return openTab(state, tab, last.id)
  }
  const group: EditorGroup = { id: newGroupId(), tabs: [tab], activeTabId: tab.id }
  const groups = [...state.groups.slice(0, index + 1), group, ...state.groups.slice(index + 1)]
  return { ...state, groups, activeGroupId: group.id, open: true }
}

/** Move a tab to another group (drag and drop between split groups). */
export function moveTab(state: WorkbenchState, fromGroupId: string, tabId: string, toGroupId: string, toIndex?: number): WorkbenchState {
  const from = state.groups.find(g => g.id === fromGroupId)
  const tab = from?.tabs.find(t => t.id === tabId)
  if (!from || !tab) return state
  if (fromGroupId === toGroupId) {
    const without = from.tabs.filter(t => t.id !== tabId)
    const at = Math.max(0, Math.min(toIndex ?? without.length, without.length))
    return replaceGroup(state, { ...from, tabs: [...without.slice(0, at), tab, ...without.slice(at)] })
  }
  let next = closeTab(state, fromGroupId, tabId)
  const to = next.groups.find(g => g.id === toGroupId)
  if (!to) return state
  const without = to.tabs.filter(t => t.id !== tabId)
  const at = Math.max(0, Math.min(toIndex ?? without.length, without.length))
  next = replaceGroup(next, { ...to, tabs: [...without.slice(0, at), tab, ...without.slice(at)], activeTabId: tab.id })
  return { ...next, activeGroupId: toGroupId }
}

export function setWorkbenchOpen(state: WorkbenchState, open: boolean): WorkbenchState {
  return state.open === open ? state : { ...state, open }
}

export function setWorkbenchWidth(state: WorkbenchState, width: number): WorkbenchState {
  return { ...state, width: Math.max(MIN_WORKBENCH_WIDTH, Math.round(width)) }
}

/**
 * Room the pane's title row needs for itself beside the title-bar controls in its compact form
 * (Workbench.tsx): its 12px leading padding and two 22px buttons (⋯ and Close) with their 4px gaps,
 * and a few px to spare. At the window's right edge the pane is never narrower than this plus the
 * corner it keeps free for those controls.
 */
export const WORKBENCH_TITLE_ROW_MIN_WIDTH = 68

/** The pane's rendered width: its saved width within [minWidth, maxWidth] (minWidth wins). */
export function getWorkbenchPaneWidth(width: number, maxWidth: number, minWidth = MIN_WORKBENCH_WIDTH): number {
  return Math.max(minWidth, MIN_WORKBENCH_WIDTH, Math.min(width, maxWidth))
}

/**
 * New width while dragging the pane's resize edge — the edge facing the chat panels: its left edge
 * when the pane sits right of the chat, its right edge when it sits left of it.
 */
export function getWorkbenchDragWidth(
  position: 'left' | 'right',
  startWidth: number,
  startX: number,
  x: number,
  maxWidth: number,
): number {
  const delta = position === 'right' ? startX - x : x - startX
  return Math.min(maxWidth, startWidth + delta)
}

/** The tab shown in the active group, if any. */
export function getActiveTab(state: WorkbenchState): WorkbenchTab | null {
  const group = activeGroup(state)
  return group.tabs.find(t => t.id === group.activeTabId) ?? null
}

/** Every distinct file path open in any group (for watching files on disk). */
export function getOpenFilePaths(state: WorkbenchState): string[] {
  const paths = new Set<string>()
  for (const group of state.groups) for (const tab of group.tabs) if (tab.kind === 'file' && tab.path) paths.add(tab.path)
  return [...paths]
}

/** Of the files with unsaved changes, those that no tab shows any more after a change of the layout. */
export function unsavedFilesLost(after: WorkbenchState, dirtyPaths: readonly string[]): string[] {
  const open = new Set(getOpenFilePaths(after))
  return dirtyPaths.filter(path => !open.has(path))
}

/** Validate persisted state (older versions, hand edits) and fall back to a fresh layout. */
export function normalizeWorkbenchState(raw: unknown): WorkbenchState {
  const fresh = createInitialWorkbenchState()
  if (!raw || typeof raw !== 'object') return fresh
  const value = raw as Partial<WorkbenchState>
  const groups = Array.isArray(value.groups)
    ? value.groups
        .filter((g): g is EditorGroup => !!g && typeof g.id === 'string' && Array.isArray(g.tabs))
        .map(g => {
          const tabs = g.tabs.filter(
            (t): t is WorkbenchTab =>
              !!t && typeof t.id === 'string' &&
              ((t.kind === 'file' && typeof t.path === 'string') || (t.kind === 'chat' && typeof t.sessionId === 'string')),
          )
          const activeTabId = tabs.some(t => t.id === g.activeTabId) ? g.activeTabId : tabs[0]?.id ?? null
          return { id: g.id, tabs, activeTabId }
        })
        .slice(0, MAX_EDITOR_GROUPS)
    : []
  const nonEmpty = groups.filter(g => g.tabs.length > 0)
  const finalGroups = nonEmpty.length > 0 ? nonEmpty : fresh.groups
  const activeGroupId = finalGroups.some(g => g.id === value.activeGroupId) ? value.activeGroupId! : finalGroups[0]!.id
  const width = typeof value.width === 'number' && Number.isFinite(value.width) ? Math.max(MIN_WORKBENCH_WIDTH, value.width) : DEFAULT_WORKBENCH_WIDTH
  const sideView = typeof value.sideView === 'string' && value.sideView ? value.sideView : null
  const sideWidth = typeof value.sideWidth === 'number' && Number.isFinite(value.sideWidth) ? clampSideWidth(value.sideWidth) : DEFAULT_SIDE_WIDTH
  return { open: value.open === true, groups: finalGroups, activeGroupId, width, sideView, sideWidth }
}

export function clampSideWidth(width: number): number {
  return Math.round(Math.min(MAX_SIDE_WIDTH, Math.max(MIN_SIDE_WIDTH, width)))
}

/**
 * Show a view in the side panel (and the workbench). With `toggle`, choosing the view that is
 * already showing hides the panel, like the activity bar of an IDE.
 */
export function showSideView(state: WorkbenchState, viewId: string, toggle = false): WorkbenchState {
  if (toggle && state.open && state.sideView === viewId) return { ...state, sideView: null }
  return { ...state, open: true, sideView: viewId }
}

export function setSideWidth(state: WorkbenchState, width: number): WorkbenchState {
  const sideWidth = clampSideWidth(width)
  return sideWidth === state.sideWidth ? state : { ...state, sideWidth }
}
