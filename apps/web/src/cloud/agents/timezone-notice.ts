/**
 * The time zone notice on the workspace page (WEB-12 step 10), apart from React so it can be tested alone.
 *
 * The runner keeps the workspace's clock (RUN-08 step 9 sets its `TZ` to the workspace's time zone). Whoever writes to the agent has
 * their own, which comes with their connection, and a scheduled task its zone. What starts by itself without one (an automation, a
 * message from outside), and a chat in which people of several zones write, go by the workspace's clock unless the preferences name a
 * zone (`session-manager/whose-clock.ts`). When they name none and that clock is not in the browser's zone, the page offers it once per
 * workspace:
 *
 * - **Use it** writes `timezone` to the preferences (`writePreferences`), keeping every other field. The agent then
 *   goes by that zone for such work.
 * - **Not now** hides the notice for that workspace in this browser.
 *
 * The runner takes a change of its preferences only from the workspace's owner (they reach every member's sessions), so
 * nobody else is offered it (`mayKeepTimeZone`).
 * The person who chose another zone than their browser's when they made the workspace has answered already.
 *
 * Either answer is kept in `nexgile.web.timezoneNotice.v1`, a list of workspace ids: a convenience only, kept on
 * sign-out like the web app's other per-browser choices (`security/clear-browser-data.ts`), since it holds no
 * workspace data. Preferences that do not parse as an object are never offered, so the notice cannot overwrite them.
 */
import { readStored, writeStored } from '../../host/methods/stored-preference'
import type { WebPage } from '../../host/methods/types'
import { channelMinRole } from '../../host/shared-app-host'

export const TIMEZONE_NOTICE_KEY = 'nexgile.web.timezoneNotice.v1'

/** At most this many workspaces are remembered, the latest first. */
const REMEMBERED = 200

const RANK = { viewer: 0, editor: 1, owner: 2 }

/** Whether the runner takes the time zone from a person with this role in the workspace. */
export function mayKeepTimeZone(access: keyof typeof RANK | undefined): boolean {
  return access !== undefined && RANK[access] >= RANK[channelMinRole('preferences:write') ?? 'owner']
}

/** The preferences file's content as an object: `{}` when empty, null when it does not parse as an object. */
export function preferencesObject(content: string): Record<string, unknown> | null {
  if (content.trim() === '') return {}
  try {
    const parsed: unknown = JSON.parse(content)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Whether the notice offers `zone` for these preferences: they parse, name no zone, and the browser has one that is not
 * the workspace's clock already (`clock`, the workspace's time zone).
 */
export function offersTimeZone(content: string, zone: string | null | undefined, clock?: string | null): zone is string {
  const prefs = preferencesObject(content)
  if (!prefs || !zone || zone === clock) return false
  return typeof prefs.timezone !== 'string' || prefs.timezone.trim() === ''
}

/** The preferences with `timezone` set to `zone`, every other field kept; null when they do not parse. */
export function withTimeZone(content: string, zone: string, now: number): string | null {
  const prefs = preferencesObject(content)
  if (!prefs) return null
  return JSON.stringify({ ...prefs, timezone: zone, updatedAt: now }, null, 2)
}

/** The workspaces whose notice was answered in this browser. */
export function answeredWorkspaces(page: Pick<WebPage, 'storage'>): string[] {
  const stored = readStored(page, TIMEZONE_NOTICE_KEY)
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []
}

/** Keeps that the notice was answered for `workspaceId`; false when the browser refused it. */
export function markAnswered(page: Pick<WebPage, 'storage'>, workspaceId: string): boolean {
  const kept = [workspaceId, ...answeredWorkspaces(page).filter(id => id !== workspaceId)].slice(0, REMEMBERED)
  return writeStored(page, TIMEZONE_NOTICE_KEY, kept)
}
