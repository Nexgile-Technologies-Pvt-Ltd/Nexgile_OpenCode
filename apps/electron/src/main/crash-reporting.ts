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
 * - Reports name the install only by a random crash report ID made when the
 *   user agrees (DSK-08), shown in Settings so they can ask for its reports to
 *   be deleted; turning reports off and on again makes a new one.
 */

import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import {
  getCrashReportInstallId,
  getCrashReportingConsent,
  getCrashReportingDecidedAt,
  setCrashReportingConsent,
  type CrashReportingConsent,
} from '@nexgile/shared/config/storage'

/** Public privacy policy (scripts/build-nexgile-site.ts publishes PRIVACY.md there). */
export const PRIVACY_POLICY_URL = 'https://code.nexgile.com/privacy'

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
  // Outside Electron (tests, scripts) `electron` is the npm package, which downloads the Electron
  // binary when it is missing and says so on stdout
  if (!process.versions.electron) return false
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
  crashReportUserSink?.(getCrashReportId())
}

/** The install's random crash report ID while crash reports are on (DSK-08). */
export function getCrashReportId(): string | undefined {
  if (getConsent() !== 'granted') return undefined
  try {
    return getCrashReportInstallId()
  } catch {
    return undefined
  }
}

let crashReportUserSink: ((id: string | undefined) => void) | undefined

/**
 * Where the crash report ID goes (main/index.ts: `Sentry.setUser`): called now and after each
 * consent change, so the Sentry user is always the current ID and never anything about the machine.
 */
export function setCrashReportUserSink(sink: ((id: string | undefined) => void) | undefined): void {
  crashReportUserSink = sink
  sink?.(getCrashReportId())
}

/** What a report is tagged with (DSK-08). No field names the user, the machine or a folder. */
export interface CrashReportTagInput {
  /** The baked edition (`standard` or `taa`) */
  edition: string
  /** `process.arch` */
  arch: string
  /** `process.platform`; Linux reports also say how the app was installed */
  platform: string
  /** Linux: `readLinuxPackageType()` */
  packageType?: string
  updateChannel?: string
  /** The default AI connection; null when there is none. Left out before config is read */
  connection?: {
    authType?: string
    providerType?: string
    baseUrl?: string | null
    customEndpoint?: unknown
    defaultModel?: string | null
  } | null
  workspaceCount?: number
}

/**
 * The tags set on the main process's Sentry scope. The model id of a connection with a custom
 * endpoint is sent as `custom`: such ids are typed by the user and can name a company's deployment.
 */
export function buildCrashReportTags(input: CrashReportTagInput): Record<string, string> {
  const tags: Record<string, string> = { edition: input.edition, arch: input.arch }
  if (input.platform === 'linux') tags.packageType = input.packageType ?? 'unknown'
  if (input.updateChannel) tags.updateChannel = input.updateChannel
  if (input.connection !== undefined) {
    const connection = input.connection
    const custom = !!(connection?.baseUrl || connection?.customEndpoint)
    tags.authType = connection?.authType ?? 'unknown'
    tags.providerType = connection?.providerType ?? 'unknown'
    tags.hasCustomEndpoint = String(custom)
    tags.model = custom ? 'custom' : (connection?.defaultModel || 'default')
  }
  if (input.workspaceCount !== undefined) tags.workspaceCount = String(input.workspaceCount)
  return tags
}

/**
 * Puts the tags as they are now on an event before it is sent. The main process reads the default AI
 * connection at start, but onboarding and Settings change it while the app runs, so without this a report
 * from that same session names the connection the app started with: `model: default` and
 * `providerType: unknown` after a first run, though the user has since set up a custom endpoint. When
 * `current` is null (config not read yet) or fails, the tags set at start stay.
 */
export function refreshCrashReportTags(event: { tags?: { [key: string]: unknown } }, current: (() => Record<string, string>) | null): void {
  if (!current) return
  try {
    event.tags = { ...event.tags, ...current() }
  } catch {
    // The tags set at start stay
  }
}

const LINUX_PACKAGE_TYPES = new Set(['deb', 'rpm', 'pacman'])

/**
 * How the Linux app was installed: `deb`, `rpm` or `pacman` from the `resources/package-type` file
 * electron-builder writes into those packages (the file electron-updater reads), `AppImage` when
 * running from one, else `none` (an unpacked or development build).
 */
export function readLinuxPackageType(resourcesPath: string | undefined, env: Record<string, string | undefined> = process.env): string {
  const file = resourcesPath ? join(resourcesPath, 'package-type') : undefined
  if (file && existsSync(file)) {
    try {
      const type = readFileSync(file, 'utf8').trim()
      return LINUX_PACKAGE_TYPES.has(type) ? type : 'other'
    } catch {
      return 'unknown'
    }
  }
  return env.APPIMAGE ? 'AppImage' : 'none'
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
  /** The crash report ID, only while reports are on (DSK-08) */
  crashReportId?: string
}

export function getCrashReportingStatus(): CrashReportingStatus {
  const crashReportId = getCrashReportId()
  return {
    consent: getConsent(),
    available: getCrashReportingDsn() !== undefined,
    privacyPolicyUrl: PRIVACY_POLICY_URL,
    ...(crashReportId ? { crashReportId } : {}),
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

/** What endCrashReportingSession needs of Electron's `app`. */
export interface WillQuitSource {
  listeners(event: 'will-quit'): Function[]
}

/**
 * Ends this run's release-health session before the app's own `app.exit()` (DSK-16).
 *
 * Sentry ends the main process's session on `will-quit`, and its handler then exits the app. The app's
 * `before-quit` stops the quit, cleans up and calls `app.exit()`, which never emits `will-quit`: every quit left
 * the session open on disk, and the next start reported it as "abnormal" (one error added), so release health
 * never saw a clean exit and lost the end of every run the user did not start again. This calls the `will-quit`
 * listeners (Sentry's is the only one) with an event nothing else has stopped, and waits at most `timeoutMs`: the
 * handler ends the session, sends it (Sentry's own two-second flush) and exits. Without a DSN there is no listener and
 * it returns at once.
 */
export async function endCrashReportingSession(app: WillQuitSource, timeoutMs = 3_000): Promise<void> {
  const handlers = app.listeners('will-quit')
  if (handlers.length === 0) return
  const event = {
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true
    },
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.allSettled(handlers.map(handler => Promise.resolve().then(() => handler(event)))),
    new Promise<void>(resolve => {
      timer = setTimeout(resolve, timeoutMs)
    }),
  ])
  if (timer) clearTimeout(timer)
}
