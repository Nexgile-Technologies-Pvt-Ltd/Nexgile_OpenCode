/**
 * Update failures reach the team (DSK-05 step 9): auto-update.ts hands each electron-updater error to the reporter that
 * index.ts installs (Sentry's captureException), tagged with the stage it failed at and the version being fetched, so a
 * release whose updates fail everywhere shows up in Sentry instead of only in users' logs.
 *
 * The reporter goes through the consent-gated transport (crash-reporting.ts): nothing is sent without consent. Before
 * that, this file removes what an updater message can carry about the user: query strings of URLs (a feed or download
 * URL may hold tokens), the home folder and the user name as a path segment.
 */
import { homedir, userInfo } from 'os'

/** `verify`: the app's own check of a download against the release's signed SHA256SUMS (DSK-15). */
export type UpdateStage = 'check' | 'download' | 'verify' | 'install'

/** A type, not an interface, so it fits Sentry's `tags: Record<string, string>` (an interface has no index signature). */
export type UpdateErrorTags = {
  'update.stage': UpdateStage
  /** The version being fetched, or `unknown` (a failed check has none). */
  'update.version': string
  /** Why a download failed the check of stage `verify` (update-verify.ts VerifyFailure). */
  'update.reason'?: string
}

/**
 * `level: 'warning'` is a failed check of a download (DSK-15), reported as a message (Sentry's captureMessage); every
 * other report is an error (captureException).
 */
export type UpdateErrorReporter = (error: Error, context: { tags: UpdateErrorTags; level?: 'warning' }) => void

export interface ScrubIdentity {
  home?: string
  user?: string
}

function currentIdentity(): ScrubIdentity {
  let user: string | undefined
  try {
    user = userInfo().username
  } catch {
    user = undefined
  }
  return { home: homedir(), user }
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `text` without URL query strings, the home folder (as `~`) and the user name as a path segment (as `<user>`). */
export function scrubUpdateText(text: string, who: ScrubIdentity = currentIdentity()): string {
  // A query ends at whitespace, a fragment, a quote or a closing bracket (`(see https://h/x?t=1)`)
  let out = text.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>()[\]]*)\?[^\s#"'<>()[\]]*/gi, '$1')
  const home = who.home?.replace(/[\\/]+$/, '')
  if (home && home.length > 1) {
    for (const variant of new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')])) {
      out = out.replace(new RegExp(`${escapeRegExp(variant)}(?![A-Za-z0-9._-])`, 'gi'), '~')
    }
  }
  if (who.user && who.user.length > 1) {
    out = out.replace(new RegExp(`(^|[\\\\/])${escapeRegExp(who.user)}(?=[\\\\/]|$)`, 'gim'), '$1<user>')
  }
  return out
}

/** A copy of the error with its message and stack scrubbed; the name and electron-updater's `code` are kept. */
export function scrubUpdateError(error: unknown, who: ScrubIdentity = currentIdentity()): Error {
  const source = error instanceof Error ? error : new Error(String(error))
  const scrubbed = new Error(scrubUpdateText(source.message, who))
  scrubbed.name = source.name
  scrubbed.stack = source.stack ? scrubUpdateText(source.stack, who) : undefined
  const code = (source as { code?: unknown }).code
  if (typeof code === 'string') (scrubbed as Error & { code?: string }).code = code
  return scrubbed
}

/** Errors of a finished download: its checksum (electron-updater's sha512) or, on Windows, its publisher. */
const DOWNLOAD_CHECK_FAILURE = /\b(ERR_CHECKSUM_MISMATCH|ERR_UPDATER_INVALID_SIGNATURE)\b|checksum mismatch|not signed by the application owner/i

/** The stage an updater error happened at, from the download state when it fired and the error itself. */
export function updateErrorStage(error: unknown, downloadState: string): UpdateStage {
  if (downloadState === 'installing') return 'install'
  const code = (error as { code?: unknown } | null)?.code
  const text = `${typeof code === 'string' ? code : ''} ${error instanceof Error ? error.message : String(error)}`
  if (downloadState === 'downloading' || DOWNLOAD_CHECK_FAILURE.test(text)) return 'download'
  return 'check'
}

/** The message of a failed check of a download (DSK-15): the same for every failure, so Sentry groups them. */
export const UPDATE_VERIFY_FAILED_MESSAGE = 'update verification failed'

/**
 * Report a download that failed the app's check against the signed SHA256SUMS (DSK-15): a warning tagged with the
 * stage, version and reason. The check's detail (file names, hashes, a path) stays in the user's log. Never throws.
 */
export function reportUpdateVerifyFailure(
  report: UpdateErrorReporter | null,
  context: { version: string | null | undefined; reason: string },
): void {
  if (!report) return
  try {
    report(new Error(UPDATE_VERIFY_FAILED_MESSAGE), {
      tags: { 'update.stage': 'verify', 'update.version': context.version || 'unknown', 'update.reason': context.reason },
      level: 'warning',
    })
  } catch {
    // ignored: the updater's own log still has the failure
  }
}

/** Report one updater error; never throws, since a failing report must not break updating. */
export function reportUpdateError(
  report: UpdateErrorReporter | null,
  error: unknown,
  context: { stage: UpdateStage; version: string | null | undefined },
  who?: ScrubIdentity,
): void {
  if (!report) return
  try {
    report(scrubUpdateError(error, who), { tags: { 'update.stage': context.stage, 'update.version': context.version || 'unknown' } })
  } catch {
    // ignored: the updater's own log still has the error
  }
}
