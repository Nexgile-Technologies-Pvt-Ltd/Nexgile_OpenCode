/**
 * The page's own folder dialog, for a host without the system's (the browser): `openFolderDialog` opens the browser of
 * the server's folders and answers the folder that was picked, or null when it was closed. One shows at a time: asking
 * again closes the one that is open, as if it was cancelled. Mounted once, inside the ModalProvider. On the desktop the
 * host takes no handler, and the system's dialog shows.
 */
import * as React from 'react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { ServerDirectoryBrowser } from '@/components/ServerDirectoryBrowser'

/** The question that is open, and its answer: at most one, so that nobody waits for a dialog that is gone. */
export function createFolderQuestion(show: (open: boolean) => void) {
  let answer: ((path: string | null) => void) | null = null
  return {
    ask(): Promise<string | null> {
      answer?.(null)
      show(true)
      return new Promise(resolve => { answer = resolve })
    },
    settle(path: string | null): void {
      const waiting = answer
      answer = null
      show(false)
      waiting?.(path)
    },
  }
}

export function FolderDialogHost() {
  const [open, setOpen] = React.useState(false)
  const [question] = React.useState(() => createFolderQuestion(setOpen))

  React.useEffect(() => {
    const api = window.electronAPI
    if (!api?.setFolderDialogHandler) return
    api.setFolderDialogHandler(() => question.ask())
    return () => {
      api.setFolderDialogHandler?.(null)
      question.settle(null)
    }
  }, [question])

  const cancel = React.useCallback(() => question.settle(null), [question])
  if (!open) return null
  return (
    <ServerDirectoryBrowser
      open
      mode={window.electronAPI.isChannelAvailable(RPC_CHANNELS.fs.LIST_DIRECTORY) ? 'browse' : 'manual'}
      onSelect={path => question.settle(path)}
      onCancel={cancel}
    />
  )
}
