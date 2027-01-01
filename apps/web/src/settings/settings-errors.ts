/**
 * The words for a refused or failed call on the settings pages (WEB-07). A page branches on `code` and `details`,
 * never on the English `message` (PLT-01), and names the `requestId` for anything unexpected.
 *
 * - 403 (the role lost the right mid-session, or the UI offered something it should not): `web.settings.notAllowed`.
 * - 409 `conflict` by `details.reason` (PLT-04): `last_owner`, `already_member`, `slug_taken`, `already_owner`, `account_deleted`.
 * - 402 `quota_exceeded` for the seats: PLT-04's `{ limit: 'members', max? }` or PLT-11's
 *   `{ limitKey: 'members.max', limit }`, with the limit and a link to the usage page. A budget in money: whose, and until when (CTL-1). Any other quota: the link.
 * - 400 `confirm_mismatch` (deleting the organisation): `web.settings.general.confirmMismatch`.
 * - 429: the wait from `Retry-After`; 404: the thing is gone; no answer: offline.
 */
import { budgetWords } from '../budgets/refusal'
import { ruleSetWords } from '../rule-sets/refusal'
import { codeOf, detailNumber, detailString, invalidFields, isHandledBySession, reasonOf, requestIdOf, retryAfterOf, statusOf } from '../shell/errors'

export interface SettingsProblem {
  key: string
  values?: Record<string, string | number>
  /** A 401 or a suspension: the session already shows what happens next, so the page shows nothing. */
  silent?: boolean
  /** Show a link to the usage page next to the text (a seat or other quota). */
  usageLink?: boolean
  /** A 403: the person may no longer do this. */
  notAllowed?: boolean
  /** A 404: what the action was about no longer exists. */
  gone?: boolean
  /** A 429: how long the button stays disabled. */
  retryAfterSeconds?: number
  /** The `validation_failed` fields the server (or the client's own schema check) named. */
  fields?: string[]
}

/** PLT-04's `conflict` reasons with their words. */
export const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  last_owner: 'web.settings.members.lastOwner',
  already_member: 'web.settings.members.alreadyMember',
  slug_taken: 'web.orgs.create.slugTaken',
  already_owner: 'web.settings.general.alreadyOwner',
  account_deleted: 'web.settings.members.accountIsDeleted',
}

/** The words for any failed call of the settings pages. */
export function settingsProblem(error: unknown): SettingsProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const code = codeOf(error)
  const status = statusOf(error)
  if (code === 'conflict' || status === 409) {
    const reason = reasonOf(error)
    if (reason && Object.hasOwn(CONFLICT_KEYS, reason)) return { key: CONFLICT_KEYS[reason]! }
  }
  if (code === 'quota_exceeded' || status === 402) {
    const plt11 = detailString(error, 'limitKey') === 'members.max'
    if (plt11 || detailString(error, 'limit') === 'members') {
      const max = plt11 ? detailNumber(error, 'limit') : detailNumber(error, 'max')
      return max === undefined ? { key: 'web.settings.members.seatsFullNoMax', usageLink: true } : { key: 'web.settings.members.seatsFull', values: { max }, usageLink: true }
    }
    return budgetWords(error) ?? { key: 'web.settings.quotaReached', usageLink: true }
  }
  if (code === 'confirm_mismatch') return { key: 'web.settings.general.confirmMismatch' }
  if (code === 'rate_limited' || status === 429) {
    const seconds = retryAfterOf(error)
    return { key: 'web.common.rateLimited', values: { seconds }, retryAfterSeconds: seconds }
  }
  if (code === 'validation_failed') return { key: 'web.settings.invalid', fields: invalidFields(error) }
  if (code === 'feature_disabled') return { key: 'web.flags.disabled' }
  if (code === 'address_refused') return { key: 'cloud.errors.addressRefused' }
  if (code === 'own_key_refused') return { key: 'cloud.errors.ownKeyRefused' }
  const rules = ruleSetWords(error)
  if (rules) return rules
  if (status === 403 || code === 'forbidden') return { key: 'web.settings.notAllowed', notAllowed: true }
  if (status === 404 || code === 'not_found') return { key: 'web.settings.gone', gone: true }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}
