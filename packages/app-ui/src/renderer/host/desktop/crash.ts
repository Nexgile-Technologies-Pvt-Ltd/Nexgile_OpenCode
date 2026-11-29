/**
 * The desktop host's crash reporter (FND-03): Sentry's Electron renderer SDK with the same dual
 * init the renderer used before the host seam (main.tsx). `sentryInit` from
 * `@sentry/electron/renderer` sends events over Electron IPC to the main process, which holds the
 * DSN and the consent gate (apps/electron/src/main/crash-reporting.ts); `Sentry.init` from
 * `@sentry/react` adds the React error boundary support. `captureConsoleIntegration` turns
 * `console.error` calls into events.
 *
 * Only files under host/desktop/ may import Electron modules (packages/app-ui/README.md, "Hosts").
 */
import { captureException as sentryCaptureException, init as sentryInit } from '@sentry/electron/renderer'
import * as Sentry from '@sentry/react'
import { captureConsoleIntegration } from '@sentry/react'
import type { CrashReporter } from '../types'

type SentryInitOptions = NonNullable<Parameters<typeof sentryInit>[0]>

/** The Sentry functions the reporter calls; tests pass fakes. */
export interface DesktopSentry {
  init: (options: SentryInitOptions, originalInit: typeof Sentry.init) => void
  reactInit: typeof Sentry.init
  captureException: (error: unknown, context?: { tags?: Record<string, string>; extra?: Record<string, unknown> }) => unknown
  captureConsoleIntegration: typeof captureConsoleIntegration
}

const DEFAULT_SENTRY: DesktopSentry = {
  init: sentryInit as DesktopSentry['init'],
  reactInit: Sentry.init,
  captureException: sentryCaptureException,
  captureConsoleIntegration,
}

export function createDesktopCrashReporter(sentry: DesktopSentry = DEFAULT_SENTRY): CrashReporter {
  return {
    // DSN and config are inherited from the main process init. Source map upload is intentionally
    // disabled (see apps/electron/src/main/index.ts).
    init({ beforeSend }) {
      sentry.init(
        {
          integrations: [sentry.captureConsoleIntegration({ levels: ['error'] })],
          beforeSend: ((event: unknown) => beforeSend(event)) as SentryInitOptions['beforeSend'],
        },
        sentry.reactInit,
      )
    },
    captureException(error, context) {
      sentry.captureException(error, context)
    },
  }
}
