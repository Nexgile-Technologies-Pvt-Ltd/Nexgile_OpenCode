/**
 * A made-up Linear (CNX-7, #2015): teams with their own states and labels, issues, comments, links, and the history of each issue.
 *
 * Everything goes through GraphQL, over a part of Linear's own schema (`linear.graphql`): a question that the real one would refuse is refused here,
 * with its words. An answer can be good and hold a refusal. The search is behind by a minute. Sources: `guide` at the end of this file.
 */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSchema, type DocumentNode, execute, type FieldNode, GraphQLError, isInterfaceType, isObjectType, type GraphQLObjectType, type GraphQLSchema, Kind, parse, type SelectionSetNode, validate } from 'graphql'
import { type Answer, type AppCall, appAddress, type AppService, type Around, BadCommand, bearerOf, idOf, type Input, isRecord, jsonOf, listIn, onlyFields, PEOPLE, type Person, personOf, textIn, uuidOf } from './core.ts'
import { deskToken, DeskSignIn, maybeText, pageOf, plainText } from './desk.ts'

const API = 'api.linear.app'
const SITE = 'linear.app'
const FILES = 'uploads.linear.app'
const WORKSPACE = 'acme'
/** The program of the company, as it stands on its page. */
export const DEV_LINEAR = { clientId: 'made-up-linear-app', clientSecret: 'made-up-linear-secret', workspace: WORKSPACE, program: 'acme-agents' } as const
const SCOPES = ['read', 'write', 'issues:create', 'comments:create', 'admin'] as const

/** "tokens are refilled with a constant rate": requests and points in an hour, with a personal key and with a program. */
const LIMITS = { key: { requests: 2_500, points: 3_000_000 }, program: { requests: 5_000, points: 2_000_000 } } as const
/** "a maximum complexity of a single query at any time to 10,000 points" */
const MOST_POINTS = 10_000
const MOST_ENTRIES = 250
const USUAL_ENTRIES = 50
/** "Changes made to an issue's properties in the first 3 minutes are considered part of the issue creation process, and won't be added to the activity log." */
const STILL_NEW_MS = 180_000
/** A new text is found by the search a little later. How long that takes, no page says. */
const INDEX_MS = 60_000
const DAY = 86_400_000

const PRIORITIES = ['No priority', 'Urgent', 'High', 'Medium', 'Low'] as const
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export const linearSignature = (secret: string, body: string): string => createHmac('sha256', secret).update(body).digest('hex')

let schema: GraphQLSchema | null = null
const linearSchema = () => (schema ??= buildSchema(readFileSync(join(import.meta.dir, 'linear.graphql'), 'utf8')))

// ── What stands in it ─────────────────────────────────────────────────────────

interface Member { id: string; key: string; name: string; displayName: string; email: string; app: boolean; active: boolean }
interface Team { id: string; key: string; name: string; description: string | null; isPrivate: boolean; members: Set<string>; triage: boolean; next: number }
type StateType = 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled' | 'duplicate'
interface State { id: string; name: string; type: StateType; position: number; team: string }
interface Label { id: string; name: string; isGroup: boolean; parent: string | null; team: string | null }
interface Project { id: string; name: string; slugId: string; teams: string[]; targetDate: string | null; lead: string | null; status: string }
interface Cycle { id: string; number: number; name: string | null; startsAt: number; endsAt: number; team: string }
interface Issue {
  id: string; team: string; number: number; former: string[]; title: string; description: string | null; state: string; assignee: string | null; creator: string
  priority: number; estimate: number | null; dueDate: string | null; labels: string[]; parent: string | null; project: string | null; cycle: string | null
  createdAt: number; updatedAt: number; completedAt: number | null; canceledAt: number | null; startedAt: number | null; archivedAt: number | null; trashed: boolean
}
interface Comment { id: string; issue: string; parent: string | null; body: string; by: string; createdAt: number; updatedAt: number; editedAt: number | null }
interface Link { id: string; issue: string; url: string; title: string; subtitle: string | null; by: string; createdAt: number }
interface Relation { id: string; type: string; issue: string; related: string; createdAt: number }
interface Change { id: string; issue: string; at: number; by: string; what: Record<string, unknown> }
interface Stored { path: string; name: string; type: string; bytes: Uint8Array }

/** The fields of an issue that a call or a person can change. */
interface NewValues {
  title?: string; description?: string | null; state?: string; assignee?: string | null; priority?: number; estimate?: number | null; dueDate?: string | null
  labels?: string[]; parent?: string | null; project?: string | null; cycle?: string | null; team?: string
}
interface Who { member: Member; scopes: readonly string[]; way: keyof typeof LIMITS }

/** The form in which Linear says no. */
class No extends GraphQLError {
  constructor(message: string, code: 'INPUT_ERROR' | 'INVALID_INPUT' | 'FORBIDDEN' | 'AUTHENTICATION_ERROR' | 'RATELIMITED' | 'INTERNAL_SERVER_ERROR' | 'USAGE_LIMIT_EXCEEDED', said: string, status = 400) {
    const type = { INPUT_ERROR: 'invalid input', INVALID_INPUT: 'invalid input', FORBIDDEN: 'forbidden', AUTHENTICATION_ERROR: 'authentication error', RATELIMITED: 'ratelimited', INTERNAL_SERVER_ERROR: 'internal error', USAGE_LIMIT_EXCEEDED: 'usage limit exceeded' }[code]
    super(message, { extensions: { type, code, statusCode: status, userError: status < 500, userPresentableMessage: said, meta: {} } })
  }
}
const notFound = (what: string) => new No(`Entity not found: ${what}`, 'INPUT_ERROR', `Could not find referenced ${what}.`)
const invalid = (said: string) => new No('Argument Validation Error', 'INVALID_INPUT', said)
const forbidden = (said: string) => new No('You are not authorized to perform this action', 'FORBIDDEN', said, 403)
const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString())
const slugOf = (title: string): string => plainText(title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)

