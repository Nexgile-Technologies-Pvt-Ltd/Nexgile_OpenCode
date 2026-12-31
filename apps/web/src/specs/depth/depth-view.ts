/** What the panel Depth shows for a page (DPH-6): the requirement where the person is, or everything that is open. Kept for as long as the page is there, so that a press in the bar opens it at the right one. */
import { useSyncExternalStore } from 'react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { showSpecSidePanel } from '../editor/registries'

export const DEPTH_PANEL_ID = 'depth'
/** `here`: the requirement where the cursor is. `open`: every case of the page without an answer. */
export type DepthView = 'here' | 'open'

const views = new Map<string, DepthView>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function setDepthView(documentId: string, view: DepthView): void {
  views.set(documentId, view)
  for (const listener of [...listeners]) listener()
}

export function useDepthView(documentId: string): DepthView {
  // what the address asked for, until the person chose something else
  const read = () => views.get(documentId) ?? (typeof location === 'undefined' ? null : depthOfSearch(location.search)) ?? 'here'
  return useSyncExternalStore(subscribe, read, read)
}

/** Opens the panel, with the focus on its heading: whoever pressed a number goes on there, also with the keyboard. */
export function showDepth(documentId: string, view: DepthView): void {
  setDepthView(documentId, view)
  showSpecSidePanel(DEPTH_PANEL_ID)
  focusSoon(() => document.querySelector<HTMLElement>('[data-depth-panel] h2'))
}

/** `?depth=open` leads to what is open on the page: from the home of the project, and from the question before an approval. */
export const DEPTH_PARAM = 'depth'
export const depthOfSearch = (search: string): DepthView | null => {
  const view = new URLSearchParams(search).get(DEPTH_PARAM)
  return view === 'open' || view === 'here' ? view : null
}
