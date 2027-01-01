/**
 * JSY-2.2 (#1091): what a work item makes of its ticket, as rules without a database and without Jira. The counterpart of
 * `sync/rules.ts`, for the fields that Nexgile sets.
 *
 * - **What is sent is the item as it is now**, compared with the ticket as it is now: ten changes in a row are one, and a
 *   ticket that has the value already gets nothing.
 * - **A value that somebody changed in Jira is put right**, and a comment there says what it was: `known` has the value the
 *   ticket had when both sides were last the same. After `PUT_RIGHT` times in an hour Nexgile gives up and says so: a rule
 *   in Jira that changes a field back would go on for ever.
 * - **A field that is empty here does not empty the ticket** the first time the two are compared: turning the sending on
 *   for a project whose items have no labels yet takes no label away. From then on an empty field is a value like others.
 *   A priority of None is sent only to a tracker that has a word of its own for it (`noPriority`): Jira has none that is sure.
 * - **The status** is the one a person chose for it, else one that means it by the mapping (JSY-1.2), else the nearest: a
 *   Jira without a status for In review keeps the ticket in progress. A ticket that is in another status of the same
 *   meaning stays there. Where a tracker knows only open and closed, a ticket is open whatever its item does meanwhile.
 */
import { TRACKER_SENDING_LIMITS, type TrackerCategory, type WorkItemPriority, type WorkItemStatus, type WorkItemTicket, type WorkItemTicketField, type WorkItemTicketProblem } from '@nexgile/platform-client'
import { cut } from '../jira/fields.ts'
import { isOpen, onlyClosedOf, onlyOpenOf } from '../mapping.ts'
import type { FormsThere } from '../products.ts'
import { labelsHere, sameLabels, short, textHere, type Known, type KnownField } from '../sync/rules.ts'

/** The longest title of a ticket: Jira and Azure DevOps refuse one more. */
const TITLE_CHARS = 255
const HOUR_MS = 3_600_000
const WORDS_CHARS = 255

export interface NamedStatus {
  id: string
  name: string
}
export interface MeantStatus extends NamedStatus {
  means: WorkItemStatus
  category: TrackerCategory | null
}

/** A ticket as the copy has it. */
export interface TicketNow {
  statusId: string
  statusName: string
  /** What its status and resolution mean here. */
  state: WorkItemStatus
  title: string
  body: string
  /** The words that were not copied: they are not known then. */
  leftOut: { title: boolean; body: boolean }
  priority: string | null
  assignee: { accountId: string | null; name: string } | null
  dueDate: string | null
  labels: readonly string[]
}
export interface ItemNow {
  title: string
  status: WorkItemStatus
  priority: WorkItemPriority
  assignee: { userId: string; name: string | null } | null
  dueDate: string | null
  labels: readonly string[]
  purpose: string
}

/** How words of Nexgile are found there. */
export interface MeaningsThere {
  priority(name: string): WorkItemPriority | null
  /** A ticket can be without a priority there, which is what None means here. */
  noPriority?: boolean
  /** The member an account is. */
  person(accountId: string): string | null
  /** Whether a ticket is given to this account so that an agent works on it. */
  agent(accountId: string): boolean
  /** The account of a member. */
  account(userId: string): string | null
  /** Whether a resolution says that a ticket was closed without being built. */
  dropped(resolution: string): boolean
  statuses: readonly MeantStatus[]
  /** What a person chose, by the ids of statuses there. */
  chosen: Partial<Record<WorkItemStatus, string>>
  /** How our words look there. */
  forms: FormsThere
}

export interface Step {
  field: WorkItemTicketField
  /** As a person reads them; null: empty. */
  from: string | null
  to: string | null
  putsBack: boolean
}
export interface Plan {
  /** What to change in the ticket; the priority as it is called here, which only Jira can translate for sure. */
  edit: { title?: string; purpose?: string; priority?: WorkItemPriority; dueDate?: string | null; labels?: string[]; assignee?: string | null }
  /**
   * The statuses that will do, the best one first. `closes`: as one that was built or one that was dropped, which the
   * resolution says; `byResolution`: nothing but the resolution would say that it was dropped. `near`: the ones for a ticket
   * of a type that has none of them.
   */
  status: { wanted: NamedStatus[]; near: NamedStatus[]; closes: 'built' | 'dropped' | null; byResolution: boolean } | null
  steps: Step[]
  /** The fields that need nothing, as they are on both sides. */
  known: Known
  /** For the fields of `steps`: what to remember while they are on their way. */
  sent: Known
  problems: WorkItemTicket['problems']
}

