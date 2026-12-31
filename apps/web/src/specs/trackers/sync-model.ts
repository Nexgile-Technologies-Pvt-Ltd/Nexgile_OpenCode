/**
 * The words and rules of the page **Work items and tickets in step** (JSY-2, docs/specs/jira.md), without React: what a
 * person changes before they save it, what is sent, how a webhook is doing, and the sentence of a failed call. Who may be
 * chosen, and what a ticket makes of its work item, is decided by the server.
 */
import { TRACKER_SYNC_LIMITS, WORK_ITEM_STATUSES, WORK_ITEM_TICKET_FIELDS, type Tracker, type TrackerSync, type TrackerSyncBody, type TrackerWebhook, type TrackerWebhookProblem, type WorkItemPriority, type WorkItemStatus } from '@nexgile/platform-client'
import { problemKey } from '../../settings/pages/connection-model'
import { codeOf, detailString, invalidFields } from '../../shell/errors'
import { projectSettingsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { trackerProblem } from './model'

/** The page of one copied project, on the tab **Tickets**. */
export const syncPath = (orgSlug: string, projectKey: string, trackerId: string): string => `${projectSettingsPath(orgSlug, projectKey, 'tickets')}?sync=${encodeURIComponent(trackerId)}`
export const syncAsked = (search: string): string | null => new URLSearchParams(search).get('sync')

/** What was chosen: the member of an account and the meaning of a priority by its name, null for nobody and nothing. */
export interface SyncDraft {
  owners: TrackerSync['owners']
  priorities: Readonly<Record<string, WorkItemPriority | null>>
  people: Readonly<Record<string, string | null>>
  /** The status there that a person chose for each one here; null: the one that Nexgile proposes. */
  statuses: Readonly<Record<WorkItemStatus, string | null>>
  /** `labels` as they are written, one a line or with commas between. */
  newTickets: { on: boolean; types: readonly string[]; labels: string }
}
export const draftOf = ({ owners, priorities, people, sending, newTickets }: TrackerSync): SyncDraft => ({
  owners,
  priorities: Object.fromEntries(priorities.map((p) => [p.name, p.to])),
  people: Object.fromEntries(people.map((p) => [p.accountId, p.user?.userId ?? null])),
  statuses: Object.fromEntries(WORK_ITEM_STATUSES.map((status) => {
    const mine = sending.statuses.find((s) => s.from === status)
    return [status, mine?.decided ? (mine.to?.id ?? null) : null]
  })) as SyncDraft['statuses'],
  newTickets: { on: newTickets.on, types: newTickets.types, labels: newTickets.labels.join(', ') },
})
/** What most teams choose: what is built is said in the spec, and how far it is in the tracker. */
export const USUAL_OWNERS: TrackerSync['owners'] = { title: 'nexgile', purpose: 'nexgile', status: 'jira', assignee: 'jira', priority: 'jira', dueDate: 'jira', labels: 'none', phase: 'none' }
export const isUsual = (owners: TrackerSync['owners']): boolean => WORK_ITEM_TICKET_FIELDS.every((field) => owners[field] === USUAL_OWNERS[field])
export const labelsOf = (text: string): string[] => [...new Map(text.split(/[,\n]/).map((l) => l.trim()).filter(Boolean).map((l) => [l.toLowerCase(), l])).values()]
/** What of the rule for new tickets cannot be saved. */
export const labelsProblem = (text: string): { key: string; values: Record<string, number> } | null => (labelsOf(text).length > TRACKER_SYNC_LIMITS.newLabels ? { key: 'specs.trackers.sync.new.labelsTooMany', values: { max: TRACKER_SYNC_LIMITS.newLabels } } : labelsOf(text).some((l) => l.length > 255) ? { key: 'specs.trackers.sync.new.labelLong', values: { max: 255 } } : null)
const sameRule = (a: SyncDraft['newTickets'], b: SyncDraft['newTickets']): boolean => a.on === b.on && a.types.toSorted().join() === b.types.toSorted().join() && labelsOf(a.labels).join() === labelsOf(b.labels).join()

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
  const saved = draftOf(view)
  const statuses = WORK_ITEM_STATUSES.filter((s) => draft.statuses[s] !== saved.statuses[s]).map((from) => ({ from, to: draft.statuses[from] }))
  const rule = sameRule(draft.newTickets, saved.newTickets) ? null : { on: draft.newTickets.on, types: [...draft.newTickets.types], labels: labelsOf(draft.newTickets.labels) }
  return { ...(Object.keys(owners).length > 0 ? { owners } : {}), ...(priorities.length > 0 ? { priorities } : {}), ...(people.length > 0 ? { people } : {}), ...(statuses.length > 0 ? { statuses } : {}), ...(rule ? { newTickets: rule } : {}) }
}

