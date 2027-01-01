import * as React from 'react'
import { useFolderTrusted } from '@/hooks/useFolderTrusted'
import { useTrustFolder } from '@/hooks/useTrustFolder'
import { FolderTrustBanner } from './FolderTrustBanner'

/**
 * Whether the folder is trusted, beside the question about one of its commands. In a folder that is not trusted the agent asks before each
 * command, and that question takes the place of the message box with the notice above it: between two commands the notice was there for a
 * moment only, so nobody could answer it while the agent worked. The command that waits still gets its own answer.
 */
export function TrustBesideRequest({ folder, sessionId, workspaceId }: { folder: string; sessionId: string; workspaceId?: string }) {
  const { trusted, setTrusted } = useFolderTrusted(folder)
  const { busy, trust } = useTrustFolder(React.useCallback(() => setTrusted(true), [setTrusted]))
  if (trusted) return null
  return (
    <FolderTrustBanner
      folder={folder}
      onTrust={given => void trust(given)}
      chatId={sessionId}
      workspaceId={workspaceId}
      onTrusted={() => setTrusted(true)}
      busy={busy}
      className="mb-2 max-h-[30vh] overflow-y-auto"
    />
  )
}
