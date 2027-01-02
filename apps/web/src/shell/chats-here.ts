import { useEffect, useState } from 'react'
import { hasChats } from '../security/clear-browser-data'

/** Whether this browser has chats of the person that are nowhere else: whoever leaves the computer to others can delete them with the sign-out. Asked once, when what offers it opens. */
export function useChatsHere(person: string | undefined): boolean {
  const [isThere, setThere] = useState(false)
  useEffect(() => {
    let isOpen = true
    if (person !== undefined) void hasChats(person).then(is => { if (isOpen) setThere(is) })
    return () => { isOpen = false }
  }, [person])
  return isThere
}
