/**
 * The words and rules of the page **Work items follow the tickets** (JSY-2, docs/specs/jira.md), without React: what a
 * person changes before they save it, what is sent, how a webhook is doing, and the sentence of a failed call. Who may be
 * chosen, and what a ticket makes of its work item, is decided by the server.
 */
import { WORK_ITEM_TICKET_FIELDS, type TrackerSync, type TrackerSyncBody, type TrackerWebhook, type TrackerWebhookProblem, type WorkItemPriority } from '@nexgile/platform-client'
import { codeOf, detailString, invalidFields } from '../../shell/errors'
import { projectSettingsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { trackerProblem } from './model'

/** The page of one copied Jira project, on the tab **Jira tickets**. */
export const syncPath = (orgSlug: string, projectKey: string, trackerId: string): string => `${projectSettingsPath(orgSlug, projectKey, 'tickets')}?sync=${encodeURIComponent(trackerId)}`
export const syncAsked = (search: string): string | null => new URLSearchParams(search).get('sync')

/** What was chosen: the member of an account and the meaning of a priority by its name, null for nobody and nothing. */
export interface SyncDraft {
  owners: TrackerSync['owners']
  priorities: Readonly<Record<string, WorkItemPriority | null>>
  people: Readonly<Record<string, string | null>>
}
export const draftOf = ({ owners, priorities, people }: TrackerSync): SyncDraft => ({
  owners,
  priorities: Object.fromEntries(priorities.map((p) => [p.name, p.to])),
  people: Object.fromEntries(people.map((p) => [p.accountId, p.user?.userId ?? null])),
})

/**
 * What of the draft is sent: the owners that changed, each priority that has a meaning and was not decided with it, and
 * the people who changed. A name or an account that is not there any more is left out.
 */
export function bodyOf(draft: SyncDraft, view: TrackerSync): TrackerSyncBody {
  const owners = Object.fromEntries(WORK_ITEM_TICKET_FIELDS.filter((f) => draft.owners[f] !== view.owners[f]).map((f) => [f, draft.owners[f]]))
  const priorities = view.priorities.flatMap(({ name, to, decided }) => {
    const mine = draft.priorities[name] ?? null
    return mine !== null && (mine !== to || !decided) ? [{ name, to: mine }] : []
  })
  const people = view.people.flatMap(({ accountId, user }) => {
    const mine = draft.people[accountId] ?? null
    return mine !== (user?.userId ?? null) ? [{ accountId, userId: mine }] : []
  })
  return { ...(Object.keys(owners).length > 0 ? { owners } : {}), ...(priorities.length > 0 ? { priorities } : {}), ...(people.length > 0 ? { people } : {}) }
}

/** Whether a person chose something else than what is saved. What Nexgile only suggests is no choice of theirs. */
export function differs(draft: SyncDraft, view: TrackerSync): boolean {
  const saved = draftOf(view)
  return WORK_ITEM_TICKET_FIELDS.some((f) => draft.owners[f] !== saved.owners[f]) || view.priorities.some((p) => (draft.priorities[p.name] ?? null) !== p.to) || view.people.some((p) => (draft.people[p.accountId] ?? null) !== saved.people[p.accountId])
}

/** Accounts that have tickets and are nobody here: the work items of these tickets have no assignee. */
export function nobodyYet(view: Pick<TrackerSync, 'people'>, draft: Pick<SyncDraft, 'people'>): { accounts: number; tickets: number } {
  const left = view.people.filter((p) => (draft.people[p.accountId] ?? null) === null)
  return { accounts: left.length, tickets: left.reduce((sum, p) => sum + p.tickets, 0) }
}

export interface Member {
  userId: string
  displayName: string | null
}
const nameKey = (name: string): string => name.normalize('NFKC').trim().toLowerCase()
/** Members for the accounts that are nobody yet and have the same name as exactly one member. It is offered, not done. */
export function sameNames(view: Pick<TrackerSync, 'people'>, draft: Pick<SyncDraft, 'people'>, members: readonly Member[]): Record<string, string> {
  const byName = new Map<string, Member | null>()
  for (const member of members) {
    const name = nameKey(member.displayName ?? '')
    if (name) byName.set(name, byName.has(name) ? null : member)
  }
  return Object.fromEntries(view.people.flatMap((p) => {
    const member = (draft.people[p.accountId] ?? null) === null ? byName.get(nameKey(p.name)) : null
    return member ? [[p.accountId, member.userId] as const] : []
  }))
}

export const WEBHOOK_PROBLEM_KEYS: Readonly<Record<TrackerWebhookProblem, string>> = {
  signature_wrong: 'specs.trackers.sync.webhook.problem.signatureWrong',
  not_allowed: 'specs.trackers.sync.webhook.problem.notAllowed',
  not_renewed: 'specs.trackers.sync.webhook.problem.notRenewed',
  turned_off: 'specs.trackers.sync.webhook.problem.turnedOff',
}
/** How the webhook is doing, the problem first. */
export const webhookKey = (webhook: Pick<TrackerWebhook, 'problem' | 'heardAt'>): string => (webhook.problem ? WEBHOOK_PROBLEM_KEYS[webhook.problem] : webhook.heardAt ? 'specs.trackers.sync.webhook.heard' : 'specs.trackers.sync.webhook.silent')

/** What a Jira administrator chooses in the form of a webhook. */
export const WEBHOOK_EVENTS = ['created', 'updated', 'deleted'] as const

/** The sentence of a failed read or change of this page. */
export function syncProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  const reason = code === 'conflict' ? detailString(error, 'reason') : null
  if (reason === 'not_allowed') return { key: 'specs.trackers.sync.errors.notAllowed' }
  if (reason === 'by_hand_only') return { key: 'specs.trackers.sync.errors.byHandOnly' }
  if (code === 'feature_disabled') return { key: 'specs.trackers.sync.off' }
  if (invalidFields(error).includes('people')) return { key: 'specs.trackers.sync.errors.person' }
  return trackerProblem(error)
}
