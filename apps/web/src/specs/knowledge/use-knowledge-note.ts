/** KB-3: a knowledge note as the server has it, read again while it is open: its status, and what the person may do. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgeNoteDocument } from '@nexgile/platform-client'
import type { UnsentHold } from '../editor/unsent-hold'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { KNOWLEDGE_POLL_MS } from './model'

/** How often an open note is read again (its status, and what the person may do). */
const RECHECK_MS = 60_000

export type LoadedNote = { status: 'loading' } | { status: 'ready'; value: KnowledgeNoteDocument } | { status: 'notFound' } | { status: 'ended'; name: string | null } | { status: 'error'; error: unknown }

/** `hold`: a note that is gone stays while its editor holds words that nobody else has. */
export function useKnowledgeNote(client: SpecsClient, orgId: string, documentId: string, hold: Pick<UnsentHold, 'leave' | 'stay'>): { note: LoadedNote; load(again: boolean): Promise<void> } {
  const [note, setNote] = useState<LoadedNote>({ status: 'loading' })
  const round = useRef(0)
  const shown = useRef<LoadedNote['status']>('loading')
  shown.current = note.status

  const load = useCallback(
    async (again: boolean) => {
      const mine = ++round.current
      if (!again) setNote({ status: 'loading' })
      try {
        const value = await client.call('specs.knowledge.note', { params: { orgId, documentId } })
        if (mine !== round.current) return
        hold.stay('note')
        setNote({ status: 'ready', value })
      } catch (error) {
        if (mine !== round.current) return
        const problem = specsProblem(error)
        // read again after the note was open: a 404 now means it was deleted (or the person lost access)
        if (problem.gone) hold.leave('note', () => mine === round.current && setNote((before) => (again ? { status: 'ended', name: before.status === 'ready' ? before.value.file.name : before.status === 'ended' ? before.name : null } : { status: 'notFound' })))
        // a quiet read that fails otherwise keeps what is shown
        else if (!again) setNote({ status: 'error', error })
      }
    },
    [client, documentId, hold, orgId],
  )

  useEffect(() => {
    void load(false)
    const again = () => {
      if (shown.current === 'ready') void load(true)
    }
    const timer = setInterval(again, RECHECK_MS)
    window.addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', again)
    }
  }, [load])

  // while its text is checked and indexed, and until somebody took a secret out of it, the status is read again
  const isOnItsWay = note.status === 'ready' && note.value.file.status !== 'ready'
  useEffect(() => {
    if (!isOnItsWay) return
    const timer = setInterval(() => void load(true), KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [isOnItsWay, load])

  return { note, load }
}
