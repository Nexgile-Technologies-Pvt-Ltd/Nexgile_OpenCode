/**
 * Loads the review of an agent turn's file changes and performs Accept /
 * Reject actions on it (#34). Feeds MultiDiffPreviewOverlay's review mode.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { seenReview } from '@nexgile/shared/review/seen'
import type { AskAboutHunkRequest, TurnReview, TurnReviewAction, TurnReviewControls } from '@nexgile/ui'

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  // Strip the transport's "Error invoking remote method '...': Error: " prefix.
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function useTurnReview(options: {
  sessionId: string | undefined
  /** The turn's Write/Edit tool call ids in order; null when no review is open. */
  toolCallIds: string[] | null
  onAskAboutHunk?: (request: AskAboutHunkRequest) => Promise<void> | void
}): TurnReviewControls | undefined {
  const { sessionId, toolCallIds, onAskAboutHunk } = options
  const [review, setReview] = useState<TurnReview | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const key = sessionId && toolCallIds && toolCallIds.length > 0 ? `${sessionId}\u0000${toolCallIds.join('\u0000')}` : null
  const keyRef = useRef(key)
  keyRef.current = key

  useEffect(() => {
    setReview(null)
    setError(null)
    if (!key || !sessionId || !toolCallIds) return
    let cancelled = false
    setLoading(true)
    window.electronAPI.getTurnReview(sessionId, toolCallIds)
      .then(result => { if (!cancelled) setReview(result) })
      .catch(err => { if (!cancelled) setError(errorText(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
    // toolCallIds is captured through `key`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const onAction = useCallback(async (action: TurnReviewAction) => {
    if (!sessionId || !toolCallIds) return
    const requestKey = keyRef.current
    setError(null)
    try {
      // A whole file or turn: only as it is shown here (a hunk's id says that by itself)
      const updated = await window.electronAPI.applyTurnReviewAction(sessionId, toolCallIds, action.scope === 'hunk' || !review
        ? action
        : { ...action, seen: seenReview(review.files) })
      if (keyRef.current === requestKey) setReview(updated)
    } catch (err) {
      if (keyRef.current !== requestKey) return
      setError(errorText(err))
      // Refresh so a stale hunk disappears and the current state shows.
      const refreshed = await window.electronAPI.getTurnReview(sessionId, toolCallIds).catch(() => null)
      if (refreshed && keyRef.current === requestKey) setReview(refreshed)
    }
  }, [sessionId, toolCallIds, review])

  if (!key) return undefined
  return { review, loading, error, onAction, onAskAboutHunk }
}

/** The message sent to the agent when the user asks about one change. */
export function formatHunkQuestion(request: AskAboutHunkRequest): string {
  const { filePath, hunk, question } = request
  const strip = (line: string) => line.replace(/\r?\n$/, '')
  const lines = [
    ...hunk.oldLines.map(line => `-${strip(line)}`),
    ...hunk.newLines.map(line => `+${strip(line)}`),
  ]
  const where = hunk.newLines.length > 0
    ? `line${hunk.newLines.length > 1 ? 's' : ''} ${hunk.newStart + 1}${hunk.newLines.length > 1 ? `–${hunk.newStart + hunk.newLines.length}` : ''}`
    : `removed line${hunk.oldLines.length > 1 ? 's' : ''} ${hunk.oldStart + 1}${hunk.oldLines.length > 1 ? `–${hunk.oldStart + hunk.oldLines.length}` : ''}`
  const fence = lines.some(line => line.includes('```')) ? '~~~~' : '```'
  return [
    `About this change in \`${filePath}\` (${where}):`,
    '',
    `${fence}diff`,
    ...lines,
    fence,
    '',
    question,
  ].join('\n')
}
