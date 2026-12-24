/**
 * Shows the Session Folders dialog (multi-root sessions, E2-10) when something asks for it
 * (sessionFoldersDialogAtom). The dialog loads on demand, so it adds nothing to startup.
 */

import * as React from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useAtom } from 'jotai'
import { sessionFoldersDialogAtom } from '@/atoms/session-folders'

const SessionFoldersDialog = lazyPart(() => import('./SessionFoldersDialog'))

export function SessionFoldersDialogHost() {
  const [request, setRequest] = useAtom(sessionFoldersDialogAtom)
  if (!request) return null
  return (
    <React.Suspense fallback={null}>
      <SessionFoldersDialog
        key={`${request.sessionId}:${request.pickFolder ? 'pick' : 'show'}`}
        sessionId={request.sessionId}
        pickFolder={request.pickFolder}
        onClose={() => setRequest(null)}
      />
    </React.Suspense>
  )
}
