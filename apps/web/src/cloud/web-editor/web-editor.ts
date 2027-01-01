/**
 * SHW-6: the editor in the browser for one workspace: what the shared app asks for (`HostWebEditor`: **Open in VS Code** in the menus of files, chats and
 * threads, and **Open this file in** below a file), and the store of the panel that `BesideEditor` shows.
 */
import { COWORK_RIGHTS, mayUseEditor, worksThere, type CoworkRight } from '@nexgile/platform-client'
import { useSyncExternalStore } from 'react'
import type { HostWebEditor, WorkspaceAccess } from '@/host/types'
import { useSetFlag } from '../../shell/flags'
import { createEditorStore, type EditorClient, type EditorStore } from './editor-store'
import { themeHere } from './page-theme'

export interface WebEditor {
  host: HostWebEditor
  store: EditorStore
  useIsOffered(): boolean
  /** Said by the page: the panel stands beside the app, which has less room then. */
  setBeside(isBeside: boolean): void
}

export interface WebEditorPlace {
  client: EditorClient
  orgId: string
  workspaceId: string
  isAllowed: boolean
}

/** Whether they may have one: what they are in the workspace, and what their own roles let them do; `rights` unset: all that the place allows. */
export const mayHaveEditor = (access: WorkspaceAccess | undefined, rights: readonly CoworkRight[] | undefined): boolean =>
  access !== undefined && worksThere({ role: access }) && mayUseEditor({ role: access, rights: rights ?? COWORK_RIGHTS })

export function workspaceWebEditor({ client, orgId, workspaceId, isAllowed }: WebEditorPlace): WebEditor {
  const store = createEditorStore({ client, orgId, workspaceId, framesBelow: import.meta.env.NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS || null, theme: themeHere })
  const useIsOffered = (): boolean => useSetFlag('cloud.web_editor', orgId) && isAllowed
  let isBeside = false
  const heard = new Set<() => void>()
  const listen = (hear: () => void) => { heard.add(hear); return () => { heard.delete(hear) } }
  const setBeside = (next: boolean): void => {
    if (next === isBeside) return
    isBeside = next
    for (const hear of [...heard]) hear()
  }
  return {
    host: { useIsOffered, useIsBeside: () => useSyncExternalStore(listen, () => isBeside), open: (place) => { void store.open(place) } },
    store, useIsOffered, setBeside,
  }
}
