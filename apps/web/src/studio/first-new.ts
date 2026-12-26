import { useCallback, useEffect, useRef, type MouseEvent, type RefObject } from 'react'
import { focusLater, type TakeFocus } from './meanwhile'

/**
 * For "Show more" where its button is a line of the list, or is not a button like the others (`MoreButton` is the one that stands after a list).
 * Its press gives the focus to the first entry that came: whoever hears the page goes on reading there, and does not only hear that the button
 * can be pressed again. Whoever used something else while the entries were read stays there. `list` has the entries as its children, and may
 * have the button as its last one.
 */
export function useFirstNew<List extends HTMLElement>(): [list: RefObject<List>, more: (act: () => void) => (event: MouseEvent<HTMLElement>) => void] {
  const list = useRef<List>(null)
  const asked = useRef<{ place: number; button: Element; focus: TakeFocus } | null>(null)
  // After every drawing: the entries come with the press, or with an answer, or with the second try after an error
  useEffect(() => {
    const entry = asked.current && list.current?.children[asked.current.place]
    if (!asked.current || !entry || entry === asked.current.button) return
    const { focus } = asked.current
    asked.current = null
    const start = entry.querySelector<HTMLElement>(':is(h3, h4, h5)[tabindex="-1"]') ?? (entry as HTMLElement)
    if (!start.hasAttribute('tabindex')) start.tabIndex = -1
    focus(start)
  })
  const more = useCallback((act: () => void) => ({ currentTarget: button }: MouseEvent<HTMLElement>) => {
    const place = [...(list.current?.children ?? [])].indexOf(button)
    asked.current = { place: place >= 0 ? place : list.current?.children.length ?? 0, button, focus: focusLater(button) }
    act()
  }, [])
  return [list, more]
}
