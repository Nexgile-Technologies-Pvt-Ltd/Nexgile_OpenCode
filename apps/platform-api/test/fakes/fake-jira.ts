/**
 * A Jira for tests and the local stack (JSY-1.1, #1087), Cloud or Data Center, over one made-up set of projects.
 * `serveSources([jira])` serves it (`source-server.ts`); the shapes of its answers are compared with Atlassian's
 * documented ones in `test/fake-documents-shapes.test.ts` (`documented.ts` has the page of each).
 *
 * - **Cloud** answers REST API version 3 at `https://api.atlassian.com/ex/jira/<cloudId>`, for a token with scopes (the
 *   only kind a service account can have), and at `https://<site>.atlassian.net` for a classic one. A call outside its
 *   scopes answers 401. Its search (`/search/jql`) goes from page to page with `nextPageToken`, wants a query with a
 *   condition, gives only ids unless fields are named, and its old search is gone (410).
 * - **Data Center** answers version 2 below the base address (which may have a path), for a personal access token. Its
 *   search has `startAt` and `total`, so a ticket that goes away while it is read moves the others.
 * - **What it holds:** projects, types with their level, statuses with their category, fields, tickets with text, parent,
 *   links, people and the history of their changes.
 * - **Who sees what:** the token's account sees the projects that let it in; another one is as if it were not there.
 * - **Webhooks** (JSY-2.1) are made by an administrator, in the product (`webhook`) or at `/rest/webhooks/1.0/webhook`. Each change of a
 *   ticket makes a message for each of them, signed with its secret, which waits in `messages()`: the caller brings it to its
 *   address, loses it or brings it twice, as Jira may.
 * - **Writing** (JSY-2.2): a ticket is made, edited, moved through its workflow and commented on by an account that may. Without
 *   a `workflow` each status leads to each other one. What a rule of the project refuses is an answer in Jira's words, by field
 *   (`refuse`), and more than 20 changes of one ticket in 2 seconds are asked to wait, as in Jira Cloud. `writes` has every
 *   change that came by a call, in order.
 * - **Comments and attached files** (JSY-3): a search gives the comments of a ticket with it, in Cloud the latest 20 and how many there
 *   are; all of them are at `/issue/{id}/comment`, a page at a time. One that is limited to a group or a role is given to an
 *   account of that group only, with its `visibility`, and so are the files that came with it. A file's bytes are at
 *   `/attachment/content/{id}` in Cloud, which leads to another host unless it is asked not to, and at
 *   `/secure/attachment/{id}/{name}` in Data Center.
 * - **Search** is `fake-jira-jql.ts`. A date is read in the time zone of the token's account, to the minute. With `searchBehindMs` it knows a
 *   new or changed ticket only after that time, as Cloud says of its own, and `/issue/bulkfetch` knows it at once.
 * - **For an agent** (CNX-7): properties of tickets and comments, which nobody sees on a page; who can be found by a name or an address; what a new
 *   ticket and an edit take (`createmeta`, `editmeta`); files that are attached and taken away; tickets and comments that are deleted. A
 *   document of Cloud is held against its schema (`fake-adf.ts`).
 *
 * What Atlassian's pages leave open is marked `Not documented` where it is decided here.
 */
import { writtenInPlace } from '../../../../infra/dev/exchanges.ts'
import { createHmac } from 'node:crypto'
import { guidOf } from './fake-graph.ts'
import { adfProblem } from './fake-adf.ts'
import { type JqlField, readJql } from './fake-jira-jql.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

const GATEWAY_HOST = 'api.atlassian.com'

export type JiraCategory = 'new' | 'indeterminate' | 'done'

export interface JiraPerson {
  accountId: string
  /** Data Center. */
  key: string
  username: string
  name: string
  email: string
  timeZone: string
  /** May make and change tickets; a service account for reading may not. */
  editor: boolean
  /** Administers Jira, and may make webhooks. */
  admin: boolean
  /** Permissions that an editor has not. */
  without: string[]
  /** Groups and roles of a project, by their names: a comment can be limited to one. */
  groups: string[]
  /** Cloud: an app and not a person. */
  app: boolean
}

/** A text as Cloud holds it (Atlassian's document format) and as Data Center shows it. */
export interface JiraText {
  adf: unknown
  html: string
  /** Data Center's own markup, for a text that was written so. */
  wiki?: string
}
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export const jiraText = (...paragraphs: string[]): JiraText => ({
  adf: { type: 'doc', version: 1, content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) },
  html: paragraphs.map((text) => `<p>${escaped(text)}</p>`).join('\n'),
})

/** A text that names people: their account in Cloud's document, their sign-in name in Data Center's markup. */
export const jiraMention = (...parts: Array<string | JiraPerson>): JiraText => ({
  adf: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: parts.map((p) => (typeof p === 'string' ? { type: 'text', text: p } : { type: 'mention', attrs: { id: p.accountId, text: `@${p.name}` } })) }] },
  html: `<p>${parts.map((p) => (typeof p === 'string' ? escaped(p) : `<a class="user-hover" rel="${p.username}">${escaped(p.name)}</a>`)).join('')}</p>`,
  wiki: parts.map((p) => (typeof p === 'string' ? p : `[~${p.username}]`)).join(''),
})
/** A document as the text that Cloud's webhooks give of a comment (Atlassian's page of the webhooks): people are named by their account. */
function webhookText(node: unknown): string {
  const n = node as { type?: string; text?: string; attrs?: { id?: string }; content?: unknown[] } | null
  if (!n || typeof n !== 'object') return ''
  if (n.type === 'text') return n.text ?? ''
  if (n.type === 'mention') return `[~accountid:${n.attrs?.id}]`
  const inside = (n.content ?? []).map(webhookText)
  return inside.join(n.type === 'doc' ? '\n\n' : '')
}

export interface JiraFieldDef {
  id: string
  name: string
  /** `string`, `number`, `option`, `array`, `user`, `date`, … */
  type: string
  items?: string
  /** The kind of field, such as `com.atlassian.jira.plugin.system.customfieldtypes:textarea`. */
  custom: string
}

/** What the screen for a new ticket has besides the summary and the text. */
export interface JiraCreateField {
  /** Of an own field (`field()`), or one of Jira's: `components`, `duedate`. */
  id: string
  /** The types whose screen has it; every one without it. */
  types?: string[]
  required?: boolean
  hasDefault?: boolean
  /** What can be chosen, by its words; for a field with two levels with those below it. */
  options?: Array<string | { name: string; below: string[]; /** Its number, for a thing of the project that has one. */ id?: string }>
  /** A rule of the workflow wants it, of which the description of the screen says nothing. */
  byRule?: boolean
}

export interface JiraSprint {
  name: string
  state?: 'closed' | 'active' | 'future'
  /** Of one that somebody can plan with (`beside`); another one gets a number from its name. */
  id?: number
  board?: number
  goal?: string
  /** Milliseconds. */
  startsAt?: number | null
  endsAt?: number | null
  closedAt?: number | null
}

export interface AddTicket {
  title: string
  type?: string
  status?: string
  text?: JiraText | null
  /** A ticket's key. */
  parent?: string
  labels?: string[]
  components?: string[]
  fixVersions?: string[]
  versions?: string[]
  priority?: string
  resolution?: string
  due?: string | null
  by?: JiraPerson
  assignee?: JiraPerson | null
  /** The sprints it is in, the last one last; `active` unless it says something else. */
  sprints?: JiraSprint[]
  /** Values of own fields, by their id; a `JiraText` for a field with paragraphs. */
  fields?: Record<string, unknown>
  /** Milliseconds; the fake's clock otherwise. */
  at?: number
}
export interface ChangeTicket extends Partial<Omit<AddTicket, 'at'>> {
  /** Silent: the ticket's last change stays as it was, as a change that Jira does not count. */
  silent?: boolean
}

export interface AddComment {
  text: string | JiraText
  by?: JiraPerson
  at?: number
  /** Only the people of this group, or of this role of the project, see it. */
  group?: string
  role?: string
  /** Jira Service Management: a note for the team, which the customer does not see. */
  internal?: boolean
  /** Files that came with it. */
  files?: AddFile[]
  /** The id of the comment that it answers (Cloud). */
  answers?: string
}
export interface AddFile {
  name: string
  type: string
  bytes: Uint8Array
  by?: JiraPerson
  at?: number
}
interface Limit {
  type: 'group' | 'role'
  value: string
}
interface Comment {
  id: string
  by: JiraPerson
  /** Whoever changed it last. */
  changedBy: JiraPerson
  /** The comment that it answers (Cloud). */
  parent: string | null
  at: number
  changedAt: number
  text: JiraText
  limit: Limit | null
  internal: boolean
  properties: Map<string, unknown>
}
interface Attached extends Required<AddFile> {
  id: string
  limit: Limit | null
}
interface Ticket extends Required<Pick<AddTicket, 'title' | 'type' | 'status' | 'labels' | 'components' | 'fixVersions' | 'versions' | 'priority' | 'sprints'>> {
  id: number
  key: string
  project: ProjectState
  text: JiraText | null | (() => JiraText)
  parent: Ticket | null
  resolution: string | null
  resolvedAt: number | null
  due: string | null
  by: JiraPerson
  assignee: JiraPerson | null
  fields: Record<string, unknown>
  links: Array<{ id: string; type: string; to: Ticket; outward: boolean }>
  createdAt: number
  changedAt: number
  comments: Comment[]
  files: Attached[]
  /** What a program has written down beside it. */
  properties: Map<string, unknown>
  /** How it was before its latest changes, for a search that is behind. */
  before: Array<{ until: number; was: Ticket }>
  history: Array<{ id: string; at: number; by: JiraPerson; items: Array<{ field: string; fieldId?: string; from: string | null; fromString: string | null; to: string | null; toString: string | null }> }>
}
interface ProjectState extends JiraProject {
  name: string
  readers: JiraPerson[] | null
  types: string[]
  serviceDesk: boolean
  tickets: Map<number, Ticket>
  last: number
}

export interface FillTickets {
  tickets: number
  /** An epic for each this many tickets (50). */
  perEpic?: number
  text?: (index: number) => JiraText
  fields?: (index: number) => Record<string, unknown>
}
export interface JiraProject {
  readonly id: string
  readonly key: string
  readonly name: string
  /** Answers the key. */
  addTicket(ticket: AddTicket): string
  /** Many tickets in one call, a year apart from the first to the last; answers their keys. */
  fill(options: FillTickets): string[]
}

export interface JiraToken {
  account: JiraPerson
  /** Cloud: the scopes of a scoped token; without them it is a classic token, which works at the site's own address. */
  scopes?: string[]
  /** Milliseconds. */
  expiresAt?: number
}

/** A webhook as an administrator sees it. */
export interface JiraWebhook {
  id: string
  name: string
  url: string
  events: string[]
  /** A project's key or id, out of `project = …`; null: every project. */
  project: string | null
  secret: string | null
  enabled: boolean
}
/** A message as Jira sends it. */
export interface JiraMessage {
  url: string
  headers: Record<string, string>
  body: string
}

/** A way from one status to another. */
export interface JiraWay {
  /** From any status without it. */
  from?: string
  to: string
  /** Fields that its screen wants filled, by their id and name. */
  needs?: Array<{ id: string; name: string }>
  /** Its screen has the resolution, to choose or to have to choose. */
  resolution?: 'may' | 'must'
  /** What a rule of the workflow says instead of doing it. */
  refuses?: string
}
/** A change that came by a call. */
export interface JiraWrite {
  key: string
  what: 'create' | 'edit' | 'move' | 'comment' | 'attach' | 'delete' | 'link' | 'work' | 'watch' | 'sprint' | 'version' | 'project' | 'notify'
  /** The fields of an edit, the status of a move. */
  said: string
  by: string
  /** Of a comment that was there before: its id, and in Cloud whether whoever watches the ticket was told. */
  changed?: string
  tells?: boolean
}
/** A ticket as a person sees it. */
export interface JiraTicketView {
  id: string
  title: string
  type: string
  status: string
  resolution: string | null
  priority: string
  assignee: string | null
  due: string | null
  labels: string[]
  text: string | null
  comments: string[]
}

export interface FakeJira extends SourceFake {
  readonly product: 'cloud' | 'datacenter'
  /** Where a person opens it: `https://fabrikam.atlassian.net`, `https://jira.fabrikam.test`. */
  readonly address: string
  /** Cloud: the id its gateway address has; the same as the site's Confluence. */
  readonly cloudId: string
  token(token: string, holder: JiraToken): void
  revoke(token: string): void
  person(name: string, email: string, options?: { username?: string; editor?: boolean; admin?: boolean; timeZone?: string; without?: string[]; groups?: string[]; app?: boolean }): JiraPerson
  type(name: string, level?: -1 | 0 | 1): void
  status(name: string, category: JiraCategory): void
  field(field: JiraFieldDef): void
  project(key: string, name: string, options?: { readers?: JiraPerson[] | null; types?: string[]; serviceDesk?: boolean }): JiraProject
  /** The fields of the screen for a new ticket of a project, instead of those before. */
  createScreen(key: string, fields: JiraCreateField[]): void
  /** Who may see the project; null: everyone with an account. */
  projectReaders(key: string, readers: JiraPerson[] | null): void
  change(key: string, change: ChangeTicket): void
  link(from: string, type: string, to: string): void
  /** Answers the comment's id. */
  comment(key: string, comment: AddComment): string
  /** Without `by` its author does it. */
  changeComment(key: string, id: string, text: string | JiraText, by?: JiraPerson): void
  removeComment(key: string, id: string): void
  /** Attaches a file; answers its id. */
  attach(key: string, file: AddFile): string
  /** To another project, where it gets a new key; its id stays. */
  move(key: string, project: string): string
  /** Gives a project another key: its tickets get it too, their numbers and ids stay, and the old keys lead to them still (https://confluence.atlassian.com/adminjiraserver0816/editing-a-project-key-1063164303.html). */
  rekey(project: string, next: string): void
  remove(key: string): void
  /** The tokens for the next page that were given so far are no longer good. */
  expirePages(): void
  keys(project: string): string[]
  /** The id of a type of ticket. */
  typeId(name: string): string
  /** What the own fields of a ticket were given, as it came, and its components. */
  fieldsOf(key: string): Record<string, unknown>
  /** The same as a call reads them: a choice has its words beside its number. */
  shownFieldsOf(key: string): Record<string, unknown>
  /** Makes a webhook, as an administrator does by hand. */
  webhook(of: { url: string; secret?: string; project?: string }): JiraWebhook
  readonly webhooks: JiraWebhook[]
  see(key: string): JiraTicketView
  /** The key of the ticket above it. */
  parentOf(key: string): string | null
  textOf(key: string): JiraText | null
  /** What was said below a ticket, the oldest first, and what is attached to it. */
  commentsOf(key: string): Array<{ id: string; by: string; at: number; text: JiraText; isInternal: boolean; onlyFor: string | null }>
  filesOf(key: string): Array<{ id: string; name: string; type: string; by: string; bytes: Uint8Array }>
  /** The ways between the statuses, instead of every one from each. */
  workflow(ways: JiraWay[]): void
  /** The properties of a ticket, by their names. */
  propertiesOf(key: string): Record<string, unknown>
  /** The names of the priorities, instead of Jira's five. */
  priorities(names: string[]): void
  /** A field, or `status`, that nobody can change from now on, in one project or in all, with what Jira says; null: again. */
  refuse(field: string, words: string | null, project?: string): void
  readonly writes: JiraWrite[]
  /** The messages that wait to be sent, which are then gone. */
  messages(): JiraMessage[]
}

