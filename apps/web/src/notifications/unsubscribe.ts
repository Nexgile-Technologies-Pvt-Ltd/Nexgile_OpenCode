/**
 * The unsubscribe page's steps (WEB-15 step 10), apart from React so they can be tested alone.
 *
 * PLT-12's email footer opens `<PLATFORM_PUBLIC_URL>/unsubscribe#t=<token>`: the token is in the
 * fragment, so it never reaches a request log. The page takes it out of the address bar and the
 * history at once, asks PLT-12 what it would turn off (`notifications.unsubscribe.describe`, which
 * changes nothing), and unsubscribes only when the person presses "Unsubscribe": link scanners
 * open pages. The token travels only in a POST body.
 */
import type { z } from 'zod'
import type { PlatformClient, UnsubscribeDescription } from '@nexgile/platform-client'
import { PERSONAL_SPACE_CONTEXT } from '@nexgile/shared/i18n'
import { lastWords, wasMaybeDone } from '../shell/errors'

export type Description = z.infer<typeof UnsubscribeDescription>

/** The token of `#t=<token>`, or null for no fragment, another fragment or a token too long to be one. */
export function readUnsubscribeToken(hash: string): string | null {
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash
  if (!fragment) return null
  let token: string | null
  try {
    token = new URLSearchParams(fragment).get('t')
  } catch {
    return null
  }
  if (!token || token.length > 600 || /\s/.test(token)) return null
  return token
}

export interface UnsubscribeLocation {
  hash: string
  /** `history.replaceState` to `/unsubscribe` (no query, no fragment). */
  replace(path: string): void
}

/** Reads the token and takes it out of the address bar and the history; null when there is none. */
export function takeUnsubscribeToken(location: UnsubscribeLocation): string | null {
  const token = readUnsubscribeToken(location.hash)
  // Whatever the fragment held, it leaves the address bar
  if (location.hash) location.replace('/unsubscribe')
  return token
}

/** `isFeedback`: the link of a message to somebody outside who wrote feedback (FDB-3), who has no account and no settings to open. */
export type UnsubscribeState =
  | { step: 'loading' }
  | { step: 'confirm'; description: Description }
  | { step: 'sending'; description: Description }
  | { step: 'done'; isFeedback?: boolean }
  | { step: 'expired'; isFeedback?: boolean }
  /** `description`: what the person pressed for, to be tried again. `words`: nobody answered, so it may be done all the same. */
  | { step: 'failed'; isFeedback?: boolean; description?: Description; words?: string }
  | { step: 'cancelled'; isFeedback?: boolean }

export const aboutOf = (description: Description): { isFeedback?: boolean } => (description.scope === 'feedback' ? { isFeedback: true } : {})

const unanswered = (error: unknown): { words?: string } => (wasMaybeDone(error) ? { words: lastWords(error).key } : {})

function statusOf(error: unknown): number {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : 0
}

/** What `describe` makes the page show: the question, or the expired message for a bad or old token. */
export async function describeToken(client: Pick<PlatformClient, 'call'>, token: string | null): Promise<UnsubscribeState> {
  if (!token) return { step: 'expired' }
  try {
    const description = await client.call('notifications.unsubscribe.describe', { body: { t: token } })
    return description.expired ? { step: 'expired', ...aboutOf(description) } : { step: 'confirm', description }
  } catch (error) {
    const status = statusOf(error)
    return status === 400 || status === 404 || status === 410 ? { step: 'expired' } : { step: 'failed', ...unanswered(error) }
  }
}

/** "Unsubscribe": one POST with `{ t }` as JSON. Twice is the same as once, so it can be pressed again. */
export async function unsubscribeWithToken(client: Pick<PlatformClient, 'call'>, token: string, description: Description): Promise<UnsubscribeState> {
  const about = aboutOf(description)
  try {
    await client.call('notifications.unsubscribe', {}, { rawBody: { contentType: 'application/json', text: JSON.stringify({ t: token }) } })
    return { step: 'done', ...about }
  } catch (error) {
    return statusOf(error) === 400 ? { step: 'expired', ...about } : { step: 'failed', ...about, description, ...unanswered(error) }
  }
}

/**
 * The en.json key and values of the question for a description. For a personal space (ADR 0014) the values ask for
 * its wording ("from your personal space"): its stored name is the word "Personal", which is not a name to show.
 */
export function questionOf(description: Description, typeTitle: (key: string) => string): { key: string; values: Record<string, string> } {
  const org = description.orgName ?? ''
  const suffix = org ? '' : 'NoOrg'
  const space: Record<string, string> = org && description.personal === true ? { org, context: PERSONAL_SPACE_CONTEXT } : { org }
  if (description.scope === 'type' && description.typeTitleKey && description.typeTitleKey.startsWith('web.notifications.types.')) {
    return { key: `web.notifications.unsubscribe.question.type${suffix}`, values: { type: typeTitle(description.typeTitleKey), ...space } }
  }
  if (description.scope === 'feedback') return { key: `web.notifications.unsubscribe.question.feedback${suffix}`, values: space }
  if (description.scope === 'digest') return { key: `web.notifications.unsubscribe.question.digest${suffix}`, values: space }
  return { key: `web.notifications.unsubscribe.question.all${suffix}`, values: space }
}
