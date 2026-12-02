/**
 * The activity page's rules (WEB-18 step 6), apart from React so they can be tested alone. PLT-10's `activity.list`
 * holds display fields only; the page says each item in words (the verb's own sentence with its summary's fields, as
 * text), when it happened relative to now, and links to the workspace, or to the thread in it, only when that
 * workspace is one the person may open (it is in their `workspaces.list`).
 */
import type { ActivitySummary } from '@nexgile/platform-client'

/** Each verb's sentence; a verb this page does not know yet gets a generic one. */
export const ACTIVITY_VERB_KEYS: Readonly<Record<string, string>> = {
  'org.created': 'web.settings.activity.verb.orgCreated',
  'org.updated': 'web.settings.activity.verb.orgUpdated',
  'org.transferred': 'web.settings.activity.verb.orgTransferred',
  'member.joined': 'web.settings.activity.verb.memberJoined',
  'member.left': 'web.settings.activity.verb.memberLeft',
  'member.removed': 'web.settings.activity.verb.memberRemoved',
  'member.role_changed': 'web.settings.activity.verb.memberRoleChanged',
  'thread.finished': 'web.settings.activity.verb.threadFinished',
  'thread.failed': 'web.settings.activity.verb.threadFailed',
  'task.finished': 'web.settings.activity.verb.taskFinished',
  'workspace.disconnected': 'web.settings.activity.verb.workspaceDisconnected',
  'runner.warning': 'web.settings.activity.verb.runnerWarning',
}
export const ACTIVITY_OTHER_KEY = 'web.settings.activity.verb.other'

export const ACTOR_TYPE_KEYS: Readonly<Record<string, string>> = {
  user: 'web.settings.activity.actor.formerMember',
  api_token: 'web.settings.activity.actor.apiToken',
  runner: 'web.settings.activity.actor.runner',
  system: 'web.settings.activity.actor.system',
  webhook: 'web.settings.activity.actor.webhook',
  anonymous: 'web.settings.activity.actor.anonymous',
  operator: 'web.settings.activity.actor.operator',
}

const ROLE_KEYS: Readonly<Record<string, string>> = {
  owner: 'web.orgs.role.owner',
  admin: 'web.orgs.role.admin',
  editor: 'web.orgs.role.editor',
  viewer: 'web.orgs.role.viewer',
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Who did it: the member's name now, else the kind of actor. */
export function actorName(actor: ActivitySummary['actor'], t: Translate): string {
  const name = actor.displayName?.trim()
  if (name) return name
  return t(ACTOR_TYPE_KEYS[actor.type] ?? 'web.settings.activity.actor.anonymous')
}

function text(summary: Record<string, unknown>, field: string): string | null {
  const value = summary[field]
  return typeof value === 'string' && value.trim() ? value.slice(0, 200) : null
}

function role(summary: Record<string, unknown>, field: string, t: Translate): string {
  const value = summary[field]
  return typeof value === 'string' && ROLE_KEYS[value] ? t(ROLE_KEYS[value]!) : String(value ?? '')
}

/** The item as a sentence's key and values (every value text, which React shows as text). */
export function activitySentence(item: ActivitySummary, t: Translate): { key: string; values: Record<string, string> } {
  const actor = actorName(item.actor, t)
  const s = item.summary
  const key = ACTIVITY_VERB_KEYS[item.verb]
  switch (item.verb) {
    case 'member.joined':
    case 'member.left':
    case 'member.removed':
      return { key: key!, values: { actor, role: role(s, 'role', t) } }
    case 'member.role_changed':
      return { key: key!, values: { actor, from: role(s, 'from', t), to: role(s, 'to', t) } }
    case 'thread.finished':
    case 'thread.failed':
    case 'task.finished':
      return { key: key!, values: { actor, title: text(s, 'title') ?? '' } }
    default:
      return key ? { key, values: { actor } } : { key: ACTIVITY_OTHER_KEY, values: { actor, verb: item.verb } }
  }
}

/** A thread's or task's title is shown as the link's text when it has one. */
export function activityTitle(item: ActivitySummary): string | null {
  return text(item.summary, 'title')
}

const SESSION_ID = /^[A-Za-z0-9_-]{1,200}$/

/**
 * The workspace page (and the thread in it, through the shared app's `allSessions/session/<id>` route) when the item
 * belongs to a workspace the person may open; otherwise null.
 */
export function activityLink(item: Pick<ActivitySummary, 'workspaceId' | 'summary' | 'verb'>, orgSlug: string, openable: ReadonlySet<string>): string | null {
  if (!item.workspaceId || !openable.has(item.workspaceId)) return null
  const base = `/o/${encodeURIComponent(orgSlug)}/agents/w/${encodeURIComponent(item.workspaceId)}`
  const sessionId = item.summary.sessionId
  if ((item.verb === 'thread.finished' || item.verb === 'thread.failed' || item.verb === 'task.finished') && typeof sessionId === 'string' && SESSION_ID.test(sessionId)) {
    return `${base}?route=${encodeURIComponent(`allSessions/session/${sessionId}`)}`
  }
  return base
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
]

/** "5 minutes ago", "yesterday", "now": `Intl.RelativeTimeFormat` in the person's language. */
export function relativeTime(iso: string, now: number, locale: string): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  let format: Intl.RelativeTimeFormat
  try {
    format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  } catch {
    format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  }
  const diff = at - now
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return format.format(Math.round(diff / ms), unit)
  }
  return format.format(0, 'second')
}
