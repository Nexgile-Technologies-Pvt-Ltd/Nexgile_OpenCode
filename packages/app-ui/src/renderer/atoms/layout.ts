/**
 * Desktop layout preferences: which window edge the sidebar sits on, and which side of the chat
 * panels the code editor sits on.
 *
 * Persisted per machine in localStorage via `atomWithStorage` (read on init, so the first frame
 * already has the right arrangement and nothing animates on launch; other windows follow through
 * the storage event). A stored value that isn't a side reads as the default.
 */

import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import * as storage from '@/lib/local-storage'
import { isShellSide, oppositeSide, type ShellSide } from '@/components/app-shell/shell-layout'

const sidebarPositionStorageAtom = atomWithStorage<ShellSide>(
  storage.getKeyString(storage.KEYS.sidebarPosition),
  'left',
  undefined,
  { getOnInit: true },
)

const editorPositionStorageAtom = atomWithStorage<ShellSide>(
  storage.getKeyString(storage.KEYS.editorPosition),
  'right',
  undefined,
  { getOnInit: true },
)

/** The sidebar (and the list beside it) sit on this window edge. Default left. */
export const sidebarPositionAtom = atom(
  (get): ShellSide => {
    const value = get(sidebarPositionStorageAtom)
    return isShellSide(value) ? value : 'left'
  },
  (_get, set, value: ShellSide) => set(sidebarPositionStorageAtom, value),
)

/** The code editor sits on this side of the chat panels. Default right. */
export const editorPositionAtom = atom(
  (get): ShellSide => {
    const value = get(editorPositionStorageAtom)
    return isShellSide(value) ? value : 'right'
  },
  (_get, set, value: ShellSide) => set(editorPositionStorageAtom, value),
)

export const toggleSidebarPositionAtom = atom(null, (get, set) => {
  set(sidebarPositionAtom, oppositeSide(get(sidebarPositionAtom)))
})

export const toggleEditorPositionAtom = atom(null, (get, set) => {
  set(editorPositionAtom, oppositeSide(get(editorPositionAtom)))
})
