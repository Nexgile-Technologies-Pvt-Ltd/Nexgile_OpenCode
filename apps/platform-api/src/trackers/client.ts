/**
 * JSY-1.1 (#1087): what the reading of tickets (read.ts) knows of a tracker, and all it knows of one. Jira Cloud and Jira
 * Data Center are two clients of this interface (`jira/`); Azure DevOps (JSY-4) is to be the next.
 *
 * Everything a client answers comes from outside and is untrusted: it is bounded here and in the clients, shown as text,
 * and reaches a model only as data. A client calls nothing but its connection's session (`knowledge/connections/`), holds
 * no database connection, and says what went wrong with a `ConnectionProblem`.
 *
 * A ticket is known by its `externalId`, which it keeps when it gets another key; an id is a whole number, so that a list
 * in the order of the ids is stable: a ticket that changes while a project is read moves no other one.
 */
import type { TrackerCategory, TrackerChange, TrackerFieldKind, TrackerLevel, TrackerLink } from '@nexgile/platform-client'

export interface TrackerProjectRef {
  externalId: string
  key: string
  name: string
}

/** What a project's tickets are made of: the names a mapping (JSY-1.2) starts from. */
export interface TrackerShape {
  types: Array<{ id: string; name: string; level: TrackerLevel }>
  statuses: Array<{ id: string; name: string; category: TrackerCategory | null }>
  /** The customer's own fields, which a person may pick. */
  fields: Array<{ id: string; name: string; kind: TrackerFieldKind }>
  linkTypes: Array<{ name: string; outward: string; inward: string }>
  /** Jira Data Center: the own field that names a ticket's epic. */
  epicField: string | null
  /** The own field of Jira Software that holds a ticket's sprints. */
  sprintField: string | null
}

export interface ReadTicket {
  externalId: string
  key: string
  title: string
  typeId: string
  statusId: string
  type: string
  status: string
  category: TrackerCategory | null
  resolution: string | null
  priority: string | null
  /** Markdown. */
  body: string
  parentKey: string | null
  links: TrackerLink[]
  labels: string[]
  components: string[]
  fixVersions: string[]
  affectsVersions: string[]
  /** Names. */
  reporter: string | null
  assignee: string | null
  /** The assignee's account in the tracker, which a person says whose it is (JSY-2.1). */
  assigneeId: string | null
  /** The name of the sprint it is in: the running one, else the next, else the last. */
  sprint: string | null
  dueOn: string | null
  createdAt: Date
  changedAt: Date
  resolvedAt: Date | null
  /** The picked own fields, by id. */
  fields: Record<string, string | number>
  /** Newest first: changes of the status, the resolution, the type and the key. */
  history: TrackerChange[]
}

/** Where a list goes on: behind this id; `token` is the tracker's own name of that place, while it knows it. */
export interface TicketCursor {
  after: string
  token: string | null
}
export interface TicketQuery {
  /** The project's id. */
  project: string
  /** Null: from the first ticket. */
  from: TicketCursor | null
  /** Only tickets that changed since; null: every ticket. */
  since: Date | null
  /** Ids of own fields. */
  fields: readonly string[]
  epicField: string | null
  sprintField: string | null
  size: number
}

export interface TrackerClient {
  /** Finds out the account's time zone, in which it says dates; call it once before the others. */
  open(): Promise<void>
  /** The projects the account sees, by name, a page at a time. */
  projects(search: string, start: number): Promise<{ projects: TrackerProjectRef[]; next: number | null }>
  /** By its id or key; null: not there, or not for this account. */
  project(ref: string): Promise<TrackerProjectRef | null>
  shape(project: string): Promise<TrackerShape>
  /** How many tickets the account sees in the project; null when the tracker does not say. */
  count(project: string): Promise<number | null>
  tickets(query: TicketQuery): Promise<{ tickets: ReadTicket[]; next: TicketCursor | null }>
  /** The ids of the project's tickets behind `after`, in their order. */
  ids(project: string, after: string | null): Promise<{ ids: string[]; next: string | null }>
  /** These tickets of the project; one that is not there is left out. */
  some(ids: readonly string[], query: Pick<TicketQuery, 'project' | 'fields' | 'epicField' | 'sprintField'>): Promise<ReadTicket[]>
}

/** Where a person opens a ticket. */
export const ticketAddress = (address: string, key: string): string => `${address}/browse/${encodeURIComponent(key)}`