/** What a company has at Linear. */
class Company {
  readonly members: Member[]
  readonly teams: Team[] = []
  readonly states: State[] = []
  readonly labels: Label[] = []
  readonly projects: Project[] = []
  readonly cycles: Cycle[] = []
  readonly issues: Issue[] = []
  readonly comments: Comment[] = []
  readonly links: Link[] = []
  readonly relations: Relation[] = []
  readonly changes: Change[] = []
  readonly files: Stored[] = []
  readonly calls: string[] = []
  readonly hooks: Array<{ url: string; secret: string; team: string | null }> = []
  constructor(readonly around: Around) {
    this.members = PEOPLE.filter(({ outside }) => !outside).map(({ key, name, email }) => ({ id: uuidOf(`linear/${key}`), key, name, displayName: key, email, app: false, active: true }))
    this.members.push({ id: uuidOf('linear/program'), key: DEV_LINEAR.program, name: 'Acme Agents', displayName: DEV_LINEAR.program, email: 'app-1@oauthapp.linear.app', app: true, active: true })
    const everybody = this.members.map(({ key }) => key)
    this.team('ENG', 'Engineering', everybody, [['Backlog', 'backlog'], ['Todo', 'unstarted'], ['In Progress', 'started'], ['In Review', 'started'], ['Done', 'completed'], ['Canceled', 'canceled'], ['Duplicate', 'duplicate']])
    this.team('OPS', 'Operations', everybody.filter((key) => key !== 'victor'), [['Triage', 'triage'], ['Backlog', 'backlog'], ['Todo', 'unstarted'], ['Waiting', 'started'], ['Done', 'completed'], ['Canceled', 'canceled']], { triage: true })
    // a team that only its members see
    this.team('PAY', 'Payroll', ['olivia', 'adam'], [['Todo', 'unstarted'], ['Done', 'completed']], { isPrivate: true })
    for (const [name, team, parent, isGroup] of [['Bug', null], ['Feature', null], ['Area', null, null, true], ['Checkout', null, 'Area'], ['Invoices', null, 'Area'], ['Customer: Kunde GmbH', 'ENG'], ['On call', 'OPS']] as Array<[string, string | null, (string | null)?, boolean?]>) {
      this.labels.push({ id: uuidOf(`linear/label/${team}/${name}`), name, isGroup: isGroup === true, parent: parent ? this.labels.find((one) => one.name === parent)!.id : null, team })
    }
    this.projects.push({ id: uuidOf('linear/project/invoices'), name: 'Pay with an invoice', slugId: 'a1b2c3d4e5f6', teams: ['ENG', 'OPS'], targetDate: '2027-06-30', lead: 'olivia', status: 'In Progress' }, { id: uuidOf('linear/project/payroll'), name: 'New salaries', slugId: 'b2c3d4e5f6a1', teams: ['PAY'], targetDate: null, lead: 'olivia', status: 'Planned' })
    const at = (days: number) => this.now() - days * DAY
    this.cycles.push({ id: uuidOf('linear/cycle/12'), number: 12, name: null, startsAt: at(7), endsAt: at(-7), team: 'ENG' }, { id: uuidOf('linear/cycle/13'), number: 13, name: 'Spring', startsAt: at(-7), endsAt: at(-21), team: 'ENG' })
    this.files.push({ path: `/${uuidOf('linear/workspace')}/${uuidOf('linear/file/1')}/${uuidOf('linear/file/2')}`, name: 'error.png', type: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') })

    this.add('ENG', { title: 'Payments for shops', state: this.stateOf('ENG', 'In Progress').id, project: this.projects[0]!.id, labels: [this.labelOf('Feature').id] }, 'olivia', at(90))
    this.add('ENG', {
      title: 'A payment over 1,000 € fails', state: this.stateOf('ENG', 'Todo').id, assignee: 'mia', priority: 1, estimate: 3, dueDate: '2027-04-15', labels: [this.labelOf('Bug').id, this.labelOf('Checkout').id], parent: this.issues[0]!.id, cycle: this.cycles[0]!.id,
      description: `The customer sees \`Error 500\` and tries again.\n\n![The page](https://${FILES}${this.files[0]!.path})\n\n* It began on **Monday**.\n* See https://linear.app/acme/profiles/adam\n`,
    }, 'eddie', at(20))
    this.add('ENG', { title: 'Clean up the old checkout', state: this.stateOf('ENG', 'Done').id, assignee: 'mia' }, 'mia', at(60))
    this.add('OPS', { title: 'The certificate ends in May', state: this.stateOf('OPS', 'Triage').id, labels: [this.labelOf('On call').id] }, 'gus', at(3))
    this.add('PAY', { title: 'Salaries of January', state: this.stateOf('PAY', 'Todo').id }, 'olivia', at(30))
    const [, second, third, fourth] = this.issues as [Issue, Issue, Issue, Issue]
    const first = this.say(second, 'I can see it too.', 'mia', { at: at(19), id: uuidOf('linear/comment/1') })
    this.say(second, 'Only with a card, https://linear.app/acme/profiles/eddie?', 'adam', { at: at(18), parent: first.id, id: uuidOf('linear/comment/2') })
    this.links.push({ id: uuidOf('linear/link/1'), issue: second.id, url: 'https://status.acme.test/incidents/7', title: 'Incident 7', subtitle: 'Card payments', by: 'eddie', createdAt: at(19) })
    this.relations.push({ id: uuidOf('linear/relation/1'), type: 'blocks', issue: fourth.id, related: second.id, createdAt: at(2) }, { id: uuidOf('linear/relation/2'), type: 'related', issue: second.id, related: third.id, createdAt: at(2) })
  }

  now(): number {
    return this.around.now().getTime()
  }
  member(key: string): Member {
    return this.members.find((one) => one.key === key)!
  }
  private team(key: string, name: string, members: readonly string[], states: ReadonlyArray<readonly [string, StateType]>, { triage = false, isPrivate = false } = {}): void {
    this.teams.push({ id: uuidOf(`linear/team/${key}`), key, name, description: isPrivate ? null : `The work of ${name}`, isPrivate, members: new Set(members), triage, next: 1 })
    this.states.push(...states.map(([state, type], position) => ({ id: uuidOf(`linear/state/${key}/${state}`), name: state, type, position, team: key })))
  }
  teamOf(key: string): Team {
    return this.teams.find((one) => one.key === key)!
  }
  stateOf(team: string, name: string): State {
    return this.states.find((one) => one.team === team && one.name.toLowerCase() === name.toLowerCase())!
  }
  labelOf(name: string): Label {
    return this.labels.find((one) => one.name.toLowerCase() === name.toLowerCase())!
  }
  /** "Linear uses the team's first state": of the triage where there is one, else of the backlog. */
  firstState(team: string): State {
    const all = this.states.filter((one) => one.team === team)
    return all.find((one) => one.type === 'triage') ?? all.find((one) => one.type === 'backlog') ?? all[0]!
  }
  /** The first one that has not begun. */
  nextCycle(team: string): string | undefined {
    return this.cycles.filter((one) => one.team === team && one.startsAt > this.now()).sort((a, b) => a.startsAt - b.startsAt)[0]?.id
  }
  sees(team: string, { key }: Pick<Member, 'key'>): boolean {
    const found = this.teamOf(team)
    return !found.isPrivate || found.members.has(key)
  }

  identifier({ team, number }: Pick<Issue, 'team' | 'number'>): string {
    return `${team}-${number}`
  }
  urlOf(issue: Issue): string {
    return `https://${SITE}/${WORKSPACE}/issue/${this.identifier(issue)}/${slugOf(issue.title)}`
  }
  /** By its number or by its key, also by a key that it had before. */
  issue(ref: string): Issue | undefined {
    const key = ref.toUpperCase()
    return this.issues.find((one) => one.id === ref.toLowerCase() || this.identifier(one) === key) ?? this.issues.find((one) => one.former.includes(key))
  }

  add(team: string, values: NewValues & { title: string }, by: string, at = this.now(), id = uuidOf(`linear/issue/${team}-${this.teamOf(team).next}`)): Issue {
    const state = values.state ?? this.firstState(team).id
    const issue: Issue = {
      id, team, number: this.teamOf(team).next++, former: [], title: values.title, description: values.description ?? null, state, assignee: values.assignee ?? null, creator: by, priority: values.priority ?? 0, estimate: values.estimate ?? null,
      dueDate: values.dueDate ?? null, labels: values.labels ?? [], parent: values.parent ?? null, project: values.project ?? null, cycle: values.cycle ?? null,
      createdAt: at, updatedAt: at, startedAt: null, completedAt: null, canceledAt: null, archivedAt: null, trashed: false,
    }
    this.stamp(issue, at)
    this.issues.push(issue)
    if (at === this.now()) this.tell('create', 'Issue', issue.team, this.issueSent(issue), this.urlOf(issue), by)
    return issue
  }
  private stamp(issue: Issue, at: number): void {
    const { type } = this.states.find(({ id }) => id === issue.state)!
    issue.startedAt = type === 'started' ? (issue.startedAt ?? at) : type === 'completed' ? issue.startedAt : null
    issue.completedAt = type === 'completed' ? (issue.completedAt ?? at) : null
    issue.canceledAt = type === 'canceled' || type === 'duplicate' ? (issue.canceledAt ?? at) : null
  }

  change(issue: Issue, values: NewValues, by: string): void {
    const at = this.now()
    const what: Record<string, unknown> = {}
    const from: Record<string, unknown> = {}
    const { team } = values
    if (team !== undefined && team !== issue.team) {
      // the issue gets a new key, and keeps the state and the labels that are called the same there
      what.fromTeam = issue.team
      what.toTeam = team
      from.teamId = this.teamOf(issue.team).id
      const state = this.states.find(({ id }) => id === issue.state)!
      issue.former.push(this.identifier(issue))
      issue.team = team
      issue.number = this.teamOf(team).next++
      issue.state = (this.states.find((one) => one.team === team && one.name === state.name) ?? this.states.find((one) => one.team === team && one.type === state.type) ?? this.firstState(team)).id
      issue.labels = issue.labels.filter((id) => [null, team].includes(this.labels.find((one) => one.id === id)!.team))
      issue.cycle = null
    }
    for (const field of ['title', 'state', 'assignee', 'priority', 'estimate', 'dueDate', 'parent', 'project', 'cycle'] as const) {
      const value = values[field]
      if (value === undefined || value === issue[field]) continue
      const name = field[0]!.toUpperCase() + field.slice(1)
      what[`from${name}`] = issue[field]
      what[`to${name}`] = value
      from[['state', 'assignee', 'parent', 'project', 'cycle'].includes(field) ? `${field}Id` : field] = field === 'assignee' && issue.assignee !== null ? this.member(issue.assignee).id : issue[field]
      Object.assign(issue, { [field]: value })
    }
    if (values.labels !== undefined) {
      const [added, removed] = [values.labels.filter((id) => !issue.labels.includes(id)), issue.labels.filter((id) => !values.labels!.includes(id))]
      if (added.length > 0) what.added = added
      if (removed.length > 0) what.removed = removed
      if (added.length + removed.length > 0) from.labelIds = [...issue.labels]
      issue.labels = [...values.labels]
    }
    if (values.description !== undefined && (values.description ?? '') !== (issue.description ?? '')) {
      what.description = true
      from.description = issue.description
      issue.description = values.description === '' ? null : values.description
    }
    if (Object.keys(what).length === 0) return
    this.stamp(issue, at)
    issue.updatedAt = Math.max(at, issue.updatedAt + 1)
    if (at - issue.createdAt >= STILL_NEW_MS) this.changes.push({ id: uuidOf(`linear/change/${this.around.next()}`), issue: issue.id, at, by, what })
    this.tell('update', 'Issue', issue.team, this.issueSent(issue), this.urlOf(issue), by, { ...from, updatedAt: iso(at) })
  }
  bin(issue: Issue, isIn: boolean, by: string): void {
    issue.archivedAt = isIn ? this.now() : null
    issue.trashed = isIn
    issue.updatedAt = Math.max(this.now(), issue.updatedAt + 1)
    this.changes.push({ id: uuidOf(`linear/change/${this.around.next()}`), issue: issue.id, at: this.now(), by, what: { trashed: isIn } })
    this.tell(isIn ? 'remove' : 'restore', 'Issue', issue.team, this.issueSent(issue), this.urlOf(issue), by)
  }

  say(issue: Issue, body: string, by: string, { at = this.now(), parent = null, id = uuidOf(`linear/comment/${this.around.next()}`) }: { at?: number; parent?: string | null; id?: string } = {}): Comment {
    const comment: Comment = { id, issue: issue.id, parent, body, by, createdAt: at, updatedAt: at, editedAt: null }
    this.comments.push(comment)
    if (at === this.now()) this.tell('create', 'Comment', issue.team, this.commentSent(comment), this.commentUrl(comment), by)
    return comment
  }
  edit(comment: Comment, body: string, by: string): void {
    const before = comment.body
    comment.body = body
    comment.updatedAt = comment.editedAt = Math.max(this.now(), comment.updatedAt + 1)
    this.tell('update', 'Comment', this.issue(comment.issue)!.team, this.commentSent(comment), this.commentUrl(comment), by, { body: before })
  }
  unsay(comment: Comment, by: string): void {
    this.comments.splice(0, this.comments.length, ...this.comments.filter((one) => one !== comment && one.parent !== comment.id))
    this.tell('remove', 'Comment', this.issue(comment.issue)!.team, this.commentSent(comment), this.commentUrl(comment), by)
  }
  commentUrl(comment: Comment): string {
    return `${this.urlOf(this.issue(comment.issue)!)}#comment-${comment.id.slice(0, 8)}`
  }

  // ── Events ────────────────────────────────────────────────────────────────

  private issueSent(issue: Issue): Record<string, unknown> {
    const state = this.states.find(({ id }) => id === issue.state)!
    const { id, key, name } = this.teamOf(issue.team)
    return {
      id: issue.id, createdAt: iso(issue.createdAt), updatedAt: iso(issue.updatedAt), number: issue.number, title: issue.title, description: issue.description, priority: issue.priority, estimate: issue.estimate, dueDate: issue.dueDate, identifier: this.identifier(issue),
      teamId: id, team: { id, key, name }, stateId: state.id, state: { id: state.id, name: state.name, type: state.type }, labelIds: issue.labels, creatorId: this.member(issue.creator).id, ...(issue.assignee !== null && { assigneeId: this.member(issue.assignee).id }), url: this.urlOf(issue),
    }
  }
  private commentSent(comment: Comment): Record<string, unknown> {
    const issue = this.issue(comment.issue)!
    return { id: comment.id, createdAt: iso(comment.createdAt), updatedAt: iso(comment.updatedAt), body: comment.body, issueId: comment.issue, userId: this.member(comment.by).id, ...(comment.parent !== null && { parentId: comment.parent }), issue: { id: issue.id, title: issue.title } }
  }
  /** "Linear-Signature": over the bytes of the body, in which the time stands. */
  private tell(action: string, type: 'Issue' | 'Comment', team: string, data: Record<string, unknown>, url: string, by: string, updatedFrom?: Record<string, unknown>): void {
    const { id, name, email, app, displayName } = this.member(by)
    for (const hook of this.hooks) {
      // without a team it is for all public ones
      if (hook.team === null ? this.teamOf(team).isPrivate : hook.team !== team) continue
      const make = (at: number) => JSON.stringify({
        action, actor: { id, type: app ? 'oauthClient' : 'user', name, ...(!app && { email, url: `https://${SITE}/${WORKSPACE}/profiles/${displayName}` }) }, createdAt: iso(this.now()), data, ...(updatedFrom && { updatedFrom }), url, type, organizationId: uuidOf('linear/workspace'), webhookTimestamp: at, webhookId: uuidOf(`linear/hook/${hook.url}`),
      })
      const now = this.now()
      const body = make(now)
      void this.around.send({
        service: 'linear', kind: `event/${type}/${action}`, url: hook.url, body, timeoutMs: 5_000, again: [60_000, 3_600_000, 21_600_000],
        headers: (signed) => ({ 'content-type': 'application/json; charset=utf-8', 'user-agent': 'Linear-Webhook', 'linear-delivery': uuidOf(`linear/delivery/${this.around.next()}`), 'linear-event': type, 'linear-timestamp': String(now), 'linear-signature': linearSignature(signed === 'wrong' ? 'another secret' : hook.secret, body) }),
      }).catch(() => {})
    }
  }

  state(): Record<string, unknown> {
    const labelNames = (ids: readonly string[]) => ids.map((id) => this.labels.find((one) => one.id === id)!.name)
    return {
      issues: this.issues.map((one) => ({
        issue: this.identifier(one), id: one.id, title: one.title, text: one.description, state: this.states.find(({ id }) => id === one.state)!.name, assignee: one.assignee, by: one.creator, priority: one.priority, estimate: one.estimate, due: one.dueDate, labels: labelNames(one.labels),
        parent: one.parent === null ? null : this.identifier(this.issue(one.parent)!), project: this.projects.find(({ id }) => id === one.project)?.name ?? null, cycle: this.cycles.find(({ id }) => id === one.cycle)?.number ?? null, in_trash: one.trashed,
        comments: this.comments.filter(({ issue }) => issue === one.id).map(({ id, body, by, parent }) => ({ id, body, by, parent })), links: this.links.filter(({ issue }) => issue === one.id).map(({ id, url, title }) => ({ id, url, title })),
        relations: this.relations.filter(({ issue }) => issue === one.id).map(({ id, type, related }) => ({ id, type, issue: this.identifier(this.issue(related)!) })),
      })),
      changes: [...this.calls],
      webhooks: this.hooks.map(({ url, team }) => ({ url, team })),
    }
  }
}

// ── Questions and changes ─────────────────────────────────────────────────────

/** Linear keeps a text in a form of its own and writes it as Markdown again, so it comes back with other signs. */
const asKept = (text: string): string => text.replace(/\r\n/g, '\n').replace(/^(\s*)[-+] (?=\S)/gm, '$1* ').replace(/[ \t]+$/gm, '').trim()

const isDate = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)
type Facts = { [name: string]: unknown }

/** Whether a value fits what a filter says of it. */
function isLike(value: unknown, said: Facts): boolean {
  const text = typeof value === 'string' ? value : null
  const order = (other: unknown): number => {
    if (typeof value === 'number') return value - Number(other)
    const at = Date.parse(String(other))
    if (Number.isNaN(at)) throw invalid(`"${String(other).slice(0, 40)}" is no date.`)
    return Date.parse(text!) - at
  }
  const checks: Record<string, (other: never) => boolean> = {
    eq: (other) => (value !== null && /^\d{4}-\d\d-\d\dT/.test(text ?? '') ? order(other) === 0 : value === other), neq: (other) => value !== other, in: (other: unknown[]) => other.includes(value), nin: (other: unknown[]) => !other.includes(value),
    lt: (other) => value !== null && order(other) < 0, lte: (other) => value !== null && order(other) <= 0, gt: (other) => value !== null && order(other) > 0, gte: (other) => value !== null && order(other) >= 0,
    null: (other) => (value === null) === other,
    eqIgnoreCase: (other: string) => text?.toLowerCase() === other.toLowerCase(), neqIgnoreCase: (other: string) => text?.toLowerCase() !== other.toLowerCase(),
    startsWith: (other: string) => text?.startsWith(other) === true, startsWithIgnoreCase: (other: string) => text?.toLowerCase().startsWith(other.toLowerCase()) === true, notStartsWith: (other: string) => !text?.startsWith(other),
    endsWith: (other: string) => text?.endsWith(other) === true, notEndsWith: (other: string) => !text?.endsWith(other),
    contains: (other: string) => text?.includes(other) === true, notContains: (other: string) => !text?.includes(other),
    containsIgnoreCase: (other: string) => text?.toLowerCase().includes(other.toLowerCase()) === true, notContainsIgnoreCase: (other: string) => !text?.toLowerCase().includes(other.toLowerCase()), containsIgnoreCaseAndAccent: (other: string) => text !== null && plainText(text).includes(plainText(other)),
  }
  return Object.entries(said).every(([name, other]) => {
    const check = checks[name]
    if (!check) throw new Error(`The made-up Linear does not play the comparator "${name}".`)
    return check(other as never)
  })
}
const isAt = (facts: unknown): facts is Facts => typeof facts === 'object' && facts !== null && !Array.isArray(facts)
function fits(facts: Facts | null, filter: Facts): boolean {
  return Object.entries(filter).every(([name, said]) => {
    if (name === 'null') return (facts === null) === said
    if (name === 'and') return (said as Facts[]).every((one) => fits(facts, one))
    if (name === 'or') return (said as Facts[]).some((one) => fits(facts, one))
    if (facts === null) return false
    const value = facts[name]
    if (value === undefined) throw new Error(`The made-up Linear does not play the filter "${name}".`)
    if (Array.isArray(value)) {
      const { some, every, null: isNone, and, or, ...rest } = said as Facts
      const all = value as Facts[]
      return (isNone === undefined || (all.length === 0) === isNone) && (some === undefined || all.some((one) => fits(one, some as Facts))) && (every === undefined || all.every((one) => fits(one, every as Facts))) &&
        (Object.keys(rest).length === 0 || all.some((one) => fits(one, rest))) && (and === undefined || (and as Facts[]).every((one) => fits(facts, { [name]: one }))) && (or === undefined || (or as Facts[]).some((one) => fits(facts, { [name]: one })))
    }
    return isAt(value) || (value === null && /assignee|project|cycle|parent/.test(name)) ? fits(value as Facts | null, said as Facts) : isLike(value, said as Facts)
  })
}

/** "Each property is 0.1 point, each object is 1 point and any connection multiplies its children's points" by the size of its page. */
function pointsOf(document: DocumentNode, variables: Record<string, unknown>): number {
  const parts = new Map(document.definitions.flatMap((one) => (one.kind === Kind.FRAGMENT_DEFINITION ? [[one.name.value, one] as const] : [])))
  const typeOf = (name: string) => linearSchema().getType(name) as GraphQLObjectType
  const inside = (set: SelectionSetNode | undefined, type: GraphQLObjectType): number => (set?.selections ?? []).reduce((sum, one) => {
    if (one.kind === Kind.INLINE_FRAGMENT) return sum + inside(one.selectionSet, one.typeCondition ? typeOf(one.typeCondition.name.value) : type)
    if (one.kind === Kind.FRAGMENT_SPREAD) return sum + inside(parts.get(one.name.value)!.selectionSet, type)
    return sum + ofField(one, type)
  }, 0)
  const ofField = (field: FieldNode, type: GraphQLObjectType): number => {
    if (field.name.value.startsWith('__')) return 0
    const found = typeOf(String(type.getFields()[field.name.value]!.type).replace(/[[\]!]/g, ''))
    if (!isObjectType(found) && !isInterfaceType(found)) return 0.1
    if (!/(Connection|SearchPayload)$/.test(found.name)) return 1 + inside(field.selectionSet, found)
    const size = field.arguments?.find((one) => one.name.value === 'first')?.value
    const first = size?.kind === Kind.INT ? Number(size.value) : size?.kind === Kind.VARIABLE ? Number(variables[size.name.value] ?? USUAL_ENTRIES) : USUAL_ENTRIES
    return first * inside(field.selectionSet, found)
  }
  return Math.ceil(document.definitions.reduce((sum, one) => (one.kind === Kind.OPERATION_DEFINITION ? sum + inside(one.selectionSet, typeOf(one.operation === 'mutation' ? 'Mutation' : 'Query')) : sum), 0))
}

interface PageArgs { first?: number | null; last?: number | null; after?: string | null; before?: string | null; includeArchived?: boolean | null; orderBy?: 'createdAt' | 'updatedAt' | null; filter?: Facts | null }

/** What one account sees and does. */
class Asked {
  constructor(private readonly company: Company, private readonly who: Who, private readonly pageSize: number | null) {}

