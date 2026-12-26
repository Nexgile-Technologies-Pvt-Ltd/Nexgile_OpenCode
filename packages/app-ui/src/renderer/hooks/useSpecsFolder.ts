/**
 * The Specs navigator's own project folder (see lib/specs-folder.ts): the folder chosen in the
 * panel, else the focused chat's, else the last focused chat's that had one. The chosen and the
 * last folder are remembered per workspace: a page loaded again on a spec has no focused chat, and
 * read the workspace's own folder ("Spec not found"). AppShell passes the result to the panel, the
 * spec page and the New Spec dialog, so all three read and write the same `.nexgile/specs`.
 */

import { useCallback, useEffect, useState } from 'react'
import * as storage from '@/lib/local-storage'
import { resolveSpecsFolder, type SpecsFolderSource } from '@/lib/specs-folder'

export interface SpecsFolderState {
  /** Folder to read specs from; undefined = the server's default (workspace default folder or workspace folder) */
  folder?: string
  source: SpecsFolderSource
  /** Pin a folder, or null to follow the focused chat again */
  choose: (folder: string | null) => void
  /** The remembered folder shown now is gone from the disk: forget it */
  forget: () => void
}

export function useSpecsFolder(workspaceId: string | null | undefined, sessionFolder?: string): SpecsFolderState {
  const [chosen, setChosen] = useState<string | null>(null)
  const [lastSessionFolder, setLastSessionFolder] = useState<string | undefined>(undefined)

  // Per workspace: load its pinned folder and its last chat folder
  useEffect(() => {
    setChosen(workspaceId ? storage.get<string | null>(storage.KEYS.specsFolder, null, workspaceId) : null)
    setLastSessionFolder((workspaceId ? storage.get<string | null>(storage.KEYS.specsLastChatFolder, null, workspaceId) : null) ?? undefined)
  }, [workspaceId])

  useEffect(() => {
    if (!sessionFolder) return
    setLastSessionFolder(sessionFolder)
    if (workspaceId) storage.set(storage.KEYS.specsLastChatFolder, sessionFolder, workspaceId)
  }, [sessionFolder, workspaceId])

  const choose = useCallback((folder: string | null) => {
    setChosen(folder)
    if (!workspaceId) return
    if (folder) storage.set(storage.KEYS.specsFolder, folder, workspaceId)
    else storage.remove(storage.KEYS.specsFolder, workspaceId)
  }, [workspaceId])

  const { folder, source } = resolveSpecsFolder({ chosen, sessionFolder, lastSessionFolder })
  const forget = useCallback(() => {
    if (source === 'chosen') choose(null)
    if (source !== 'lastChat') return
    setLastSessionFolder(undefined)
    if (workspaceId) storage.remove(storage.KEYS.specsLastChatFolder, workspaceId)
  }, [source, choose, workspaceId])
  return { folder, source, choose, forget }
}
