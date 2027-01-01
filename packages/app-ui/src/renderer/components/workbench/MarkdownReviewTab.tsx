/**
 * Markdown Review (#25) inside the workbench: a .md tab switched to "Review"
 * shows the document rendered with comments and "Edit with agent". It reads
 * the tab's shared file model, so it follows the file on disk (the workbench
 * reloads clean buffers when the agent edits the file) and unsaved edits.
 */

import * as React from 'react'
import { atom, useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { focusedSessionIdAtom } from '@/atoms/panel-stack'
import { useAppShellContext } from '@/context/AppShellContext'
import { navigateFromHere, routes } from '@/lib/navigate'
import { MarkdownReview } from '@/components/markdown-review/MarkdownReview'
import { fileModels, useFileModelsVersion } from './file-models'

/** Paths of .md tabs currently shown in Review mode (instead of the source editor). */
export const markdownReviewPathsAtom = atom<ReadonlySet<string>>(new Set<string>())

export function MarkdownReviewTab({ path }: { path: string }) {
  useFileModelsVersion()
  const { t } = useTranslation()
  const { onSendMessage, onCreateSession, activeWorkspaceId } = useAppShellContext()
  const focusedSessionId = useAtomValue(focusedSessionIdAtom)

  React.useEffect(() => { void fileModels.open(path) }, [path])
  const entry = fileModels.get(path)
  const content = entry?.model && !entry.model.isDisposed() ? entry.model.getValue() : null

  const send = React.useCallback(async (message: string) => {
    let sessionId = focusedSessionId
    if (!sessionId) {
      if (!activeWorkspaceId) throw new Error(t('markdownReview.noWorkspace'))
      const goFromHere = navigateFromHere()
      const session = await onCreateSession(activeWorkspaceId)
      sessionId = session.id
      goFromHere(routes.view.allSessions(session.id))
    }
    onSendMessage(sessionId, message)
  }, [focusedSessionId, activeWorkspaceId, onCreateSession, onSendMessage, t])

  if (entry?.status === 'error') {
    return <div className="flex-1 p-6 text-sm text-destructive">{entry.error}</div>
  }
  if (content === null) {
    return <div className="flex-1" />
  }
  return (
    <div className="flex-1 min-h-0 flex" data-testid="workbench-markdown-review">
      <MarkdownReview
        filePath={path}
        content={content}
        onSendToAgent={send}
        sendTarget={focusedSessionId ? 'current' : 'new'}
      />
    </div>
  )
}