export interface JiraLinkType {
  id: string
  name: string
  inward: string
  outward: string
}
const LINK_TYPES: readonly JiraLinkType[] = [
  { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
  { id: '10001', name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' },
  { id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' },
]
const CATEGORY: Record<JiraCategory, { id: number; colorName: string; name: string }> = {
  new: { id: 2, colorName: 'blue-gray', name: 'To Do' },
  indeterminate: { id: 4, colorName: 'yellow', name: 'In Progress' },
  done: { id: 3, colorName: 'green', name: 'Done' },
}
export const EPIC_LINK = 'customfield_10008'
/** What Jira Software of a Data Center wants filled in for an epic. */
export const EPIC_NAME = 'customfield_10009'
export const SPRINT = 'customfield_10020'
const system = (id: string, name: string, type: string, items?: string) => ({ id, name, type, ...(items ? { items } : {}) })
const SYSTEM_FIELDS = [
  system('summary', 'Summary', 'string'), system('description', 'Description', 'string'), system('issuetype', 'Issue Type', 'issuetype'), system('status', 'Status', 'status'), system('resolution', 'Resolution', 'resolution'),
  system('priority', 'Priority', 'priority'), system('labels', 'Labels', 'array', 'string'), system('components', 'Components', 'array', 'component'), system('fixVersions', 'Fix versions', 'array', 'version'), system('versions', 'Affects versions', 'array', 'version'),
  system('issuelinks', 'Linked Issues', 'array', 'issuelinks'), system('comment', 'Comment', 'comments-page'), system('attachment', 'Attachment', 'array', 'attachment'), system('reporter', 'Reporter', 'user'), system('creator', 'Creator', 'user'), system('assignee', 'Assignee', 'user'), system('created', 'Created', 'datetime'), system('updated', 'Updated', 'datetime'), system('resolutiondate', 'Resolved', 'datetime'), system('duedate', 'Due date', 'date'), system('project', 'Project', 'project'),
]

/** A choice as it was sent: its number, and the one below it. */
const asSent = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(asSent)
  if (typeof value !== 'object' || value === null) return value
  if (!('self' in value && 'id' in value)) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, asSent(one)]))
  return { id: value.id, ...('child' in value && { child: asSent(value.child) }) }
}

/** Jira's time: `2026-01-09T02:02:12.000+0000`. */
const stamp = (at: number) => new Date(at).toISOString().replace('Z', '+0000')
const b64 = (text: string) => Buffer.from(text).toString('base64url')
const wordsOf = (adf: unknown): string => {
  const node = adf as { text?: string; content?: unknown[] }
  return (node.text ?? '') + (node.content ?? []).map(wordsOf).join('')
}
/** Data Center shows its markup so. As much of it as the tests and the local stack write. */
function wikiHtml(wiki: string): string {
  const inline = (text: string) =>
    escaped(text).replace(/\{\{(.+?)\}\}/g, '<tt>$1</tt>').replace(/\[([^\]|]+)\|([^\]\s]+)\]/g, '<a href="$2">$1</a>').replace(/(^|[\s(])\*(\S(?:.*?\S)?)\*(?=$|[\s).,;:!?])/g, '$1<b>$2</b>').replace(/(^|[\s(])_(\S(?:.*?\S)?)_(?=$|[\s).,;:!?])/g, '$1<em>$2</em>').replace(/\\([^\w\s])/g, '$1')
  const out: string[] = []
  let list: 'ul' | 'ol' | null = null
  // lines without an empty one between them are one paragraph, with a break after each
  let lines: string[] = []
  const paragraph = () => {
    if (lines.length > 0) out.push(`<p>${lines.join('<br/>\n')}</p>`)
    lines = []
  }
  const end = (next: typeof list) => {
    if (list && list !== next) out.push(`</${list}>`)
    if (next && list !== next) out.push(`<${next}>`)
    list = next
  }
  for (const line of wiki.split('\n')) {
    const heading = /^h([1-6])\. (.*)$/.exec(line)
    const entry = /^([*#-])+ (.*)$/.exec(line)
    if (entry || heading || !line.trim()) paragraph()
    end(entry ? (entry[1] === '#' ? 'ol' : 'ul') : null)
    if (entry) out.push(`<li>${inline(entry[2]!)}</li>`)
    else if (heading) out.push(`<h${heading[1]}>${inline(heading[2]!)}</h${heading[1]}>`)
    else if (line.trim()) lines.push(inline(line))
  }
  paragraph()
  end(null)
  return out.join('\n')
}
const isText = (value: unknown): value is JiraText => typeof value === 'object' && value !== null && 'adf' in value

/** The moment a date of a query means for somebody in `timeZone`. */
function momentIn(timeZone: string, text: string): number {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?: (\d{1,2}):(\d{2}))?$/.exec(text)
  if (!m) return NaN
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0))
  const shown = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map((x) => [x.type, x.value]))
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute))
  }
  const first = wall - (shown(wall) - wall)
  return first - (shown(first) - wall)
}

/** What `beside` works with: the same people, projects and tickets, and the ways in which Jira answers. */
export interface JiraInside {
  cloud: boolean
  now(): number
  nextId(): string
  /** The address of a thing, as an answer names it. */
  self(path: string): string
  projects: Map<string, ProjectState>
  tickets: Map<number, Ticket>
  byKey: Map<string, Ticket>
  people: Map<string, JiraPerson>
  linkTypes: readonly JiraLinkType[]
  sees(project: ProjectState, who: JiraPerson): boolean
  may(who: JiraPerson, permission: string): boolean
  isDone(ticket: Ticket): boolean
  /** The tickets of a search, or what is wrong with it. */
  search(jql: string, who: JiraPerson): Ticket[] | string
  /** As the search knows it: nothing yet for one that is new. */
  indexed(ticket: Ticket): Ticket | null
  issueOf(ticket: Ticket, wanted: readonly string[], expand: ReadonlySet<string>, who: JiraPerson): Record<string, unknown>
  userOf(person: JiraPerson): Record<string, unknown>
  projectOf(project: ProjectState): Record<string, unknown>
  statusOf(name: string): Record<string, unknown>
  statusNames(category: JiraCategory): string[]
  /** A text as it came by a call; a string says what is wrong with it. */
  textIn(value: unknown): JiraText | null | string
  /** And as an answer has it. */
  shown(text: JiraText | null): unknown
  propertiesIn(value: unknown): Map<string, unknown> | string
  errors(status: number, ...messages: string[]): SourceAnswer
  fieldErrors(said: Record<string, string>, ...messages: string[]): SourceAnswer
  outOfScope(): SourceAnswer
  /** Makes one ticket from a call, as `POST /issue` does. */
  makeIssue(body: unknown, who: JiraPerson): SourceAnswer
  /** A change of a ticket by hand, with its line in the history and its event. */
  change(key: string, change: ChangeTicket): void
  link(from: string, type: string, to: string): void
  makeProject(key: string, name: string, options: { types: string[]; serviceDesk: boolean }): void
  /** Notes a change that came by a call. */
  wrote(write: JiraWrite): void
  /** An event that is not about a ticket. */
  tellOf(webhookEvent: string, more: Record<string, unknown>): void
}
/** Parts of Jira that only somebody who plans with it needs, such as boards and sprints. */
export interface JiraBeside {
  /** `path` is what follows `/rest`: `/agile/1.0/board`, `/api/version/10012`. Null: this is not one of its calls. */
  answer(request: SourceRequest, path: string, who: JiraPerson, inScope: (scope: string) => boolean): SourceAnswer | null
  /** In place of what a field has otherwise. Undefined: that. */
  fieldValue?(ticket: Ticket, id: string): unknown
  /** What the screens of a project have beside their own fields. */
  screen?(project: string): JiraCreateField[]
}
export type { Ticket as JiraTicket, ProjectState as JiraProjectState }

