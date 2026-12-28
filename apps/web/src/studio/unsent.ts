/**
 * What a person wrote in a form of Studio and did not send. It stays in the tab, so that it is there again after another page, a reload, a
 * new sign-in and a session that ended by itself. It goes when it was sent, when the person takes it back, when they sign out
 * (`security/clear-browser-data.ts`), and with the tab. Files have drafts of their own (`code/kept-drafts.ts`).
 *
 * The name of each holds the person, so that nobody else who signs in here is shown it.
 */
import { useCallback, useState } from 'react'
import { STUDIO_UNSENT_PREFIX } from '../security/clear-browser-data'
import { sessionStore } from '../shell/session'

const nameOf = (place: string) => `${STUDIO_UNSENT_PREFIX}${sessionStore.snapshot().session?.user.id ?? ''}.${place}`

/** Null: nothing is kept there. `isOne`: a tab that is open since an older version of the page may have kept it in another form. */
export function unsentOf<T>(place: string, isOne: (kept: unknown) => kept is T): T | null {
  try {
    const kept: unknown = JSON.parse(window.sessionStorage.getItem(nameOf(place)) ?? 'null')
    return isOne(kept) ? kept : null
  } catch {
    return null
  }
}

/** Null: there is nothing to keep any more. */
export function keepUnsent(place: string, what: unknown): void {
  try {
    // What stood there goes first: when the new words find no room, the old ones must not come back in their place
    window.sessionStorage.removeItem(nameOf(place))
    if (what !== null) window.sessionStorage.setItem(nameOf(place), JSON.stringify(what))
  } catch {
    // A browser that keeps nothing: the words are in the page only
  }
}

export const isText = (kept: unknown): kept is string => typeof kept === 'string'
export const isGroup = (kept: unknown): kept is Record<string, unknown> => typeof kept === 'object' && kept !== null && !Array.isArray(kept)
/** Each field with what was typed into it. */
export const isTyped = (kept: unknown): kept is Record<string, string> => isGroup(kept) && Object.values(kept).every(isText)

/** One text. The component that uses it has the same name as its `key`. `was`: what the form shows before anybody types, which is not kept. */
export function useUnsentText(place: string, was = ''): [text: string, setText: (text: string) => void] {
  const [text, setText] = useState(() => unsentOf(place, isText) ?? was)
  const change = useCallback((next: string) => {
    keepUnsent(place, next === was ? null : next)
    setText(next)
  }, [place, was])
  return [text, change]
}
