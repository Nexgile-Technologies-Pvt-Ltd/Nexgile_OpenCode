/**
 * Workbench atoms: the editor pane beside the chat (tabs, split groups, width).
 *
 * `updateWorkbenchAtom` is the single write path; `openFileInWorkbench` / `openChatInWorkbench`
 * are imperative helpers for code outside React (file links, context menus, hotkeys). The app
 * renders under its own Jotai Provider, so they post an event that WorkbenchPane (inside that
 * Provider) applies, instead of writing to the default store.
 */

import { atom } from 'jotai'
import {
  createInitialWorkbenchState,
  getActiveTab,
  makeChatTab,
  makeFileTab,
  openTab,
  setWorkbenchOpen,
  showSideView,
  type WorkbenchState,
  type WorkbenchTab,
} from '@/components/workbench/workbench-state'
import { requestReveal, type RevealRequest } from '@/lib/editor-status'

export const workbenchStateAtom = atom<WorkbenchState>(createInitialWorkbenchState())

/** Apply a pure state transition (see workbench-state.ts). */
export const updateWorkbenchAtom = atom(null, (get, set, update: (state: WorkbenchState) => WorkbenchState) => {
  set(workbenchStateAtom, update(get(workbenchStateAtom)))
})

export const workbenchOpenAtom = atom(get => get(workbenchStateAtom).open)

export const WORKBENCH_UPDATE_EVENT = 'nexgile:workbench-update'

function update(fn: (state: WorkbenchState) => WorkbenchState): void {
  window.dispatchEvent(new CustomEvent<(state: WorkbenchState) => WorkbenchState>(WORKBENCH_UPDATE_EVENT, { detail: fn }))
}

/**
 * On a phone there is no editor to apply an update to. `show` gets what the update would have opened there, to show it in
 * another way: null for one that only opens the editor or a view of its side panel. Returns its end.
 */
export function showInsteadOfWorkbench(show: (tab: WorkbenchTab | null) => void): () => void {
  const onUpdate = (event: Event) => {
    const fn = (event as CustomEvent<(state: WorkbenchState) => WorkbenchState>).detail
    if (typeof fn === 'function') show(getActiveTab(fn(createInitialWorkbenchState())))
  }
  window.addEventListener(WORKBENCH_UPDATE_EVENT, onUpdate)
  return () => window.removeEventListener(WORKBENCH_UPDATE_EVENT, onUpdate)
}

/** Files opened to be read only (a managed policy file): the editor takes no edits for them. */
const readOnlyPaths = new Set<string>()

export function isReadOnlyWorkbenchPath(path: string): boolean {
  return readOnlyPaths.has(path)
}

/** Open a file in the editor; with a position, the editor moves there once the file is loaded. */
export function openFileInWorkbench(path: string, position?: Omit<RevealRequest, 'path'>): void {
  update(state => openTab(state, makeFileTab(path)))
  if (position) requestReveal({ path, ...position })
}

/** Open a file in the editor to read it: edits are refused while it is open. */
export function openReadOnlyFileInWorkbench(path: string): void {
  readOnlyPaths.add(path)
  openFileInWorkbench(path)
}

/** Leave the Settings window (`AppShell` closes it) for the editor, a chat or another page. */
export function closeSettings(): void {
  window.dispatchEvent(new CustomEvent('craft:close-settings'))
}

/** Open a file from a settings page: the window closes, because the editor is behind it. */
export function openFileFromSettings(path: string, position?: Omit<RevealRequest, 'path'>): void {
  openFileInWorkbench(path, position)
  closeSettings()
}

export function openChatInWorkbench(sessionId: string): void {
  update(state => openTab(state, makeChatTab(sessionId)))
}

export function toggleWorkbench(open?: boolean): void {
  update(state => setWorkbenchOpen(state, open ?? !state.open))
}

/** Show a view of the editor's side panel (opening the editor), e.g. `problems`. */
export function showWorkbenchSideView(viewId: string): void {
  update(state => showSideView(state, viewId))
}
