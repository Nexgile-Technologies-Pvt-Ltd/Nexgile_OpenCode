/** Words that are not stored yet. */
import { useEffect } from 'react'
import { loadLeaveDialog } from '../../shell/LeaveQuestion'
import { holdPage } from '../../shell/unsaved'

/**
 * The browser asks before the tab goes, and the app before a link or Back leaves the page. `about`: what would be lost, when it is no text.
 * `part`: the part of the query that says what is open, where the page has one: with another value of it the words are lost too.
 */
export function useUnsaved(isDirty: boolean, about?: string, part?: string): void {
  useEffect(() => {
    if (!isDirty) return
    return holdUntil(about, part === undefined ? [] : [part])
  }, [isDirty, about, part])
}

/** The same for what is no component: from now on, until what it answers is called. */
export function holdUntil(about?: string, inQuery: readonly string[] = []): () => void {
  loadLeaveDialog().catch(() => {})
  return holdPage(about, inQuery)
}

/** For a page that has its words again when the person comes back to it: only the browser asks, before the tab goes. */
export function useUnsavedInTab(isDirty: boolean): void {
  useEffect(() => {
    if (!isDirty) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [isDirty])
}

/** For a tab of the settings with a Save button: who chose something and goes on without Save would think that it is set. */
export const useUnsavedSettings = (isDirty: boolean): void => useUnsaved(isDirty, 'specs.project.settings.leaving')
