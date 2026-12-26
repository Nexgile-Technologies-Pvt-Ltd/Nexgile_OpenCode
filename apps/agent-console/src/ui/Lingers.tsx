/**
 * A part of the page that gives its place to another one together with the focus, such as a button to the question whether it is meant. The element that had the focus stays
 * for a moment after the end, unseen: a screen reader that loses it looks for the next one by itself, and is silent when the page then moves the focus to the same one.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** Until every browser has told the screen reader where the focus is now. */
const MOMENT_MS = 300

export function Lingers({ isShown, children }: { isShown: boolean; children: ReactNode }) {
  const [{ was, isThere, round }, set] = useState({ was: isShown, isThere: isShown, round: 0 })
  // whoever comes back within the moment gets a new one, and not what was left behind
  if (was !== isShown) set({ was: isShown, isThere: true, round: isShown ? round + 1 : round })
  // as it was at its end
  const last = useRef(children)
  if (isShown) last.current = children
  const box = useRef<HTMLDivElement>(null)
  const focused = useRef<Element | null>(null)
  useLayoutEffect(() => {
    if (!isShown && box.current) empty(box.current, focused.current)
  }, [isShown])
  useEffect(() => {
    if (isShown) return
    const timer = setTimeout(() => set((now) => ({ ...now, isThere: false })), MOMENT_MS)
    return () => clearTimeout(timer)
  }, [isShown])
  return (
    (isShown || isThere) && (
      <div key={round} ref={box} onFocus={({ target }) => (focused.current = target)} className={isShown ? 'contents' : 'sr-only'}>
        {last.current}
      </div>
    )
  )
}

/** Nobody shall find a second "Go back" in that moment, or read a key that is shown once. So nothing is left but the element that had the focus. */
function empty(box: Element, focused: Element | null): void {
  const words = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  while (words.nextNode()) if (!focused?.contains(words.currentNode)) words.currentNode.nodeValue = ''
  // hidden and not removed: React may still draw them
  for (const one of box.querySelectorAll<HTMLElement>('*')) if (!one.contains(focused) && !focused?.contains(one)) one.hidden = true
}
