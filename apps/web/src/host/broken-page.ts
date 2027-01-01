/**
 * Tells the service that a page of ours broke in this browser. Its log then has one line with the kind of the mistake and its place in our files, and the
 * person gets the number of that line (docs/cloud/observability.md#a-page-that-broke-in-a-browser).
 *
 * In an installation of a company's own it stays with that company, and goes always. In Nexgile's cloud it goes when the person has said yes to reports of crashes.
 */
import { hearMistakes, mistakeOf, toldOnce } from '@nexgile/ui/broken-page'
import { rememberRequestId } from '../shell/last-request-id'
import { platform } from '../shell/platform'
import { sessionStore } from '../shell/session'
import { crashRouteOf, releaseOfApp } from './crash'
import { webCrashReporter } from './shell-host'

const files = (): string => `${window.location.origin}/assets/`

const tell = toldOnce(async (broken: { page: string; error: string; at: string | null; isGone: boolean }) => {
  const { number } = await platform.call('me.broken_page', { body: { ...broken, release: releaseOfApp() } })
  // "Report a problem" in the Help menu has it then
  rememberRequestId(number)
  return number
})

/** The number of the line in the log, or null when nothing was told. `isGone`: the page does not stand any more. */
export async function tellBrokenPage(error: unknown, { isGone }: { isGone: boolean }): Promise<string | null> {
  const { session } = sessionStore.snapshot()
  if (!session || !(session.isSingleOrg || webCrashReporter.isWanted)) return null
  return tell({ page: crashRouteOf(window.location.pathname).pattern, ...mistakeOf(error, files()), isGone })
}

/** What broke in a page that still stands. */
export const hearBrokenPages = (): void => hearMistakes(files(), (error) => void tellBrokenPage(error, { isGone: false }))
