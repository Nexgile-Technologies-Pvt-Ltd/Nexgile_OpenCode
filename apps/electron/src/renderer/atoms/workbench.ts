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
  makeChatTab,
  makeFileTab,
  openTab,
  setWorkbenchOpen,
  showSideView,
  type WorkbenchState,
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

/** Open a file in the editor; with a position, the editor moves there once the file is loaded. */
export function openFileInWorkbench(path: string, position?: Omit<RevealRequest, 'path'>): void {
  update(state => openTab(state, makeFileTab(path)))
  if (position) requestReveal({ path, ...position })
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
