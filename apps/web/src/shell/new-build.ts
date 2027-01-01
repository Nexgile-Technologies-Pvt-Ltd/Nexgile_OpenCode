/**
 * A release takes the files of the one before away. A tab that was open meanwhile runs on, but cannot fetch the next page that somebody
 * opens there: neither the network nor another try helps, only the app loaded anew. `newBuild` tells that apart from a network that is
 * away, by the script that the site's page begins with. `NotLoaded` (`CrashFallback.tsx`) then loads the app again at that address by
 * itself, unless words would be lost with it. It does so as well where nothing was released and every file arrives, while the page still
 * cannot be opened: Safari keeps, for as long as the tab is open, that a file did not arrive which another file needs.
 */
import { Leaving, type LeavingWindow } from '@nexgile/ui/leaving'
import { asksFirst } from './router'

const ENTRY = /<script\b(?=[^>]*\btype="module")[^>]*\bsrc="([^"]+)"/
const RELOADED = 'nexgile.newBuild.reloaded'
const WAIT_MS = 5_000

const ownEntry = () => document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null
const pageOfSite = async (): Promise<string> => {
  const answer = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(WAIT_MS) })
  return answer.ok ? answer.text() : ''
}

/** What the site begins with now: another script than the one that runs here, the same, or it does not answer. */
export type SiteNow = { is: 'new' | 'same'; entry: string } | { is: 'away' }

export async function siteNow(own: string | null = ownEntry(), read: () => Promise<string> = pageOfSite): Promise<SiteNow> {
  try {
    const entry = ENTRY.exec(await read())?.[1]
    return own && entry ? { is: entry === own ? 'same' : 'new', entry } : { is: 'away' }
  } catch {
    return { is: 'away' }
  }
}

/** The script that the site begins with now, when it is not the one that runs here; null when it is, or when the site does not answer. */
export async function newBuild(own?: string | null, read?: () => Promise<string>): Promise<string | null> {
  const site = await siteNow(own, read)
  return site.is === 'new' ? site.entry : null
}

/** True once for each build, or each page of the same build, so that a site that answers with two of them in turn, or without a file, is not loaded for ever. */
export function mayReloadFor(entry: string): boolean {
  try {
    if (sessionStorage.getItem(RELOADED) === entry) return false
    sessionStorage.setItem(RELOADED, entry)
    return true
  } catch {
    return false
  }
}

const keepers = new Set<() => boolean>()

/**
 * `keep` puts away what nobody has sent yet and stands in no box of the page, so that it is there again after the load. It answers
 * whether that was all of it.
 */
export function keepsWords(keep: () => boolean): () => void {
  keepers.add(keep)
  return () => { keepers.delete(keep) }
}

/** Everything that says so with `keepsWords` puts its words away; false when a part of them cannot be kept. */
export const keepWords = (): boolean => [...keepers].map((keep) => keep()).every(Boolean)
// The person loads the page again, or leaves it and comes back: nobody asks them, so their words are there again too
if (typeof window !== 'undefined') window.addEventListener?.('pagehide', () => void keepWords())

/** Whether somebody wrote in a box since the app was loaded. Before that, a box holds only what the app put there: a stored text, or one that it keeps. */
let hasWritten = false
if (typeof document !== 'undefined') {
  document.addEventListener?.('input', ({ target }) => {
    hasWritten ||= target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)
  }, true)
}

/** Whether something that a person wrote is gone when the page is loaded again. */
export function hasWordsToLose(): boolean {
  if (asksFirst() || !keepWords()) return true
  return hasWritten && [...document.querySelectorAll<HTMLElement>('textarea, [contenteditable="true"]')]
    .some((box) => (box instanceof HTMLTextAreaElement ? box.value : box.textContent ?? '').trim() !== '')
}

/** While a link leads the person to another page, the app is not loaded again: that would cancel the link. */
export const leaving = new Leaving(typeof window === 'undefined' ? undefined : (window as LeavingWindow))

export function loadAgain(): void {
  keepWords()
  window.location.reload()
}
