/**
 * Keeps something of a workspace current on the screen (`lib/kept-read.ts`): read when the screen opens and when the
 * workspace changes, tried again while the server does not answer, and read again after a long loss of the connection.
 *
 * `read` shows what it read and `onNothing` shows that there is nothing; both must keep their identity between renders
 * (`useCallback`), a new one reads again. Returns the function that reads now, for a change the server told.
 */
import { useCallback, useEffect, useRef } from 'react'
import { keepRead, type KeptRead } from '@/lib/kept-read'

export function useKeptRead(
  workspaceId: string | null | undefined,
  read: (workspaceId: string, isCurrent: () => boolean) => Promise<void>,
  onNothing: (error: unknown, willRetry: boolean) => void,
): () => Promise<void> {
  const kept = useRef<KeptRead | null>(null)
  useEffect(() => {
    if (!workspaceId) return
    const current = keepRead({
      read: (isCurrent) => read(workspaceId, isCurrent),
      onNothing,
      onReconnected: window.electronAPI?.onReconnected?.bind(window.electronAPI),
    })
    kept.current = current
    void current.refresh()
    return () => {
      current.stop()
      if (kept.current === current) kept.current = null
    }
  }, [workspaceId, read, onNothing])
  return useCallback(async () => { await kept.current?.refresh() }, [])
}