  private get at() { return this.company }
  private seen(issue: Issue | undefined): issue is Issue {
    return issue !== undefined && this.at.sees(issue.team, this.who.member)
  }

  // ── What a filter looks at ──
  private readonly userFacts = (key: string | null): Facts | null => {
    if (key === null) return null
    const { id, name, displayName, email, app, active } = this.at.member(key)
    return { id, name, displayName, email, app, active, isMe: key === this.who.member.key }
  }
  private readonly teamFacts = ({ id, key, name }: Team): Facts => ({ id, key, name })
  private readonly stateFacts = ({ id, name, type, team }: State): Facts => ({ id, name, type, team: this.teamFacts(this.at.teamOf(team)) })
  private readonly labelFacts = ({ id, name, isGroup, team }: Label): Facts => ({ id, name, isGroup, team: team === null ? null : this.teamFacts(this.at.teamOf(team)) })
  private readonly projectFacts = ({ id, name, slugId, teams }: Project): Facts => ({ id, name, slugId, accessibleTeams: teams.map((key) => this.teamFacts(this.at.teamOf(key))) })
  private readonly cycleFacts = ({ id, number, name, startsAt, endsAt, team }: Cycle): Facts => ({ id, number, name, isActive: startsAt <= this.at.now() && this.at.now() < endsAt, isNext: this.at.nextCycle(team) === id, team: this.teamFacts(this.at.teamOf(team)) })
  private readonly issueFacts = (issue: Issue): Facts => {
    const { at, userFacts, issueFacts } = this
    return {
      id: issue.id, number: issue.number, title: issue.title, createdAt: iso(issue.createdAt), updatedAt: iso(issue.updatedAt), priority: issue.priority, dueDate: issue.dueDate, state: this.stateFacts(at.states.find(({ id }) => id === issue.state)!), team: this.teamFacts(at.teamOf(issue.team)),
      assignee: userFacts(issue.assignee), creator: userFacts(issue.creator), labels: issue.labels.map((id) => this.labelFacts(at.labels.find((one) => one.id === id)!)), project: ((found) => (found ? this.projectFacts(found) : null))(at.projects.find(({ id }) => id === issue.project)),
      cycle: ((found) => (found ? this.cycleFacts(found) : null))(at.cycles.find(({ id }) => id === issue.cycle)), get parent() { return issue.parent === null ? null : issueFacts(at.issue(issue.parent)!) },
    }
  }
  private readonly commentFacts = ({ id, body, createdAt, updatedAt, issue, by }: Comment): Facts => ({ id, body, createdAt: iso(createdAt), updatedAt: iso(updatedAt), issue: this.issueFacts(this.at.issue(issue)!), user: this.userFacts(by) })

