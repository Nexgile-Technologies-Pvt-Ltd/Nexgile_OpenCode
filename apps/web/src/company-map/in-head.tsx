/** What a tab puts beside the name of the map, at the end of its line: the one button with which its work begins. */
import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** The place in the head of the page. Null until it is drawn. */
export const HeadPlace = createContext<HTMLElement | null>(null)

export function InHead({ children }: { children: ReactNode }) {
  const place = useContext(HeadPlace)
  return place && createPortal(children, place)
}
