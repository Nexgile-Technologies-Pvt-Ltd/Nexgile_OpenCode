import { navigate, routes } from '@/lib/navigate'
import { dispatchFocusInputEvent } from '@/components/app-shell/input/focus-input-events'
import type { Message } from '../../../shared/types'

export type ErrorMessageAction = NonNullable<Message['errorActions']>[number]

export interface HandleErrorMessageActionOptions {
  sessionId?: string
  /** What went wrong: it decides which settings page repairs it. */
  errorCode?: string
  onOpenUrl?: (url: string) => void
  onOpenSettings?: () => void
  /** Sign in again: the connections and their sign-in live in Settings → AI. */
  onReauthenticate?: () => void
  onRetryFocus?: (detail?: { sessionId?: string }) => void
  onRetry?: () => void
}

/**
 * The settings page that repairs an error: a key, a bill, a model or a data policy belongs to an AI
 * connection (Settings → AI); the network proxy is on the first page.
 */
function settingsRouteFor(errorCode: string | undefined) {
  return errorCode === 'proxy_error' ? routes.view.settings() : routes.view.settings('ai')
}

/**
 * Execute an error-message action using the app's canonical handlers.
 *
 * Retry intentionally routes through the session-scoped focus event system
 * instead of querying the DOM, which is fragile in multi-panel mode and
 * no longer matches the RichTextInput implementation.
 */
export function handleErrorMessageAction(
  action: ErrorMessageAction,
  {
    sessionId,
    errorCode,
    onOpenUrl,
    onOpenSettings = () => navigate(settingsRouteFor(errorCode)),
    onReauthenticate = () => navigate(routes.view.settings('ai')),
    onRetryFocus = dispatchFocusInputEvent,
    onRetry,
  }: HandleErrorMessageActionOptions = {},
): void {
  if (action.action === 'open_url') {
    if (action.url && onOpenUrl) {
      onOpenUrl(action.url)
    }
    return
  }

  if (action.action === 'settings') {
    onOpenSettings()
    return
  }

  if (action.action === 'reauth') {
    onReauthenticate()
    return
  }

  if (action.action === 'retry') {
    if (onRetry) {
      onRetry()
    } else {
      onRetryFocus({ sessionId })
    }
  }
}
