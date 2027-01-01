/**
 * Where "How it was worked out" of an answer opens (ACR-3): the panel beside the chat in which the answer stands. An answer outside of such a page has no button for it, so the
 * button comes from here, inside of the page, and not from `DatabaseAnswers`, which stands around the whole app and knows no page.
 */
import * as React from 'react'
import { useSetAtom } from 'jotai'
import { DataAnswerWorkedOutContext } from '@nexgile/ui'
import { showWorkedOutAtom } from '@/atoms/worked-out'
import { useDatabasesOffered } from '@/host'

/** `onOpen`: what stands in the place of that panel makes room for it. */
export function WorkedOutPlace({ dockId, onOpen, children }: { dockId: string; onOpen?: () => void; children: React.ReactNode }) {
  const set = useSetAtom(showWorkedOutAtom)
  const isOffered = useDatabasesOffered()
  const workedOut = React.useMemo(() => (isOffered
    ? { show: (id: string) => { onOpen?.(); set({ dockId, id }) } }
    : null), [isOffered, set, dockId, onOpen])
  return <DataAnswerWorkedOutContext.Provider value={workedOut}>{children}</DataAnswerWorkedOutContext.Provider>
}
