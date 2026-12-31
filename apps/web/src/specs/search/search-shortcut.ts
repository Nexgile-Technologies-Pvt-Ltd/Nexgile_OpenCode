import { useEffect, useRef } from 'react'
import { isMac } from '@/lib/platform'
import { isSearchShortcut } from './model'

/** How many searches stand in the window's header now: the keys are theirs then, and a page's own answer to them rests. */
let inHeader = 0

/** Ctrl+Shift+F anywhere in Specs, before the editor sees it. */
export function useSearchShortcut(run: () => void, isOfHeader = false): void {
  const latest = useRef(run)
  useEffect(() => void (latest.current = run))
  useEffect(() => {
    if (isOfHeader) inHeader += 1
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSearchShortcut(event, isMac) || (inHeader > 0 && !isOfHeader)) return
      event.preventDefault()
      event.stopPropagation()
      latest.current()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      if (isOfHeader) inHeader -= 1
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [isOfHeader])
}
