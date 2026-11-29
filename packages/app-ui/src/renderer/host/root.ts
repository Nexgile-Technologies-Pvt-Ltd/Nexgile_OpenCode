/**
 * What the app's root (AppRoot.tsx) takes from the host (FND-03), apart from the tree, so it can be
 * tested without the screens.
 */
import * as Sentry from '@sentry/react'
import { isWindows } from '../lib/platform'
import { TITLE_BAR_HEIGHT } from '../../shared/window-chrome'
import { getAppHost } from './index'

/**
 * Windows draws its caption buttons over the title row's right end, above the app, so a tooltip
 * or menu that opened up into the row was cut off under them. Floating layers keep below the row:
 * a header button's tooltip opens under it instead. A host without window controls (a browser)
 * has no caption buttons, so nothing is kept clear on any OS.
 */
export function titleRowInsets(windowControls: boolean, windows: boolean = isWindows): { top: number } | null {
  return windowControls && windows ? { top: TITLE_BAR_HEIGHT } : null
}

/**
 * A crash of the whole tree. Sentry's boundary reports it itself when a Sentry client is set up
 * (the desktop host's dual init); any other host's crash reporter gets it here, so it is reported
 * once either way.
 */
export function reportRootCrash(error: unknown, componentStack: string): void {
  if (Sentry.getClient()) return
  getAppHost().crash.captureException(error, { extra: { componentStack } })
}
