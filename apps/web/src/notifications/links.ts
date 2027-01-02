/**
 * Where a notification leads (WEB-15 step 6): a small registry of link builders by type prefix.
 * The longest registered prefix of an item's type wins. This file registers the platform's own
 * types; other areas register theirs the same way from their own module (SPC-16 the `specs.` links,
 * SAG-04 `automations.run_as_requested`).
 *
 * Every link is a same-origin path built from ids in the payload, each part percent-encoded, never a
 * URL taken from the payload. A link whose page is not built yet (no route, a placeholder, or a
 * settings page nobody registered) gives null, and the item shows without a link.
 */
import { matchShellRoute } from '../shell/router'
import { SHELL_ROUTES } from '../shell/routes'
import { orgSettingsRegistry } from '../settings/pages/index'
import type { InboxItem } from './inbox-store'

export type NotificationLink = (item: InboxItem, org: { slug: string }) => string | null

const LINKS = new Map<string, NotificationLink>()

/** A prefix is a type (`quota.warning`) or a type family ending in a dot (`thread.`). */
const PREFIX = /^[a-z_]+(?:\.[a-z_]+)*\.?$/

/** Registers the link of every type starting with `typePrefix`. A second registration of a prefix throws. */
export function registerNotificationLink(typePrefix: string, link: NotificationLink): void {
  if (!PREFIX.test(typePrefix)) throw new Error(`notification link prefix "${typePrefix}" is not a type or a type family ending in "."`)
  if (LINKS.has(typePrefix)) throw new Error(`notification link prefix "${typePrefix}" is registered twice`)
  LINKS.set(typePrefix, link)
}

function builderFor(type: string): NotificationLink | undefined {
  let best: string | null = null
  for (const prefix of LINKS.keys()) {
    const matches = prefix.endsWith('.') ? type.startsWith(prefix) : type === prefix
    if (matches && (best === null || prefix.length > best.length)) best = prefix
  }
  return best === null ? undefined : LINKS.get(best)
}

