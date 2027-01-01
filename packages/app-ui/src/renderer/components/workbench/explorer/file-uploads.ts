/** What the Explorer knows about files that are added from the person's computer (SHW-8). Nothing on the desktop, for a viewer, and in a workspace that takes none. */
import * as React from 'react'
import { fileUploadsOfHost, useRoleAllows, type FileUploadsState, type HostFileUploads } from '@/host'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'

const NONE: FileUploadsState = { canAdd: false, room: null, uploads: [] }
const never = () => () => {}
const none = () => NONE

/** How often the room on the disk is asked while the Explorer is open. */
const ROOM_MS = 60_000

export function useFileUploads(): (FileUploadsState & { host: HostFileUploads }) | null {
  const host = fileUploadsOfHost()
  const isAllowed = useRoleAllows(RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE)
  const state = React.useSyncExternalStore(host?.subscribe ?? never, host?.state ?? none)
  React.useEffect(() => {
    if (!host || !isAllowed) return
    void host.refreshRoom()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void host.refreshRoom() }, ROOM_MS)
    return () => window.clearInterval(timer)
  }, [host, isAllowed])
  return host && isAllowed && (state.canAdd || state.uploads.length > 0) ? { ...state, host } : null
}

/** What somebody dropped: the files, and whether there were folders, which are not added. */
export function droppedFiles(data: DataTransfer): { files: File[]; hasFolders: boolean } {
  const files: File[] = []
  let hasFolders = false
  // Without entries (an old browser, a test) every file counts as one
  const items = [...data.items].filter((item) => item.kind === 'file')
  if (items.length === 0) return { files: [...data.files], hasFolders }
  for (const item of items) {
    if (item.webkitGetAsEntry?.()?.isDirectory) hasFolders = true
    else {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return { files, hasFolders }
}

export const holdsFiles = (data: DataTransfer | null): boolean => [...(data?.types ?? [])].includes('Files')
