/**
 * JSY-1.1 (#1087): what the reading of tickets (read.ts) knows of a tracker, and all it knows of one. Jira Cloud and Jira
 * Data Center are two clients of this interface (`jira/`), Azure DevOps Boards is another (`azure/`, JSY-4), and so are GitHub
 * Issues (`github/`), GitLab Issues (`gitlab/`) and Linear (`linear/`, DOR-8); `products.ts` says which tracker has which.
 *
 * Everything a client answers comes from outside and is untrusted: it is bounded here and in the clients, shown as text,
 * and reaches a model only as data. A client calls nothing but its connection's session (`knowledge/connections/`), holds
 * no database connection, and says what went wrong with a `ConnectionProblem`.
 *
 * A ticket is known by its `externalId`, which it keeps when it gets another key; an id is a whole number, so that a list
 * in the order of the ids is stable: a ticket that changes while a project is read moves no other one. A tracker that gives
 * its list in another order (listing.ts) has the place in it as `TicketCursor.after`, which grows in the same way.
 */
import { LINEAR_HOST } from './linear/host.ts'
import { commentAnchorOf } from './linear/fields.ts'
import type { TrackerCategory, TrackerChange, TrackerFieldKind, TrackerFieldRef, TrackerLevel, TrackerLink, TrackerStatusTarget, TrackerTypeTarget, WorkItemPriority } from '@nexgile/platform-client'

export interface TrackerProjectRef {
  externalId: string
  key: string
  name: string
}

/**
 * JSY-4: what the tickets of a known kind of project mean here, before a person looks: the first proposal of the mapping
 * (mapping.ts) where it says something, instead of what categories and words say. Kept with the copy, so that it stays the
 * one that was used until the project is read again.
 */
export interface ReadyMapping {
  name: string
  version: number
  /** By the ids of the project's types and statuses. */
  types: Record<string, TrackerTypeTarget>
  statuses: Record<string, TrackerStatusTarget>
  /** By the priority's name. */
  priorities: Record<string, WorkItemPriority>
  /** Names of resolutions that mean "not built". */
  dropped: readonly string[]
  /** Fields that are copied without being picked. */
  fields: { acceptance: TrackerFieldRef | null; estimate: TrackerFieldRef | null }
}

/** What a project's tickets are made of: the names a mapping (JSY-1.2) starts from. */
export interface TrackerShape {
  types: Array<{ id: string; name: string; level: TrackerLevel }>
  statuses: Array<{ id: string; name: string; category: TrackerCategory | null }>
  /** The ids of the statuses that the tracker itself calls closed without being built, whatever a team named them. */
  dropped?: string[]
  /**
   * The ids of the statuses that a ticket cannot be given from here: GitHub closes an issue as a duplicate only together
   * with the one that it repeats. Nobody is offered one of them as the status that a work item's ticket gets.
   */
  notFromHere?: string[]
  /** The customer's own fields, which a person may pick. */
  fields: Array<{ id: string; name: string; kind: TrackerFieldKind }>
  linkTypes: Array<{ name: string; outward: string; inward: string }>
  /** Jira Data Center: the own field that names a ticket's epic. */
  epicField: string | null
  /** The own field of Jira Software that holds a ticket's sprints. */
  sprintField: string | null
  /** Nothing for a tracker whose projects have no kinds that are known: Jira. */
  ready?: ReadyMapping
  /** A ticket can be without a priority, and the tracker has one word for that: Linear. */
  noPriority?: true
}

/** A comment of a ticket (JSY-3). */
export interface ReadComment {
  externalId: string
  /** Its place among the comments the account sees, the oldest is 1. */
  number: number
  author: string | null
  /** An app wrote it and not a person, as the tracker says. */
  app: boolean
  /** Only a group, a role or the team sees it. */
  limited: boolean
  /** Markdown. */
  body: string
  /** Files of the ticket that it shows or links. */
  files: string[]
  createdAt: Date
  changedAt: Date
}
/** A file attached to a ticket: what the tracker says of it. Its bytes are asked for alone (`file`). */
export interface ReadFile {
  externalId: string
  name: string
  type: string
  size: number
  by: string | null
  createdAt: Date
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
  /** The account of the agent that works on it for the assignee, where a tracker knows such a one beside them. */
  agentId?: string | null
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
  /** JSY-3: the newest of its comments, oldest first, of `total`, and its files, newest first; null: they were not asked for. */
  comments: { total: number; read: ReadComment[] } | null
  files: ReadFile[] | null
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
  /** With the comments and the names of the files. */
  comments: boolean
  size: number
  /** For a client with `outside`: the ids of those tickets that the copy has. They come with the last page, when they changed. */
  outside?: readonly string[]
}

