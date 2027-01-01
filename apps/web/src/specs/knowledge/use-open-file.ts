/** KNW-1: the file that is open in the middle, kept as it is now: while it is read, and when somebody else changes it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgeFile, KnowledgeFileDetail, PlatformClient } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { codeOf } from '../../shell/errors'
import type { UnsentHold } from '../editor/unsent-hold'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { KNOWLEDGE_POLL_MS, KNOWLEDGE_SCANS_POLL_MS, stillReading, stillWorking } from './model'
import { isBeingWrittenDown } from './recordings-model'

/** What no event tells of: another day began, and the file does not hold any more. */
const RECHECK_MS = 60_000

export type OpenFile =
  | { state: 'loading' }
  | { state: 'failed'; error: unknown }
  /** Not there for this person, now or any more; `name` when it was open just now. */
  | { state: 'gone'; name: string | null }
  | { state: 'ready'; detail: KnowledgeFileDetail }

export interface OpenFileState {
  /** Null: no file is open. */
  open: OpenFile | null
  /** It is this now, as an action answered. An answer about a file that is no longer open changes nothing. */
  put(file: KnowledgeFile): void
  /** Reads the file that is open when it is called, also from an action that began while another one was. */
  reread(): Promise<void>
}

/** `hold`: a note that somebody deleted stays while its editor holds words that nobody else has. */
export function useOpenFile(client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string, fileId: string | null, hold?: Pick<UnsentHold, 'leave' | 'stay'>): OpenFileState {
  const [held, setHeld] = useState<{ fileId: string | null; file: OpenFile }>({ fileId: null, file: { state: 'loading' } })
  const turn = useRef(0)
  // the file of the address before is never shown under the new one
  const file = held.fileId === fileId ? held.file : ({ state: 'loading' } as const)

  const read = useCallback(
    async (isNew: boolean) => {
      if (fileId === null) return
      const mine = ++turn.current
      const show = (next: (now: OpenFile) => OpenFile) => mine === turn.current && setHeld((now) => ({ fileId, file: next(now.fileId === fileId ? now.file : { state: 'loading' }) }))
      if (isNew) show(() => ({ state: 'loading' }))
      try {
        const detail = await client.call('specs.knowledge.get', { params: { orgId, fileId } })
        if (mine === turn.current) hold?.stay('file')
        show(() => ({ state: 'ready', detail }))
      } catch (error) {
        if (codeOf(error) === 'not_found') {
          const leave = () => void show((now) => ({ state: 'gone', name: now.state === 'ready' ? now.detail.file.name : now.state === 'gone' ? now.name : null }))
          if (hold && mine === turn.current) hold.leave('file', leave)
          else leave()
          // a quiet read that fails keeps what is shown
        } else show((now) => (now.state === 'ready' ? now : { state: 'failed', error }))
      }
    },
    [client, orgId, fileId, hold],
  )
  useEffect(() => {
    void read(true)
    return () => {
      turn.current += 1
    }
  }, [read])

  // an action answers when it is done, and somebody may have gone to another file by then
  const latest = useRef({ fileId, read })
  latest.current = { fileId, read }
  const reread = useCallback(() => latest.current.read(false), [])
  const known = file.state === 'ready' ? file.detail.file : null
  // KNW-3: of what only the person sees nothing is told in the project. One that somebody deleted may be brought back a moment later.
  const toldIn = known ? (known.private ? known.projectId : projectId) : file.state === 'gone' ? projectId : null
  useProjectEvents(orgId, toldIn, useCallback(() => void reread(), [reread]))
  usePeriodicRefresh(() => known && void reread(), RECHECK_MS)
  const wait = !known ? null : stillWorking([known]) ? (isBeingWrittenDown(known) ? KNOWLEDGE_SCANS_POLL_MS : KNOWLEDGE_POLL_MS) : stillReading(known) ? KNOWLEDGE_SCANS_POLL_MS : null
  useEffect(() => {
    if (wait === null) return
    const timer = setInterval(() => void reread(), wait)
    return () => clearInterval(timer)
  }, [wait, reread])

  const put = useCallback(
    (next: KnowledgeFile) => {
      if (next.id !== latest.current.fileId) return
      setHeld((now) => (now.fileId === next.id && now.file.state === 'ready' ? { ...now, file: { state: 'ready', detail: { ...now.file.detail, file: next } } } : now))
      // its versions and who can read it come with the file; what was asked for before this change is older than it
      void reread()
    },
    [reread],
  )
  return { open: fileId === null ? null : file, put, reread }
}