  /** One page of a list, the newest first. */
  private list<T extends { id: string }>(all: readonly T[], view: (one: T) => unknown, facts: (one: T) => Facts, times: (one: T) => { createdAt: number; updatedAt?: number; archivedAt?: number | null } = () => ({ createdAt: 0 })) {
    return (args: PageArgs) => {
      if (args.last != null || args.before != null) throw new Error('The made-up Linear does not play "last" and "before".')
      const first = args.first ?? USUAL_ENTRIES
      if (first < 1 || first > MOST_ENTRIES) throw invalid(`first must not be greater than ${MOST_ENTRIES}`)
      const size = Math.min(first, this.pageSize ?? first)
      const of = (one: T) => times(one)[args.orderBy ?? 'createdAt'] ?? 0
      const rows = all.filter((one) => (args.includeArchived === true || (times(one).archivedAt ?? null) === null) && (args.filter == null || fits(facts(one), args.filter))).sort((a, b) => of(b) - of(a))
      const from = args.after == null ? 0 : rows.findIndex(({ id }) => id === args.after) + 1
      if (args.after != null && from === 0) throw invalid('after is no cursor of this list')
      const { part, next } = pageOf(rows, from, size)
      return { nodes: part.map(view), pageInfo: { hasNextPage: next !== null, hasPreviousPage: from > 0, startCursor: part[0]?.id ?? null, endCursor: part.at(-1)?.id ?? null }, totalCount: rows.length }
    }
  }