/** Whether the shell has a built page for `path` (not the not-found page, not a placeholder). */
export function pageExists(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//')) return false
  const pathname = path.split(/[?#]/, 1)[0] ?? path
  const route = matchShellRoute(pathname)
  if (route.name === 'notFound') return false
  const definition = SHELL_ROUTES.find(item => item.name === route.name)
  if (!definition || definition.owner) return false
  if (route.name === 'orgSettings') return orgSettingsRegistry.page(route.params.page ?? '') !== undefined
  return true
}

/** The page an item leads to, or null when it has none (yet). */
export function linkFor(item: InboxItem, org: { slug: string } | null): string | null {
  if (!org) return null
  const build = builderFor(item.type)
  if (!build) return null
  let path: string | null
  try {
    path = build(item, org)
  } catch {
    return null
  }
  return path && pageExists(path) ? path : null
}

const enc = encodeURIComponent

/** A string field of the payload, or null. */
export function payloadString(item: Pick<InboxItem, 'payload'>, field: string): string | null {
  const value = item.payload && typeof item.payload === 'object' ? (item.payload as Record<string, unknown>)[field] : undefined
  return typeof value === 'string' && value !== '' ? value : null
}

function orgPath(org: { slug: string }, rest: string): string {
  return `/o/${enc(org.slug)}${rest}`
}

/** The workspace page, opened on a project when the payload names one, with the thread it names open beside its chat (the shared app reads both). */
function workspaceLink(item: InboxItem, org: { slug: string }): string | null {
  const workspaceId = payloadString(item, 'workspaceId')
  if (!workspaceId) return null
  const base = orgPath(org, `/agents/w/${enc(workspaceId)}`)
  const projectSlug = payloadString(item, 'projectSlug')
  if (!projectSlug) return base
  const threadId = payloadString(item, 'threadId')
  return `${base}?route=${enc(`projects/project/${projectSlug}`)}${threadId ? `&thread=${enc(threadId)}` : ''}`
}

registerNotificationLink('thread.', workspaceLink)
registerNotificationLink('workspace.', workspaceLink)
// AUT-5: the page of the task, where its owner raises the limit or switches it on again
const taskLink: NotificationLink = (item, org) => {
  const [workspaceId, taskId] = [payloadString(item, 'workspaceId'), payloadString(item, 'taskId')]
  return workspaceId && taskId ? `${orgPath(org, `/agents/w/${enc(workspaceId)}`)}?route=${enc(`automations/automation/${taskId}`)}` : null
}
registerNotificationLink('workspace.task_full', taskLink)
registerNotificationLink('workspace.task_off', taskLink)
// AUT-4: there somebody says whether a message runs, and the check is changed
registerNotificationLink('workspace.task_asks', taskLink)
registerNotificationLink('workspace.task_check_failed', taskLink)
// TIM-4: the list of the busy workspaces, where the person stops their own work
registerNotificationLink('workspace.asked_for', (_item, org) => orgPath(org, '/agents?busy'))
// CTL-11: every member sees it there, for as long as the list is shown
registerNotificationLink('benefit.people_shown', (_item, org) => orgPath(org, '/settings/usage'))
// SHW-4: the page of the shared chat, which needs no place in its workspace
registerNotificationLink('chat.shared', (item, org) => {
  const id = payloadString(item, 'sharedChatId')
  return id ? orgPath(org, `/agents/shared/${enc(id)}`) : orgPath(org, '/agents/shared')
})
// A service token's notice goes to the organisation's API tokens page (WEB-18), a personal token's to the person's own, and that of the
// company's directory to the page where the owners make the next one
registerNotificationLink('api_token.expiring', (item, org) => (item.payload.directory === true ? orgPath(org, '/settings/sso') : payloadString(item, 'kind') === 'service' ? orgPath(org, '/settings/api-tokens') : '/account/api-tokens'))
registerNotificationLink('quota.warning', (_item, org) => orgPath(org, '/settings/usage'))
registerNotificationLink('budget.organization', (_item, org) => orgPath(org, '/settings/usage'))
const ownUsage: NotificationLink = (_item, org) => `/account/usage?space=${enc(org.slug)}`
registerNotificationLink('budget.person', ownUsage)
// CTL-2: whoever looks after a group's budget may not see the use of the organisation: they read and answer on their own page
registerNotificationLink('budget.group', (item, org) => (item.payload.isOwn === true ? ownUsage(item, org) : orgPath(org, '/settings/usage')))
registerNotificationLink('budget.request', ownUsage)
registerNotificationLink('budget.request_answered', ownUsage)
registerNotificationLink('member.joined', (_item, org) => orgPath(org, '/settings/members'))
registerNotificationLink('setup.handover_finished', (_item, org) => orgPath(org, '/settings/setup'))
registerNotificationLink('setup.handover_ending', (_item, org) => orgPath(org, '/settings/setup'))
registerNotificationLink('join_request.made', (_item, org) => orgPath(org, '/settings/members'))
registerNotificationLink('join_request.accepted', (_item, org) => orgPath(org, '/home'))
registerNotificationLink('role_request.made', (_item, org) => orgPath(org, '/settings/members'))
registerNotificationLink('role_request.accepted', (_item, org) => orgPath(org, '/home'))
// SGN-10: a member whose last day comes near
registerNotificationLink('member.access_ending', (_item, org) => orgPath(org, '/settings/members'))
registerNotificationLink('billing.payment_failed', (_item, org) => orgPath(org, '/settings/billing'))
registerNotificationLink('git.', (_item, org) => orgPath(org, '/settings/git'))
// PRQ-6: a person's own account, not the organisation's connection
registerNotificationLink('git.account_needed', () => '/account/git-accounts')
registerNotificationLink('ai.', (_item, org) => orgPath(org, '/settings/ai'))
// SCN-1: the one finding, or those of the repository
registerNotificationLink('security.', (item, org) => {
  const [finding, repository] = [payloadString(item, 'findingId'), payloadString(item, 'repositoryId')]
  return orgPath(org, `/agents/security${finding ? `/${enc(finding)}` : repository ? `?repository=${enc(repository)}` : ''}`)
})
// SCN-4: every weakness that is new stands there
registerNotificationLink('security.packages.hit', (_item, org) => orgPath(org, '/agents/security/packages'))
// END-5: to where the next one is entered
registerNotificationLink('ending.near', (item, org) => {
  const id = payloadString(item, 'id')
  switch (payloadString(item, 'kind')) {
    case 'sign_in':
      return orgPath(org, '/settings/sso')
    case 'secret':
      return orgPath(org, payloadString(item, 'workspaceId') ? '/settings/workspaces' : '/settings/secrets')
    case 'own_secret':
      return '/account/secrets'
    case 'publishing':
      return orgPath(org, '/settings/connections')
    case 'tracker': {
      const sends = item.payload.sends as { projectKey?: unknown; trackerId?: unknown } | null | undefined
      return typeof sends?.projectKey === 'string' && typeof sends.trackerId === 'string' ? orgPath(org, `/specs/${enc(sends.projectKey)}/settings/tickets?sync=${enc(sends.trackerId)}`) : null
    }
    case 'outside_agent':
      return id ? orgPath(org, `/studio/agents/outside/${enc(id)}`) : null
    default:
      return null
  }
})
registerNotificationLink('knowledge.connection_ending', (_item, org) => orgPath(org, '/settings/connections'))
registerNotificationLink('browser.sign_in_stopped', (_item, org) => orgPath(org, '/settings/browser-sign-ins'))
registerNotificationLink('plugins.', (_item, org) => orgPath(org, '/settings/plugins'))
// CMP-7: both versions beside each other, with who uses what changed
registerNotificationLink('company_map.changed', (item, org) => {
  const [from, to] = [payloadString(item, 'since'), payloadString(item, 'at')]
  return to && orgPath(org, `/map/versions?${new URLSearchParams({ ...(from ? { from } : {}), to })}`)
})
// CMP-6: the entry, with the notes and terms that say something about it; for whoever may not see that one, what became of their own
const toMapNote: NotificationLink = (item, org) => {
  const entry = item.payload.entry as { kind?: unknown; id?: unknown } | null | undefined
  return orgPath(org, typeof entry?.kind === 'string' && typeof entry.id === 'string' ? `/map/entries?${new URLSearchParams({ entry: `${entry.kind}/${entry.id}` })}` : '/map/notes')
}
registerNotificationLink('company_map.note_asked', toMapNote)
registerNotificationLink('company_map.note_decided', toMapNote)
// PRV-2: the questions that came out worse, with what waits above them
registerNotificationLink('company_map.worse', (_item, org) => orgPath(org, '/map/quality?only=worse'))
// USE-6: the number that somebody watches, with their watch beside it; without a name the reader may not open it, and only whoever watches it has a list
registerNotificationLink('company_map.number_told', (item, org) => {
  const number = payloadString(item, 'numberId')
  return number ? orgPath(org, `/map/entries?${new URLSearchParams({ entry: `number/${number}` })}`) : null
})
registerNotificationLink('company_map.watch_stopped', (item, org) => {
  const number = payloadString(item, 'numberId')
  return orgPath(org, number ? `/map/entries?${new URLSearchParams({ entry: `number/${number}` })}` : '/map/watched')
})
// DRF-5: the answer that somebody called wrong, with what the agent found
for (const type of ['company_map.wrong_found', 'company_map.wrong_answered']) {
  registerNotificationLink(type, (item, org) => {
    const wrong = payloadString(item, 'wrongId')
    return orgPath(org, `/map/quality${wrong ? `?wrong=${enc(wrong)}` : ''}`)
  })
}
registerNotificationLink('knowledge.relay_away', (_item, org) => orgPath(org, '/settings/connections'))
// WIS-5: the page of a kept answer
registerNotificationLink('data.', (item, org) => {
  const id = payloadString(item, 'pageId')
  return id ? orgPath(org, `/agents/data/${enc(id)}`) : orgPath(org, '/agents/data')
})
// CMP-8: the source of the company map that changed, with what is different there
for (const type of ['company_map.source_changed', 'company_map.source_repaired']) {
  registerNotificationLink(type, (item, org) => {
    const source = payloadString(item, 'source')
    return orgPath(org, `/map/sources${source ? `/${enc(source)}` : ''}`)
  })
}
registerNotificationLink('machine.', (_item, org) => orgPath(org, '/settings/machines'))
// MCH-4: the build that failed, with why
registerNotificationLink('environment.', (item, org) => {
  const [environment, number, proposal] = [payloadString(item, 'environmentId'), item.payload.number, payloadString(item, 'proposalId')]
  if (proposal) return orgPath(org, `/settings/environments?proposal=${enc(proposal)}`)
  return orgPath(org, `/settings/environments${environment ? `?environment=${enc(environment)}${typeof number === 'number' ? `&version=${number}` : ''}` : ''}`)
})
// CTL-9: to the card of the key, or to the page that says that the key does not open the data
registerNotificationLink('customer_key.', (_item, org) => orgPath(org, '/settings/sign-in-data'))
registerNotificationLink('org.suspended', (_item, org) => orgPath(org, '/agents'))
// OPS-07: the breach notice opens the organisation; the details follow from support by email
registerNotificationLink('privacy.breach_notice', (_item, org) => orgPath(org, '/agents'))
// PLT-18: a lapsed domain and an expiring certificate open the single sign-on page; a break-glass use the audit log
registerNotificationLink('sso.', (_item, org) => orgPath(org, '/settings/sso'))
registerNotificationLink('sso.break_glass_used', (_item, org) => orgPath(org, '/settings/audit'))
