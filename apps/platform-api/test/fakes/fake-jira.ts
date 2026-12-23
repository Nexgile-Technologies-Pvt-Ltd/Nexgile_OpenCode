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
 * - **Search** knows `project`, `id`, `key`, `updated` and `issuetype` with `=`, `!=`, `<`, `<=`, `>`, `>=`, `in (…)`,
 *   joined by `and`, and one `order by`. A date is read in the time zone of the token's account, to the minute.
 *
 * What Atlassian's pages leave open is marked `Not documented` where it is decided here.
 */
import { createHmac } from 'node:crypto'
import { guidOf } from './fake-graph.ts'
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
}

/** A text as Cloud holds it (Atlassian's document format) and as Data Center shows it. */
export interface JiraText {
  adf: unknown
  html: string
}
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export const jiraText = (...paragraphs: string[]): JiraText => ({
  adf: { type: 'doc', version: 1, content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) },
  html: paragraphs.map((text) => `<p>${escaped(text)}</p>`).join('\n'),
})

export interface JiraFieldDef {
  id: string
  name: string
  /** `string`, `number`, `option`, `array`, `user`, `date`, … */
  type: string
  items?: string
  /** The kind of field, such as `com.atlassian.jira.plugin.system.customfieldtypes:textarea`. */
  custom: string
}