  // ── What an answer shows ──
  private readonly user = (key: string | null) => {
    if (key === null) return null
    const { id, name, displayName, email, app, active } = this.at.member(key)
    return { id, name, displayName, email, app, active, guest: false, isMe: key === this.who.member.key, url: `https://${SITE}/${WORKSPACE}/profiles/${displayName}` }
  }
  private readonly person = (key: string) => (this.at.member(key).app ? null : this.user(key))
  private readonly bot = (key: string) => (this.at.member(key).app ? { id: this.at.member(key).id, name: this.at.member(key).name, type: 'oauthClient' } : null)
  private readonly label = (one: Label): unknown => ({ ...one, parent: () => (one.parent === null ? null : this.label(this.at.labels.find(({ id }) => id === one.parent)!)), team: () => (one.team === null ? null : this.team(this.at.teamOf(one.team))) })
  private readonly state = (one: State): unknown => ({ ...one, team: () => this.team(this.at.teamOf(one.team)) })
  private readonly project = (one: Project): unknown => ({
    ...one, url: `https://${SITE}/${WORKSPACE}/project/${slugOf(one.name)}-${one.slugId}`, lead: () => this.user(one.lead), status: { id: uuidOf(`linear/status/${one.status}`), name: one.status, type: one.status === 'In Progress' ? 'started' : 'planned' },
    teams: this.list(this.at.teams.filter(({ key }) => one.teams.includes(key) && this.at.sees(key, this.who.member)), this.team, this.teamFacts),
  })
  private readonly cycle = (one: Cycle): unknown => ({ ...one, startsAt: iso(one.startsAt), endsAt: iso(one.endsAt), isActive: this.cycleFacts(one).isActive, team: () => this.team(this.at.teamOf(one.team)) })
  private readonly team = (one: Team): unknown => {
    const { at } = this
    return {
      id: one.id, key: one.key, name: one.name, description: one.description, private: one.isPrivate, triageEnabled: one.triage, cyclesEnabled: one.key === 'ENG', issueEstimationType: one.key === 'ENG' ? 'fibonacci' : 'notUsed',
      states: this.list(at.states.filter(({ team }) => team === one.key), this.state, this.stateFacts), members: this.list(at.members.filter(({ key }) => one.members.has(key)), ({ key }) => this.user(key), ({ key }) => this.userFacts(key)!),
      labels: this.list(at.labels.filter(({ team }) => team === one.key || team === null), this.label, this.labelFacts), projects: this.list(at.projects.filter(({ teams }) => teams.includes(one.key)), this.project, this.projectFacts), cycles: this.list(at.cycles.filter(({ team }) => team === one.key), this.cycle, this.cycleFacts),
    }
  }
  private readonly link = (one: Link): unknown => ({ ...one, createdAt: iso(one.createdAt), updatedAt: iso(one.createdAt), creator: () => this.person(one.by), issue: () => this.issue(this.at.issue(one.issue)!), sourceType: null })
  private readonly relation = (one: Relation): unknown => ({ id: one.id, type: one.type, createdAt: iso(one.createdAt), issue: () => this.issue(this.at.issue(one.issue)!), relatedIssue: () => this.issue(this.at.issue(one.related)!) })
  private readonly comment = (one: Comment): unknown => ({
    ...one, createdAt: iso(one.createdAt), updatedAt: iso(one.updatedAt), editedAt: iso(one.editedAt), resolvedAt: null, url: this.at.commentUrl(one), user: () => this.person(one.by), botActor: () => this.bot(one.by), externalUser: null,
    parentId: one.parent, parent: () => (one.parent === null ? null : this.comment(this.at.comments.find(({ id }) => id === one.parent)!)), issueId: one.issue, issue: () => this.issue(this.at.issue(one.issue)!),
  })
  private readonly changed = (one: Change): unknown => {
    const { what } = one
    const { at } = this
    const labels = (ids: unknown) => (Array.isArray(ids) ? ids.map((id) => this.label(at.labels.find((label) => label.id === id)!)) : null)
    const shown = <T>(value: unknown, view: (value: T) => unknown) => (value === undefined || value === null ? null : view(value as T))
    const both = <T>(field: string, view: (value: T) => unknown) => ({ [`from${field}`]: () => shown(what[`from${field}`], view), [`to${field}`]: () => shown(what[`to${field}`], view) })
    return {
      id: one.id, createdAt: iso(one.at), updatedAt: iso(one.at), actorId: at.member(one.by).id, actor: () => this.person(one.by), botActor: () => this.bot(one.by), issue: () => this.issue(at.issue(one.issue)!),
      ...both<string>('State', (id) => this.state(at.states.find((state) => state.id === id)!)), ...both<string>('Assignee', this.user), ...both<string>('Parent', (id) => this.issue(at.issue(id)!)), ...both<string>('Project', (id) => this.project(at.projects.find((project) => project.id === id)!)),
      ...both<string>('Cycle', (id) => this.cycle(at.cycles.find((cycle) => cycle.id === id)!)), ...both<string>('Team', (key) => this.team(at.teamOf(key))), ...both('Title', String), ...both('Priority', Number), ...both('Estimate', Number), ...both('DueDate', String),
      addedLabels: () => labels(what.added), removedLabels: () => labels(what.removed), addedLabelIds: what.added ?? null, removedLabelIds: what.removed ?? null, updatedDescription: what.description === true, archived: null, trashed: what.trashed ?? null,
    }
  }
  private readonly issue = (one: Issue): unknown => {
    const { at } = this
    const commentTimes = ({ createdAt, updatedAt }: Comment) => ({ createdAt, updatedAt })
    return {
      ...one, identifier: at.identifier(one), url: at.urlOf(one), priorityLabel: PRIORITIES[one.priority], createdAt: iso(one.createdAt), updatedAt: iso(one.updatedAt), archivedAt: iso(one.archivedAt), completedAt: iso(one.completedAt), canceledAt: iso(one.canceledAt), startedAt: iso(one.startedAt),
      trashed: one.trashed || null, previousIdentifiers: one.former, labelIds: one.labels, state: () => this.state(at.states.find(({ id }) => id === one.state)!), team: () => this.team(at.teamOf(one.team)), assignee: () => this.user(one.assignee), creator: () => this.person(one.creator), botActor: () => this.bot(one.creator),
      project: () => (one.project === null ? null : this.project(at.projects.find(({ id }) => id === one.project)!)), cycle: () => (one.cycle === null ? null : this.cycle(at.cycles.find(({ id }) => id === one.cycle)!)), parent: () => ((above) => (this.seen(above) ? this.issue(above) : null))(one.parent === null ? undefined : at.issue(one.parent)),
      labels: this.list(one.labels.map((id) => at.labels.find((label) => label.id === id)!), this.label, this.labelFacts), children: this.list(at.issues.filter((child) => child.parent === one.id && this.seen(child)), this.issue, this.issueFacts, (child) => child),
      comments: this.list(at.comments.filter(({ issue }) => issue === one.id), this.comment, this.commentFacts, commentTimes), attachments: this.list(at.links.filter(({ issue }) => issue === one.id), this.link, ({ id, url }) => ({ id, url }), ({ createdAt }) => ({ createdAt })),
      relations: this.list(at.relations.filter((relation) => relation.issue === one.id && this.seen(at.issue(relation.related))), this.relation, ({ id }) => ({ id })), inverseRelations: this.list(at.relations.filter((relation) => relation.related === one.id && this.seen(at.issue(relation.issue))), this.relation, ({ id }) => ({ id })),
      history: this.list(at.changes.filter(({ issue }) => issue === one.id), this.changed, ({ id }) => ({ id }), (change) => ({ createdAt: change.at })),
    }
  }

  // ── What somebody can ask ──
  private issueNamed(ref: string): Issue {
    const found = this.at.issue(ref)
    if (!this.seen(found)) throw notFound('Issue')
    return found
  }
  private commentNamed(id: string): Comment {
    const found = this.at.comments.find((one) => one.id === id)
    if (!found || !this.seen(this.at.issue(found.issue))) throw notFound('Comment')
    return found
  }
  readonly questions = {
    viewer: () => this.user(this.who.member.key),
    organization: () => ({ id: uuidOf('linear/workspace'), name: 'Acme', urlKey: WORKSPACE }),
    issue: ({ id }: { id: string }) => this.issue(this.issueNamed(id)),
    issues: (args: PageArgs) => this.list(this.at.issues.filter((one) => this.seen(one)), this.issue, this.issueFacts, (one) => one)(args),
    searchIssues: ({ term, includeComments, ...args }: PageArgs & { term: string; includeComments?: boolean | null }) => {
      const words = plainText(term).split(/\s+/).filter((word) => word !== '')
      if (words.length === 0) throw invalid('term should not be empty')
      const from = this.at.now() - INDEX_MS
      const textOf = (one: Issue) => plainText([this.at.identifier(one), one.title, one.description ?? '', ...(includeComments === true ? this.at.comments.filter(({ issue }) => issue === one.id).map(({ body }) => body) : [])].join('\n'))
      return this.list(this.at.issues.filter((one) => this.seen(one) && one.updatedAt <= from && words.every((word) => textOf(one).includes(word))), this.issue, this.issueFacts, (one) => one)(args)
    },
    team: ({ id }: { id: string }) => {
      const found = this.at.teams.find((one) => one.id === id || one.key === id)
      if (!found || !this.at.sees(found.key, this.who.member)) throw notFound('Team')
      return this.team(found)
    },
    teams: (args: PageArgs) => this.list(this.at.teams.filter(({ key }) => this.at.sees(key, this.who.member)), this.team, this.teamFacts)(args),
    comment: ({ id }: { id?: string | null }) => this.comment(this.commentNamed(id ?? '')),
    comments: (args: PageArgs) => this.list(this.at.comments.filter(({ issue }) => this.seen(this.at.issue(issue))), this.comment, this.commentFacts, ({ createdAt, updatedAt }) => ({ createdAt, updatedAt }))(args),
    user: ({ id }: { id: string }) => {
      const found = id === 'me' ? this.who.member : this.at.members.find((one) => one.id === id)
      if (!found) throw notFound('User')
      return this.user(found.key)
    },
    // "By default only returns active users"
    users: ({ includeDisabled, ...args }: PageArgs & { includeDisabled?: boolean | null }) => this.list(this.at.members.filter(({ active }) => active || includeDisabled === true), ({ key }) => this.user(key), ({ key }) => this.userFacts(key)!)(args),
    projects: (args: PageArgs) => this.list(this.at.projects.filter(({ teams }) => teams.some((key) => this.at.sees(key, this.who.member))), this.project, this.projectFacts)(args),
    issueLabels: (args: PageArgs) => this.list(this.at.labels.filter(({ team }) => team === null || this.at.sees(team, this.who.member)), this.label, this.labelFacts)(args),
    workflowStates: (args: PageArgs) => this.list(this.at.states.filter(({ team }) => this.at.sees(team, this.who.member)), this.state, this.stateFacts)(args),
    cycles: (args: PageArgs) => this.list(this.at.cycles.filter(({ team }) => this.at.sees(team, this.who.member)), this.cycle, this.cycleFacts)(args),
    attachments: (args: PageArgs) => this.list(this.at.links.filter(({ issue }) => this.seen(this.at.issue(issue))), this.link, ({ id, url }) => ({ id, url }), ({ createdAt }) => ({ createdAt }))(args),
  }