// ── values as the tracker can hold them ─────────────────────────────────────────────

export function titleThere(title: string): string {
  const line = title.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim()
  return line.length <= TITLE_CHARS ? line : `${cut(line, TITLE_CHARS - 1).trimEnd()}…`
}
/** How a comment of ours in the tracker begins (deliver.ts): it says nothing about the product, and is not read back (JSY-3). */
export const PUT_RIGHT = 'Nexgile sets these fields of the ticket'

export function labelsThere(labels: readonly string[], forms: Pick<FormsThere, 'label'>): string[] {
  const byName = new Map(labels.map((l) => [forms.label(l).toLowerCase(), forms.label(l)]))
  byName.delete('')
  return [...byName.values()]
}

/** Whether a ticket's text is the item's: also when it only went through the tracker's format, or is longer than an item can hold and was cut here. */
export const sameText = (theirs: string, ours: string, forms: Pick<FormsThere, 'thereAndBack'>): boolean => theirs.trim() === ours.trim() || textHere(theirs) === ours || forms.thereAndBack(ours).includes(theirs)

// ── the status ───────────────────────────────────────────────────────────────

/** Where a project has no status for one: the nearest that says nothing wrong. */
const NEAREST: Readonly<Record<WorkItemStatus, readonly WorkItemStatus[]>> = { backlog: ['ready'], ready: ['backlog'], blocked: ['in_progress', 'in_review'], in_progress: ['in_review'], in_review: ['in_progress'], done: [], canceled: ['done'] }

/** The statuses of a ticket that mean `state`, the one it gets first; none: the Jira project has nothing for it. */
export function statusesFor(state: WorkItemStatus, { statuses, chosen }: Pick<MeaningsThere, 'statuses' | 'chosen'>): { to: MeantStatus[]; decided: boolean } {
  const picked = statuses.find((s) => s.id === chosen[state])
  const own = statuses.filter((s) => s.means === state && s !== picked)
  if (picked) return { to: [picked, ...own], decided: true }
  if (own.length > 0) return { to: own, decided: false }
  const open = isOpen(state) ? onlyOpenOf(statuses) : null
  if (open) return { to: [open], decided: false }
  const near = NEAREST[state].find((other) => statuses.some((s) => s.means === other))
  return { to: near ? statuses.filter((s) => s.means === near) : [], decided: false }
}

/** The statuses for a ticket whose type has none that means `state`. A ticket is not closed as built for want of a word for "dropped". */
const nearTo = (state: WorkItemStatus, statuses: readonly MeantStatus[]): MeantStatus[] => (state === 'canceled' ? [] : NEAREST[state].flatMap((other) => statuses.filter((s) => s.means === other)))

/** Whether an item that is dropped only closes its ticket: where nothing there says why one was closed, "Closed" is not wrong. */
const closesOnly = (state: WorkItemStatus, { statuses, forms }: Pick<MeaningsThere, 'statuses' | 'forms'>): boolean => state === 'canceled' && forms.noReasons === true && onlyClosedOf(statuses) !== null

/** Whether a ticket is where an item of this status wants it. */
function isThere(state: WorkItemStatus, ticket: Pick<TicketNow, 'state' | 'statusId'>, { to, decided }: ReturnType<typeof statusesFor>, mean: Pick<MeaningsThere, 'statuses' | 'forms'>): boolean {
  if (ticket.state === state) return true
  if (closesOnly(state, mean)) return to.some((s) => s.id === ticket.statusId)
  // closed is told apart by the resolution, not only by the status
  if (state === 'canceled') return to[0]?.means === 'canceled' && to.some((s) => s.id === ticket.statusId)
  if (state === 'done') return ticket.state !== 'canceled' && to.some((s) => s.id === ticket.statusId)
  // an item that is blocked where Jira has no word for it: its ticket stays where it is while it is open
  if (state === 'blocked' && !decided && to[0]?.means !== 'blocked') return ticket.state !== 'done' && ticket.state !== 'canceled'
  return to.some((s) => s.id === ticket.statusId)
}