export interface FakeJiraOptions {
  product?: 'cloud' | 'datacenter'
  address?: string
  now?: () => number
  /** So long the search does not know what is new. */
  searchBehindMs?: number
  /** The screens name what every project has too: priority, labels, assignee, due date, components. */
  wholeScreens?: boolean
  /** What answers the calls that this Jira does not play by itself. */
  beside?(inside: JiraInside): JiraBeside
}
export function createFakeJira(options: FakeJiraOptions = {}): FakeJira {
  const now = options.now ?? Date.now
  const product = options.product ?? 'cloud'
  const cloud = product === 'cloud'
  const address = (options.address ?? (cloud ? 'https://fabrikam.atlassian.net' : 'https://jira.fabrikam.test')).replace(/\/+$/, '')
  const base = new URL(address)
  const cloudId = guidOf(`cloud:${base.host}`)
  const basePath = base.pathname === '/' ? '' : base.pathname
  const api = cloud ? '3' : '2'

  let lastId = 10_000
  let lastSmallId = 10_000
  let pagesFrom = 0
  const tokens = new Map<string, JiraToken>()
  const projects = new Map<string, ProjectState>()
  /** Of projects whose key was changed: calls and searches with the old one work still. */
  const oldKeys = new Map<string, ProjectState>()
  const tickets = new Map<number, Ticket>()
  const byKey = new Map<string, Ticket>()
  const types = new Map<string, { id: string; name: string; level: -1 | 0 | 1 }>()
  const statuses = new Map<string, { id: string; name: string; category: JiraCategory }>()
  const fields = new Map<string, JiraFieldDef>()
  const webhooks: JiraWebhook[] = []
  let waiting: JiraMessage[] = []
  const people = new Map<string, JiraPerson>()
  const writes: JiraWrite[] = []
  const screens = new Map<string, JiraCreateField[]>()
  let ways: JiraWay[] | null = null
  let priorities = ['Highest', 'High', 'Medium', 'Low', 'Lowest']
  const refused = new Map<string, string>()
  const refusal = (field: string, project: string) => refused.get(`${project}/${field}`) ?? refused.get(`/${field}`)

  const person: FakeJira['person'] = (name, email, o = {}) => {
    const p = personOf(name, email, o)
    people.set(p.accountId, p)
    return p
  }
  const personOf = (name: string, email: string, o: NonNullable<Parameters<FakeJira['person']>[2]>): JiraPerson => ({
    accountId: `712020:${guidOf(`account:${email.toLowerCase()}`)}`, key: `JIRAUSER${10_000 + [...email].reduce((n, c) => n + c.charCodeAt(0), 0)}`, username: o.username ?? email.split('@')[0]!.toLowerCase(),
    name, email, timeZone: o.timeZone ?? 'Etc/UTC', editor: o.editor ?? false, admin: o.admin ?? false, without: o.without ?? [], groups: o.groups ?? [], app: o.app ?? false,
  })
  const author = person('Jira Author', 'jira-author@fabrikam.test')
  const type: FakeJira['type'] = (name, level = 0) => void (types.has(name) || types.set(name, { id: String(++lastSmallId), name, level }))
  const status: FakeJira['status'] = (name, category) => void (statuses.has(name) || statuses.set(name, { id: String(++lastSmallId), name, category }))
  type('Epic', 1)
  for (const name of ['Story', 'Bug', 'Task']) type(name)
  type('Sub-task', -1)
  status('To Do', 'new')
  status('In Progress', 'indeterminate')
  status('Done', 'done')
  // Data Center has no `parent` for a story in an epic: a field of Jira Software says it
  if (!cloud) fields.set(EPIC_LINK, { id: EPIC_LINK, name: 'Epic Link', type: 'any', custom: 'com.pyxis.greenhopper.jira:gh-epic-link' })
  if (!cloud) fields.set(EPIC_NAME, { id: EPIC_NAME, name: 'Epic Name', type: 'string', custom: 'com.pyxis.greenhopper.jira:gh-epic-label' })

  fields.set(SPRINT, { id: SPRINT, name: 'Sprint', type: 'array', items: cloud ? 'json' : 'string', custom: 'com.pyxis.greenhopper.jira:gh-sprint' })

  const sees = (project: ProjectState, who: JiraPerson) => project.readers === null || project.readers.some((r) => r.accountId === who.accountId)
  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new Error(`the fake Jira has no ${what}`)
    return value
  }
  const ticketOf = (key: string) => need(byKey.get(key), `ticket ${key}`)

  // ── answers ──────────────────────────────────────────────────────────────

  const errors = (status: number, ...errorMessages: string[]): SourceAnswer => ({ status, body: { errorMessages, errors: {} } })
  /** Not documented: the body of the gateway's 401 for a token without the scope; only the status is. */
  const outOfScope = (): SourceAnswer => ({ status: 401, body: { code: 401, message: 'Unauthorized; scope does not match' } })
  const self = (path: string) => `${address}/rest/api/${api}${path}`
  const avatars = { '16x16': `${address}/a.png?size=16`, '24x24': `${address}/a.png?size=24`, '32x32': `${address}/a.png?size=32`, '48x48': `${address}/a.png?size=48` }
  const userOf = (p: JiraPerson) =>
    cloud
      ? { self: self(`/user?accountId=${p.accountId}`), accountId: p.accountId, accountType: p.app ? 'app' : 'atlassian', active: true, avatarUrls: avatars, displayName: p.name, emailAddress: p.email, timeZone: p.timeZone }
      : { self: self(`/user?username=${p.username}`), name: p.username, key: p.key, emailAddress: p.email, avatarUrls: avatars, displayName: p.name, active: true, timeZone: p.timeZone }
  const projectOf = (p: ProjectState) => ({ self: self(`/project/${p.id}`), id: p.id, key: p.key, name: p.name, avatarUrls: avatars, projectTypeKey: p.serviceDesk ? 'service_desk' : 'software', ...(cloud ? { simplified: false, style: 'classic', isPrivate: false } : { archived: false }) })
  const typeOf = (name: string) => {
    const t = types.get(name)!
    return { self: self(`/issuetype/${t.id}`), id: t.id, description: '', iconUrl: `${address}/t.svg`, name: t.name, subtask: t.level === -1, ...(cloud ? { hierarchyLevel: t.level } : {}) }
  }
  const statusOf = (name: string, category = true) => {
    const s = statuses.get(name)!
    const c = CATEGORY[s.category]
    return { self: self(`/status/${s.id}`), description: '', iconUrl: `${address}/s.gif`, name: s.name, id: s.id, ...(category ? { statusCategory: { self: self(`/statuscategory/${c.id}`), id: c.id, key: s.category, colorName: c.colorName, name: c.name } } : {}) }
  }
  const named = (kind: string, name: string) => ({ self: self(`/${kind}/${guidOf(name).slice(0, 4)}`), id: String(Number.parseInt(guidOf(name).slice(0, 4), 16)), name })
  const linked = (t: Ticket) => ({ id: String(t.id), key: t.key, self: self(`/issue/${t.id}`), fields: { summary: t.title, status: statusOf(t.status), priority: named('priority', t.priority), issuetype: typeOf(t.type) } })
  const textOf = (t: Ticket) => (typeof t.text === 'function' ? t.text() : t.text)

  const HISTORIES_SHOWN = 40
  /** Atlassian names the number for its new search (RFC-61); the order in it is not documented. */
  const COMMENTS_SHOWN = 20
  const shownTo = (limit: Limit | null, who: JiraPerson) => limit === null || who.groups.includes(limit.value)
  /** Data Center says of a note for the team that it is one in its properties only. */
  const commentOf = (t: Ticket, c: Comment, rendered: boolean, properties = false) => ({
    self: self(`/issue/${t.id}/comment/${c.id}`), id: c.id, author: userOf(c.by), updateAuthor: userOf(c.changedBy), body: cloud ? c.text.adf : wiki(c.text), created: stamp(c.at), updated: stamp(c.changedAt),
    ...(cloud && c.parent ? { parentId: Number(c.parent) } : {}),
    ...(rendered ? { renderedBody: c.text.html } : {}), ...(c.limit ? { visibility: { ...c.limit, ...(cloud ? { identifier: c.limit.value } : {}) } } : {}), ...(cloud ? { jsdPublic: !c.internal } : {}),
    ...(properties ? { properties: [...(c.internal ? [{ key: 'sd.public.comment', value: { internal: true } }] : []), ...[...c.properties].map(([key, value]) => ({ key, value }))] } : {}),
  })
  const fileOf = (f: Attached) => ({
    self: self(`/attachment/${f.id}`), id: f.id, filename: f.name, author: userOf(f.by), created: stamp(f.at), size: f.bytes.byteLength, mimeType: f.type,
    content: cloud ? self(`/attachment/content/${f.id}`) : `${address}/secure/attachment/${f.id}/${encodeURIComponent(f.name)}`,
  })
  const sprintId = (s: JiraSprint) => s.id ?? Number.parseInt(guidOf(`sprint:${s.name}`).slice(0, 4), 16)
  const wiki = (text: JiraText | null) => (text ? (text.wiki ?? wordsOf(text.adf)) : null)
  function fieldValue(t: Ticket, id: string, who: JiraPerson): unknown {
    const own = beside?.fieldValue?.(t, id)
    if (own !== undefined) return own
    switch (id) {
      case 'comment': {
        const seen = t.comments.filter((c) => shownTo(c.limit, who))
        const comments = (cloud ? seen.slice(-COMMENTS_SHOWN) : seen).map((c) => commentOf(t, c, false))
        return { self: self(`/issue/${t.id}/comment`), comments, maxResults: cloud ? COMMENTS_SHOWN : comments.length, total: seen.length, startAt: 0 }
      }
      case 'attachment': return t.files.filter((f) => shownTo(f.limit, who)).map(fileOf)
      case 'summary': return t.title
      case 'description': return cloud ? (textOf(t)?.adf ?? null) : wiki(textOf(t))
      case 'issuetype': return typeOf(t.type)
      case 'status': return statusOf(t.status)
      case 'project': return projectOf(t.project)
      case 'resolution': return t.resolution ? { ...named('resolution', t.resolution), description: '' } : null
      case 'priority': return { ...named('priority', t.priority), iconUrl: `${address}/p.svg` }
      case 'labels': return t.labels
      case 'components': return t.components.map((c) => named('component', c))
      case 'fixVersions': return t.fixVersions.map((v) => ({ ...named('version', v), archived: false, released: false }))
      case 'versions': return t.versions.map((v) => ({ ...named('version', v), archived: false, released: false }))
      case 'issuelinks': return t.links.map((l) => ({ id: l.id, self: self(`/issueLink/${l.id}`), type: { ...LINK_TYPES.find((x) => x.name === l.type)!, self: self('/issueLinkType/1') }, [l.outward ? 'outwardIssue' : 'inwardIssue']: linked(l.to) }))
      case 'reporter': case 'creator': return userOf(t.by)
      case 'assignee': return t.assignee ? userOf(t.assignee) : null
      case 'created': return stamp(t.createdAt)
      case 'updated': return stamp(t.changedAt)
      case 'resolutiondate': return t.resolvedAt ? stamp(t.resolvedAt) : null
      case 'duedate': return t.due
      case EPIC_LINK: return cloud ? undefined : t.parent && types.get(t.parent.type)!.level === 1 ? t.parent.key : null
      case SPRINT: {
        if (t.sprints.length === 0) return null
        return t.sprints.map((s) =>
          cloud
            ? { id: sprintId(s), name: s.name, state: s.state ?? 'active', boardId: s.board ?? 1, goal: s.goal ?? '' }
            : `com.atlassian.greenhopper.service.sprint.Sprint@1f[id=${sprintId(s)},rapidViewId=1,state=${(s.state ?? 'active').toUpperCase()},name=${s.name},startDate=<null>,endDate=<null>,completeDate=<null>,activatedDate=<null>,sequence=${sprintId(s)},goal=<null>]`,
        )
      }
      // Jira leaves the field out for a ticket without one, and Data Center has it for sub-tasks only
      case 'parent': return t.parent && (cloud || types.get(t.type)!.level === -1) ? linked(t.parent) : undefined
      default: {
        if (!fields.has(id)) return undefined
        const value = t.fields[id] ?? null
        return isText(value) ? (cloud ? value.adf : wiki(value)) : value
      }
    }
  }
  const known = (id: string) => id === 'parent' || SYSTEM_FIELDS.some((f) => f.id === id) || fields.has(id)

  const historyOf = (h: Ticket['history'][number]) => ({ id: h.id, author: userOf(h.by), created: stamp(h.at), items: h.items.map(({ fieldId, ...i }) => ({ fieldtype: 'jira', ...i, ...(cloud && fieldId ? { fieldId } : {}) })) })
  function issueOf(t: Ticket, wanted: readonly string[], expand: ReadonlySet<string>, who: JiraPerson, properties: readonly string[] = []): Record<string, unknown> {
    const ids = wanted.includes('*all') || wanted.includes('*navigable') ? [...SYSTEM_FIELDS.map((f) => f.id), 'parent', ...fields.keys()] : wanted.filter(known)
    const shown = Object.fromEntries(ids.flatMap((id) => {
      const value = fieldValue(t, id, who)
      return value === undefined ? [] : [[id, value]]
    }))
    const html = (id: string): unknown => (id === 'comment' ? { comments: t.comments.filter((c) => shownTo(c.limit, who)).map((c) => ({ ...commentOf(t, c, false), body: c.text.html })) } : id === 'description' ? (textOf(t)?.html ?? null) : isText(t.fields[id]) ? (t.fields[id] as JiraText).html : null)
    const histories = t.history.toReversed()
    return {
      expand: 'renderedFields,names,schema,operations,editmeta,changelog',
      id: String(t.id),
      self: self(`/issue/${t.id}`),
      key: t.key,
      ...(expand.has('changelog') ? { changelog: { startAt: 0, maxResults: cloud ? HISTORIES_SHOWN : histories.length, total: histories.length, histories: (cloud ? histories.slice(0, HISTORIES_SHOWN) : t.history).map(historyOf) } } : {}),
      ...(expand.has('renderedFields') ? { renderedFields: Object.fromEntries(ids.map((id) => [id, html(id)])) } : {}),
      ...(expand.has('editmeta') ? { editmeta: { fields: editMeta(t, who) } } : {}),
      ...(properties.length > 0 ? { properties: Object.fromEntries([...t.properties].filter(([name]) => properties.includes(name) || properties.includes('*all'))) } : {}),
      fields: shown,
    }
  }

  // ── search ───────────────────────────────────────────────────────────────

  const lower = (...names: Array<string | null | undefined>) => names.flatMap((name) => (name ? [name.toLowerCase()] : []))
  const namesOf = (p: JiraPerson) => (cloud ? lower(p.accountId, p.name, p.email) : lower(p.username, p.key, p.name, p.email))
  const isPerson = (value: string) => [...people.values()].some((p) => namesOf(p).includes(value.toLowerCase()))
  const oneOf = (kind: string, name: string | null) => (name === null ? [] : [lower(name, named(kind, name).id)])
  const every = (t: Ticket) => [t.title, wiki(textOf(t)) ?? '', ...t.comments.map((c) => wiki(c.text) ?? ''), ...Object.values(t.fields).map((value) => (isText(value) ? wiki(value)! : typeof value === 'string' ? value : ''))].join('\n')
  const SEARCHED: Record<string, JqlField<Ticket>> = {
    id: { kind: 'ticket' }, key: { kind: 'ticket' }, issuekey: { kind: 'ticket' },
    updated: { kind: 'moment', of: (t) => t.changedAt }, created: { kind: 'moment', of: (t) => t.createdAt }, resolved: { kind: 'moment', of: (t) => t.resolvedAt }, due: { kind: 'moment', of: (t) => (t.due === null ? null : Date.parse(t.due)) },
    issuetype: { kind: 'choice', of: (t) => [lower(t.type, types.get(t.type)!.id)], isKnown: (value) => [...types.values()].some(({ id, name }) => lower(id, name).includes(value.toLowerCase())) },
    status: { kind: 'choice', of: (t) => [lower(t.status, statuses.get(t.status)!.id)], isKnown: (value) => [...statuses.values()].some(({ id, name }) => lower(id, name).includes(value.toLowerCase())) },
    statuscategory: { kind: 'choice', of: (t) => { const c = CATEGORY[statuses.get(t.status)!.category]; return [lower(String(c.id), c.name, statuses.get(t.status)!.category)] }, isKnown: (value) => Object.entries(CATEGORY).some(([key, c]) => lower(key, String(c.id), c.name).includes(value.toLowerCase())) },
    assignee: { kind: 'choice', of: (t) => (t.assignee ? [namesOf(t.assignee)] : []), isKnown: isPerson }, reporter: { kind: 'choice', of: (t) => [namesOf(t.by)], isKnown: isPerson }, creator: { kind: 'choice', of: (t) => [namesOf(t.by)], isKnown: isPerson },
    labels: { kind: 'choice', of: (t) => t.labels.map((one) => lower(one)) }, component: { kind: 'choice', of: (t) => t.components.flatMap((one) => oneOf('component', one)) },
    priority: { kind: 'choice', of: (t) => oneOf('priority', t.priority), isKnown: (value) => priorities.some((one) => oneOf('priority', one)[0]!.includes(value.toLowerCase())) }, resolution: { kind: 'choice', of: (t) => oneOf('resolution', t.resolution) },
    // in a data center, a story in an epic has a field of its own for it
    parent: { kind: 'choice', of: (t) => (t.parent && (cloud || types.get(t.parent.type)!.level !== 1) ? [lower(t.parent.key, String(t.parent.id))] : []) },
    fixversion: { kind: 'choice', of: (t) => t.fixVersions.map((one) => lower(one, versionId(t, one))) }, sprint: { kind: 'choice', of: (t) => t.sprints.map((one) => lower(one.name, String(sprintId(one)), `${{ active: 'open', future: 'future', closed: 'closed' }[one.state ?? 'active']}Sprints()`)) },
    summary: { kind: 'words', of: (t) => t.title }, description: { kind: 'words', of: (t) => wiki(textOf(t)) ?? '' }, comment: { kind: 'words', of: (t) => t.comments.map((c) => wiki(c.text)).join('\n') }, text: { kind: 'words', of: every },
  }
  /** The number of a version, as an answer has it. */
  function versionId(t: Ticket, name: string): string {
    const shown = fieldValue(t, 'fixVersions', t.by) as Array<{ id: string; name: string }>
    return shown.find((one) => one.name === name)!.id
  }
  const SAME: Record<string, string> = { type: 'issuetype', updateddate: 'updated', createddate: 'created', resolutiondate: 'resolved', duedate: 'due' }
  /** An own field, by its name or as `cf[10050]`. */
  function ownSearched(name: string): JqlField<Ticket> | undefined {
    const number = /^cf\[(\d+)\]$/i.exec(name)?.[1]
    const field = [...fields.values()].find((f) => (number ? f.id === `customfield_${number}` : f.name.toLowerCase() === name.toLowerCase() || f.id === name))
    if (!field) return undefined
    if (field.id === EPIC_LINK && !cloud) return { kind: 'choice', of: (t) => (t.parent && types.get(t.parent.type)!.level === 1 ? [lower(t.parent.key, String(t.parent.id))] : []) }
    const value = (t: Ticket) => t.fields[field.id] ?? null
    if (field.type === 'number') return { kind: 'number', of: (t) => value(t) as number | null }
    if (field.type === 'date' || field.type === 'datetime') return { kind: 'moment', of: (t) => (value(t) === null ? null : Date.parse(String(value(t)))) }
    if (field.type === 'string') return { kind: 'words', of: (t) => { const own = value(t); return isText(own) ? wiki(own)! : String(own ?? '') } }
    return { kind: 'choice', of: (t) => (value(t) === null ? [] : [value(t)].flat().map((one) => (typeof one === 'object' && one !== null ? lower(...['id', 'value', 'name', 'accountId'].map((key) => (one as Record<string, string>)[key])) : lower(String(one))))) }
  }

  const behind = options.searchBehindMs ?? 0
  /** A ticket as the search knows it. Null: not yet. */
  const indexed = (t: Ticket): Ticket | null => (behind === 0 ? t : t.createdAt > now() - behind ? null : (t.before.find(({ until }) => until > now() - behind)?.was ?? t))

  /** The tickets a JQL query finds, or what is wrong with it. */
  function search(jql: string, who: JiraPerson): Ticket[] | string {
    const seenBy = (value: string) => [...projects.values()].find((p) => (p.key === value.toUpperCase() || oldKeys.get(value.toUpperCase()) === p || p.id === value || p.name.toLowerCase() === value.toLowerCase()) && sees(p, who))
    const project: JqlField<Ticket> = { kind: 'choice', of: (t) => [lower(t.project.key, t.project.id, t.project.name)], isKnown: (value) => seenBy(value) !== undefined, says: (value) => `The value '${value}' does not exist for the field 'project'.` }
    const found = readJql<Ticket>(jql, {
      field: (name) => (name.toLowerCase() === 'project' ? project : (SEARCHED[SAME[name.toLowerCase()] ?? name.toLowerCase()] ?? ownSearched(name))),
      ticket: (value) => {
        const t = /^\d+$/.test(value) ? tickets.get(Number(value)) : byKey.get(value.toUpperCase())
        // a page goes on behind a number, whether or not its ticket is still there
        return t ? (sees(t.project, who) ? t.id : undefined) : /^\d+$/.test(value) && !new RegExp(`\\bin\\s*\\([^)]*\\b${value}\\b`, 'i').test(jql) ? Number(value) : undefined
      },
      idOf: (t) => t.id, me: cloud ? who.accountId : who.username, now: now(), moment: (text) => momentIn(who.timeZone, text),
    })
    if (typeof found === 'string') return found
    const among = found.only === null ? tickets.values() : 'tickets' in found.only ? new Set(found.only.tickets.map((id) => tickets.get(id)!)) : seenBy(found.only.project)!.tickets.values()
    const fitting = [...among].filter((t) => {
      const known = indexed(t)
      return known !== null && sees(t.project, who) && found.fits(known)
    })
    const order = found.order.length > 0 ? found.order : [{ field: SEARCHED.created!, isDown: true }]
    const compared = (a: Ticket, b: Ticket, field: JqlField<Ticket>): number => {
      if (field.kind === 'ticket') return a.id - b.id
      if (field.kind === 'moment' || field.kind === 'number') return (field.of(a) ?? -Infinity) - (field.of(b) ?? -Infinity) || 0
      const [one, other] = [a, b].map((t) => (field.kind === 'choice' ? (field.of(t)[0]?.[0] ?? '') : field.of(t)))
      return one! < other! ? -1 : one! > other! ? 1 : 0
    }
    return fitting.sort((a, b) => {
      for (const { field, isDown } of order) {
        const way = compared(a, b, field)
        if (way !== 0) return isDown ? -way : way
      }
      return order[0]!.isDown ? b.id - a.id : a.id - b.id
    })
  }

  const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(',').map((s) => s.trim()).filter(Boolean) : [])
  function asked(request: SourceRequest): Record<string, unknown> {
    if (request.method === 'POST') return JSON.parse(Buffer.from(request.body).toString() || '{}') as Record<string, unknown>
    const q = request.url.searchParams
    return Object.fromEntries([...new Set(q.keys())].map((k) => [k, q.getAll(k).length > 1 ? q.getAll(k) : q.get(k)]))
  }

  function searchCloud(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const body = asked(request)
    const jql = String(body.jql ?? '')
    if (/^\s*(?:order\s+by\b.*)?$/is.test(jql)) return errors(400, 'Unbounded JQL queries are not allowed here. Please add a search restriction to your query.')
    const found = search(jql, who)
    if (typeof found === 'string') return errors(400, found)
    const wanted = listOf(body.fields)
    // only ids come 5,000 at a time; a page with fields is smaller than it was asked for when the server says so
    const size = countOf(body.maxResults === undefined ? null : String(body.maxResults), 50, wanted.every((f) => f === 'id' || f === 'key') ? 5_000 : 100)
    let start = 0
    if (typeof body.nextPageToken === 'string') {
      const [from, after, query, had] = Buffer.from(body.nextPageToken, 'base64url').toString().split('|')
      if (Number(from) !== pagesFrom || query !== guidOf(jql)) return errors(400, 'The provided nextPageToken is invalid or has expired.')
      const last = found.findIndex((t) => t.id === Number(after))
      const isUpwards = found.length < 2 || found[0]!.id < found.at(-1)!.id
      // the last one of the page before may be gone, or stand somewhere else now
      start = last >= 0 ? last + 1 : isUpwards ? found.findIndex((t) => t.id > Number(after)) : Number(had)
      if (start < 0) start = found.length
    }
    const { page, next } = pageOf(found, start, size)
    const expand = new Set(listOf(body.expand))
    const issues = wanted.length === 0 || (wanted.length === 1 && wanted[0] === 'id') ? page.map((t) => ({ id: String(t.id) })) : page.map((t) => issueOf(t, wanted, expand, who, listOf(body.properties)))
    return { status: 200, body: { issues, isLast: next === null, ...(next === null ? {} : { nextPageToken: b64(`${pagesFrom}|${page.at(-1)!.id}|${guidOf(jql)}|${start + page.length}`) }) } }
  }

  /** The most a search of Data Center goes to, over all its pages (`maxResultWindow` in its answer). */
  const WINDOW = 10_000
  function searchDataCenter(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const body = asked(request)
    const found = search(String(body.jql ?? ''), who)
    if (typeof found === 'string') return errors(400, found)
    const startAt = countOf(body.startAt === undefined ? null : String(body.startAt), 0, Number.MAX_SAFE_INTEGER, 0)
    const maxResults = countOf(body.maxResults === undefined ? null : String(body.maxResults), 50, 1_000, 0)
    if (startAt + maxResults > WINDOW) return errors(400, `The result window is too large: startAt + maxResults must be less than or equal to ${WINDOW}.`)
    const wanted = body.fields === undefined ? ['*navigable'] : listOf(body.fields)
    const expand = new Set(listOf(body.expand))
    return { status: 200, body: { expand: 'schema,names', startAt, maxResults, total: found.length, maxResultWindow: WINDOW, warningMessages: [], issues: found.slice(startAt, startAt + maxResults).map((t) => issueOf(t, wanted, expand, who)) } }
  }

  // ── routes ───────────────────────────────────────────────────────────────

  const PERMISSIONS: Record<string, { id: string; name: string; writes: boolean }> = {
    BROWSE_PROJECTS: { id: '10', name: 'Browse Projects', writes: false }, CREATE_ISSUES: { id: '11', name: 'Create Issues', writes: true }, EDIT_ISSUES: { id: '12', name: 'Edit Issues', writes: true },
    TRANSITION_ISSUES: { id: '46', name: 'Transition Issues', writes: true }, DELETE_ISSUES: { id: '16', name: 'Delete Issues', writes: true }, ADD_COMMENTS: { id: '15', name: 'Add Comments', writes: true }, EDIT_OWN_COMMENTS: { id: '35', name: 'Edit Own Comments', writes: true }, ADMINISTER_PROJECTS: { id: '23', name: 'Administer Projects', writes: true },
  }
  Object.assign(PERMISSIONS, { ASSIGN_ISSUES: { id: '13', name: 'Assign Issues', writes: true }, SCHEDULE_ISSUES: { id: '28', name: 'Schedule Issues', writes: true } })
  Object.assign(PERMISSIONS, {
    LINK_ISSUES: { id: '21', name: 'Link Issues', writes: true }, WORK_ON_ISSUES: { id: '20', name: 'Work On Issues', writes: true }, MANAGE_WATCHERS: { id: '32', name: 'Manage Watchers', writes: true },
    MANAGE_SPRINTS_PERMISSION: { id: '-1', name: 'Manage sprints', writes: true },
  })
  const may = (who: JiraPerson, permission: string) => !PERMISSIONS[permission]!.writes || (who.editor && !who.without.includes(permission))
  function permissionsFor(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const q = request.url.searchParams
    const names = q.get('permissions')?.split(',') ?? (cloud ? [] : Object.keys(PERMISSIONS))
    const unknown = names.find((n) => !PERMISSIONS[n])
    if (names.length === 0 || unknown) return errors(400, names.length === 0 ? "The 'permissions' query parameter is required." : `Unrecognized permission: ${unknown}`)
    const project = q.get('projectKey') ? (projects.get(q.get('projectKey')!) ?? oldKeys.get(q.get('projectKey')!)) : undefined
    if (q.get('projectKey') && !(project && sees(project, who))) return errors(404, `No project could be found with key '${q.get('projectKey')}'.`)
    return { status: 200, body: { permissions: Object.fromEntries(names.map((n) => [n, { id: PERMISSIONS[n]!.id, key: n, name: PERMISSIONS[n]!.name, type: 'PROJECT', description: '', havePermission: may(who, n) }])) } }
  }

  // ── writing (JSY-2.2) ────────────────────────────────────────────────────

  const fieldErrors = (said: Record<string, string>, ...errorMessages: string[]): SourceAnswer => ({ status: 400, body: { errorMessages, errors: said } })
  const noContent: SourceAnswer = { status: 204 }
  const bodyOf = (request: SourceRequest) => JSON.parse(Buffer.from(request.body).toString() || '{}') as Record<string, unknown>
  const RESOLUTIONS = ['Done', "Won't Do", 'Duplicate', 'Cannot Reproduce']
  /** Changes of each ticket in the last 2 seconds, by the clock on the wall. */
  const lately = new Map<number, number[]>()

  /** A text as it came by a call; a string says what is wrong with it. */
  function textIn(value: unknown): JiraText | null | string {
    if (value === null || value === undefined || value === '') return null
    if (!cloud) return typeof value === 'string' ? { adf: jiraText(...value.split(/\n+/)).adf, html: wikiHtml(value), wiki: value } : 'Operation value must be a string'
    const problem = adfProblem(value)
    return problem === null ? { adf: value, html: `<p>${escaped(wordsOf(value))}</p>` } : `Operation value must be an Atlassian Document (see the Atlassian Document Format): ${problem}`
  }

  type Updates = Record<string, Array<Record<string, unknown>>>
  /** What a program writes down beside a ticket or a comment. A text says what is wrong with it. */
  function propertiesIn(value: unknown): Map<string, unknown> | string {
    if (value === undefined) return new Map()
    if (!Array.isArray(value)) return 'The properties are no list.'
    const all = value as Array<{ key?: unknown; value?: unknown }>
    if (all.some(({ key }) => typeof key !== 'string' || key === '' || key.length > 255)) return 'The property key must be between 1 and 255 characters.'
    if (all.some((one) => one.value === undefined || JSON.stringify(one.value).length > 32_768)) return 'The property value must be valid JSON of at most 32768 characters.'
    return new Map(all.map((one) => [one.key as string, one.value]))
  }

  /** What an edit changes, and what is wrong with it, by field. */
  function edited(input: Record<string, unknown>, who: JiraPerson, project: string, update?: Updates, labelled: readonly string[] = []): { change: ChangeTicket; wrong: Record<string, string> } {
    const change: ChangeTicket = {}
    const wrong: Record<string, string> = {}
    for (const [id, steps] of Object.entries(update ?? {})) {
      if (id in input) wrong[id] = `Field '${id}' cannot appear in both 'fields' and 'update'`
      else if (id !== 'labels' || !steps.every((one) => Object.values(one).every((label) => typeof label === 'string' && !/\s/.test(label)))) wrong[id] = `Field '${id}' cannot be set. It is not on the appropriate screen, or unknown.`
      else change.labels = steps.reduce<string[]>((all, { add, remove }) => (typeof add === 'string' ? [...new Set([...all, add])] : all.filter((one) => one !== remove)), [...labelled])
    }
    for (const [id, value] of Object.entries(input)) {
      const need = id === 'assignee' ? 'ASSIGN_ISSUES' : id === 'duedate' ? 'SCHEDULE_ISSUES' : 'EDIT_ISSUES'
      const no = refusal(id, project)
      if (no !== undefined) wrong[id] = no
      else if (!may(who, need) || !['summary', 'description', 'priority', 'duedate', 'labels', 'assignee'].includes(id)) wrong[id] = `Field '${id}' cannot be set. It is not on the appropriate screen, or unknown.`
      else if (id === 'summary') {
        if (typeof value !== 'string' || !value.trim()) wrong[id] = 'You must specify a summary of the issue.'
        else if (value.length > 255) wrong[id] = 'Summary must be less than 255 characters.'
        else if (value.includes('\n')) wrong[id] = 'The summary is invalid because it contains newline characters.'
        else change.title = value.trim()
      } else if (id === 'description') {
        const text = textIn(value)
        if (typeof text === 'string') wrong[id] = text
        else change.text = text
      } else if (id === 'priority') {
        const name = priorities.find((n) => named('priority', n).id === (value as { id?: string })?.id || n === (value as { name?: string })?.name)
        if (name) change.priority = name
        else wrong[id] = 'The priority selected is invalid.'
      } else if (id === 'duedate') {
        if (value === null || (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value))) change.due = value
        else wrong[id] = "Error parsing date string: expected format 'yyyy-MM-dd'."
      } else if (id === 'labels') {
        const labels = Array.isArray(value) ? value.map(String) : null
        const spaced = labels?.find((l) => /\s/.test(l))
        if (!labels || spaced !== undefined) wrong[id] = `The label '${spaced}' contains spaces which is invalid.`
        else change.labels = labels
      } else {
        const to = value as { accountId?: string; name?: string } | null
        const found = to === null ? null : [...people.values()].find((p) => (cloud ? p.accountId === to.accountId : p.username === to.name))
        if (found === undefined) wrong[id] = `User '${cloud ? to?.accountId : to?.name}' cannot be assigned issues.`
        else change.assignee = found
      }
    }
    return { change, wrong }
  }

  const waysFrom = (t: Ticket) => (ways ?? [...statuses.keys()].map((to): JiraWay => ({ to }))).map((way, i) => ({ ...way, id: String(11 + i * 10) })).filter((way) => way.from === undefined || way.from === t.status)
  const fieldMeta = (id: string, name: string, required: boolean, more: Record<string, unknown> = {}) => ({ required, schema: { type: SYSTEM_FIELDS.find((f) => f.id === id)?.type ?? 'string', ...(SYSTEM_FIELDS.some((f) => f.id === id) ? { system: id } : { custom: fields.get(id)?.custom ?? 'com.atlassian.jira.plugin.system.customfieldtypes:textfield', customId: Number(id.slice(12)) || 0 }) }, name, ...(cloud ? { key: id } : { fieldId: id }), hasDefaultValue: false, operations: ['set'], ...more })
  const choices = (kind: string, names: readonly string[]) => names.map((n) => ({ ...named(kind, n), ...(kind === 'priority' ? { iconUrl: `${address}/p.svg` } : {}) }))

  // ── the screen for a new ticket ──────────────────────────────────────────

  const screenOf = (project: string, type: string) => [...(screens.get(project) ?? []), ...(beside?.screen?.(project) ?? [])].filter((f) => !f.types || f.types.includes(type))
  /** Fields of Jira that hold names of the project, and no choice of a field. */
  const isNamed = (id: string) => id === 'components' || id === 'fixVersions'
  /** The kind of field, by which the value has its form. */
  const kindOf = (id: string): Pick<JiraFieldDef, 'name' | 'type' | 'items' | 'custom'> => {
    const own = fields.get(id)
    if (own) return own
    const system = need(SYSTEM_FIELDS.find((f) => f.id === id), `field ${id}`)
    return { name: system.name, type: system.type, items: system.items, custom: '' }
  }
  const worded = (id: string, words: string) => ({ ...named(id, words), ...(isNamed(id) ? {} : { value: words, name: undefined }) })
  const allowed = (f: JiraCreateField) => f.options?.map((o) => (typeof o === 'string' ? worded(f.id, o) : { ...worded(f.id, o.name), ...(o.id ? { id: o.id } : { children: o.below.map((b) => worded(f.id, b)) }) }))
  const createMeta = (f: JiraCreateField): Record<string, unknown> => {
    const { name, type, items, custom } = kindOf(f.id)
    const meta = fieldMeta(f.id, name, f.required === true, { hasDefaultValue: f.hasDefault === true, ...(f.options ? { allowedValues: allowed(f) } : {}) })
    return { ...meta, fieldId: f.id, ...(cloud ? { key: f.id } : {}), schema: custom ? { type, ...(items ? { items } : {}), custom, customId: Number(f.id.slice(12)) } : { type, ...(items ? { items } : {}), system: f.id } }
  }
  const usualMeta = (level: number) => [
    { ...fieldMeta('priority', 'Priority', false, { allowedValues: choices('priority', priorities), hasDefaultValue: true }), fieldId: 'priority' }, { ...fieldMeta('labels', 'Labels', false), schema: { type: 'array', items: 'string', system: 'labels' }, fieldId: 'labels' },
    { ...fieldMeta('assignee', 'Assignee', false, { hasDefaultValue: true }), fieldId: 'assignee' }, { ...fieldMeta('duedate', 'Due date', false), fieldId: 'duedate' },
    ...(cloud && level === 0 ? [{ ...fieldMeta('parent', 'Parent', false), schema: { type: 'issuelink', system: 'parent' }, fieldId: 'parent' }] : []), ...(!cloud && level === 0 ? [createMeta({ id: EPIC_LINK }) as { fieldId: string }] : []),
  ]
  /** What an edit of a ticket takes from this account. */
  function editMeta(t: Ticket, who: JiraPerson): Record<string, unknown> {
    if (!may(who, 'EDIT_ISSUES')) return {}
    const all = { summary: fieldMeta('summary', 'Summary', true), priority: fieldMeta('priority', 'Priority', false, { allowedValues: choices('priority', priorities) }), labels: { ...fieldMeta('labels', 'Labels', false), schema: { type: 'array', items: 'string', system: 'labels' }, operations: ['add', 'set', 'remove'] } }
    if (!options.wholeScreens) return all
    return { ...all, description: fieldMeta('description', 'Description', false), ...Object.fromEntries(usualMeta(types.get(t.type)!.level).filter(({ fieldId }) => !(fieldId in all)).map((one) => [one.fieldId, one])), ...Object.fromEntries(screenOf(t.project.key, t.type).map((f) => [f.id, createMeta(f)])) }
  }
  function answerCreateMeta(request: SourceRequest, project: ProjectState, typeId: string): SourceAnswer {
    const type = project.types.map((n) => types.get(n)!).find((t) => t.id === typeId)
    if (!type) return errors(400, 'The issue type selected is invalid.')
    const system = (id: string, name: string, required: boolean, hasDefaultValue: boolean, schema: Record<string, unknown>) => ({ required, schema: { ...schema, system: id }, name, ...(cloud ? { key: id } : {}), fieldId: id, hasDefaultValue, operations: ['set'] })
    const all = [
      { ...system('issuetype', 'Issue Type', true, false, { type: 'issuetype' }), allowedValues: [typeOf(type.name)] }, { ...system('project', 'Project', true, false, { type: 'project' }), allowedValues: [projectOf(project)] },
      system('summary', 'Summary', true, false, { type: 'string' }), system('description', 'Description', false, false, { type: 'string' }), system('reporter', 'Reporter', true, true, { type: 'user' }),
      ...(type.level === -1 ? [system('parent', 'Parent', true, false, { type: 'issuelink' })] : []),
      ...(!cloud && type.level === 1 ? [{ ...fieldMeta(EPIC_NAME, 'Epic Name', true), fieldId: EPIC_NAME }] : []),
      ...(options.wholeScreens ? usualMeta(type.level).filter((one) => !screenOf(project.key, type.name).some((f) => f.id === one.fieldId)) : []),
      ...screenOf(project.key, type.name).map(createMeta),
    ]
    const [startAt, maxResults] = [countOf(request.url.searchParams.get('startAt'), 0, Number.MAX_SAFE_INTEGER, 0), countOf(request.url.searchParams.get('maxResults'), 50, 200)]
    const page = all.slice(startAt, startAt + maxResults)
    return { status: 200, body: { maxResults, startAt, total: all.length, ...(cloud ? { fields: page } : { isLast: startAt + maxResults >= all.length, values: page }) } }
  }
  /** Takes the fields of the screen out of what came: their values, and what is wrong with them. */
  function screened(input: Record<string, unknown>, project: string, type: string, isEdit = false): { rest: Record<string, unknown>; set: Pick<AddTicket, 'components' | 'fixVersions' | 'fields'>; wrong: Record<string, string> } {
    const [rest, own, wrong]: [Record<string, unknown>, Record<string, unknown>, Record<string, string>] = [{ ...input }, {}, {}]
    const names: Partial<Record<'components' | 'fixVersions', string[]>> = {}
    for (const f of screenOf(project, type)) {
      const { name, type: kind, items, custom } = kindOf(f.id)
      const value = input[f.id]
      if (isEdit && value === undefined) continue
      if (isEdit && !(f.required || f.byRule) && (value === null || (Array.isArray(value) && value.length === 0)) && (custom || isNamed(f.id))) {
        delete rest[f.id]
        if (isNamed(f.id)) names[f.id as 'components'] = []
        else own[f.id] = null
        continue
      }
      if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
        if ((f.required || f.byRule) && !f.hasDefault) wrong[f.id] = `${name} is required.`
        continue
      }
      // Jira's own ones are checked where an edit is
      if (!custom && !isNamed(f.id)) continue
      delete rest[f.id]
      const options = allowed(f) as Array<{ id: string; value?: string; name?: string; children?: Array<{ id: string }> }> | undefined
      const optionOf = (v: unknown) => {
        const { id, child } = (v ?? {}) as { id?: string; child?: { id?: string } }
        const found = options?.find((o) => o.id === id)
        return found && (!child || found.children?.some((c) => c.id === child.id)) ? found : undefined
      }
      // a choice is sent as its number, and stands there with its words from then on
      const asKept = (v: unknown): unknown => {
        const found = options && optionOf(v)
        if (!found) return v
        const { children = [], ...option } = found
        const below = children.find((c) => c.id === (v as { child?: { id?: string } }).child?.id)
        return below ? { ...option, child: below } : option
      }
      const account = (v: unknown) => [...people.values()].some((p) => (cloud ? p.accountId === (v as { accountId?: string })?.accountId : p.username === (v as { name?: string })?.name))
      const good = kind === 'array' ? Array.isArray(value) && value.every((v) => (options ? optionOf(v) !== undefined : items === 'user' ? account(v) : typeof v === 'string' && !/\s/.test(v)))
        : options ? optionOf(value) !== undefined
        : kind === 'user' ? account(value)
        : kind === 'number' ? typeof value === 'number'
        : kind === 'date' ? typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)
        : kind === 'datetime' ? typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+[+-]\d{4}$/.test(value)
        : cloud && custom.endsWith(':textarea') ? typeof textIn(value) !== 'string' : typeof value === 'string'
      if (!good) wrong[f.id] = `Specify a valid value for ${name}`
      else if (isNamed(f.id)) names[f.id as 'components'] = (value as unknown[]).map((v) => optionOf(v)!.name!)
      else own[f.id] = Array.isArray(value) ? value.map(asKept) : asKept(value)
    }
    return { rest, set: { ...names, fields: own }, wrong }
  }

  /** `/issue`, `/issue/{id}` and what is below it, as far as it is not read with a search. */
  function answerIssue(request: SourceRequest, id: string | undefined, below: string, who: JiraPerson): SourceAnswer {
    const { method } = request
    if (id === undefined) {
      const sent = bodyOf(request)
      const noted = propertiesIn(sent.properties)
      if (typeof noted === 'string') return errors(400, noted)
      const input = (sent.fields ?? {}) as { project?: { key?: string; id?: string }; summary?: string; issuetype?: { id?: string; name?: string }; parent?: { id?: string; key?: string }; [EPIC_LINK]?: string; [EPIC_NAME]?: string }
      const project = [...projects.values()].find((p) => p.key === input.project?.key || p.id === input.project?.id)
      if (!project || !sees(project, who)) return fieldErrors({ project: 'Specify a valid project ID or key' })
      if (!may(who, 'CREATE_ISSUES')) return fieldErrors({ project: 'You cannot create issues in this project.' })
      const type = input.issuetype && project.types.map((n) => types.get(n)!).find((t) => t.id === input.issuetype!.id || t.name === input.issuetype!.name)
      if (!type) return fieldErrors({ issuetype: input.issuetype ? 'The issue type selected is invalid.' : 'Specify an issue type' })
      const { project: _project, issuetype: _type, parent, [EPIC_LINK]: epicLink, [EPIC_NAME]: epicName, ...given } = input
      const { rest, set, wrong: missing } = screened(given, project.key, type.name)
      const { change, wrong } = edited(rest, who, project.key, sent.update as Updates | undefined)
      Object.assign(wrong, missing)
      if (!change.title && !wrong.summary) wrong.summary = 'You must specify a summary of the issue.'
      const above = parent ? (parent.key ? byKey.get(parent.key) : tickets.get(Number(parent.id))) : epicLink ? byKey.get(epicLink) : undefined
      const [own, over] = [types.get(type.name)!.level, above && types.get(above.type)!.level]
      if ((parent || epicLink) && !above) wrong[parent ? 'parent' : EPIC_LINK] = 'Could not find issue by id or key.'
      else if (own === -1 ? over !== 0 : over !== undefined && over !== own + 1) wrong.parent = own === -1 && over === undefined ? 'Issue type is a sub-task but parent issue key or id not specified.' : 'Given parent work item does not belong to appropriate hierarchy.'
      else if (!cloud && parent && own !== -1) wrong.parent = "Field 'parent' cannot be set. It is not on the appropriate screen, or unknown."
      if (!cloud && own === 1 && !epicName) wrong[EPIC_NAME] = 'Epic Name is required.'
      if (Object.keys(wrong).length > 0) return fieldErrors(wrong)
      const key = project.addTicket({ ...(change as AddTicket), ...set, type: type.name, by: who, ...(above ? { parent: above.key } : {}) })
      ticketOf(key).properties = noted
      writes.push({ key, what: 'create', said: change.title!, by: who.name })
      return { status: 201, body: linkedShort(key) }
    }
    const t = /^\d+$/.test(id) ? tickets.get(Number(id)) : byKey.get(id)
    if (!t || !sees(t.project, who)) return errors(404, 'Issue does not exist or you do not have permission to see it.')
    if (method === 'GET' && below === '/editmeta') return { status: 200, body: { fields: editMeta(t, who) } }
    if (method === 'GET' && below === '/transitions') {
      const wanted = listOf(request.url.searchParams.get('expand')).includes('transitions.fields')
      const asksFor = (way: JiraWay) => ({ ...Object.fromEntries((way.needs ?? []).map((f) => [f.id, fieldMeta(f.id, f.name, true)])), ...(way.resolution ? { resolution: fieldMeta('resolution', 'Resolution', way.resolution === 'must', { allowedValues: choices('resolution', RESOLUTIONS) }) } : {}) })
      const list = may(who, 'TRANSITION_ISSUES') ? waysFrom(t) : []
      return { status: 200, body: { expand: 'transitions', transitions: list.map((way) => ({ id: way.id, name: `To ${way.to}`, to: statusOf(way.to), ...(cloud ? { hasScreen: !!way.needs || !!way.resolution, isGlobal: way.from === undefined, isInitial: false, isConditional: false, isAvailable: true, looped: false } : {}), ...(wanted ? { fields: asksFor(way) } : {}) })) } }
    }
    if (method === 'GET' && below === '/changelog' && cloud) {
      const at = request.url.searchParams
      const [startAt, size] = [countOf(at.get('startAt'), 0, Number.MAX_SAFE_INTEGER, 0), countOf(at.get('maxResults'), 100, 100)]
      const values = t.history.slice(startAt, startAt + size).map(historyOf)
      return { status: 200, body: { self: self(`/issue/${t.id}/changelog`), startAt, maxResults: size, total: t.history.length, isLast: startAt + values.length >= t.history.length, values } }
    }
    if (method === 'GET' && below === '/comment') {
      const q = request.url.searchParams
      const order = q.get('orderBy') ?? 'created'
      if (!/^[+-]?created$/.test(order)) return errors(400, `The orderBy value '${order}' is not valid.`)
      const seen = t.comments.filter((c) => shownTo(c.limit, who))
      const [startAt, maxResults] = [countOf(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER, 0), countOf(q.get('maxResults'), cloud ? 100 : 1_000, cloud ? 100 : 1_000)]
      const [rendered, properties] = ['renderedBody', 'properties'].map((x) => listOf(q.get('expand')).includes(x))
      return { status: 200, body: { startAt, maxResults, total: seen.length, comments: (order.startsWith('-') ? seen.toReversed() : seen).slice(startAt, startAt + maxResults).map((c) => commentOf(t, c, rendered!, properties)) } }
    }
    // one ticket by itself, as the relay asks for whose project it is of; a fake without its fields named says none
    if (method === 'GET' && below === '') return { status: 200, body: issueOf(t, listOf(request.url.searchParams.get('fields')), new Set(listOf(request.url.searchParams.get('expand'))), who, listOf(request.url.searchParams.get('properties'))) }
    if (method === 'GET') return errors(405, 'Not in the fake')

    const at = now()
    const recent = [...(lately.get(t.id) ?? []).filter((before) => at - before < 2_000), at]
    if (recent.length > 20) return { status: 429, headers: { 'retry-after': '2', 'ratelimit-reason': 'jira-per-issue-on-write' }, body: { errorMessages: ['Rate limit exceeded.'], errors: {} } }
    lately.set(t.id, recent)
    if (method === 'PUT' && below === '') {
      const { fields: given, update, properties } = bodyOf(request) as { fields?: Record<string, unknown>; update?: Updates; properties?: unknown }
      const { parent: sent, [EPIC_LINK]: epic, ...input } = (given ?? {}) as Record<string, unknown> & { parent?: { key?: string; id?: string } | null; [EPIC_LINK]?: string | null }
      const isBelowEpic = !cloud && epic !== undefined && types.get(t.type)!.level === 0
      const parent = isBelowEpic ? (epic === null ? null : { key: epic }) : sent
      if (!may(who, 'EDIT_ISSUES')) return errors(403, 'You do not have permission to edit issues in this project.')
      const { rest, set, wrong: missing } = screened(input, t.project.key, t.type, true)
      const { change, wrong } = edited(rest, who, t.project.key, update, t.labels)
      Object.assign(wrong, missing)
      if (parent !== undefined) {
        const above = parent === null ? null : parent.key ? byKey.get(parent.key) : tickets.get(Number(parent.id))
        if (above === undefined || (above !== null && !sees(above.project, who))) wrong.parent = 'Could not find issue by id or key.'
        else if ((!cloud && !isBelowEpic) || (above === null ? types.get(t.type)!.level === -1 : types.get(above.type)!.level !== types.get(t.type)!.level + 1)) wrong.parent = 'Given parent work item does not belong to appropriate hierarchy.'
      }
      const noted = propertiesIn(properties)
      if (typeof noted === 'string') return errors(400, noted)
      if (Object.keys(wrong).length > 0) return fieldErrors(wrong)
      fake.change(t.key, { ...change, ...set, by: who })
      if (parent !== undefined) t.parent = parent === null ? null : ticketOf(parent.key ?? tickets.get(Number(parent.id))!.key)
      for (const [name, value] of noted) t.properties.set(name, value)
      writes.push({ key: t.key, what: 'edit', said: [...Object.keys(given ?? {}), ...Object.keys(update ?? {})].join(' '), by: who.name })
      return noContent
    }
    if (method === 'POST' && below === '/transitions') {
      const input = bodyOf(request) as { properties?: unknown; transition?: { id?: string }; fields?: { resolution?: { id?: string; name?: string } } & Record<string, unknown> }
      const way = may(who, 'TRANSITION_ISSUES') ? waysFrom(t).find((x) => x.id === input.transition?.id) : undefined
      if (!way) return errors(400, 'It seems that you have tried to perform a workflow operation (transition) that is not valid for the current state of this issue.')
      const no = way.refuses ?? refusal('status', t.project.key)
      if (no !== undefined) return errors(400, no)
      const given = input.fields?.resolution
      const resolution = given && RESOLUTIONS.find((n) => n === given.name || named('resolution', n).id === given.id)
      if (given && !way.resolution) return fieldErrors({ resolution: "Field 'resolution' cannot be set. It is not on the appropriate screen, or unknown." })
      const missing = (way.needs ?? []).filter((f) => input.fields?.[f.id] === undefined)
      if (missing.length > 0 || (way.resolution === 'must' && !resolution)) return fieldErrors(Object.fromEntries([...missing, ...(way.resolution === 'must' && !resolution ? [{ id: 'resolution', name: 'Resolution' }] : [])].map((f) => [f.id, `${f.name} is required.`])))
      const noted = propertiesIn(input.properties)
      if (typeof noted === 'string') return errors(400, noted)
      const own = Object.fromEntries((way.needs ?? []).filter(({ id }) => fields.has(id)).map(({ id }) => [id, input.fields![id]]))
      fake.change(t.key, { status: way.to, ...(resolution ? { resolution } : {}), ...(Object.keys(own).length > 0 ? { fields: own } : {}), by: who })
      for (const [name, value] of noted) t.properties.set(name, value)
      writes.push({ key: t.key, what: 'move', said: way.to, by: who.name })
      return noContent
    }
    if (method === 'POST' && below === '/comment') {
      const sent = bodyOf(request)
      const text = textIn(sent.body)
      const noted = propertiesIn(sent.properties)
      if (typeof noted === 'string') return errors(400, noted)
      if (!may(who, 'ADD_COMMENTS')) return errors(403, 'You do not have the permission to comment on this issue.')
      if (text === null || typeof text === 'string') return fieldErrors({ comment: text ?? 'Comment body can not be empty!' })
      const comment: Comment = { id: String(++lastSmallId), by: who, changedBy: who, parent: null, at: now(), changedAt: now(), text, limit: null, internal: (noted.get('sd.public.comment') as { internal?: boolean } | undefined)?.internal === true, properties: noted }
      noted.delete('sd.public.comment')
      wasBefore(t)
      t.comments.push(comment)
      t.changedAt = now()
      tell('jira:issue_updated', t, who)
      tell('comment_created', t, who, [], comment)
      writes.push({ key: t.key, what: 'comment', said: wiki(text)!, by: who.name })
      return { status: 201, body: { self: self(`/issue/${t.id}/comment/${comment.id}`), id: comment.id, author: userOf(who), updateAuthor: userOf(who), body: cloud ? text.adf : text.wiki, created: stamp(comment.at), updated: stamp(comment.at), ...(cloud ? { jsdPublic: !comment.internal } : {}) } }
    }
    if (method === 'POST' && below === '/attachments') {
      if (request.headers['x-atlassian-token'] !== 'no-check') return { status: 403, body: 'XSRF check failed' }
      const files = filesIn(request)
      if (files.length === 0) return errors(400, 'No file was sent in the part "file".')
      if (!may(who, 'ADD_COMMENTS')) return errors(403, 'You do not have permission to create attachments for this issue.')
      const ids = files.map((file) => fake.attach(t.key, { ...file, by: who }))
      writes.push({ key: t.key, what: 'attach', said: files.map(({ name }) => name).join(' '), by: who.name })
      return { status: 200, body: t.files.filter(({ id }) => ids.includes(id)).map(fileOf) }
    }
    const said = /^\/comment\/(\d+)$/.exec(below)
    // https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/#api-rest-api-3-issue-issueidorkey-comment-id-put: 400 without the permission
    if (method === 'PUT' && said) {
      const comment = t.comments.find(({ id }) => id === said[1])
      if (!comment || !shownTo(comment.limit, who)) return errors(404, `Can not find a comment for the id: ${said[1]}.`)
      const names = [...request.url.searchParams.keys()]
      if (names.some((name) => !(cloud ? ['notifyUsers', 'overrideEditableFlag', 'expand'] : ['expand']).includes(name))) return errors(400, 'An unknown parameter.')
      const text = textIn(bodyOf(request).body)
      if (!(comment.by === who ? may(who, 'EDIT_OWN_COMMENTS') : who.admin)) return errors(400, 'You do not have the permission to edit this comment.')
      if (text === null || typeof text === 'string') return fieldErrors({ comment: text ?? 'Comment body can not be empty!' })
      fake.changeComment(t.key, comment.id, text, who)
      writes.push({ key: t.key, what: 'comment', said: wiki(text)!, by: who.name, changed: comment.id, ...(cloud ? { tells: request.url.searchParams.get('notifyUsers') !== 'false' } : {}) })
      return { status: 200, body: commentOf(t, comment, false) }
    }
    if (method === 'DELETE' && said) {
      const comment = t.comments.find(({ id }) => id === said[1])
      if (!comment || !shownTo(comment.limit, who)) return errors(404, `Can not find a comment for the id: ${said[1]}.`)
      if (comment.by !== who && !who.admin) return errors(403, 'You do not have permission to delete this comment.')
      fake.removeComment(t.key, comment.id)
      writes.push({ key: t.key, what: 'delete', said: `comment ${comment.id}`, by: who.name })
      return noContent
    }
    if (method === 'DELETE' && below === '') {
      if (!may(who, 'DELETE_ISSUES')) return errors(403, 'You do not have permission to delete issues in this project.')
      const inside = [...tickets.values()].filter((one) => one.parent === t && types.get(one.type)!.level === -1)
      if (inside.length > 0 && request.url.searchParams.get('deleteSubtasks') !== 'true') return errors(400, `The issue '${t.key}' has subtasks.  You must specify the 'deleteSubtasks' parameter to delete this issue and all its subtasks.`)
      writes.push({ key: t.key, what: 'delete', said: t.title, by: who.name })
      for (const one of [...inside, t]) fake.remove(one.key)
      return noContent
    }
    return errors(405, 'Not in the fake')
  }
  /** The files of a form with parts. */
  function filesIn({ headers, body }: SourceRequest): AddFile[] {
    const border = /boundary="?([^";]+)"?/.exec(headers['content-type'] ?? '')?.[1]
    if (!border) return []
    return Buffer.from(body).toString('latin1').split(`--${border}`).slice(1, -1).flatMap((part) => {
      const [head = '', ...rest] = part.replace(/^\r\n/, '').split('\r\n\r\n')
      const words = Buffer.from(head, 'latin1').toString()
      const name = /name="file"/.test(words) ? /filename="((?:[^"\\]|\\.)*)"/.exec(words)?.[1] : undefined
      return name === undefined ? [] : [{ name: name.replace(/%22/g, '"').replace(/\\(.)/g, '$1'), type: /content-type:\s*([^\s;]+)/i.exec(words)?.[1] ?? 'application/octet-stream', bytes: new Uint8Array(Buffer.from(rest.join('\r\n\r\n').replace(/\r\n$/, ''), 'latin1')) }]
    })
  }
  function removeFile(id: string, who: JiraPerson): SourceAnswer {
    const t = [...tickets.values()].find((one) => sees(one.project, who) && one.files.some((file) => file.id === id))
    if (!t) return errors(404, 'The attachment with the given ID does not exist.')
    if (t.files.find((file) => file.id === id)!.by !== who && !who.admin) return errors(403, 'You do not have permission to delete this attachment.')
    t.files = t.files.filter((file) => file.id !== id)
    t.changedAt = now()
    writes.push({ key: t.key, what: 'delete', said: `file ${id}`, by: who.name })
    return noContent
  }

  function fileBytes(id: string, who: JiraPerson): SourceAnswer {
    for (const t of tickets.values()) {
      const file = sees(t.project, who) ? t.files.find((f) => f.id === id && shownTo(f.limit, who)) : undefined
      if (file) return { status: 200, headers: { 'content-type': file.type, 'content-disposition': `attachment; filename="${file.name}"` }, body: file.bytes }
    }
    return errors(404, 'The attachment with the given ID does not exist.')
  }

  function answer(request: SourceRequest, path: string, who: JiraPerson, inScope: (scope: string) => boolean): SourceAnswer {
    const q = request.url.searchParams
    if (path === '/serverInfo') return { status: 200, body: { baseUrl: address, version: cloud ? '1001.0.0-SNAPSHOT' : '11.3.2', versionNumbers: cloud ? [1001, 0, 0] : [11, 3, 2], deploymentType: cloud ? 'Cloud' : 'Data Center', buildNumber: cloud ? 100_284 : 1_103_002, buildDate: stamp(now() - 86_400_000), serverTime: stamp(now()), scmInfo: guidOf('scm').replaceAll('-', ''), serverTitle: 'Fabrikam Jira', ...(cloud ? { defaultLocale: { locale: 'en_US' }, serverTimeZone: 'Etc/UTC' } : {}) } }
    if (path === '/myself') return inScope('read:jira-user') ? { status: 200, body: { ...userOf(who), locale: 'en_US', groups: { size: 1, items: [] }, applicationRoles: { size: 1, items: [] } } } : outOfScope()
    const meta = /^\/issue\/createmeta\/([^/]+)\/issuetypes\/([^/]+)$/.exec(path)
    if (meta) {
      const project = [...projects.values()].find((p) => p.key === meta[1] || p.id === meta[1])
      if (!inScope('read:jira-work')) return outOfScope()
      return project && sees(project, who) && may(who, 'CREATE_ISSUES') ? answerCreateMeta(request, project, meta[2]!) : errors(cloud ? 404 : 400, 'No project could be found with that id or key.')
    }
    const typesOf = /^\/issue\/createmeta\/([^/]+)\/issuetypes$/.exec(path)
    if (typesOf) {
      const project = [...projects.values()].find((p) => p.key === typesOf[1] || p.id === typesOf[1])
      if (!inScope('read:jira-work')) return outOfScope()
      if (!project || !sees(project, who) || !may(who, 'CREATE_ISSUES')) return errors(cloud ? 404 : 400, 'No project could be found with that id or key.')
      const [startAt, maxResults] = [countOf(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER, 0), countOf(q.get('maxResults'), 50, 200)]
      const page = project.types.slice(startAt, startAt + maxResults).map(typeOf)
      return { status: 200, body: { maxResults, startAt, total: project.types.length, ...(cloud ? { issueTypes: page } : { isLast: startAt + maxResults >= project.types.length, values: page }) } }
    }
    if (path === '/issue/bulkfetch' && cloud && request.method === 'POST') {
      if (!inScope('read:jira-work')) return outOfScope()
      const wanted = bodyOf(request) as { issueIdsOrKeys?: unknown; fields?: unknown; properties?: unknown; expand?: unknown }
      const keys = listOf(wanted.issueIdsOrKeys)
      if (keys.length === 0 || keys.length > 100) return errors(400, 'The number of issue ids or keys has to be between 1 and 100.')
      const found = keys.flatMap((key) => (/^\d+$/.test(key) ? tickets.get(Number(key)) : byKey.get(key.toUpperCase())) ?? []).filter((t) => sees(t.project, who))
      return { status: 200, body: { issues: found.map((t) => issueOf(t, listOf(wanted.fields), new Set(listOf(wanted.expand)), who, listOf(wanted.properties))), issueErrors: [] } }
    }
    if (path === '/user/search') {
      if (!inScope('read:jira-user')) return outOfScope()
      const text = q.get(cloud ? 'query' : 'username')?.toLowerCase()
      if (!text) return errors(400, `The ${cloud ? 'query' : 'username'} parameter is required.`)
      const found = [...people.values()].filter((p) => [p.email, ...(cloud ? [] : [p.username]), p.name, ...p.name.split(' ')].some((one) => one.toLowerCase().startsWith(text)))
      const [startAt, maxResults] = [countOf(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER, 0), countOf(q.get('maxResults'), 50, 1_000)]
      return { status: 200, body: found.slice(startAt, startAt + maxResults).map(userOf) }
    }
    const issue = /^\/issue(?:\/([^/]+)(\/[a-z]+(?:\/\d+)?)?)?$/.exec(path)
    if (issue) return inScope(request.method === 'GET' ? 'read:jira-work' : 'write:jira-work') ? answerIssue(request, issue[1], issue[2] ?? '', who) : outOfScope()
    // https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-users/#api-rest-api-3-user-get
    if (path === '/user' && cloud) {
      if (!inScope('read:jira-user')) return outOfScope()
      const found = [...people.values()].find((p) => p.accountId === q.get('accountId'))
      return found ? { status: 200, body: userOf(found) } : errors(404, 'Specified user does not exist or you do not have required permissions')
    }
    if (!inScope('read:jira-work')) return outOfScope()
    if (path === '/user' && !cloud) {
      const found = [...people.values()].find((p) => p.key === q.get('key') || p.username === q.get('username'))
      return found ? { status: 200, body: userOf(found) } : errors(404, `The user with the key '${q.get('key')}' does not exist`)
    }
    const seen = () => [...projects.values()].filter((p) => sees(p, who)).sort((a, b) => (a.key < b.key ? -1 : 1))
    if (path === '/project/search' && cloud) {
      const text = q.get('query')?.toLowerCase()
      const keys = q.getAll('keys')
      const found = seen().filter((p) => (!text || p.key.toLowerCase().includes(text) || p.name.toLowerCase().includes(text)) && (keys.length === 0 || keys.includes(p.key)))
      const startAt = countOf(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER, 0)
      const maxResults = countOf(q.get('maxResults'), 50, 100)
      const { page, next } = pageOf(found, startAt, maxResults)
      const at = (start: number) => self(`/project/search?maxResults=${maxResults}&startAt=${start}`)
      return { status: 200, body: { self: at(startAt), ...(next === null ? {} : { nextPage: at(next) }), maxResults, startAt, total: found.length, isLast: next === null, values: page.map((p) => ({ ...projectOf(p), ...(listOf(q.get('expand')).includes('issueTypes') ? { issueTypes: p.types.map(typeOf) } : {}) })) } }
    }
    if (path === '/project') return { status: 200, body: seen().map(projectOf) }
    /** A list of the cloud that comes in pages, and in no other way. */
    const inPages = (all: readonly unknown[], most: number) => {
      const [startAt, maxResults] = [countOf(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER, 0), countOf(q.get('maxResults'), 50, most)]
      const { page, next } = pageOf([...all], startAt, maxResults)
      return { status: 200, body: { self: self(`${path}?startAt=${startAt}&maxResults=${maxResults}`), maxResults, startAt, total: all.length, isLast: next === null, values: page } }
    }
    if (path === '/issuetype') return { status: 200, body: [...new Set(seen().flatMap((p) => p.types))].map(typeOf) }
    if (path === '/priority') return { status: 200, body: choices('priority', priorities).map((each) => ({ ...each, description: '', statusColor: '#ffab00' })) }
    if (path === '/label' && cloud) {
      const text = q.get('query')?.toLowerCase() ?? ''
      return inPages([...new Set([...tickets.values()].flatMap((t) => t.labels))].sort().filter((label) => label.toLowerCase().includes(text)), 1_000)
    }
    const partsOf = /^\/project\/([^/]+)\/components$/.exec(path)
    if (partsOf) {
      const id = decodeURIComponent(partsOf[1]!)
      const project = projects.get(id) ?? oldKeys.get(id) ?? [...projects.values()].find((p) => p.id === id)
      if (!project || !sees(project, who)) return errors(404, `No project could be found with ${/^\d+$/.test(id) ? 'id' : 'key'} '${id}'.`)
      // those that a screen of the project offers, and those that a ticket has
      const names = [...(screens.get(project.key) ?? []).filter((f) => f.id === 'components').flatMap((f) => f.options ?? []).map((o) => (typeof o === 'string' ? o : o.name)), ...[...tickets.values()].filter((t) => t.project === project).flatMap((t) => t.components)]
      return { status: 200, body: [...new Set(names)].map((name) => ({ ...named('component', name), assigneeType: 'PROJECT_DEFAULT', isAssigneeTypeValid: true, project: project.key, projectId: Number(project.id) })) }
    }
    const one = /^\/project\/([^/]+)(\/statuses)?$/.exec(path)
    if (one) {
      const id = decodeURIComponent(one[1]!)
      const project = projects.get(id) ?? oldKeys.get(id) ?? [...projects.values()].find((p) => p.id === id)
      if (!project || !sees(project, who)) return errors(404, `No project could be found with ${/^\d+$/.test(id) ? 'id' : 'key'} '${id}'.`)
      const issueTypes = project.types.map(typeOf)
      if (!one[2]) return { status: 200, body: { ...projectOf(project), description: '', lead: userOf(author), components: [], issueTypes, versions: [] } }
      return { status: 200, body: issueTypes.map(({ self: at, id: typeId, name, subtask }) => ({ self: at, id: typeId, name, subtask, statuses: [...statuses.keys()].map((s) => statusOf(s, !cloud)) })) }
    }
    if (path === '/status') return { status: 200, body: [...statuses.keys()].map((s) => statusOf(s)) }
    if (path === '/field') {
      return {
        status: 200,
        body: [
          ...SYSTEM_FIELDS.map((f) => ({ id: f.id, key: f.id, name: f.name, custom: false, orderable: true, navigable: true, searchable: true, clauseNames: [f.id], schema: { type: f.type, ...('items' in f ? { items: f.items } : {}), system: f.id } })),
          ...[...fields.values()].map((f) => ({ id: f.id, key: f.id, name: f.name, custom: true, orderable: true, navigable: true, searchable: true, clauseNames: [`cf[${f.id.slice(12)}]`, f.name], schema: { type: f.type, ...(f.items ? { items: f.items } : {}), custom: f.custom, customId: Number(f.id.slice(12)) } })),
        ].map((f) => (cloud ? f : (({ key: _key, ...rest }) => rest)(f))),
      }
    }
    const file = /^\/attachment\/(\d+)$/.exec(path)
    if (file && request.method === 'DELETE') return inScope('write:jira-work') ? removeFile(file[1]!, who) : outOfScope()
    if (file && request.method === 'GET') {
      const one = [...tickets.values()].flatMap((t) => (sees(t.project, who) ? t.files : [])).find((f) => f.id === file[1] && shownTo(f.limit, who))
      // here the cloud writes the number as a number, and in an issue as a text
      return one ? { status: 200, body: { ...fileOf(one), ...(cloud ? { id: Number(one.id) } : {}) } } : errors(404, `The attachment with id '${file[1]}' does not exist`)
    }
    const bytes = cloud ? /^\/attachment\/content\/(\d+)$/.exec(path) : null
    if (bytes) return q.get('redirect') === 'false' ? fileBytes(bytes[1]!, who) : { status: 303, headers: { location: `https://api.media.atlassian.com/file/${guidOf(bytes[1]!)}/binary` } }
    if (path === '/issueLinkType') return { status: 200, body: { issueLinkTypes: LINK_TYPES.map((t) => ({ ...t, self: self(`/issueLinkType/${t.id}`) })) } }
    if (path === '/mypermissions') return permissionsFor(request, who)
    if (path === '/search/jql' && cloud) return searchCloud(request, who)
    if (path === '/search/approximate-count' && cloud && request.method === 'POST') {
      const found = search(String(asked(request).jql ?? ''), who)
      return typeof found === 'string' ? errors(400, found) : { status: 200, body: { count: found.length } }
    }
    if (path === '/search') return cloud ? errors(410, 'The requested API has been removed. Please migrate to the /rest/api/3/search/jql API.') : searchDataCenter(request, who)
    return errors(404, 'Not found')
  }
  // ── webhooks ─────────────────────────────────────────────────────────────

  const HOOKS = '/rest/webhooks/1.0/webhook'
  const hookOf = (h: JiraWebhook) => ({
    name: h.name, url: h.url, events: h.events, enabled: h.enabled, excludeBody: false, filters: { 'issue-related-events-section': h.project === null ? '' : `project = ${h.project}` },
    self: `${address}${HOOKS}/${h.id}`, lastUpdatedUser: 'admin', lastUpdatedDisplayName: 'Admin', lastUpdated: now(), isSigned: h.secret !== null,
  })
  function addWebhook(of: Omit<JiraWebhook, 'id' | 'enabled'>): JiraWebhook {
    const made = { id: String(++lastSmallId), enabled: true, ...of }
    webhooks.push(made)
    return made
  }
  function answerWebhooks(request: SourceRequest, path: string, who: JiraPerson): SourceAnswer {
    if (!who.admin) return errors(403, 'You do not have permission to administer webhooks.')
    const id = path.slice(1)
    const at = webhooks.findIndex((h) => h.id === id)
    if (id && at === -1) return errors(404, 'The webhook does not exist.')
    if (request.method === 'POST' && !id) {
      const b = JSON.parse(Buffer.from(request.body).toString()) as { name?: string; url?: string; events?: string[]; filters?: Record<string, string>; secret?: string }
      if (!b.name || !b.url || !URL.canParse(b.url)) return errors(400, 'A webhook needs a name and an address.')
      const project = /^project = (\S+)$/.exec(b.filters?.['issue-related-events-section'] ?? '')?.[1] ?? null
      return { status: 201, body: hookOf(addWebhook({ name: b.name, url: b.url, events: b.events ?? [], project, secret: b.secret ?? null })) }
    }
    if (request.method === 'DELETE' && id) {
      webhooks.splice(at, 1)
      return { status: 204 }
    }
    return { status: 200, body: id ? hookOf(webhooks[at]!) : webhooks.map(hookOf) }
  }
  const send = (h: JiraWebhook, body: string): void => void waiting.push({
    url: h.url, body,
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-atlassian-webhook-identifier': guidOf(`message:${++lastSmallId}`), ...(h.secret === null ? {} : { 'x-hub-signature': `sha256=${createHmac('sha256', h.secret).update(body).digest('hex')}` }) },
  })
  /** Not documented: whether a filter of a project finds a ticket that was moved out of it. Here it does not. */
  function tell(webhookEvent: string, t: Ticket, by: JiraPerson, items: Ticket['history'][number]['items'] = [], comment?: Comment): void {
    // the change has one number, in the history and in the message of every webhook
    const change = items.length > 0 ? t.history.at(-1)!.id : ''
    for (const h of webhooks) {
      if (!h.enabled || !h.events.includes(webhookEvent) || !(h.project === null || h.project === t.project.key || h.project === t.project.id)) continue
      const body = JSON.stringify({
        timestamp: now(), webhookEvent, issue_event_type_name: webhookEvent.replace('jira:', ''), user: userOf(by), issue: issueOf(t, ['*all'], new Set(), by),
        ...(items.length > 0 ? { changelog: { id: change, items } } : {}), ...(comment ? { comment: { ...commentOf(t, comment, false), ...(cloud ? { body: webhookText(comment.text.adf) } : {}) } } : {}),
      })
      send(h, body)
    }
  }

  /** Keeps how a ticket was, for a search that is behind. */
  function wasBefore(t: Ticket): void {
    if (behind > 0) t.before = [...t.before.filter(({ until }) => until > now() - behind), { until: now(), was: { ...t, comments: [...t.comments], before: [] } }]
  }
  const linkedShort = (key: string) => ({ id: String(ticketOf(key).id), key, self: self(`/issue/${ticketOf(key).id}`) })

  function note(t: Ticket, by: JiraPerson, items: Ticket['history'][number]['items']): void {
    if (items.length > 0) t.history.push({ id: String(++lastSmallId), at: now(), by, items })
  }

  /** An event that is not about a ticket: a filter in the words of the search does not hold for it. */
  function tellOf(webhookEvent: string, more: Record<string, unknown>): void {
    for (const h of webhooks) {
      if (!h.enabled || !h.events.includes(webhookEvent)) continue
      send(h, JSON.stringify({ timestamp: now(), webhookEvent, ...more }))
    }
  }

  const fake: FakeJira = {
    product,
    address,
    cloudId,
    answersFor: (host, path = '/') => (host === GATEWAY_HOST ? cloud && path.startsWith('/ex/jira/') : host === base.host && (!cloud || !path.startsWith('/wiki'))),
    handle(request) {
      const { pathname } = request.url
      if (cloud && request.host === base.host && pathname === '/_edge/tenant_info') return { status: 200, body: { cloudId } }
      const gateway = request.host === GATEWAY_HOST
      const prefix = gateway ? `/ex/jira/${cloudId}` : basePath
      const below = pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) : ''
      const ofWebhooks = below === HOOKS || below.startsWith(`${HOOKS}/`)
      const path = ofWebhooks ? below.slice(HOOKS.length) : new RegExp(`^/rest/api/(?:${api}|latest)(/.*)$`).exec(below)?.[1]
      const [, besidePath] = beside && !ofWebhooks ? (path === undefined ? /^\/rest(\/(?:agile|software)\/1\.0\/.+)$/.exec(below) ?? [] : ['', `/api${path}`]) : []
      const attached = cloud ? null : /^\/secure\/attachment\/(\d+)\/[^/]+$/.exec(below)
      if (path === undefined && besidePath === undefined && !attached) return errors(404, 'Not found')

      const header = request.headers.authorization ?? ''
      const bearer = /^Bearer (.+)$/i.exec(header)?.[1]
      const basic = /^Basic (.+)$/i.exec(header)?.[1]
      const [user, password] = basic ? (Buffer.from(basic, 'base64').toString().split(/:(.*)/s) as [string, string]) : ['', '']
      const text = bearer ?? password
      const holder = text ? tokens.get(text) : undefined
      const unauthorized = (): SourceAnswer => (cloud ? { status: 401, body: { code: 401, message: 'Unauthorized' } } : { status: 401, body: { message: 'Client must be authenticated to access this resource.', 'status-code': 401 } })
      if (!holder || (holder.expiresAt !== undefined && holder.expiresAt <= now())) return unauthorized()
      // a token with scopes works at the gateway only, a classic one at the site only and with its account's address
      if (cloud && (gateway !== (holder.scopes !== undefined) || (!gateway && !basic) || (basic && user.toLowerCase() !== holder.account.email.toLowerCase()))) return unauthorized()
      if (!cloud && !bearer) return unauthorized()
      // Not documented: the scope that a scoped token needs for webhooks
      if (ofWebhooks) return !holder.scopes || holder.scopes.includes('manage:jira-configuration') ? answerWebhooks(request, path!, holder.account) : outOfScope()
      if (attached) return fileBytes(attached[1]!, holder.account)
      const inScope = (scope: string) => !holder.scopes || holder.scopes.includes(scope)
      const own = besidePath === undefined ? null : beside!.answer(request, besidePath, holder.account, inScope)
      return own ?? (path === undefined ? errors(404, 'Not found') : answer(request, path, holder.account, inScope))
    },
    failure(status) {
      const headers: Record<string, string> =
        status === 429 ? (cloud ? { 'retry-after': '1847', 'x-ratelimit-limit': '65000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': new Date(now() + 1_847_000).toISOString().replace(/\.\d{3}Z$/, 'Z'), 'ratelimit-reason': 'jira-quota-global-based' } : { 'retry-after': '30', 'x-ratelimit-limit': '20', 'x-ratelimit-remaining': '0', 'x-ratelimit-interval-seconds': '1', 'x-ratelimit-fillrate': '10' }) : status === 503 ? { 'retry-after': '30' } : {}
      return { ...errors(status, status === 429 ? 'Rate limit exceeded.' : 'Error'), headers }
    },
    token: (token, holder) => void tokens.set(token, holder),
    revoke: (token) => void tokens.delete(token),
    person,
    type,
    status,
    field: (f) => void fields.set(f.id, f),
    project(key, name, o = {}) {
      const there = projects.get(key)
      if (there) return there
      const project: ProjectState = {
        id: String(++lastSmallId), key, name, readers: o.readers ?? null, types: o.types ?? ['Epic', 'Story', 'Bug', 'Task', 'Sub-task'], serviceDesk: o.serviceDesk ?? false, tickets: new Map(), last: 0,
        addTicket(a) {
          const at = a.at ?? now()
          need(types.get(a.type ?? 'Story'), `type ${a.type}`)
          const done = need(statuses.get(a.status ?? 'To Do'), `status ${a.status}`).category === 'done'
          const t: Ticket = {
            id: ++lastId, key: `${project.key}-${++project.last}`, project, title: a.title, type: a.type ?? 'Story', status: a.status ?? 'To Do', text: a.text ?? null, parent: a.parent ? ticketOf(a.parent) : null, labels: a.labels ?? [], components: a.components ?? [], fixVersions: a.fixVersions ?? [], versions: a.versions ?? [],
            priority: a.priority ?? 'Medium', resolution: a.resolution ?? (done ? 'Done' : null), resolvedAt: done ? at : null, due: a.due ?? null, by: a.by ?? author, assignee: a.assignee ?? null, fields: a.fields ?? {}, sprints: a.sprints ?? [], links: [], createdAt: at, changedAt: at, comments: [], files: [], properties: new Map(), before: [], history: [],
          }
          project.tickets.set(t.id, t)
          tickets.set(t.id, t)
          byKey.set(t.key, t)
          tell('jira:issue_created', t, t.by)
          return t.key
        },
        fill(f) {
          const perEpic = f.perEpic ?? 50
          const first = now() - 366 * 86_400_000
          const step = Math.floor((365 * 86_400_000) / f.tickets)
          const kinds = ['Story', 'Story', 'Bug', 'Task']
          const stages = ['Done', 'Done', 'In Progress', 'To Do']
          let epic: string | undefined
          return Array.from({ length: f.tickets }, (_, i) => {
            const isEpic = i % perEpic === 0
            const made = project.addTicket({
              title: isEpic ? `Epic ${i / perEpic + 1}` : `Ticket ${i + 1}`, type: isEpic ? 'Epic' : kinds[i % kinds.length], status: stages[(i >> 2) % stages.length], parent: isEpic ? undefined : epic,
              labels: i % 3 === 0 ? ['shop'] : [], components: [`Part ${(i % 7) + 1}`], at: first + i * step, ...(f.fields ? { fields: f.fields(i) } : {}),
            })
            if (isEpic) epic = made
            if (f.text) ticketOf(made).text = () => f.text!(i)
            return made
          })
        },
      }
      projects.set(key, project)
      return project
    },
    createScreen: (key, wanted) => void screens.set(need(projects.get(key), `project ${key}`).key, wanted),
    projectReaders(key, readers) {
      need(projects.get(key), `project ${key}`).readers = readers
    },
    change(key, c) {
      const t = ticketOf(key)
      const by = c.by ?? author
      wasBefore(t)
      const items: Ticket['history'][number]['items'] = []
      const said = (field: string, from: string | null, to: string | null, ids: [string | null, string | null] = [null, null]) => void (from !== to && items.push({ field, fieldId: field, from: ids[0], fromString: from, to: ids[1], toString: to }))
      if (c.title !== undefined) said('summary', t.title, c.title)
      if (c.type !== undefined) said('issuetype', t.type, c.type, [types.get(t.type)!.id, need(types.get(c.type), `type ${c.type}`).id])
      if (c.status !== undefined) {
        said('status', t.status, c.status, [statuses.get(t.status)!.id, need(statuses.get(c.status), `status ${c.status}`).id])
        const done = statuses.get(c.status)!.category === 'done'
        const resolution = done ? (c.resolution ?? t.resolution ?? 'Done') : null
        said('resolution', t.resolution, resolution)
        t.resolvedAt = done ? (t.resolvedAt ?? now()) : null
        t.resolution = resolution
      }
      if (c.text !== undefined) said('description', wiki(textOf(t)), wiki(c.text))
      if (c.assignee !== undefined) said('assignee', t.assignee?.name ?? null, c.assignee?.name ?? null, [t.assignee, c.assignee].map((p) => (p ? (cloud ? p.accountId : p.key) : null)) as [string | null, string | null])
      if (c.priority !== undefined) said('priority', t.priority, c.priority)
      if (c.due !== undefined) said('duedate', t.due, c.due)
      if (c.labels !== undefined) said('labels', t.labels.join(' '), c.labels.join(' '))
      if (c.sprints !== undefined) said('Sprint', t.sprints.map((s) => s.name).join(', '), c.sprints.map((s) => s.name).join(', '))
      const shown = (value: unknown): string | null => (value === null || value === undefined ? null : isText(value) ? wiki(value) : Array.isArray(value) ? value.map(shown).join(', ') : typeof value === 'object' ? String((value as Record<string, unknown>).value ?? (value as Record<string, unknown>).displayName ?? (value as Record<string, unknown>).name ?? (value as Record<string, unknown>).id) : String(value))
      for (const [id, value] of Object.entries(c.fields ?? {})) if (fields.has(id) && shown(t.fields[id]) !== shown(value)) items.push({ field: fields.get(id)!.name, fieldId: id, from: null, fromString: shown(t.fields[id]), to: null, toString: shown(value) })
      note(t, by, items)
      Object.assign(t, Object.fromEntries((['title', 'type', 'status', 'text', 'labels', 'components', 'fixVersions', 'versions', 'priority', 'due', 'assignee', 'sprints'] as const).flatMap((k) => (c[k] === undefined ? [] : [[k, c[k]]]))))
      if (c.parent !== undefined) t.parent = ticketOf(c.parent)
      if (c.fields) t.fields = { ...t.fields, ...c.fields }
      if (!c.silent) t.changedAt = now()
      tell('jira:issue_updated', t, by, items)
    },
    link(from, type, to) {
      const [a, b] = [ticketOf(from), ticketOf(to)]
      need(LINK_TYPES.find((l) => l.name === type), `link type ${type}`)
      const id = String(++lastSmallId)
      a.links.push({ id, type, to: b, outward: true })
      b.links.push({ id, type, to: a, outward: false })
      a.changedAt = b.changedAt = now()
    },
    comment(key, c) {
      const t = ticketOf(key)
      const at = c.at ?? now()
      const limit: Limit | null = c.group ? { type: 'group', value: c.group } : c.role ? { type: 'role', value: c.role } : null
      const by = c.by ?? author
      wasBefore(t)
      const id = String(++lastSmallId)
      for (const f of c.files ?? []) t.files.push({ by, at, ...f, id: String(++lastSmallId), limit })
      t.comments.push({ id, by, changedBy: by, parent: c.answers ?? null, at, changedAt: at, text: typeof c.text === 'string' ? jiraText(...c.text.split('\n')) : c.text, limit, internal: c.internal ?? false, properties: new Map() })
      t.changedAt = Math.max(t.changedAt, at)
      tell('jira:issue_updated', t, by)
      tell('comment_created', t, by, [], t.comments.at(-1))
      return id
    },
    changeComment(key, id, text, by) {
      const t = ticketOf(key)
      const c = need(t.comments.find((x) => x.id === id), `comment ${id}`)
      c.text = typeof text === 'string' ? jiraText(...text.split('\n')) : text
      c.changedBy = by ?? c.by
      c.changedAt = t.changedAt = now()
      tell('jira:issue_updated', t, c.changedBy)
      tell('comment_updated', t, c.changedBy, [], c)
    },
    // Not documented: whether the ticket counts as changed then. Here it does not
    removeComment(key, id) {
      const t = ticketOf(key)
      const c = need(t.comments.find((x) => x.id === id), `comment ${id}`)
      t.comments = t.comments.filter((x) => x !== c)
      tell('comment_deleted', t, c.by, [], c)
    },
    attach(key, f) {
      const t = ticketOf(key)
      const file: Attached = { by: author, at: now(), ...f, id: String(++lastSmallId), limit: null }
      t.files.push(file)
      t.changedAt = Math.max(t.changedAt, file.at)
      return file.id
    },
    move(key, to) {
      const t = ticketOf(key)
      const project = need(projects.get(to), `project ${to}`)
      t.project.tickets.delete(t.id)
      const next = `${to}-${++project.last}`
      note(t, author, [{ field: 'Key', from: null, fromString: t.key, to: null, toString: next }, { field: 'project', from: t.project.id, fromString: t.project.name, to: project.id, toString: project.name }])
      // Jira finds a moved ticket by its old key too
      t.key = next
      t.project = project
      t.changedAt = now()
      project.tickets.set(t.id, t)
      byKey.set(next, t)
      tell('jira:issue_updated', t, author, t.history.at(-1)!.items)
      return next
    },
    rekey(key, next) {
      const project = need(projects.get(key), `project ${key}`) as { -readonly [K in keyof ProjectState]: ProjectState[K] }
      project.key = next
      projects.delete(key)
      projects.set(next, project)
      oldKeys.set(key, project)
      for (const t of project.tickets.values()) {
        t.key = `${next}-${t.key.split('-').at(-1)}`
        byKey.set(t.key, t)
      }
      for (const h of webhooks) if (h.project === key) h.project = next
    },
    remove(key) {
      const t = ticketOf(key)
      tell('jira:issue_deleted', t, author)
      t.project.tickets.delete(t.id)
      tickets.delete(t.id)
      for (const [k, other] of byKey) if (other === t) byKey.delete(k)
      for (const other of new Set(t.links.map((l) => l.to))) other.links = other.links.filter((l) => l.to !== t)
    },
    expirePages() {
      pagesFrom++
    },
    typeId: (name) => need(types.get(name), `type ${name}`).id,
    fieldsOf: (key) => ({ ...(ticketOf(key).components.length > 0 ? { components: ticketOf(key).components } : {}), ...(asSent(ticketOf(key).fields) as Record<string, unknown>) }),
    shownFieldsOf: (key) => ({ ...ticketOf(key).fields }),
    keys: (project) => [...need(projects.get(project), `project ${project}`).tickets.values()].map((t) => t.key),
    webhook: ({ url, secret = null, project = null }: { url: string; secret?: string | null; project?: string | null }) => addWebhook({ name: 'By hand', url, events: ['jira:issue_created', 'jira:issue_updated', 'jira:issue_deleted', 'comment_created', 'comment_updated', 'comment_deleted'], project, secret }),
    webhooks,
    writes,
    see(key) {
      const t = ticketOf(key)
      return { id: String(t.id), title: t.title, type: t.type, status: t.status, resolution: t.resolution, priority: t.priority, assignee: t.assignee?.name ?? null, due: t.due, labels: t.labels, text: wiki(textOf(t)), comments: t.comments.map((x) => wiki(x.text)!) }
    },
    propertiesOf: (key) => Object.fromEntries(ticketOf(key).properties),
    parentOf: (key) => ticketOf(key).parent?.key ?? null,
    textOf: (key) => textOf(ticketOf(key)),
    commentsOf: (key) => ticketOf(key).comments.map((c) => ({ id: c.id, by: c.by.name, at: c.at, text: c.text, isInternal: c.internal, onlyFor: c.limit?.value ?? null })),
    filesOf: (key) => ticketOf(key).files.map(({ id, name, type, by, bytes }) => ({ id, name, type, by: by.name, bytes })),
    workflow: (given) => void (ways = given),
    priorities: (given) => void (priorities = given),
    refuse: (id, words, project = '') => void (words === null ? refused.delete(`${project}/${id}`) : refused.set(`${project}/${id}`, words)),
    messages() {
      const sent = waiting
      waiting = []
      return sent
    },
  }
  const beside = options.beside?.({
    cloud, now, nextId: () => String(++lastSmallId), self, projects, tickets, byKey, people, linkTypes: LINK_TYPES, sees, may, isDone: (t) => statuses.get(t.status)!.category === 'done', search, indexed,
    issueOf: (t, wanted, expand, who) => issueOf(t, wanted, expand, who), userOf, projectOf, statusOf: (name) => statusOf(name), statusNames: (category) => [...statuses.values()].filter((one) => one.category === category).map(({ name }) => name),
    textIn, shown: (text) => (cloud ? (text?.adf ?? null) : wiki(text)), propertiesIn, errors, fieldErrors, outOfScope,
    makeIssue: (body, who) => answerIssue({ method: 'POST', host: base.host, url: new URL(self('/issue')), headers: {}, body: Buffer.from(JSON.stringify(body)) }, undefined, '', who),
    change: (key, change) => fake.change(key, change), link: (from, type, to) => fake.link(from, type, to), makeProject: (key, name, o) => void fake.project(key, name, o), wrote: (write) => void writes.push(write), tellOf,
  })
  return writtenInPlace('jira', fake)
}
