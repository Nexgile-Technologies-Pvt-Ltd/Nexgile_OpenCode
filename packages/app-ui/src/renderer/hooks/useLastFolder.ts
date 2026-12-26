import { useEffect, useState } from 'react'

/** The last `folder` that was given for this workspace, kept as long as the window is open. */
export function useLastFolder(workspaceId: string | null | undefined, folder: string | undefined): string | undefined {
  const [last, setLast] = useState<{ workspaceId: string; folder: string }>()
  const now = folder?.trim() ? folder : undefined
  useEffect(() => {
    if (workspaceId && now) setLast({ workspaceId, folder: now })
  }, [workspaceId, now])
  return now ?? (last && last.workspaceId === workspaceId ? last.folder : undefined)
}
