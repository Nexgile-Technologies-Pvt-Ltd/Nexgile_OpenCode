/**
 * JSY-2.1 (#1090): what a ticket makes of its work item, as rules without a database.
 *
 * - **Each field has one side that sets it** (`TrackerOwners`), and that side's value is right. Who changed what first does
 *   not matter, so no clock is compared and nothing can go round in circles: a field that already has the owner's value is
 *   not written.
 * - A value is compared as it would be here (`ours`): two statuses of Jira that both mean In progress are no change.
 * - What cannot be applied leaves the field as it is, or empty for a person nobody named, and is a problem of the pair with
 *   what the ticket says. It is tried again when either side, or the settings, change.
 * - Where a tracker knows only open and closed, an open ticket leaves an item that is open as far as it is here,
 *   and a closed one an item that is dropped.
 * - `known` keeps the last value of each field on both sides.
 */
import { wholeText } from '@nexgile/db'
import { TrackerOwners as TrackerOwnersSchema, WORK_ITEM_LIMITS, WORK_ITEM_TICKET_FIELDS, type TrackerOwners, type WorkItemPriority, type WorkItemStatus, type WorkItemTicket, type WorkItemTicketField, type WorkItemTicketProblem } from '@nexgile/platform-client'
import { createHash } from 'node:crypto'
import { isOpen } from '../mapping.ts'

/** What a copied ticket says. */
export interface TicketFacts {
  key: string
  title: string
  status: WorkItemStatus
  /** The status as Jira names it. */
  statusName: string
  priority: string | null
  assignee: { accountId: string | null; name: string } | null
  dueDate: string | null
  labels: readonly string[]
  /** Markdown. */
  body: string
  /** Its text was not copied (`title` is the key then, unless only the text was the reason). */
  leftOut: boolean
  sprint: string | null
}

export interface ItemFacts {
  title: string
  status: WorkItemStatus
  priority: WorkItemPriority
  assigneeId: string | null
  startDate: string | null
  dueDate: string | null
  labels: readonly string[]
  purpose: string
  phaseId: string | null
  /** Its line in `tasks.md` sets its title. */
  hasTaskLine: boolean
}

/** How words of Jira are found here. */
export interface Meanings {
  priority(name: string): WorkItemPriority | null
  /** The member an account is; `no_access` for one who may not edit the project's items, `agent` for the account of an agent, which is nobody here. */
  person(accountId: string): { userId: string } | 'no_access' | 'agent' | null
  phase(sprint: string): string | null
  /** The tracker has one status for everything that is not closed: it does not say how far an open ticket is. */
  onlyOpen: boolean
  /** And one for everything that is closed, without a reason: it does not say whether the ticket was built. */
  onlyClosed: boolean
}

/** A change of an item that its ticket asks for: only what differs. */
export interface FromTicket {
  title?: string
  status?: WorkItemStatus
  priority?: WorkItemPriority
  assigneeId?: string | null
  dueDate?: string | null
  labels?: string[]
  purpose?: string
  phaseId?: string | null
}

/**
 * `sent`: a value from here is on its way there, and whether it arrived is not known; `over`: it goes over a value that
 * somebody set there. `back`: how often the field was put right there, and since when (JSY-2.2).
 */
export interface KnownField {
  theirs: string | null
  ours: string | null
  sent?: true
  over?: true
  back?: { times: number; since: string }
}
export type Known = Partial<Record<WorkItemTicketField, KnownField>>
export interface Settled {
  change: FromTicket
  known: Known
  problems: WorkItemTicket['problems']
}

export const DEFAULT_OWNERS: TrackerOwners = { status: 'jira', assignee: 'jira', title: 'jira', purpose: 'none', priority: 'jira', dueDate: 'jira', labels: 'none', phase: 'none' }

/** The owners as they are stored; a field that is not named has its default. */
export const ownersOf = (stored: Record<string, unknown>): TrackerOwners => {
  const parsed = TrackerOwnersSchema.partial().safeParse(stored)
  return { ...DEFAULT_OWNERS, ...(parsed.success ? parsed.data : {}) }
}

export const setsOf = (owners: TrackerOwners): WorkItemTicketField[] => WORK_ITEM_TICKET_FIELDS.filter((field) => owners[field] === 'jira')
/** The fields that are set here and sent to the ticket. */
export const sendsOf = (owners: TrackerOwners): WorkItemTicketField[] => WORK_ITEM_TICKET_FIELDS.filter((field) => owners[field] === 'nexgile')

// ── texts as an item can hold them ───────────────────────────────────────────

/** A title: one line, no characters that turn the writing direction, at most 300; the end of a longer one is left out. */
export function titleHere(title: string): string {
  const all = [...title.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()]
  return all.length <= WORK_ITEM_LIMITS.titleChars ? all.join('') : `${all.slice(0, WORK_ITEM_LIMITS.titleChars - 1).join('').trimEnd()}…`
}

