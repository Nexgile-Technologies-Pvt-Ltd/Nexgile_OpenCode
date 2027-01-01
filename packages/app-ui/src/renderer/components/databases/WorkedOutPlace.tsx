/** Where "How it was worked out" of an answer opens (ACR-3): the panel beside the chat in which the answer stands. An answer outside of such a page has no button for it. */
import * as React from 'react'
import { useSetAtom } from 'jotai'
import { showWorkedOutAtom } from '@/atoms/worked-out'

const ShowWorkedOut = React.createContext<((id: string) => void) | null>(null)

export const useShowWorkedOut = (): ((id: string) => void) | null => React.useContext(ShowWorkedOut)

/** `onOpen`: what stands in the place of that panel makes room for it. */
export function WorkedOutPlace({ dockId, onOpen, children }: { dockId: string; onOpen?: () => void; children: React.ReactNode }) {
  const show = useSetAtom(showWorkedOutAtom)
  const open = React.useCallback((id: string) => {
    onOpen?.()
    show({ dockId, id })
  }, [show, dockId, onOpen])
  return <ShowWorkedOut.Provider value={open}>{children}</ShowWorkedOut.Provider>
}
