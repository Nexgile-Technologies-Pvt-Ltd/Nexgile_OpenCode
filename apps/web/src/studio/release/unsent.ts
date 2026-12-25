/**
 * What a person writes about a release stays in the tab (STU-8): approving and signing can ask for a new sign-in, which leaves the page. It
 * is there again after it, and gone when it was sent or the tab is closed.
 */
import { useCallback, useState } from 'react'

const PREFIX = 'nexgile.studio.release.'

function kept(name: string): string {
  try {
    return window.sessionStorage.getItem(PREFIX + name) ?? ''
  } catch {
    return ''
  }
}

function keep(name: string, text: string): void {
  try {
    if (text === '') window.sessionStorage.removeItem(PREFIX + name)
    else window.sessionStorage.setItem(PREFIX + name, text)
  } catch {
    // A browser that keeps nothing: the text is in the page only
  }
}

/** `name`: the release or the project, and what the text is for. The component that uses it has the same name as its `key`. */
export function useUnsent(name: string): [text: string, setText: (text: string) => void] {
  const [text, setText] = useState(() => kept(name))
  const change = useCallback((next: string) => {
    keep(name, next)
    setText(next)
  }, [name])
  return [text, change]
}
