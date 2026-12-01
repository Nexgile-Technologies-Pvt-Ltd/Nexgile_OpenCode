/**
 * The filter every crash report passes before it leaves the app (FND-03): `mountApp` hands it to
 * the host's `CrashReporter.init`. Moved unchanged from the desktop entry (main.tsx): it drops
 * known-harmless console messages and removes secrets from request headers and breadcrumbs, with
 * the redaction the main process uses too (@nexgile/shared/utils/redaction).
 */
import { redactEventInPlace, redactSensitiveHeadersInPlace, redactSensitiveKeysInPlace, type EventRedactionContext } from '@nexgile/shared/utils/redaction'

// Known-harmless console messages that should NOT be sent to Sentry.
// These are dev-mode noise or expected warnings that aren't actionable.
export const IGNORED_CONSOLE_PATTERNS = [
  // React StrictMode dev warnings about non-boolean DOM attributes
  'Received `true` for a non-boolean attribute',
  'Received `false` for a non-boolean attribute',
  // Duplicate Shiki theme registration (expected on HMR reload)
  'theme name already registered',
]

interface CrashEventShape {
  message?: string
  exception?: { values?: Array<{ value?: string }> }
  request?: { headers?: Record<string, string> }
  breadcrumbs?: Array<{ data?: Record<string, unknown> }>
}

/**
 * What the renderer knows of who runs the app (DSK-08): the home folder, once the host gave it
 * (`mountApp`). The OS user name is known only to the main process, whose `beforeSend` every
 * renderer event passes as well.
 */
let redaction: EventRedactionContext = {}

export function setCrashRedactionContext(context: EventRedactionContext): void {
  redaction = { ...context }
}

/** The `beforeSend` of the app's crash reports: `null` drops the event. */
export function crashBeforeSend(input: unknown): unknown | null {
  const event = input as CrashEventShape
  // Drop events matching known-harmless console patterns to avoid Sentry quota waste
  const message = event.message || event.exception?.values?.[0]?.value || ''
  if (IGNORED_CONSOLE_PATTERNS.some((pattern) => message.includes(pattern))) {
    return null
  }

  // Scrub sensitive data (shared logic with the main process hook).
  // The header scrub was previously missing here — renderer drift, fixed
  // by moving both hooks onto @nexgile/shared/utils redaction.ts.
  if (event.request?.headers) {
    redactSensitiveHeadersInPlace(event.request.headers)
  }
  if (event.breadcrumbs) {
    for (const breadcrumb of event.breadcrumbs) {
      if (breadcrumb.data) {
        redactSensitiveKeysInPlace(breadcrumb.data)
      }
    }
  }

  // The home folder, credentials in text and the person's words (DSK-08)
  return redactEventInPlace(event, redaction)
}