const bytes = (text: string) => Buffer.byteLength(text, 'utf8')
/** A text of at most 16 KB; a longer one ends with "…". */
export function textHere(body: string): string {
  const text = body.replace(/[^\P{Cc}\t\n\r]+/gu, '').trim()
  if (bytes(text) <= WORK_ITEM_LIMITS.sectionBytes) return text
  let [low, high] = [0, text.length]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (bytes(text.slice(0, middle).toWellFormed()) <= WORK_ITEM_LIMITS.sectionBytes - 5) low = middle
    else high = middle - 1
  }
  const end = text.charCodeAt(low - 1)
  return `${text.slice(0, end >= 0xd800 && end <= 0xdbff ? low - 1 : low).trimEnd()}\n\n…`
}

/** Labels as an item has them: names of at most 50 characters, once whatever their case. Null when there are more than an item can have. */
export function labelsHere(labels: readonly string[]): string[] | null {
  const byName = new Map<string, string>()
  for (const label of labels) {
    const name = [...label.replace(/\p{Cc}+/gu, ' ').trim()].slice(0, WORK_ITEM_LIMITS.labelChars).join('').trim()
    if (name && !byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), name)
  }
  return byName.size > WORK_ITEM_LIMITS.labelsPerItem ? null : [...byName.values()]
}

// ── the rules ────────────────────────────────────────────────────────────────

export const short = (text: string) => (text.length <= 255 ? text : createHash('sha256').update(text).digest('hex'))
export const sameLabels = (a: readonly string[], b: readonly string[]) => {
  const names = (of: readonly string[]) => of.map((l) => l.toLowerCase()).sort().join('\n')
  return names(a) === names(b)
}

export function settle(owners: TrackerOwners, ticket: TicketFacts, item: ItemFacts, mean: Meanings): Settled {
  const change: FromTicket = {}
  const known: Known = {}
  const problems: Settled['problems'] = []
  const problem = (field: WorkItemTicketField, code: WorkItemTicketProblem, value: string | null = null) => void problems.push({ field, code, value: value === null ? null : wholeText(value.slice(0, 255)) })
  const note = (field: WorkItemTicketField, theirs: string | null, ours: string | null) => void (known[field] = { theirs: theirs === null ? null : short(theirs), ours: ours === null ? null : short(ours) })
  const sets = new Set(setsOf(owners))

  if (sets.has('status')) {
    const saysNothing = isOpen(ticket.status) ? mean.onlyOpen && isOpen(item.status) : mean.onlyClosed && !isOpen(item.status)
    const status = saysNothing ? item.status : ticket.status
    if (status !== item.status) change.status = status
    note('status', ticket.statusName, status)
  }

  if (sets.has('assignee')) {
    let userId: string | null = null
    if (ticket.assignee) {
      const found = ticket.assignee.accountId === null ? null : mean.person(ticket.assignee.accountId)
      if (found === null) problem('assignee', 'person_unknown', ticket.assignee.name)
      else if (found === 'no_access') problem('assignee', 'person_no_access', ticket.assignee.name)
      else if (found !== 'agent') userId = found.userId
    }
    if (userId !== item.assigneeId) change.assigneeId = userId
    note('assignee', ticket.assignee?.accountId ?? null, userId)
  }

  // the line of `tasks.md` is the title's owner where there is one
  if (sets.has('title') && !item.hasTaskLine) {
    const title = titleHere(ticket.title)
    if (ticket.leftOut && ticket.title === ticket.key) problem('title', 'text_left_out')
    else if (title) {
      if (title !== item.title) change.title = title
      note('title', ticket.title, title)
    }
  }

  if (sets.has('purpose')) {
    const text = textHere(ticket.body)
    if (ticket.leftOut) problem('purpose', 'text_left_out')
    else {
      if (text !== item.purpose) change.purpose = text
      note('purpose', ticket.body, text)
    }
  }

  if (sets.has('priority')) {
    const priority = ticket.priority === null ? 'none' : mean.priority(ticket.priority)
    if (priority === null) problem('priority', 'priority_unknown', ticket.priority)
    else {
      if (priority !== item.priority) change.priority = priority
      note('priority', ticket.priority, priority)
    }
  }

  if (sets.has('dueDate')) {
    if (ticket.dueDate !== null && item.startDate !== null && ticket.dueDate < item.startDate) problem('dueDate', 'due_before_start', ticket.dueDate)
    else {
      if (ticket.dueDate !== item.dueDate) change.dueDate = ticket.dueDate
      note('dueDate', ticket.dueDate, ticket.dueDate)
    }
  }

  if (sets.has('labels')) {
    const labels = labelsHere(ticket.labels)
    if (labels === null) problem('labels', 'labels_too_many')
    else {
      if (!sameLabels(labels, item.labels)) change.labels = labels
      note('labels', ticket.labels.join(', '), labels.join(', '))
    }
  }

  if (sets.has('phase')) {
    const phaseId = ticket.sprint === null ? null : mean.phase(ticket.sprint)
    if (ticket.sprint !== null && phaseId === null) problem('phase', 'phase_unknown', ticket.sprint)
    else {
      if (phaseId !== item.phaseId) change.phaseId = phaseId
      note('phase', ticket.sprint, phaseId)
    }
  }

  return { change, known, problems }
}