/** Labels that a change put on a ticket, and whose account did it (sync/labeled.ts). Here, since a browser test reads this file's types, and none of the server comes with them. */
export interface LabelsPutOn {
  /** The account as `tracker_people` has it; null: the tracker has to be asked. */
  account: string | null
  labels: string[]
}

export interface TrackerClient {
  /** The copy can hold tickets that no list of the project names: the epics of a GitLab group, which are above its issues. */
  outside?: true
  /** The number of tickets (`count`) holds deleted ones too, so another number here is no reason to look for what is missing. */
  countsDeleted?: true
  /** Finds out the account's time zone, in which it says dates; call it once before the others. */
  open(): Promise<void>
  /** The projects the account sees, by name, a page at a time. */
  projects(search: string, start: number): Promise<{ projects: TrackerProjectRef[]; next: number | null }>
  /** By its id or key; null: not there, or not for this account. */
  project(ref: string): Promise<TrackerProjectRef | null>
  shape(project: string): Promise<TrackerShape>
  /** How many tickets the account sees in the project; null when the tracker does not say. */
  count(project: string): Promise<number | null>
  /** `gone`: the ids of those on the page that were deleted there, where the list still names them. */
  tickets(query: TicketQuery): Promise<{ tickets: ReadTicket[]; next: TicketCursor | null; gone?: readonly string[] }>
  /** The ids of the project's tickets behind `after`, in their order, with those of `outside` that are there still. */
  ids(project: string, after: string | null, outside?: readonly string[]): Promise<{ ids: string[]; next: string | null }>
  /** These tickets of the project; one that is not there is left out. */
  some(ids: readonly string[], query: Pick<TicketQuery, 'project' | 'fields' | 'epicField' | 'sprintField' | 'comments'>): Promise<ReadTicket[]>
  /** Who put labels on a ticket of the project, by its history and oldest first, where no message can be believed about that (sync/labeled.ts). */
  labelsPut?(project: string, ticket: string): Promise<LabelsPutOn[]>
  /** The bytes of a file attached to the ticket with this key; null: it is not there, or not for this account. */
  file(file: Pick<ReadFile, 'externalId' | 'name'> & { ticket: string }, maxBytes: number): Promise<Uint8Array | null>
}

/** Whether this is the address of a workspace of Linear, which is at one host for everybody. */
export const isLinear = (address: string): boolean => address.toLowerCase().startsWith(`https://${LINEAR_HOST}/`)

/** A key that begins with the place of the ticket: `shop#12` of GitHub, `contoso/shop#12` of GitLab, and `contoso&5` of an epic there. */
const PLACED = /^([^#&]+)([#&])(\d{1,18})$/

/**
 * Where a person opens a ticket; the key alone says of which tracker it is. The number of a work item of Azure DevOps
 * (`#1234`) is one of the organisation: its address names no project, so it stays right when it moves. Linear writes its keys as Jira
 * does (`ENG-12`): the address of the workspace tells them apart.
 */
export function ticketAddress(address: string, key: string): string {
  if (key.startsWith('#')) return `${address}/_workitems/edit/${key.slice(1)}`
  const [, place, mark, number] = PLACED.exec(key) ?? []
  if (place === undefined) return `${address}/${isLinear(address) ? 'issue' : 'browse'}/${encodeURIComponent(key)}`
  const path = place.split('/').map(encodeURIComponent).join('/')
  if (mark === '&') return `${address}/groups/${path}/-/epics/${number}`
  return place.includes('/') ? `${address}/${path}/-/issues/${number}` : `${address}/${path}/issues/${number}`
}
/** What the address of every ticket there begins with, in small letters: people paste the name of their organisation in any case; `ticketKeyOf` (groups.ts) tells which of the addresses are one. */
export const ticketsBelow = (address: string): string => `${address}/`.toLowerCase()
/** JSY-3: where a person opens a comment of it: the page goes to the comment. Data Center shows it only in its own list. */
export const commentAddress = (kind: string, address: string, key: string, comment: string): string =>
  kind === 'linear' ? `${ticketAddress(address, key)}#${commentAnchorOf(comment)}`
  : kind === 'azure_devops' || kind === 'github_issues' || kind === 'gitlab_issues'
    ? `${ticketAddress(address, key)}#${kind === 'github_issues' ? 'issuecomment-' : kind === 'gitlab_issues' ? 'note_' : ''}${comment}`
    : `${ticketAddress(address, key)}?focusedCommentId=${comment}${kind === 'jira_datacenter' ? `&page=com.atlassian.jira.plugin.system.issuetabpanels:comment-tabpanel#comment-${comment}` : ''}`
