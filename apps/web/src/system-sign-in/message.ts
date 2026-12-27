/**
 * What `/oauth/done` tells the tab where a person began to sign in at a system that the agent asks for them
 * (docs/specs/other-systems.md, "Each person signs in"): a message on the `BroadcastChannel` `nexgile-system-sign-in` with how the
 * sign-in ended. It never carries the code or the state.
 *
 * Kept apart from `use-system-sign-in.ts` so that the page loads only this.
 */
import { OAUTH_DONE_RESULTS, type OAuthDoneResult } from '@nexgile/platform-client'

export const SYSTEM_SIGN_IN_CHANNEL = 'nexgile-system-sign-in'
export const SYSTEM_SIGN_IN_DONE = 'nexgile:system-sign-in-done'

export interface SystemSignInMessage {
  type: typeof SYSTEM_SIGN_IN_DONE
  result: OAuthDoneResult
  /** The id of the system's connection, once it was known to be the person's own sign-in. */
  system?: string
}

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** The page's `system`, when it looks like an id; otherwise none. */
export const systemOf = (value: unknown): string | undefined => (typeof value === 'string' && ID.test(value) ? value : undefined)

/** The message, when `data` is one: another tab may post anything on the channel. */
export function readSystemSignIn(data: unknown): SystemSignInMessage | null {
  if (!data || typeof data !== 'object') return null
  const { type, result, system } = data as Record<string, unknown>
  const known = OAUTH_DONE_RESULTS.find((one) => one === result)
  if (type !== SYSTEM_SIGN_IN_DONE || !known) return null
  const id = systemOf(system)
  return { type: SYSTEM_SIGN_IN_DONE, result: known, ...(id ? { system: id } : {}) }
}

const FAILED = { title: 'web.systemSignIn.doneTitle.error', text: 'web.systemSignIn.done.error' } as const
/** How it ended, in words: a heading and a sentence. The last two results are those of a workspace's sources only. */
export const SYSTEM_SIGN_IN_WORDS: Readonly<Record<OAuthDoneResult, { title: string; text: string }>> = {
  ok: { title: 'web.systemSignIn.doneTitle.ok', text: 'web.systemSignIn.done.ok' },
  denied: { title: 'web.systemSignIn.doneTitle.denied', text: 'web.systemSignIn.done.denied' },
  error: FAILED,
  expired: { title: 'web.systemSignIn.doneTitle.expired', text: 'web.systemSignIn.done.expired' },
  wrong_account: { title: 'web.systemSignIn.doneTitle.wrongAccount', text: 'web.systemSignIn.done.wrongAccount' },
  signed_out: { title: 'web.systemSignIn.doneTitle.signedOut', text: 'web.systemSignIn.done.signedOut' },
  forbidden: FAILED,
  workspace_unavailable: FAILED,
}