  // ── What somebody can change ──
  private may(...scopes: string[]): void {
    if (!['write', ...scopes].some((scope) => this.who.scopes.includes(scope))) throw new No(`Invalid scope: \`${scopes[0] ?? 'write'}\` required`, 'FORBIDDEN', 'Your access does not have the scope for this.', 403)
  }
  private newId(id: unknown, isThere: boolean, what: string): string {
    if (id === undefined || id === null) return uuidOf(`linear/new/${this.at.around.next()}`)
    if (typeof id !== 'string' || !UUID4.test(id)) throw invalid('id must be a UUID')
    if (isThere) throw new No(`conflict on insert of ${what}: Entity with id already exists`, 'INPUT_ERROR', `This ${what.toLowerCase()} is there already.`)
    return id
  }
  /** Holds what was sent against the team in which the issue is or will be. */
  private valuesIn(input: Facts, team: string, issue: Issue | null): NewValues {
    const { at } = this
    const given = (field: string): string | null | undefined => input[field] as string | null | undefined
    const one = <T extends { id: string }>(all: readonly T[], id: string, what: string, isUsable: (found: T) => boolean = () => true): T => {
      if (!UUID.test(id)) throw invalid(`${what[0]!.toLowerCase()}${what.slice(1)}Id must be a UUID`)
      const found = all.find((entry) => entry.id === id)
      if (!found || !isUsable(found)) throw notFound(what)
      return found
    }
    const values: NewValues = {}
    const [title, description, state, assignee, parent, project, cycle, due] = ['title', 'description', 'stateId', 'assigneeId', 'parentId', 'projectId', 'cycleId', 'dueDate'].map(given)
    if (title !== undefined || issue === null) {
      if (typeof title !== 'string' || title.trim() === '') throw invalid('title should not be empty')
      values.title = title.trim()
    }
    // "Null also leaves it unchanged."
    if (typeof description === 'string') values.description = asKept(description)
    if (state != null) {
      if (one(at.states, state, 'WorkflowState').team !== team) throw invalid('stateId is not a status of the team of this issue')
      values.state = state
    }
    if (assignee !== undefined) {
      values.assignee = assignee === null ? null : one(at.members, assignee, 'User', ({ active }) => active).key
      if (values.assignee !== null && !at.sees(team, { key: values.assignee })) throw invalid('assigneeId: this user has no access to the team')
    }
    if (parent !== undefined) {
      values.parent = parent === null ? null : this.issueNamed(parent).id
      for (let above = values.parent; above !== null; above = at.issue(above)!.parent) if (above === issue?.id) throw invalid('parentId: an issue cannot be its own parent')
    }
    if (project !== undefined) {
      const found = project === null ? null : (at.projects.find(({ id, slugId }) => id === project || slugId === project) ?? null)
      if (project !== null && !found) throw notFound('Project')
      if (found && !found.teams.includes(team)) throw invalid('projectId: the project does not have the team of this issue')
      values.project = found?.id ?? null
    }
    if (cycle !== undefined) values.cycle = cycle === null ? null : one(at.cycles, cycle, 'Cycle', (found) => found.team === team).id
    if (due !== undefined) {
      if (due !== null && !isDate(due)) throw invalid('dueDate must be a date such as 2027-04-30')
      values.dueDate = due
    }
    const { priority, estimate } = input as { priority?: number; estimate?: number | null }
    if (priority !== undefined) {
      if (priority === null || priority < 0 || priority > 4) throw invalid('priority must not be greater than 4')
      values.priority = priority
    }
    if (estimate !== undefined) {
      if (estimate !== null && (estimate < 0 || estimate > 64)) throw invalid('estimate must not be greater than 64')
      // "mapped to the nearest value in the team's configured scale"
      values.estimate = estimate === null ? null : [1, 2, 3, 5, 8, 13, 21].reduce((best, size) => (Math.abs(size - estimate) < Math.abs(best - estimate) ? size : best))
    }
    const [labels, added, removed] = [input.labelIds, input.addedLabelIds, input.removedLabelIds] as Array<string[] | null | undefined>
    if (labels != null && (added != null || removed != null)) throw invalid('labelIds cannot be combined with addedLabelIds or removedLabelIds')
    if (labels != null || added != null || removed != null) {
      const wanted = [...new Set([...(labels ?? issue?.labels ?? []), ...(added ?? [])])].filter((id) => !removed?.includes(id))
      const found = wanted.map((id) => one(at.labels, id, 'IssueLabel'))
      if (found.some((label) => label.team !== null && label.team !== team)) throw invalid('labelIds for incorrect team')
      const group = found.find(({ isGroup }) => isGroup)
      if (group) throw invalid(`The label '${group.name}' is a group and cannot be assigned to issues directly.`)
      const parents = found.flatMap((label) => (label.parent === null ? [] : [label.parent]))
      if (new Set(parents).size < parents.length) throw invalid('labelIds not exclusive child labels')
      values.labels = wanted
    }
    return values
  }
  private readonly done = (more: object) => ({ success: true, lastSyncId: this.at.around.next(), ...more })
  private get own() { return this.who.member.key }

