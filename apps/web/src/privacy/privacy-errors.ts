/**
 * The words for a refused or failed call of the Data and privacy pages (OPS-07). A page branches on `code`, `status`
 * and `details`, never on the English `message` (PLT-01), and names the `requestId` for anything unexpected.
 *
 * - A 401 `reauth_required` (deleting the account, restoring an organisation: a sign-in within 5 minutes) says
 *   `web.privacy.reauthRequired` while WEB-03's session takes the person to sign in again and back to the page; any
 *   other 401 or a suspension is the session's alone (`silent`).
 * - 409 `sole_owner` (deleting the account): `web.privacy.delete.soleOwner` with the organisations of its `details`.
 * - 410 `gone` (restoring after `hardDeleteAfter`): `web.privacy.restore.gone`; 403 or 404 there: not an owner of a
 *   deleted organisation, `web.privacy.restore.notAllowed` (the same words for both, so nothing is revealed).
 * - 429 on starting an export: the 5 a day (`web.privacy.export.limit`); any other 429: the wait from `Retry-After`.
 */
import { ORG_EXPORTS_PER_DAY, SoleOwnerDetails } from '@nexgile/platform-client'
import { codeOf, isHandledBySession, requestIdOf, retryAfterOf, statusOf } from '../shell/errors'

export interface PrivacyProblem {
  key: string
  values?: Record<string, string | number>
  /** The session already shows what happens next; the page shows nothing. */
  silent?: boolean
}

function common(error: unknown): PrivacyProblem {
  const code = codeOf(error)
  const status = statusOf(error)
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}

function session(error: unknown): PrivacyProblem | null {
  if (codeOf(error) === 'reauth_required') return { key: 'web.privacy.reauthRequired' }
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  return null
}

/** Listing, starting or downloading an export; `max` is the exports a day of its kind. */
export function exportProblem(error: unknown, action: 'load' | 'start' | 'download', max: number = ORG_EXPORTS_PER_DAY): PrivacyProblem {
  const handled = session(error)
  if (handled) return handled
  const status = statusOf(error)
  const code = codeOf(error)
  if (action === 'start' && (code === 'rate_limited' || status === 429)) return { key: 'web.privacy.export.limit', values: { max } }
  if (status === 403 || code === 'forbidden') return { key: 'web.privacy.export.notAllowed' }
  if (action === 'download' && (status === 404 || code === 'not_found')) return { key: 'web.privacy.export.expired' }
  if (action === 'load' && code !== 'rate_limited' && status !== 429) {
    const requestId = requestIdOf(error)
    if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
    return requestId ? { key: 'web.privacy.export.loadFailedWithId', values: { requestId } } : { key: 'web.privacy.export.loadFailed' }
  }
  return common(error)
}

/** The names of a `sole_owner` refusal's organisations (none when its details do not parse). */
export function soleOwnerOrgs(error: unknown): string[] {
  const parsed = SoleOwnerDetails.safeParse((error as { details?: unknown } | null)?.details)
  return parsed.success ? parsed.data.orgs.map(org => org.name) : []
}

/** Deleting the account. `list` joins the organisations' names in the person's language. */
export function deleteAccountProblem(error: unknown, list: (names: string[]) => string): PrivacyProblem {
  const handled = session(error)
  if (handled) return handled
  if (codeOf(error) === 'sole_owner' || statusOf(error) === 409) {
    const names = soleOwnerOrgs(error)
    if (names.length > 0) return { key: 'web.privacy.delete.soleOwner', values: { orgs: list(names) } }
  }
  return common(error)
}

/** Restoring a deleted organisation. */
export function restoreProblem(error: unknown): PrivacyProblem {
  const handled = session(error)
  if (handled) return handled
  const status = statusOf(error)
  const code = codeOf(error)
  if (code === 'gone' || status === 410) return { key: 'web.privacy.restore.gone' }
  if (status === 403 || status === 404 || code === 'forbidden' || code === 'not_found') return { key: 'web.privacy.restore.notAllowed' }
  return common(error)
}