// ── the rules ────────────────────────────────────────────────────────────────

const words = (text: string | null) => (text === null || text === '' ? null : cut(text.replace(/\s+/g, ' ').trim().toWellFormed(), WORDS_CHARS))

export function planFor(sends: readonly WorkItemTicketField[], ticket: TicketNow, item: ItemNow, before: Known, mean: MeaningsThere, now: Date): Plan {
  const plan: Plan = { edit: {}, status: null, steps: [], known: {}, sent: {}, problems: [] }
  const problem = (field: WorkItemTicketField, code: WorkItemTicketProblem, value: string | null = null) => void plan.problems.push({ field, code, value: words(value) })

  /** True when the field has to be sent. `same`: both sides say the same, whatever was known of them. */
  function goes(field: WorkItemTicketField, of: { theirs: string | null; ours: string | null; same: boolean; from: string | null; to: string | null }): boolean {
    const was = before[field]
    const [theirs, ours] = [of.theirs === null ? null : short(of.theirs), of.ours === null ? null : short(of.ours)]
    const recent = was?.back && now.getTime() - Date.parse(was.back.since) < HOUR_MS ? was.back : undefined
    const settled = (): false => {
      plan.known[field] = { theirs, ours, ...(recent ? { back: recent } : {}) }
      return false
    }
    if (of.same || (was && !was.sent && was.theirs === theirs && was.ours === ours)) return settled()
    if (ours === null && theirs !== null && (!was || (was.ours === null && was.theirs !== null))) return settled()
    // it is known what the ticket had, and it has something else; or that was so when a sending began that did not arrive
    const again = was?.sent === true && was.over === true && was.theirs === theirs
    const putsBack = was !== undefined && (was.sent ? again : was.theirs !== theirs)
    const mine = was?.ours !== ours
    if (putsBack && !again && !mine && recent && recent.times >= TRACKER_SENDING_LIMITS.putRight) {
      problem(field, 'changed_back', of.from)
      return false
    }
    plan.steps.push({ field, from: words(of.from), to: words(of.to), putsBack })
    // one that did not arrive is counted already
    const counted = was?.sent ? recent : putsBack ? { times: (recent?.times ?? 0) + 1, since: recent?.since ?? now.toISOString() } : undefined
    plan.sent[field] = { theirs, ours, sent: true, ...(putsBack ? { over: true } : {}), ...(counted && !mine ? { back: counted } : {}) }
    return true
  }

  for (const field of sends) {
    switch (field) {
      case 'status': {
        const found = statusesFor(item.status, mean)
        const { to } = found
        if (to.length === 0) {
          problem('status', 'no_status', item.status)
          break
        }
        const same = isThere(item.status, ticket, found, mean)
        const closes = item.status === 'canceled' ? 'dropped' : item.status === 'done' ? 'built' : null
        if (goes('status', { theirs: ticket.statusName, ours: item.status, same, from: ticket.statusName, to: to[0]!.name })) plan.status = { wanted: to.map(({ id, name }) => ({ id, name })), near: nearTo(item.status, mean.statuses).map(({ id, name }) => ({ id, name })), closes, byResolution: closes === 'dropped' && to[0]!.means !== 'canceled' && !closesOnly(item.status, mean) }
        break
      }
      case 'title': {
        const title = titleThere(item.title)
        // what nobody here could read is not written over
        if (ticket.leftOut.title && !before.title) {
          problem('title', 'text_left_out')
          break
        }
        // from then on it counts as what it was when both were the same
        const theirs = ticket.leftOut.title ? (before.title?.theirs ?? null) : ticket.title
        if (goes('title', { theirs, ours: title, same: !ticket.leftOut.title && ticket.title === title, from: theirs, to: title })) plan.edit.title = title
        break
      }
      case 'purpose': {
        if (ticket.leftOut.body && !before.purpose) {
          problem('purpose', 'text_left_out')
          break
        }
        const ours = item.purpose.trim() === '' ? null : item.purpose
        const theirs = ticket.leftOut.body ? (before.purpose?.theirs ?? null) : ticket.body.trim() === '' ? null : ticket.body
        if (goes('purpose', { theirs, ours, same: !ticket.leftOut.body && sameText(ticket.body, item.purpose, mean.forms), from: ticket.leftOut.body ? null : theirs, to: ours })) plan.edit.purpose = item.purpose
        break
      }
      case 'priority': {
        if (item.priority === 'none' && !mean.noPriority) {
          plan.known.priority = { theirs: ticket.priority, ours: 'none' }
          break
        }
        const [none, ours] = [mean.noPriority === true && ticket.priority === null, item.priority === 'none' ? null : item.priority]
        const same = none ? ours === null : ticket.priority !== null && mean.priority(ticket.priority) === item.priority
        if (goes('priority', { theirs: ticket.priority, ours, same, from: ticket.priority, to: ours })) plan.edit.priority = item.priority
        break
      }
      case 'assignee': {
        const theirs = ticket.assignee && (ticket.assignee.accountId ?? ticket.assignee.name)
        // an agent has it: nobody took it away, until somebody here says who it is for
        const byAgent = !!ticket.assignee?.accountId && mean.agent(ticket.assignee.accountId) && (!before.assignee || (!before.assignee.sent && before.assignee.ours === (item.assignee?.userId ?? null)))
        const same = byAgent || (item.assignee === null ? ticket.assignee === null : !!ticket.assignee?.accountId && mean.person(ticket.assignee.accountId) === item.assignee.userId)
        const account = item.assignee && mean.account(item.assignee.userId)
        if (item.assignee && !same && !account) {
          problem('assignee', 'no_account', item.assignee.name)
          break
        }
        if (goes('assignee', { theirs, ours: item.assignee?.userId ?? null, same, from: ticket.assignee?.name ?? null, to: item.assignee?.name ?? item.assignee?.userId ?? null })) plan.edit.assignee = account
        break
      }
      case 'dueDate':
        if (goes('dueDate', { theirs: ticket.dueDate, ours: item.dueDate, same: ticket.dueDate === item.dueDate, from: ticket.dueDate, to: item.dueDate })) plan.edit.dueDate = item.dueDate
        break
      case 'labels': {
        const labels = labelsThere(item.labels, mean.forms)
        const inOrder = (names: readonly string[]) => (names.length === 0 ? null : names.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(', '))
        if (goes('labels', { theirs: inOrder(ticket.labels), ours: inOrder(labels), same: sameLabels(ticket.labels, labels) || sameLabels(labelsHere(ticket.labels) ?? ticket.labels, item.labels), from: inOrder(ticket.labels), to: inOrder(labels) })) plan.edit.labels = labels
        break
      }
      case 'phase':
        // a sprint is never set from here
        break
    }
  }
  return plan
}

