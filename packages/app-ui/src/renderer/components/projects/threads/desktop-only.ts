/**
 * Thread actions that need the person's own computer (WEB-05 step 7): Copy wake link (a `nexgilecode://` link only
 * the desktop app opens, for scripts on that computer) and Open trace (Playwright's trace viewer runs there). A host
 * without their methods, the web app (WEB-02's `METHOD_DISPOSITIONS`), leaves the controls out; the desktop offers
 * every method.
 */
import { useHostCapabilities } from '../../../host'

export interface ThreadDesktopActions {
  /** Copy wake link: a thread's More actions, a schedule's row. */
  wakeLink: boolean
  /** Open trace: a recording on a thread's report. */
  openTrace: boolean
}

export function useThreadDesktopActions(): ThreadDesktopActions {
  const { isMethodAvailable } = useHostCapabilities()
  return { wakeLink: isMethodAvailable('threads.getWakeLink'), openTrace: isMethodAvailable('threads.openTrace') }
}
