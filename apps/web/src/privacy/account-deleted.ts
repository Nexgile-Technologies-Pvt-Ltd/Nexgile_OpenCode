/**
 * After the person deleted their account (OPS-07 step 3), the tab is signed out and `/sign-in` says so, with the date
 * after which the account's data is deleted for good (`hardDeleteAfter`, in the person's time zone). The date travels
 * in the address of `/sign-in`, which removes it once shown, so a reload or Back does not show it again.
 */
export const ACCOUNT_DELETED_PARAM = 'accountDeleted'

/** Where the tab goes after the deletion: `/sign-in` with `hardDeleteAfter` (`1` when it does not parse). */
export function accountDeletedPath(hardDeleteAfter: string): string {
  const until = Number.isFinite(Date.parse(hardDeleteAfter)) ? new Date(hardDeleteAfter).toISOString() : '1'
  return `/sign-in?${new URLSearchParams({ [ACCOUNT_DELETED_PARAM]: until }).toString()}`
}

export interface AccountDeletedNotice {
  /** After this the account's data is deleted for good, or null when the address did not say. */
  until: Date | null
}

/** The notice `/sign-in` shows from its query, or null. */
export function accountDeletedNoticeOf(search: string): AccountDeletedNotice | null {
  const value = new URLSearchParams(search).get(ACCOUNT_DELETED_PARAM)
  if (value === null) return null
  const at = /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : NaN
  return { until: Number.isFinite(at) ? new Date(at) : null }
}

/** `/sign-in`'s address without the notice, keeping its other parameters (`returnTo`). */
export function withoutAccountDeleted(search: string): string {
  const query = new URLSearchParams(search)
  query.delete(ACCOUNT_DELETED_PARAM)
  const rest = query.toString()
  return rest ? `/sign-in?${rest}` : '/sign-in'
}
