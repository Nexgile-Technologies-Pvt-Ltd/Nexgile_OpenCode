/**
 * The Specs navigator's own project folder (see lib/specs-folder.ts): the folder chosen in the
 * panel (remembered per workspace), else the focused chat's, else the last focused chat's that
 * had one. AppShell passes the result to the panel, the spec page and the New Spec dialog, so all
 * three read and write the same `.nexgile/specs`.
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
}

export function useSpecsFolder(workspaceId: string | null | undefined, sessionFolder?: string): SpecsFolderState {
  const [chosen, setChosen] = useState<string | null>(null)
  const [lastSessionFolder, setLastSessionFolder] = useState<string | undefined>(undefined)

  // Per workspace: load its pinned folder, forget the other workspace's last chat folder
  useEffect(() => {
    setChosen(workspaceId ? storage.get<string | null>(storage.KEYS.specsFolder, null, workspaceId) : null)
    setLastSessionFolder(undefined)
  }, [workspaceId])

  useEffect(() => {
    if (sessionFolder) setLastSessionFolder(sessionFolder)
  }, [sessionFolder])

  const choose = useCallback((folder: string | null) => {
    setChosen(folder)
    if (!workspaceId) return
    if (folder) storage.set(storage.KEYS.specsFolder, folder, workspaceId)
    else storage.remove(storage.KEYS.specsFolder, workspaceId)
  }, [workspaceId])

  const { folder, source } = resolveSpecsFolder({ chosen, sessionFolder, lastSessionFolder })
  return { folder, source, choose }
}