  readonly orders = {
    issueCreate: ({ input }: { input: Facts }) => {
      this.may('issues:create')
      const team = this.at.teams.find(({ id }) => id === input.teamId)
      if (!UUID.test(String(input.teamId))) throw invalid('teamId must be a UUID')
      if (!team || !this.at.sees(team.key, this.who.member)) throw notFound('Team')
      const id = this.newId(input.id, this.at.issues.some((one) => one.id === input.id), 'Issue')
      return this.done({ issue: this.issue(this.at.add(team.key, this.valuesIn(input, team.key, null) as NewValues & { title: string }, this.own, this.at.now(), id)) })
    },
    issueUpdate: ({ id, input }: { id: string; input: Facts }) => {
      this.may('issues:create')
      const issue = this.issueNamed(id)
      const team = input.teamId === undefined || input.teamId === null ? undefined : this.at.teams.find((one) => one.id === input.teamId)
      if (input.teamId != null && (!team || !this.at.sees(team.key, this.who.member))) throw notFound('Team')
      this.at.change(issue, { ...this.valuesIn(input, team?.key ?? issue.team, issue), ...(team && { team: team.key }) }, this.own)
      return this.done({ issue: this.issue(issue) })
    },
    issueDelete: ({ id }: { id: string }) => {
      this.may()
      const issue = this.issueNamed(id)
      if (!issue.trashed) this.at.bin(issue, true, this.own)
      return this.done({ entity: this.issue(issue) })
    },
    issueUnarchive: ({ id }: { id: string }) => {
      this.may()
      const issue = this.issueNamed(id)
      if (issue.trashed) this.at.bin(issue, false, this.own)
      return this.done({ entity: this.issue(issue) })
    },
    commentCreate: ({ input }: { input: Facts }) => {
      this.may('comments:create')
      if (typeof input.body !== 'string' || input.body.trim() === '') throw invalid('body should not be empty')
      const issue = this.issueNamed(String(input.issueId ?? ''))
      const parent = input.parentId == null ? null : this.commentNamed(String(input.parentId))
      if (parent && (parent.parent !== null || parent.issue !== issue.id)) throw invalid('parentId must be the first comment of a thread of this issue')
      const id = this.newId(input.id, this.at.comments.some((one) => one.id === input.id), 'Comment')
      return this.done({ comment: this.comment(this.at.say(issue, asKept(input.body), this.own, { parent: parent?.id ?? null, id })) })
    },
    commentUpdate: ({ id, input }: { id: string; input: Facts }) => {
      this.may()
      const comment = this.commentNamed(id)
      if (comment.by !== this.own) throw forbidden('Only the author can change a comment.')
      if (typeof input.body === 'string') this.at.edit(comment, asKept(input.body), this.own)
      return this.done({ comment: this.comment(comment) })
    },
    commentDelete: ({ id }: { id: string }) => {
      this.may()
      const comment = this.commentNamed(id)
      if (comment.by !== this.own && !['olivia', 'adam'].includes(this.own)) throw forbidden('Only the author or an admin can delete a comment.')
      this.at.unsay(comment, this.own)
      return this.done({ entityId: id })
    },
    attachmentLinkURL: ({ issueId, url, title, id }: { issueId: string; url: string; title?: string | null; id?: string | null }) => {
      this.may('issues:create')
      const issue = this.issueNamed(issueId)
      if (!/^https?:\/\/\S+$/.test(url)) throw invalid('url must be a URL address')
      // "If the same URL is already attached to issueId, that attachment is updated."
      const before = this.at.links.find((one) => one.issue === issue.id && one.url === url)
      if (before && title != null) before.title = title
      const link: Link = before ?? { id: this.newId(id, this.at.links.some((one) => one.id === id), 'Attachment'), issue: issue.id, url, title: title ?? new URL(url).hostname, subtitle: null, by: this.own, createdAt: this.at.now() }
      if (!before) this.at.links.push(link)
      return this.done({ attachment: this.link(link) })
    },
    attachmentDelete: ({ id }: { id: string }) => {
      this.may()
      const place = this.at.links.findIndex((one) => one.id === id && this.seen(this.at.issue(one.issue)))
      if (place < 0) throw notFound('Attachment')
      this.at.links.splice(place, 1)
      return this.done({ entityId: id })
    },
    issueRelationCreate: ({ input }: { input: { id?: string; issueId: string; relatedIssueId: string; type: string } }) => {
      this.may()
      const [issue, related] = [this.issueNamed(input.issueId), this.issueNamed(input.relatedIssueId)]
      if (issue === related) throw invalid('relatedIssueId must differ from issueId')
      const relation: Relation = { id: this.newId(input.id, this.at.relations.some((one) => one.id === input.id), 'IssueRelation'), type: input.type, issue: issue.id, related: related.id, createdAt: this.at.now() }
      this.at.relations.push(relation)
      const duplicate = this.at.states.find((one) => one.team === issue.team && one.type === 'duplicate')
      if (input.type === 'duplicate' && duplicate) this.at.change(issue, { state: duplicate.id }, this.own)
      return this.done({ issueRelation: this.relation(relation) })
    },
    issueRelationDelete: ({ id }: { id: string }) => {
      this.may()
      const place = this.at.relations.findIndex((one) => one.id === id && this.seen(this.at.issue(one.issue)))
      if (place < 0) throw notFound('IssueRelation')
      this.at.relations.splice(place, 1)
      return this.done({ entityId: id })
    },
  }
}

export function createLinear(around: Around): AppService {
  const { limits, now } = around
  const signIn = new DeskSignIn(now, { system: 'linear', title: 'Linear', clientId: DEV_LINEAR.clientId, clientSecret: DEV_LINEAR.clientSecret, scopes: SCOPES, between: ',', lasts: 86_400, replacesRefresh: true, itself: 'olivia' })
  /** The tokens that the program has got for itself: they belong to nobody. */
  const ofProgram = new Set<string>()
  let company: Company | null = null
  const here = () => (company ??= new Company(around))

  const no = (status: number, error: GraphQLError, headers: Record<string, string> = {}): Answer => ({ status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: { errors: [error.toJSON()] } })
  const notSignedIn = (said = 'You need to authenticate to access this operation.') => no(401, new No('Authentication required, not authenticated', 'AUTHENTICATION_ERROR', said, 401))

  /** A personal key goes into the header as it is. The token of a program has "Bearer" in front. */
  function whoIs({ headers }: Pick<AppCall, 'headers'>): Who | null {
    const given = headers.authorization ?? ''
    const token = bearerOf(given)
    const isKey = signIn.who({ headers: { authorization: `Bearer ${given}` } })
    if (typeof isKey !== 'string' && PEOPLE.some(({ key }) => deskToken('linear', key) === given)) return { member: here().member(isKey.person.key), scopes: SCOPES, way: 'key' }
    if (token === null || PEOPLE.some(({ key }) => deskToken('linear', key) === token)) return null
    const found = signIn.who({ headers })
    if (typeof found === 'string') return null
    return { member: here().member(ofProgram.has(token) ? DEV_LINEAR.program : found.person.key), scopes: found.scopes, way: 'program' }
  }

  async function atToken(call: AppCall): Promise<Answer> {
    const isProgram = Buffer.from(call.body).toString().includes('client_credentials')
    const answer = await signIn.token(call)
    if (!isRecord(answer.body) || typeof answer.body.access_token !== 'string') return answer
    if (isProgram) ofProgram.add(answer.body.access_token)
    // asked for with commas, and told with spaces
    return { ...answer, body: { ...answer.body, ...(isProgram && { expires_in: 2_592_000 }), scope: String(answer.body.scope).replaceAll(',', ' ') } }
  }

  async function atGraph(call: AppCall): Promise<Answer> {
    if (call.method !== 'POST') return { status: 405, body: 'Method Not Allowed' }
    const who = whoIs(call)
    if (!who) return notSignedIn(bearerOf(call.headers.authorization)?.startsWith('made-up-linear-token-of-') ? "It looks like you're trying to use an API key as a Bearer token. Remove the Bearer prefix from the Authorization header." : undefined)
    const asked = jsonOf(call.body)
    const badQuestion = (message: string, code: string) => ({ status: 400, body: { errors: [{ message, extensions: { http: { status: 400, headers: {} }, code, type: 'graphql error', userError: true } }] } })
    if (!isRecord(asked) || typeof asked.query !== 'string') return badQuestion('GraphQL operations must contain a non-empty `query` or a `persistedQuery` extension.', 'BAD_REQUEST')
    let document: DocumentNode
    try {
      document = parse(asked.query)
    } catch (error) {
      return badQuestion((error as Error).message, 'GRAPHQL_PARSE_FAILED')
    }
    const wrong = validate(linearSchema(), document)
    if (wrong.length > 0) return badQuestion(wrong[0]!.message, 'GRAPHQL_VALIDATION_FAILED')
    const variables = isRecord(asked.variables) ? asked.variables : {}
    const { requests } = LIMITS[who.way]
    const wait = limits.take(`linear/${who.member.key}`, requests, requests / 3_600)
    if (wait !== null) return no(429, new No('Rate limit exceeded', 'RATELIMITED', `Rate limit exceeded. Only ${requests} requests are allowed per 1 hour.`, 429), { 'retry-after': String(wait) })
    const points = pointsOf(document, variables)
    if (points > MOST_POINTS) return no(400, new No('Query too complex', 'INVALID_INPUT', `The query has ${points} points. The most is ${MOST_POINTS}.`))
    const waitForPoints = limits.take(`linear/${who.member.key}/points`, LIMITS[who.way].points, LIMITS[who.way].points / 3_600, points)
    if (waitForPoints !== null) return no(429, new No('Rate limit exceeded', 'RATELIMITED', `Rate limit exceeded. Only ${LIMITS[who.way].points} points are allowed per 1 hour.`, 429), { 'retry-after': String(waitForPoints) })
    const place = new Asked(here(), who, call.pageSize)
    const { data, errors } = await execute({ schema: linearSchema(), document, rootValue: { ...place.questions, ...place.orders }, variableValues: variables })
    const isChange = document.definitions.some((one) => one.kind === Kind.OPERATION_DEFINITION && one.operation === 'mutation')
    if (isChange && !errors) here().calls.push(...document.definitions.flatMap((one) => (one.kind === Kind.OPERATION_DEFINITION ? one.selectionSet.selections.map((field) => (field as FieldNode).name.value) : [])))
    // a value that does not fit its variable is refused before anything is done; what a field refuses stands in a good answer
    const isUnfit = data === undefined
    return {
      status: isUnfit ? 400 : 200, headers: { 'content-type': 'application/json; charset=utf-8', 'x-complexity': String(points), 'x-ratelimit-requests-limit': String(requests) },
      body: { ...(isUnfit ? {} : { data }), ...(errors && { errors: errors.map((error) => (isUnfit ? { message: error.message, extensions: { http: { status: 400, headers: {} }, code: 'BAD_USER_INPUT', type: 'graphql error', userError: true } } : error.toJSON())) }) },
    }
  }

  const issueIn = (input: Input, field = 'issue'): Issue => {
    const found = here().issue(textIn(input, field))
    if (!found) throw new BadCommand(`${field} is one that is there, such as ENG-2`)
    return found
  }
  const teamIn = (input: Input, usual?: string): string => {
    const key = maybeText(input, 'team') ?? usual
    if (key === undefined || !here().teams.some((one) => one.key === key)) throw new BadCommand(`team is one of ${here().teams.map((one) => one.key).join(', ')}`)
    return key
  }
  const who = (input: Input, usual: string): string => (input.person === DEV_LINEAR.program ? DEV_LINEAR.program : personOf(input.person ?? usual).key)
  const valuesIn = (input: Input, team: string): NewValues => {
    const { states, labels, projects, cycles } = here()
    const named = <T extends { id: string; name: string | null }>(all: readonly T[], name: string, what: string): string => {
      const found = all.find((one) => one.name === name)
      if (!found) throw new BadCommand(`${what} is one of ${all.map((one) => one.name).join(', ')}`)
      return found.id
    }
    const [title, text, state, project] = [maybeText(input, 'title'), maybeText(input, 'text'), maybeText(input, 'state'), maybeText(input, 'project')]
    return {
      ...(title !== undefined && { title }), ...(text !== undefined && { description: text }), ...(state !== undefined && { state: named(states.filter((one) => one.team === team), state, 'state') }), ...(project !== undefined && { project: project === '' ? null : named(projects, project, 'project') }),
      ...(input.assignee !== undefined && { assignee: input.assignee === null ? null : personOf(input.assignee).key }), ...(input.labels !== undefined && { labels: listIn(input, 'labels').map((one) => named(labels, one, 'labels')) }), ...(typeof input.priority === 'number' && { priority: input.priority }),
      ...(input.due !== undefined && { dueDate: input.due as string | null }), ...(input.estimate !== undefined && { estimate: input.estimate as number | null }), ...(input.parent !== undefined && { parent: input.parent === null ? null : issueIn(input, 'parent').id }),
      ...(typeof input.cycle === 'number' && { cycle: cycles.find((one) => one.team === team && one.number === input.cycle)?.id ?? null }),
    }
  }
  const VALUES = ['title', 'text', 'state', 'assignee', 'labels', 'priority', 'due', 'estimate', 'parent', 'project', 'cycle']
  const VALUES_SAID = '"text"?, "state"?: "Todo", "assignee"?: "mia", "labels"?: ["Bug"], "priority"?: 1, "due"?, "estimate"?, "parent"?: "ENG-1", "project"?, "cycle"?: 12'
  const DOCS = 'https://linear.app/developers'

  return {
    name: 'linear',
    label: 'Linear',
    hosts: [API, SITE, FILES],
    async handle(call) {
      if (call.host === SITE) return call.path === '/oauth/authorize' && call.method === 'GET' ? signIn.authorize(call) : { status: 404, body: 'Not Found' }
      if (call.host === FILES) {
        if (!whoIs(call)) return { status: 401, body: { error: 'unauthorized', message: 'Please provide authorization header compatible with Linear GraphQL API' } }
        const found = here().files.find(({ path }) => path === call.path)
        return found && call.method === 'GET' ? { status: 200, headers: { 'content-type': found.type, 'content-disposition': `inline; filename="${found.name}"` }, body: found.bytes } : { status: 404, body: { error: 'not_found', message: 'File not found' } }
      }
      if (call.path === '/oauth/token' && call.method === 'POST') return atToken(call)
      return call.path === '/graphql' ? atGraph(call) : { status: 404, body: 'Not Found' }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return no(429, new No('Rate limit exceeded', 'RATELIMITED', 'Rate limit exceeded.', 429), { 'retry-after': String(retryAfter) })
      if (kind === 'token_ended') {
        signIn.end(call)
        return notSignedIn()
      }
      return no(500, new No('Internal server error', 'INTERNAL_SERVER_ERROR', 'Something went wrong.', 500))
    },
    state: () => ({ ...here().state(), sign_ins: signIn.state() }),
    signIns: () => signIn.signIns(),
    guide: {
      follows: [`${DOCS}/graphql`, `${DOCS}/filtering`, `${DOCS}/pagination`, `${DOCS}/oauth-2-0-authentication`, `${DOCS}/oauth-actor-authorization`, `${DOCS}/webhooks`, `${DOCS}/file-storage-authentication`, `${DOCS}/rate-limiting`],
      read: '2026-12-28',
      notPlayed: ['documents, initiatives, project updates, customers and releases', 'templates, and what a team does by itself, such as closing an old issue', 'the upload of a file', 'agent sessions', 'changes in the history that are put together', 'an old refresh token that is taken once more for 30 minutes'],
      refusals: [
        { what: 'No token, one that ended, or a personal key with "Bearer" in front of it', answer: '401 AUTHENTICATION_ERROR', document: `${DOCS}/graphql#authentication` },
        { what: 'A question that does not fit the schema', answer: '400 GRAPHQL_VALIDATION_FAILED', document: `${DOCS}/graphql#error-handling` },
        { what: 'An issue, a comment or a team that is not there, or that this account may not see', answer: '200 with errors: "Entity not found"', document: `${DOCS}/graphql#error-handling` },
        { what: 'A change outside the scopes of the token', answer: '200 with errors: FORBIDDEN', document: `${DOCS}/oauth-2-0-authentication#redirect-user-access-requests-to-linear` },
        { what: 'A state or a label of another team, a group of labels as a label, two labels of one group, a project without the team', answer: '200 with errors: INVALID_INPUT', document: 'https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql' },
        { what: 'A second issue or comment with a number that is there already, or a number that is no UUID of version 4', answer: '200 with errors', document: 'https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql' },
        { what: 'An answer to an answer: only the first comment of a thread takes one', answer: '200 with errors: INVALID_INPUT', document: 'https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql' },
        { what: 'The comment of somebody else, to change it', answer: '200 with errors: FORBIDDEN', document: `${DOCS}/graphql#error-handling` },
        { what: 'More than 250 entries on a page', answer: '200 with errors: INVALID_INPUT', document: `${DOCS}/pagination` },
        { what: 'A question of more than 10,000 points', answer: '400', document: `${DOCS}/rate-limiting#maximum-complexity` },
        { what: 'More calls in an hour than 2,500 with a personal key, or 5,000 of a program', answer: '429 RATELIMITED with Retry-After', document: `${DOCS}/rate-limiting#api-request-limits` },
        { what: 'A file without the sign-in', answer: '401', document: `${DOCS}/file-storage-authentication` },
      ],
    },
    commands: {
      issue: {
        takes: `{ "title": "…", "team"?: "ENG", "person"?: "eddie", ${VALUES_SAID} } makes an issue as a person`,
        run(input) {
          onlyFields(input, 'team', 'person', ...VALUES)
          const team = teamIn(input, 'ENG')
          return { issue: here().identifier(here().add(team, { ...valuesIn(input, team), title: textIn(input, 'title') }, who(input, 'eddie'))) }
        },
      },
      change: {
        takes: `{ "issue": "ENG-2", "person"?: "eddie", "team"?: "OPS", "title"?, ${VALUES_SAID} } changes an issue as a person. A change in its first three minutes is not in its history`,
        run(input) {
          onlyFields(input, 'issue', 'person', 'team', ...VALUES)
          const issue = issueIn(input)
          const team = teamIn(input, issue.team)
          here().change(issue, { ...valuesIn(input, team), ...(team !== issue.team && { team }) }, who(input, 'eddie'))
          return { issue: here().identifier(issue) }
        },
      },
      delete: { takes: '{ "issue": "ENG-3", "person"?: "eddie" } puts an issue into the trash', run: (input) => (onlyFields(input, 'issue', 'person'), here().bin(issueIn(input), true, who(input, 'eddie'))) },
      comment: {
        takes: '{ "issue": "ENG-2", "text": "…", "person"?: "mia", "parent"?: "its number" } comments on an issue as a person',
        run(input) {
          onlyFields(input, 'issue', 'text', 'person', 'parent')
          return { comment: here().say(issueIn(input), textIn(input, 'text'), who(input, 'mia'), { parent: maybeText(input, 'parent') ?? null }).id }
        },
      },
      member: {
        takes: '{ "person": "mia", "team"?: "PAY", "in"?: false } takes a person into a team, or out of it. A private team is seen by its members only. With "has_left": true, the person has left the company',
        run(input) {
          onlyFields(input, 'person', 'team', 'in', 'has_left')
          if (input.has_left !== undefined) return void (here().member(who(input, 'mia')).active = input.has_left !== true)
          const { members } = here().teamOf(teamIn(input, 'PAY'))
          if (input.in === false) members.delete(who(input, 'mia'))
          else members.add(who(input, 'mia'))
        },
      },
      state: {
        takes: '{ "team": "ENG", "name": "Todo", "to": "Ready" } gives a state of a team another name',
        run(input) {
          onlyFields(input, 'team', 'name', 'to')
          const found = here().stateOf(teamIn(input), textIn(input, 'name'))
          if (!found) throw new BadCommand('name is a state of this team')
          found.name = textIn(input, 'to')
        },
      },
      webhook: {
        takes: '{ "request_url": "http://127.0.0.1:…", "secret": "…", "team"?: "ENG" }: an administrator enters a webhook, without a team for all public ones. An empty address: there is none any more',
        run(input) {
          onlyFields(input, 'request_url', 'secret', 'team')
          const { hooks } = here()
          if (input.request_url === '') return void (hooks.length = 0)
          hooks.push({ url: appAddress(input.request_url, 'request_url'), secret: textIn(input, 'secret'), team: input.team === undefined ? null : teamIn(input) })
        },
      },
      ...signIn.commands,
    },
    account: (person: Person) => signIn.account(person),
    reset() {
      company = null
      ofProgram.clear()
      signIn.reset()
    },
  }
}

/** The personal key of a person. It goes into the header without "Bearer". */
export const linearKey = (person: string): string => deskToken('linear', person)
