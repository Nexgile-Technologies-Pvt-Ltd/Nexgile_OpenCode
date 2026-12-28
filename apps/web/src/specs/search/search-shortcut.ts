import { useEffect, useRef } from 'react'
import { isMac } from '@/lib/platform'
import { isSearchShortcut } from './model'

/** Ctrl+Shift+F anywhere in Specs, before the editor sees it. */
export function useSearchShortcut(run: () => void): void {
  const latest = useRef(run)
  useEffect(() => void (latest.current = run))
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSearchShortcut(event, isMac)) return
      event.preventDefault()
      event.stopPropagation()
      latest.current()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])
}