/** What is known of the fields after they were sent and the ticket was read again; `fields` are the ones that arrived. */
export function knownAfter(plan: Pick<Plan, 'known' | 'sent'>, before: Known, fields: ReadonlySet<WorkItemTicketField>, ticket: TicketNow): Known {
  const theirs = (field: WorkItemTicketField): string | null => {
    const value = { status: ticket.statusName, title: ticket.title, purpose: ticket.body.trim() === '' ? null : ticket.body, priority: ticket.priority, assignee: ticket.assignee && (ticket.assignee.accountId ?? ticket.assignee.name), dueDate: ticket.dueDate, labels: ticket.labels.length === 0 ? null : ticket.labels.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join(', '), phase: null }[field]
    return value === null ? null : short(value)
  }
  const out: Known = { ...plan.known }
  for (const [field, sent] of Object.entries(plan.sent) as Array<[WorkItemTicketField, KnownField]>) {
    if (fields.has(field)) out[field] = { theirs: theirs(field), ours: sent.ours, ...(sent.back ? { back: sent.back } : {}) }
    // refused: what was known before counts, so that the value from here goes again when somebody tries
    else if (before[field]) out[field] = before[field]
  }
  return out
}

/** Which of Jira's priorities means `wanted`; what a person said goes before a name that speaks for itself. */
export const priorityThere = (wanted: WorkItemPriority, choices: readonly NamedStatus[], mean: Pick<MeaningsThere, 'priority'>): NamedStatus | null => choices.find((c) => mean.priority(c.name) === wanted) ?? null
