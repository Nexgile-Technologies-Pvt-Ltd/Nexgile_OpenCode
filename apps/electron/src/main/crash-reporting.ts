/**
 * Crash reporting: Nexgile-owned Sentry project, opt-in only (issue #8).
 *
 * - The DSN comes from `NEXGILE_SENTRY_DSN`, baked in at build time by
 *   scripts/electron-build-main.ts. Builds without it never contact Sentry.
 * - Nothing leaves the machine unless the user said yes. Every envelope the
 *   main-process Sentry client would send (main errors, renderer errors that
 *   arrive over IPC, native minidumps, release-health sessions) goes through
 *   `consentGatedTransport`, which drops it while consent is not 'granted'.
 *   Dropped envelopes are not queued, so saying yes later does not upload
 *   anything captured before.
 * - The user is asked once (renderer `CrashReportingConsentPrompt`) and can
 *   change the answer in Settings > App > Privacy.
 */

import { getCrashReportingConsent, getCrashReportingDecidedAt, setCrashReportingConsent, type CrashReportingConsent } from '@nexgile/shared/config/storage'

/** Public privacy policy, linked from the consent prompt and Settings. */
export const PRIVACY_POLICY_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/PRIVACY.md'

/** Read once at startup; `setConsent` keeps it current for the transport gate. */
let currentConsent: CrashReportingConsent | null = null
/** Epoch ms of the user's choice; breadcrumbs older than an opt-in are not sent. */
let consentDecidedAt: number | undefined

/**
 * The Nexgile Sentry DSN for this build, or undefined when crash reporting is not configured.
 *
 * Release builds use the value esbuild baked in from NEXGILE_SENTRY_DSN. Unpackaged
 * (development) builds may also set it at runtime, so developers and end-to-end tests
 * can point the app at a test Sentry project or a local stand-in. The runtime lookup
 * uses a computed key so esbuild's define does not replace it.
 */
export function getCrashReportingDsn(
  env: Record<string, string | undefined> = process.env,
  options: { baked?: string; isPackaged?: boolean } = {},
): string | undefined {
  const baked = (options.baked ?? process.env.NEXGILE_SENTRY_DSN ?? '').trim()
  if (baked) return baked
  const isPackaged = options.isPackaged ?? isPackagedApp()
  if (isPackaged) return undefined
  const runtime = env[RUNTIME_DSN_KEY]?.trim()
  return runtime ? runtime : undefined
}

const RUNTIME_DSN_KEY = ['NEXGILE', 'SENTRY', 'DSN'].join('_')

function isPackagedApp(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('electron') as typeof import('electron')).app?.isPackaged === true
  } catch {
    return false
  }
}

export function getConsent(): CrashReportingConsent {
  if (currentConsent === null) {
    try {
      currentConsent = getCrashReportingConsent()
      consentDecidedAt = getCrashReportingDecidedAt()
    } catch {
      currentConsent = 'unset'
    }
  }
  return currentConsent
}

/** True only after the user explicitly opted in. */
export function isCrashReportingAllowed(): boolean {
  return getConsent() === 'granted'
}

/** Persist the user's choice and apply it to the running Sentry client immediately. */
export function setConsent(consent: 'granted' | 'denied'): void {
  const now = Date.now()
  setCrashReportingConsent(consent, now)
  currentConsent = consent
  consentDecidedAt = now
}

interface BreadcrumbCarrier {
  breadcrumbs?: Array<{ timestamp?: number }>
}

/**
 * Remove breadcrumbs recorded before the user opted in, so a report never
 * carries activity from the time crash reports were off. Breadcrumb
 * timestamps are in seconds.
 */
export function dropBreadcrumbsBeforeConsent<E extends BreadcrumbCarrier>(event: E, decidedAt: number | undefined = consentDecidedAt): E {
  if (!event.breadcrumbs || decidedAt === undefined) return event
  const cutoffSeconds = decidedAt / 1000
  event.breadcrumbs = event.breadcrumbs.filter(crumb => typeof crumb.timestamp === 'number' && crumb.timestamp >= cutoffSeconds)
  return event
}

/** For tests: forget the cached consent so the next read goes to config. */
export function resetConsentCacheForTests(): void {
  currentConsent = null
  consentDecidedAt = undefined
}

export interface CrashReportingStatus {
  consent: CrashReportingConsent
  /** False when this build has no Nexgile DSN, so nothing could be sent anyway. */
  available: boolean
  privacyPolicyUrl: string
}

export function getCrashReportingStatus(): CrashReportingStatus {
  return {
    consent: getConsent(),
    available: getCrashReportingDsn() !== undefined,
    privacyPolicyUrl: PRIVACY_POLICY_URL,
  }
}

interface GateableTransport {
  send(envelope: never): PromiseLike<unknown>
  flush(timeout?: number): PromiseLike<boolean>
}

/**
 * Wrap a Sentry transport factory so that envelopes are only sent while
 * `isAllowed()` is true. Otherwise they are dropped (not stored offline).
 */
export function consentGatedTransport<O, T extends GateableTransport>(
  makeTransport: (options: O) => T,
  isAllowed: () => boolean = isCrashReportingAllowed,
): (options: O) => T {
  return (options: O) => {
    const inner = makeTransport(options)
    const gated: GateableTransport = {
      send: (envelope: never) => (isAllowed() ? inner.send(envelope) : Promise.resolve({})),
      flush: (timeout?: number) => inner.flush(timeout),
    }
    return gated as T
  }
}
