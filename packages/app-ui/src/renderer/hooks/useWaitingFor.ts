import { useCallback } from 'react'
import { useAtomValue } from 'jotai'
import { pendingElicitationsAtom } from '@/atoms/mcp-elicitation'
import { pendingUserQuestionsAtom } from '@/atoms/user-questions'
import type { AppShellContextType } from '@/context/AppShellContext'
import { waitingFor, type WaitingFor } from '@/lib/pending-inputs'

/** Tells for each chat whether it waits for the person, and for what. */
export function useWaitingFor(
  { pendingPermissions: permissions, pendingCredentials: credentials }: Pick<AppShellContextType, 'pendingPermissions' | 'pendingCredentials'>,
): (sessionId: string) => WaitingFor | null {
  const questions = useAtomValue(pendingUserQuestionsAtom)
  const elicitations = useAtomValue(pendingElicitationsAtom)
  return useCallback(
    sessionId => waitingFor(sessionId, { permissions, credentials, questions, elicitations }),
    [permissions, credentials, questions, elicitations],
  )
}