export interface JiraSprint {
  name: string
  state?: 'closed' | 'active' | 'future'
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
  history: Array<{ id: string; at: number; by: JiraPerson; items: Array<{ field: string; fieldId?: string; from: string | null; fromString: string | null; to: string | null; toString: string | null }> }>
}
interface ProjectState extends JiraProject {
  readers: JiraPerson[] | null
  types: string[]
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

export interface FakeJira extends SourceFake {
  readonly product: 'cloud' | 'datacenter'
  /** Where a person opens it: `https://fabrikam.atlassian.net`, `https://jira.fabrikam.test`. */
  readonly address: string
  /** Cloud: the id its gateway address has; the same as the site's Confluence. */
  readonly cloudId: string
  token(token: string, holder: JiraToken): void
  revoke(token: string): void
  person(name: string, email: string, options?: { username?: string; editor?: boolean; admin?: boolean; timeZone?: string }): JiraPerson
  type(name: string, level?: -1 | 0 | 1): void
  status(name: string, category: JiraCategory): void
  field(field: JiraFieldDef): void
  project(key: string, name: string, options?: { readers?: JiraPerson[] | null; types?: string[] }): JiraProject
  /** Who may see the project; null: everyone with an account. */
  projectReaders(key: string, readers: JiraPerson[] | null): void
  change(key: string, change: ChangeTicket): void
  link(from: string, type: string, to: string): void
  /** To another project, where it gets a new key; its id stays. */
  move(key: string, project: string): string
  remove(key: string): void
  /** The tokens for the next page that were given so far are no longer good. */
  expirePages(): void
  keys(project: string): string[]
  /** Makes a webhook, as an administrator does by hand. */
  webhook(of: { url: string; secret?: string; project?: string }): JiraWebhook
  readonly webhooks: JiraWebhook[]
  /** The messages that wait to be sent, which are then gone. */
  messages(): JiraMessage[]
}

const LINK_TYPES = [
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
export const SPRINT = 'customfield_10020'
const system = (id: string, name: string, type: string, items?: string) => ({ id, name, type, ...(items ? { items } : {}) })
const SYSTEM_FIELDS = [
  system('summary', 'Summary', 'string'), system('description', 'Description', 'string'), system('issuetype', 'Issue Type', 'issuetype'), system('status', 'Status', 'status'), system('resolution', 'Resolution', 'resolution'),
  system('priority', 'Priority', 'priority'), system('labels', 'Labels', 'array', 'string'), system('components', 'Components', 'array', 'component'), system('fixVersions', 'Fix versions', 'array', 'version'), system('versions', 'Affects versions', 'array', 'version'),
  system('issuelinks', 'Linked Issues', 'array', 'issuelinks'), system('reporter', 'Reporter', 'user'), system('assignee', 'Assignee', 'user'), system('created', 'Created', 'datetime'), system('updated', 'Updated', 'datetime'), system('resolutiondate', 'Resolved', 'datetime'), system('duedate', 'Due date', 'date'), system('project', 'Project', 'project'),
]

/** Jira's time: `2026-01-09T02:02:12.000+0000`. */
const stamp = (at: number) => new Date(at).toISOString().replace('Z', '+0000')
const b64 = (text: string) => Buffer.from(text).toString('base64url')
const wordsOf = (adf: unknown): string => {
  const node = adf as { text?: string; content?: unknown[] }
  return (node.text ?? '') + (node.content ?? []).map(wordsOf).join('')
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

export function createFakeJira(options: { product?: 'cloud' | 'datacenter'; address?: string; now?: () => number } = {}): FakeJira {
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
  const tickets = new Map<number, Ticket>()
  const byKey = new Map<string, Ticket>()
  const types = new Map<string, { id: string; name: string; level: -1 | 0 | 1 }>()
  const statuses = new Map<string, { id: string; name: string; category: JiraCategory }>()
  const fields = new Map<string, JiraFieldDef>()
  const webhooks: JiraWebhook[] = []
  let waiting: JiraMessage[] = []

  const person: FakeJira['person'] = (name, email, o = {}) => ({
    accountId: `712020:${guidOf(`account:${email.toLowerCase()}`)}`, key: `JIRAUSER${10_000 + [...email].reduce((n, c) => n + c.charCodeAt(0), 0)}`, username: o.username ?? email.split('@')[0]!.toLowerCase(),
    name, email, timeZone: o.timeZone ?? 'Etc/UTC', editor: o.editor ?? false, admin: o.admin ?? false,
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
      ? { self: self(`/user?accountId=${p.accountId}`), accountId: p.accountId, accountType: 'atlassian', active: true, avatarUrls: avatars, displayName: p.name, emailAddress: p.email, timeZone: p.timeZone }
      : { self: self(`/user?username=${p.username}`), name: p.username, key: p.key, emailAddress: p.email, avatarUrls: avatars, displayName: p.name, active: true, timeZone: p.timeZone }
  const projectOf = (p: ProjectState) => ({ self: self(`/project/${p.id}`), id: p.id, key: p.key, name: p.name, avatarUrls: avatars, ...(cloud ? { projectTypeKey: 'software', simplified: false, style: 'classic', isPrivate: false } : { archived: false }) })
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
  const wiki = (text: JiraText | null) => (text ? wordsOf(text.adf) : null)
  function fieldValue(t: Ticket, id: string): unknown {
    switch (id) {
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
      case 'reporter': return userOf(t.by)
      case 'assignee': return t.assignee ? userOf(t.assignee) : null
      case 'created': return stamp(t.createdAt)
      case 'updated': return stamp(t.changedAt)
      case 'resolutiondate': return t.resolvedAt ? stamp(t.resolvedAt) : null
      case 'duedate': return t.due
      case EPIC_LINK: return cloud ? undefined : t.parent && types.get(t.parent.type)!.level === 1 ? t.parent.key : null
      case SPRINT: {
        if (t.sprints.length === 0) return null
        const sprintId = (s: JiraSprint) => Number.parseInt(guidOf(`sprint:${s.name}`).slice(0, 4), 16)
        return t.sprints.map((s) =>
          cloud
            ? { id: sprintId(s), name: s.name, state: s.state ?? 'active', boardId: 1, goal: '' }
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

  function issueOf(t: Ticket, wanted: readonly string[], expand: ReadonlySet<string>): Record<string, unknown> {
    const ids = wanted.includes('*all') || wanted.includes('*navigable') ? [...SYSTEM_FIELDS.map((f) => f.id), 'parent', ...fields.keys()] : wanted.filter(known)
    const shown = Object.fromEntries(ids.flatMap((id) => {
      const value = fieldValue(t, id)
      return value === undefined ? [] : [[id, value]]
    }))
    const html = (id: string): string | null => (id === 'description' ? (textOf(t)?.html ?? null) : isText(t.fields[id]) ? (t.fields[id] as JiraText).html : null)
    const histories = t.history.toReversed()
    return {
      expand: 'renderedFields,names,schema,operations,editmeta,changelog',
      id: String(t.id),
      self: self(`/issue/${t.id}`),
      key: t.key,
      ...(expand.has('changelog') ? { changelog: { startAt: 0, maxResults: cloud ? HISTORIES_SHOWN : histories.length, total: histories.length, histories: (cloud ? histories.slice(0, HISTORIES_SHOWN) : t.history).map((h) => ({ id: h.id, author: userOf(h.by), created: stamp(h.at), items: h.items.map(({ fieldId, ...i }) => ({ fieldtype: 'jira', ...i, ...(cloud && fieldId ? { fieldId } : {}) })) })) } } : {}),
      ...(expand.has('renderedFields') ? { renderedFields: Object.fromEntries(ids.map((id) => [id, html(id)])) } : {}),
      fields: shown,
    }
  }

  // ── search ───────────────────────────────────────────────────────────────

  /** The tickets a JQL query finds, or what is wrong with it. */
  function search(jql: string, who: JiraPerson): Ticket[] | string {
    const [where, order] = jql.split(/\border\s+by\b/i) as [string, string | undefined]
    const tests: Array<(t: Ticket) => boolean> = []
    let among: Iterable<Ticket> | null = null
    for (const part of where.split(/\s+and\s+/i).map((s) => s.trim()).filter(Boolean)) {
      const m = /^(\w+)\s*(!=|>=|<=|=|>|<|\s+not\s+in\s+|\s+in\s+)\s*(.+)$/i.exec(part)
      if (!m) return `Error in the JQL Query: Expecting operator but got '${part}'.`
      const field = m[1]!.toLowerCase()
      const op = m[2]!.trim().toLowerCase()
      const plain = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2')
      const values = op.endsWith('in') ? m[3]!.replace(/^\(|\)$/g, '').split(',').map(plain) : [plain(m[3]!)]
      const compared = (a: number, b: number) => (op === '=' ? a === b : op === '!=' ? a !== b : op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : a <= b)
      if (field === 'project') {
        const found = values.map((v) => [...projects.values()].find((p) => (p.key === v.toUpperCase() || p.id === v || p.name === v) && sees(p, who)))
        const gone = found.indexOf(undefined)
        if (gone >= 0) return `The value '${values[gone]}' does not exist for the field 'project'.`
        if (op === '=' && !among) among = found[0]!.tickets.values()
        tests.push((t) => found.includes(t.project) === (op === '=' || op === 'in'))
      } else if (field === 'id' || field === 'key' || field === 'issuekey') {
        const ids = values.map((v) => (/^\d+$/.test(v) ? Number(v) : byKey.get(v)?.id))
        const gone = ids.findIndex((id) => id === undefined || (op.endsWith('in') && !(tickets.has(id) && sees(tickets.get(id)!.project, who))))
        // `in` with a ticket that is not there is an error, as Jira says it
        if (gone >= 0) return `Issue does not exist or you do not have permission to see it: ${values[gone]}`
        if (op === 'in' && !among) among = ids.map((id) => tickets.get(id!)!)
        tests.push(op === 'in' ? (t) => ids.includes(t.id) : op === 'not in' ? (t) => !ids.includes(t.id) : (t) => compared(t.id, ids[0]!))
      } else if (field === 'updated') {
        const at = momentIn(who.timeZone, values[0]!)
        if (!Number.isFinite(at)) return `Date value '${values[0]}' for field 'updated' is invalid. Valid formats include: 'yyyy/MM/dd HH:mm', 'yyyy-MM-dd HH:mm', 'yyyy/MM/dd', 'yyyy-MM-dd'`
        tests.push((t) => compared(t.changedAt, at))
      } else if (field === 'issuetype') tests.push((t) => values.includes(t.type) === (op === '=' || op === 'in'))
      else return `Field '${m[1]}' does not exist or you do not have permission to view it.`
    }
    const found = [...(among ?? tickets.values())].filter((t) => sees(t.project, who) && tests.every((test) => test(t)))
    const by = order?.trim() ?? 'created desc'
    const value = /^updated/i.test(by) ? (t: Ticket) => t.changedAt : (t: Ticket) => t.id
    return found.sort((a, b) => (value(a) - value(b) || a.id - b.id) * (/desc/i.test(by) ? -1 : 1))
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
    if (!jql.replace(/\border\s+by\b.*$/i, '').trim()) return errors(400, 'Unbounded JQL queries are not allowed here. Please add a search restriction to your query.')
    const found = search(jql, who)
    if (typeof found === 'string') return errors(400, found)
    const wanted = listOf(body.fields)
    // only ids come 5,000 at a time; a page with fields is smaller than it was asked for when the server says so
    const size = countOf(body.maxResults === undefined ? null : String(body.maxResults), 50, wanted.every((f) => f === 'id' || f === 'key') ? 5_000 : 100)
    let start = 0
    if (typeof body.nextPageToken === 'string') {
      const [from, after, query] = Buffer.from(body.nextPageToken, 'base64url').toString().split('|')
      if (Number(from) !== pagesFrom || query !== guidOf(jql)) return errors(400, 'The provided nextPageToken is invalid or has expired.')
      start = found.findIndex((t) => t.id > Number(after))
      if (start < 0) start = found.length
    }
    const { page, next } = pageOf(found, start, size)
    const expand = new Set(listOf(body.expand))
    const issues = wanted.length === 0 || (wanted.length === 1 && wanted[0] === 'id') ? page.map((t) => ({ id: String(t.id) })) : page.map((t) => issueOf(t, wanted, expand))
    return { status: 200, body: { issues, isLast: next === null, ...(next === null ? {} : { nextPageToken: b64(`${pagesFrom}|${page.at(-1)!.id}|${guidOf(jql)}`) }) } }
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
    return { status: 200, body: { expand: 'schema,names', startAt, maxResults, total: found.length, maxResultWindow: WINDOW, warningMessages: [], issues: found.slice(startAt, startAt + maxResults).map((t) => issueOf(t, wanted, expand)) } }
  }

  // ── routes ───────────────────────────────────────────────────────────────

  const PERMISSIONS: Record<string, { id: string; name: string; writes: boolean }> = {
    BROWSE_PROJECTS: { id: '10', name: 'Browse Projects', writes: false }, CREATE_ISSUES: { id: '11', name: 'Create Issues', writes: true }, EDIT_ISSUES: { id: '12', name: 'Edit Issues', writes: true },
    TRANSITION_ISSUES: { id: '46', name: 'Transition Issues', writes: true }, DELETE_ISSUES: { id: '16', name: 'Delete Issues', writes: true }, ADD_COMMENTS: { id: '15', name: 'Add Comments', writes: true }, ADMINISTER_PROJECTS: { id: '23', name: 'Administer Projects', writes: true },
  }
  function permissionsFor(request: SourceRequest, who: JiraPerson): SourceAnswer {
    const q = request.url.searchParams
    const names = q.get('permissions')?.split(',') ?? (cloud ? [] : Object.keys(PERMISSIONS))
    const unknown = names.find((n) => !PERMISSIONS[n])
    if (names.length === 0 || unknown) return errors(400, names.length === 0 ? "The 'permissions' query parameter is required." : `Unrecognized permission: ${unknown}`)
    const project = q.get('projectKey') ? projects.get(q.get('projectKey')!) : undefined
    if (q.get('projectKey') && !(project && sees(project, who))) return errors(404, `No project could be found with key '${q.get('projectKey')}'.`)
    return { status: 200, body: { permissions: Object.fromEntries(names.map((n) => [n, { id: PERMISSIONS[n]!.id, key: n, name: PERMISSIONS[n]!.name, type: 'PROJECT', description: '', havePermission: PERMISSIONS[n]!.writes ? who.editor : true }])) } }
  }

  function answer(request: SourceRequest, path: string, who: JiraPerson, may: (scope: string) => boolean): SourceAnswer {
    const q = request.url.searchParams
    if (path === '/serverInfo') return { status: 200, body: { baseUrl: address, version: cloud ? '1001.0.0-SNAPSHOT' : '11.3.2', versionNumbers: cloud ? [1001, 0, 0] : [11, 3, 2], deploymentType: cloud ? 'Cloud' : 'Data Center', buildNumber: cloud ? 100_284 : 1_103_002, buildDate: stamp(now() - 86_400_000), serverTime: stamp(now()), scmInfo: guidOf('scm').replaceAll('-', ''), serverTitle: 'Fabrikam Jira', ...(cloud ? { defaultLocale: { locale: 'en_US' }, serverTimeZone: 'Etc/UTC' } : {}) } }
    if (path === '/myself') return may('read:jira-user') ? { status: 200, body: { ...userOf(who), locale: 'en_US', groups: { size: 1, items: [] }, applicationRoles: { size: 1, items: [] } } } : outOfScope()
    const write = /^\/issue(?:\/([^/]+))?$/.exec(path)
    if (write && request.method !== 'GET') {
      if (!may('write:jira-work')) return outOfScope()
      const input = JSON.parse(Buffer.from(request.body).toString() || '{}') as { fields?: { project?: { key?: string }; summary?: string } }
      const project = projects.get(input.fields?.project?.key ?? '')
      if (!project || !sees(project, who)) return { status: 400, body: { errorMessages: [], errors: { project: 'Specify a valid project ID or key' } } }
      return who.editor && input.fields?.summary ? { status: 201, body: linkedShort(project.addTicket({ title: input.fields.summary, by: who })) } : { status: 400, body: { errorMessages: [], errors: { summary: 'You must specify a summary of the issue.' } } }
    }
    if (!may('read:jira-work')) return outOfScope()
    const seen = () => [...projects.values()].filter((p) => sees(p, who)).sort((a, b) => (a.key < b.key ? -1 : 1))
    if (path === '/project/search' && cloud) {
      const text = q.get('query')?.toLowerCase()
      const keys = q.getAll('keys')
      const found = seen().filter((p) => (!text || p.key.toLowerCase().includes(text) || p.name.toLowerCase().includes(text)) && (keys.length === 0 || keys.includes(p.key)))
      const startAt = countOf(q.get('startAt'), 0, Number.MAX_SAFE_INTEGER, 0)
      const maxResults = countOf(q.get('maxResults'), 50, 100)
      const { page, next } = pageOf(found, startAt, maxResults)
      const at = (start: number) => self(`/project/search?maxResults=${maxResults}&startAt=${start}`)
      return { status: 200, body: { self: at(startAt), ...(next === null ? {} : { nextPage: at(next) }), maxResults, startAt, total: found.length, isLast: next === null, values: page.map(projectOf) } }
    }
    if (path === '/project') return { status: 200, body: seen().map(projectOf) }
    const one = /^\/project\/([^/]+)(\/statuses)?$/.exec(path)
    if (one) {
      const id = decodeURIComponent(one[1]!)
      const project = projects.get(id) ?? [...projects.values()].find((p) => p.id === id)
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
  /** Not documented: whether a filter of a project finds a ticket that was moved out of it. Here it does not. */
  function tell(webhookEvent: string, t: Ticket, by: JiraPerson, items: Ticket['history'][number]['items'] = []): void {
    for (const h of webhooks) {
      if (!h.enabled || !h.events.includes(webhookEvent) || !(h.project === null || h.project === t.project.key || h.project === t.project.id)) continue
      const body = JSON.stringify({
        timestamp: now(), webhookEvent, issue_event_type_name: webhookEvent.replace('jira:', ''), user: userOf(by), issue: issueOf(t, ['*all'], new Set()),
        ...(items.length > 0 ? { changelog: { id: String(++lastSmallId), items } } : {}),
      })
      waiting.push({
        url: h.url, body,
        headers: { 'content-type': 'application/json; charset=utf-8', 'x-atlassian-webhook-identifier': guidOf(`message:${++lastSmallId}`), ...(h.secret === null ? {} : { 'x-hub-signature': `sha256=${createHmac('sha256', h.secret).update(body).digest('hex')}` }) },
      })
    }
  }

  const linkedShort = (key: string) => ({ id: String(ticketOf(key).id), key, self: self(`/issue/${ticketOf(key).id}`) })

  function note(t: Ticket, by: JiraPerson, items: Ticket['history'][number]['items']): void {
    if (items.length > 0) t.history.push({ id: String(++lastSmallId), at: now(), by, items })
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
      if (path === undefined) return errors(404, 'Not found')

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
      if (ofWebhooks) return !holder.scopes || holder.scopes.includes('manage:jira-configuration') ? answerWebhooks(request, path, holder.account) : outOfScope()
      return answer(request, path, holder.account, (scope) => !holder.scopes || holder.scopes.includes(scope))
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
        id: String(++lastSmallId), key, name, readers: o.readers ?? null, types: o.types ?? ['Epic', 'Story', 'Bug', 'Task', 'Sub-task'], tickets: new Map(), last: 0,
        addTicket(a) {
          const at = a.at ?? now()
          need(types.get(a.type ?? 'Story'), `type ${a.type}`)
          const done = need(statuses.get(a.status ?? 'To Do'), `status ${a.status}`).category === 'done'
          const t: Ticket = {
            id: ++lastId, key: `${key}-${++project.last}`, project, title: a.title, type: a.type ?? 'Story', status: a.status ?? 'To Do', text: a.text ?? null, parent: a.parent ? ticketOf(a.parent) : null, labels: a.labels ?? [], components: a.components ?? [], fixVersions: a.fixVersions ?? [], versions: a.versions ?? [],
            priority: a.priority ?? 'Medium', resolution: a.resolution ?? (done ? 'Done' : null), resolvedAt: done ? at : null, due: a.due ?? null, by: a.by ?? author, assignee: a.assignee ?? null, fields: a.fields ?? {}, sprints: a.sprints ?? [], links: [], createdAt: at, changedAt: at, history: [],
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
    projectReaders(key, readers) {
      need(projects.get(key), `project ${key}`).readers = readers
    },
    change(key, c) {
      const t = ticketOf(key)
      const by = c.by ?? author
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
      if (c.assignee !== undefined) said('assignee', t.assignee?.name ?? null, c.assignee?.name ?? null)
      if (c.priority !== undefined) said('priority', t.priority, c.priority)
      if (c.due !== undefined) said('duedate', t.due, c.due)
      if (c.labels !== undefined) said('labels', t.labels.join(' '), c.labels.join(' '))
      if (c.sprints !== undefined) said('Sprint', t.sprints.map((s) => s.name).join(', '), c.sprints.map((s) => s.name).join(', '))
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
    keys: (project) => [...need(projects.get(project), `project ${project}`).tickets.values()].map((t) => t.key),
    webhook: ({ url, secret = null, project = null }: { url: string; secret?: string | null; project?: string | null }) => addWebhook({ name: 'By hand', url, events: ['jira:issue_created', 'jira:issue_updated', 'jira:issue_deleted'], project, secret }),
    webhooks,
    messages() {
      const sent = waiting
      waiting = []
      return sent
    },
  }
  return fake
}
