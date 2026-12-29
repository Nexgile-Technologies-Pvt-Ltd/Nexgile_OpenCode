/**
 * The pages that this tab has shown, by their address (QAL). A page of the platform that is not there and one that a person may not open say
 * the same, "Page not found". One that stood on the screen a moment ago may say more: its name, and that somebody deleted it or took the
 * access away. Whoever reads that knew the page already, so it tells them nothing new. The names go with the page load, and so with a sign-out.
 */
import { useEffect } from 'react'
import { useShellPath } from './router'

/** More addresses than this nobody goes back to. */
const PAGES_MAX = 200
const shown = new Map<string, string>()

export function rememberPage(path: string, name: string): void {
  shown.delete(path)
  shown.set(path, name)
  if (shown.size > PAGES_MAX) shown.delete(shown.keys().next().value!)
}

/** The name under which the page of this address stood in this tab; null when it did not. */
export const nameOfShown = (path: string): string | null => shown.get(path) ?? null

/** The page of this address is on the screen under this name. Null or undefined: it is not read yet, or there is none. */
export function useShownAs(name: string | null | undefined): void {
  const path = useShellPath()
  useEffect(() => {
    const words = name?.trim()
    if (words) rememberPage(path, words)
  }, [name, path])
}

/** The same for a page whose name is known only where it is drawn. */
export function ShownAs({ name }: { name: string | null | undefined }): null {
  useShownAs(name)
  return null
}

export function forgetShownForTests(): void {
  shown.clear()
}