/** Whether a person chose something else than what is saved. What Nexgile only suggests is no choice of theirs. */
export function differs(draft: SyncDraft, view: TrackerSync): boolean {
  const saved = draftOf(view)
  return WORK_ITEM_TICKET_FIELDS.some((f) => draft.owners[f] !== saved.owners[f]) || view.priorities.some((p) => (draft.priorities[p.name] ?? null) !== p.to) || view.people.some((p) => (draft.people[p.accountId] ?? null) !== saved.people[p.accountId]) || WORK_ITEM_STATUSES.some((s) => draft.statuses[s] !== saved.statuses[s]) || !sameRule(draft.newTickets, saved.newTickets)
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
/** The apostrophe of O'Neill is typed in two ways, and some names have two spaces: the same name all the same. */
const nameKey = (name: string): string => name.normalize('NFKC').replace(/[’‘`´]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase()
/** Names that more than one account has: which of them somebody is, the name does not say. */
export function sharedNames(view: Pick<TrackerSync, 'people'>): (name: string) => boolean {
  const seen = new Map<string, number>()
  for (const { name } of view.people) seen.set(nameKey(name), (seen.get(nameKey(name)) ?? 0) + 1)
  return (name) => (seen.get(nameKey(name)) ?? 0) > 1
}

/** Members for the accounts that are nobody yet, whose name no other account has and exactly one member. It is offered, not done. */
export function sameNames(view: Pick<TrackerSync, 'people'>, draft: Pick<SyncDraft, 'people'>, members: readonly Member[]): Record<string, string> {
  const byName = new Map<string, Member | null>()
  for (const member of members) {
    const name = nameKey(member.displayName ?? '')
    if (name) byName.set(name, byName.has(name) ? null : member)
  }
  const shared = sharedNames(view)
  return Object.fromEntries(view.people.flatMap((p) => {
    const member = !shared(p.name) && (draft.people[p.accountId] ?? null) === null ? byName.get(nameKey(p.name)) : null
    return member ? [[p.accountId, member.userId] as const] : []
  }))
}

export const WEBHOOK_PROBLEM_KEYS: Readonly<Record<TrackerWebhookProblem, string>> = {
  signature_wrong: 'specs.trackers.sync.webhook.problem.signatureWrong',
  not_allowed: 'specs.trackers.sync.webhook.problem.notAllowed',
  not_renewed: 'specs.trackers.sync.webhook.problem.notRenewed',
  turned_off: 'specs.trackers.sync.webhook.problem.turnedOff',
  secret_needed: 'specs.trackers.sync.webhook.problem.secretNeeded',
}
/** How the webhook is doing, the problem first. */
export const webhookKey = (webhook: Pick<TrackerWebhook, 'problem' | 'heardAt'>): string => (webhook.problem ? WEBHOOK_PROBLEM_KEYS[webhook.problem] : webhook.heardAt ? 'specs.trackers.sync.webhook.heard' : 'specs.trackers.sync.webhook.silent')

/** What saving the choices does: nothing yet while the project is off. */
export const savedKey = (view: Pick<TrackerSync, 'on'>): string => (view.on ? 'specs.trackers.sync.saved' : 'specs.trackers.sync.savedOff')

/** What a Jira administrator chooses in the form of a webhook, of an issue and of a comment. */
export const WEBHOOK_EVENT_KEYS = ['specs.trackers.sync.webhook.event.created', 'specs.trackers.sync.webhook.event.updated', 'specs.trackers.sync.webhook.event.deleted'] as const
/** In Azure DevOps there is a subscription for each; these are the names of its own form (`trackers/azure/webhooks.ts` makes the same ones). */
export const AZURE_EVENT_KEYS = ['specs.trackers.sync.webhook.event.azureCreated', 'specs.trackers.sync.webhook.event.azureUpdated', 'specs.trackers.sync.webhook.event.azureDeleted', 'specs.trackers.sync.webhook.event.azureRestored', 'specs.trackers.sync.webhook.event.azureCommented'] as const
/** The header that carries the secret, as the form there takes it. */
export const azureHeader = (secret: string): string => `X-Nexgile-Secret:${secret}`
/** In GitHub, by the names of its form: issues, their comments, and what is put under what. */
export const GITHUB_EVENT_KEYS = ['specs.trackers.sync.webhook.event.githubIssues', 'specs.trackers.sync.webhook.event.githubComments', 'specs.trackers.sync.webhook.event.githubSubIssues'] as const
/** In GitLab, by the names of its form; what is confidential has events of its own. */
export const GITLAB_EVENT_KEYS = ['specs.trackers.sync.webhook.event.gitlabItems', 'specs.trackers.sync.webhook.event.gitlabConfidentialItems', 'specs.trackers.sync.webhook.event.gitlabComments', 'specs.trackers.sync.webhook.event.gitlabConfidentialComments'] as const

/** In Linear, by the names of its form. */
export const LINEAR_EVENT_KEYS = ['specs.trackers.sync.webhook.event.linearIssues', 'specs.trackers.sync.webhook.event.linearComments'] as const

/** One line of what somebody enters to make the webhook by hand: a label and its value as the form there names them. */
export interface HandFact {
  name: string
  label: string
  value: string
  copy?: true
}
type Words = (key: string) => string
const listed = (t: Words, keys: readonly string[]) => keys.map((key) => t(key)).join(', ')
const inJira = (t: Words, secret: string, project: string): HandFact[] => [
  { name: 'secret', label: t('specs.trackers.sync.webhook.secret'), value: secret, copy: true },
  { name: 'jql', label: t('specs.trackers.sync.webhook.jql'), value: `project = "${project}"`, copy: true },
  { name: 'events', label: t('specs.trackers.sync.webhook.events'), value: listed(t, WEBHOOK_EVENT_KEYS) },
  { name: 'comments', label: t('specs.trackers.sync.webhook.eventsComment'), value: listed(t, WEBHOOK_EVENT_KEYS) },
]
/** Where the webhook is made by hand in each tracker, what its address is called there, and what else is entered. `makesSecret`: the tracker thinks of the secret, and a person brings it here. */
export const WEBHOOK_BY_HAND: Readonly<Record<Tracker['kind'], { steps: string; url: string; makesSecret?: true; facts(t: Words, secret: string, project: string): HandFact[] }>> = {
  jira_cloud: { steps: 'specs.trackers.sync.webhook.steps', url: 'specs.trackers.sync.webhook.url', facts: inJira },
  jira_datacenter: { steps: 'specs.trackers.sync.webhook.steps', url: 'specs.trackers.sync.webhook.url', facts: inJira },
  azure_devops: {
    steps: 'specs.trackers.sync.webhook.stepsAzure',
    url: 'specs.trackers.sync.webhook.url',
    facts: (t, secret) => [
      { name: 'secret', label: t('specs.trackers.sync.webhook.header'), value: azureHeader(secret), copy: true },
      { name: 'events', label: t('specs.trackers.sync.webhook.eventsAzure'), value: listed(t, AZURE_EVENT_KEYS) },
      { name: 'details', label: t('specs.trackers.sync.webhook.details'), value: t('specs.trackers.sync.webhook.detailsAzure') },
    ],
  },
  github_issues: {
    steps: 'specs.trackers.sync.webhook.stepsGithub',
    url: 'specs.trackers.sync.webhook.payloadUrl',
    facts: (t, secret) => [
      { name: 'type', label: t('specs.trackers.sync.webhook.contentType'), value: 'application/json' },
      { name: 'secret', label: t('specs.trackers.sync.webhook.secret'), value: secret, copy: true },
      { name: 'events', label: t('specs.trackers.sync.webhook.eventsGithub'), value: listed(t, GITHUB_EVENT_KEYS) },
    ],
  },
  gitlab_issues: {
    steps: 'specs.trackers.sync.webhook.stepsGitlab',
    url: 'specs.trackers.sync.webhook.url',
    facts: (t, secret) => [
      { name: 'secret', label: t('specs.trackers.sync.webhook.secretToken'), value: secret, copy: true },
      { name: 'events', label: t('specs.trackers.sync.webhook.eventsGitlab'), value: listed(t, GITLAB_EVENT_KEYS) },
    ],
  },
  linear: {
    steps: 'specs.trackers.sync.webhook.stepsLinear',
    url: 'specs.trackers.sync.webhook.url',
    makesSecret: true,
    facts: (t, _, team) => [
      { name: 'team', label: t('specs.trackers.sync.webhook.team'), value: team },
      { name: 'events', label: t('specs.trackers.sync.webhook.eventsLinear'), value: listed(t, LINEAR_EVENT_KEYS) },
    ],
  },
}

/** Whether the secret that the tracker made is asked for: nobody brought it yet, or a message says that it is another one. */
export const asksForSecret = ({ tracker, webhook }: Pick<TrackerSync, 'tracker' | 'webhook'>): boolean =>
  WEBHOOK_BY_HAND[tracker.kind].makesSecret === true && webhook?.madeBy === 'person' && (webhook.problem === 'secret_needed' || webhook.problem === 'signature_wrong')
/** As the service takes one (`TrackerWebhookBody`). */
export const isSigningSecret = (text: string): boolean => /^[\x21-\x7e]{16,256}$/.test(text.trim())

// ── what is sent to the tracker ─────────────────────────────────────────────────────

/** What nothing gets through for, in words; `when` and `rights` are for the sentences that take them. Null: all is well. `writer`: with `relay`, what signs in is in the relay's file, so no other one is given here. */
export function sendingProblem({ problem, waitsUntil, writer }: { problem: string | null; waitsUntil: string | null; writer?: TrackerSync['sending']['writer'] }): { key: string; waits: boolean } | null {
  if (problem === null) return null
  if (waitsUntil !== null && problem === 'too_many_requests') return { key: 'specs.trackers.sync.sending.asksToWait', waits: true }
  if (waitsUntil !== null && problem === 'unreachable') return { key: 'specs.trackers.sync.sending.away', waits: true }
  if (waitsUntil !== null && problem === 'relay_away') return { key: 'specs.trackers.sync.sending.relayAway', waits: true }
  if (writer?.relay) return { key: problemKey(problem, 'jira_datacenter', true), waits: false }
  if (problem === 'rights_missing' || problem === 'credential_refused' || problem === 'credential_expired') return { key: 'specs.trackers.sync.sending.newToken', waits: false }
  return { key: problemKey(problem), waits: false }
}

const SENDING_CONFLICTS: Readonly<Record<string, string>> = {
  sync_off: 'specs.trackers.sync.sending.errors.syncOff',
  changed: 'specs.trackers.sync.sending.errors.changed',
}

/** What the connected account lacks to make a webhook, where that is not the right of Jira. */
const NOT_ALLOWED_KEYS: Partial<Record<Tracker['kind'], string>> = { azure_devops: 'specs.trackers.sync.errors.notAllowedAzure', linear: 'specs.trackers.sync.errors.notAllowedLinear' }

/** The sentence of a failed read or change of this page; `kind` is the project's. */
export function syncProblem(error: unknown, kind?: Tracker['kind']): SpecsProblem {
  const code = codeOf(error)
  const reason = code === 'conflict' ? detailString(error, 'reason') : null
  if (reason === 'not_allowed') return { key: (kind && NOT_ALLOWED_KEYS[kind]) ?? 'specs.trackers.sync.errors.notAllowed' }
  if (reason && Object.hasOwn(SENDING_CONFLICTS, reason)) return { key: SENDING_CONFLICTS[reason]! }
  if (reason === 'by_hand_only') return { key: 'specs.trackers.sync.errors.byHandOnly' }
  if (code === 'feature_disabled') return { key: 'specs.trackers.sync.off' }
  if (code === 'validation_failed' && reasonsOf(error).includes('token_needed')) return { key: 'specs.trackers.sync.sending.errors.tokenNeeded' }
  if (invalidFields(error).includes('people')) return { key: 'specs.trackers.sync.errors.person' }
  return trackerProblem(error)
}

const reasonsOf = (error: unknown): unknown[] => {
  const details = (error as { details?: unknown } | null)?.details
  return Array.isArray(details) ? details.map((d: { reason?: unknown } | null) => d?.reason) : []
}
