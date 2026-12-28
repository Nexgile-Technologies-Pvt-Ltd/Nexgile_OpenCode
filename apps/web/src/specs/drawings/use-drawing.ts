/** What the pages of drawings read (KNW-5): one drawing, the page of a version, and the list. The server decides what the person sees. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createIdempotencyKey, type DrawingDetail, type DrawingList } from '@nexgile/platform-client'
import { useAgentWorks } from '../agent/chat/AgentWorks'
import { useQuietRead, type ReadState } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'

/**
 * Reads again when the person comes back, and when the agent has ended an answer: what it made is a draft that only they see, so no event of
 * the project tells of it. `projectId` null: a guest of a document, whom the project's events do not reach.
 */
function useAgain(orgId: string, projectId: string | null, again: () => void): void {
  const works = useAgentWorks(projectId === null ? null : { orgId, projectId })
  const was = useRef(works)
  const latest = useRef(again)
  latest.current = again
  useEffect(() => {
    if (was.current && !works) latest.current()
    was.current = works
  }, [works])
  useEffect(() => {
    const onFocus = () => latest.current()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])
}

export interface DrawingRead {
  state: ReadState<DrawingDetail>
  reload(quiet: boolean): Promise<void>
}

export function useDrawing(client: SpecsClient, orgId: string, projectId: string | null, drawingId: string): DrawingRead {
  const read = useCallback(() => client.call('specs.drawings.get', { params: { orgId, drawingId } }), [client, orgId, drawingId])
  const { state, reload } = useQuietRead(read, orgId, projectId, { isGone: true })
  useAgain(orgId, projectId, () => void reload(true))
  return { state, reload }
}

/** The drawings of the project, or of one document. */
export function useDrawings(client: SpecsClient, orgId: string, of: { projectId: string } | { documentId: string; eventsOf: string | null }): { state: ReadState<DrawingList>; reload(quiet: boolean): Promise<void> } {
  const documentId = 'documentId' in of ? of.documentId : null
  const projectId = 'projectId' in of ? of.projectId : of.eventsOf
  const read = useCallback(
    () => (documentId === null ? client.call('specs.drawings.list', { params: { orgId, projectId: projectId! } }) : client.call('specs.drawings.ofDocument', { params: { orgId, documentId } })),
    [client, orgId, projectId, documentId],
  )
  const answer = useQuietRead(read, orgId, projectId)
  useAgain(orgId, projectId, () => void answer.reload(true))
  return answer
}

/** The page of a version. A version never changes, so each one is read once while the drawing is open. */
export function useDrawingHtml(client: SpecsClient, orgId: string, drawingId: string, number: number | null): { state: ReadState<string>; again(): void } {
  const [pages] = useState(() => new Map<number, string>())
  const [state, setState] = useState<ReadState<string> & { number: number | null }>({ status: 'loading', number })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (number === null) return
    const known = pages.get(number)
    if (known !== undefined) return setState({ status: 'ready', value: known, number })
    let isOpen = true
    setState({ status: 'loading', number })
    client.call('specs.drawings.html', { params: { orgId, drawingId, number } }).then(
      ({ html }) => {
        pages.set(number, html)
        if (isOpen) setState({ status: 'ready', value: html, number })
      },
      (error: unknown) => {
        if (isOpen) setState({ status: 'error', error, number })
      },
    )
    return () => {
      isOpen = false
    }
  }, [client, orgId, drawingId, number, pages, round])
  // what was asked for before is not this version's
  return { state: state.number === number ? state : { status: 'loading' }, again: () => setRound((now) => now + 1) }
}

/** One key for the same values: what is sent again after an answer that never came is made once. */
export function useRepeatKey(): (values: unknown) => string {
  const last = useRef<{ text: string; key: string } | null>(null)
  return useCallback((values) => {
    const text = JSON.stringify(values)
    if (last.current?.text !== text) last.current = { text, key: createIdempotencyKey() }
    return last.current.key
  }, [])
}
