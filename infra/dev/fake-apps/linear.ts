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
import { type Answer, type AppCall, appAddress, type AppService, type Around, BadCommand, bearerOf, type Command, idOf, type Input, isRecord, jsonOf, listIn, onlyFields, PEOPLE, type Person, personOf, textIn, uuidOf } from './core.ts'
import { deskToken, DeskSignIn, maybeText, pageOf, plainText } from './desk.ts'

const API = 'api.linear.app'
const SITE = 'linear.app'
const FILES = 'uploads.linear.app'
const WORKSPACE = 'acme'
/** The program of the company, as it stands on its page. */
export const DEV_LINEAR = { clientId: 'made-up-linear-app', clientSecret: 'made-up-linear-secret', workspace: WORKSPACE, program: 'acme-agents' } as const
const SCOPES = ['read', 'write', 'issues:create', 'comments:create', 'admin'] as const
/** With these a program can be given an issue, and be named in a text: it is an agent then. */
const AGENT_SCOPES = ['app:assignable', 'app:mentionable'] as const
/** Who may make webhooks, and delete what others wrote. */
const ADMINS = ['olivia', 'adam']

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
/** "A session is stale" when its agent says nothing for that long; its next word brings it back. */
const STALE_MS = 30 * 60_000
/** Questions of the same list whose order is kept, so that the pages of 20,000 issues are not sorted again each time. */
const LISTS_KEPT = 16

const PRIORITIES = ['No priority', 'Urgent', 'High', 'Medium', 'Low'] as const
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export const linearSignature = (secret: string, body: string): string => createHmac('sha256', secret).update(body).digest('hex')

let schema: GraphQLSchema | null = null
const linearSchema = () => (schema ??= buildSchema(readFileSync(join(import.meta.dir, 'linear.graphql'), 'utf8')))

// ── What stands in it ─────────────────────────────────────────────────────────

interface Member { id: string; key: string; name: string; displayName: string; email: string; app: boolean; active: boolean }
/** `key` is its name in here and stays, `shown` is what people read before the number of an issue, `before` what they read there once. */
interface Team { id: string; key: string; shown: string; before: string[]; name: string; description: string | null; isPrivate: boolean; members: Set<string>; triage: boolean; next: number }
type StateType = 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled' | 'duplicate'
interface State { id: string; name: string; type: StateType; position: number; team: string }
interface Label { id: string; name: string; isGroup: boolean; parent: string | null; team: string | null }
interface Project { id: string; name: string; slugId: string; teams: string[]; targetDate: string | null; lead: string | null; status: string }
interface Cycle { id: string; number: number; name: string | null; startsAt: number; endsAt: number; team: string }
interface Issue {
  id: string; team: string; number: number; former: string[]; title: string; description: string | null; state: string; assignee: string | null; delegate: string | null; creator: string
  priority: number; estimate: number | null; dueDate: string | null; labels: string[]; parent: string | null; project: string | null; milestone: string | null; cycle: string | null
  createdAt: number; addedAt: number; updatedAt: number; completedAt: number | null; canceledAt: number | null; startedAt: number | null; archivedAt: number | null; trashed: boolean
}
interface Comment { id: string; issue: string; parent: string | null; body: string; by: string; createdAt: number; updatedAt: number; editedAt: number | null }
interface Link { id: string; issue: string; url: string; title: string; subtitle: string | null; by: string; createdAt: number }
interface Relation { id: string; type: string; issue: string; related: string; createdAt: number }
interface Change { id: string; issue: string; at: number; by: string; what: Record<string, unknown> }
interface Hook { id: string; url: string; secret: string; team: string | null; enabled: boolean; label: string | null; types: string[] }
type Content = { type: string; body?: string; action?: string; parameter?: string; result?: string | null }
interface Activity { id: string; by: string; content: Content; ephemeral: boolean; signal: string | null; signalMetadata: unknown; source: string | null; createdAt: number }
type SessionStatus = 'pending' | 'active' | 'awaitingInput' | 'complete' | 'error' | 'stopping'
/** An agent at an issue. `comment` is the first one of its thread, `source` the one that named the agent. */
interface Session {
  id: string; app: string; issue: string; comment: string | null; source: string | null; creator: string | null; status: SessionStatus; plan: unknown[] | null; links: Array<{ label: string; url: string }>
  activities: Activity[]; createdAt: number; updatedAt: number; endedAt: number | null; dismissed: { by: string; at: number } | null
}
interface Stored { path: string; name: string; type: string; bytes: Uint8Array }

/** The fields of an issue that a call or a person can change. */
interface NewValues {
  title?: string; description?: string | null; state?: string; assignee?: string | null; delegate?: string | null; priority?: number; estimate?: number | null; dueDate?: string | null
  labels?: string[]; parent?: string | null; project?: string | null; milestone?: string | null; cycle?: string | null; team?: string
}
/** `teams`: a personal key can be for some teams only. */
interface Who { member: Member; scopes: readonly string[]; teams: readonly string[] | null; way: keyof typeof LIMITS }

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
  readonly hooks: Hook[] = []
  readonly sessions: Session[] = []
  /** What the program was given when it signed in last. */
  programScopes: readonly string[] = []
  private readonly byNumber = new Map<string, Issue>()
  private readonly byId = new Map<string, Issue>()
  private version = 0
  private readonly kept = new Map<string, { version: number; of: unknown }>()
  constructor(readonly around: Around) {
    this.members = PEOPLE.filter(({ outside }) => !outside).map(({ key, name, email }) => ({ id: uuidOf(`linear/${key}`), key, name, displayName: key, email, app: false, active: true }))
    this.members.push({ id: uuidOf('linear/program'), key: DEV_LINEAR.program, name: 'Acme Agents', displayName: DEV_LINEAR.program, email: 'app-1@oauthapp.linear.app', app: true, active: true })
    // of somebody else, installed in the workspace too: whoever names it gets a session with it
    this.members.push({ id: uuidOf('linear/program/sums'), key: 'sums', name: 'Sums', displayName: 'sums', email: 'app-2@oauthapp.linear.app', app: true, active: true })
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
  /** What was worked out since the last change is not worked out again. */
  keep<T>(what: string, make: () => T): T {
    const known = this.kept.get(what)
    if (known?.version === this.version) return known.of as T
    const of = make()
    this.kept.delete(what)
    this.kept.set(what, { version: this.version, of })
    if (this.kept.size > LISTS_KEPT) this.kept.delete(this.kept.keys().next().value!)
    return of
  }
  touched(): void {
    this.version++
  }
  /** What belongs to one issue. */
  commentsOf(issue: string): Comment[] {
    return this.keep('comments', () => Map.groupBy(this.comments, (one) => one.issue)).get(issue) ?? []
  }
  linksOf(issue: string): Link[] {
    return this.keep('links', () => Map.groupBy(this.links, (one) => one.issue)).get(issue) ?? []
  }
  changesOf(issue: string): Change[] {
    return this.keep('changes', () => Map.groupBy(this.changes, (one) => one.issue)).get(issue) ?? []
  }
  below(issue: string): Issue[] {
    return this.keep('below', () => Map.groupBy(this.issues, (one) => one.parent)).get(issue) ?? []
  }

  /** Another team, with the statuses that Linear gives to a new one. */
  newTeam(key: string, name: string, isPrivate: boolean): void {
    this.team(key, name, isPrivate ? ADMINS : this.members.map((one) => one.key), [['Backlog', 'backlog'], ['Todo', 'unstarted'], ['In Progress', 'started'], ['In Review', 'started'], ['Done', 'completed'], ['Canceled', 'canceled'], ['Duplicate', 'duplicate']], { isPrivate })
    this.touched()
  }
  /** Each issue of it is called something else from now on, and is found by both. */
  rename(team: string, shown: string, name?: string): void {
    const found = this.teamOf(team)
    if (shown !== found.shown) found.before.push(found.shown)
    found.shown = shown
    if (name !== undefined) found.name = name
    this.touched()
  }

  private team(key: string, name: string, members: readonly string[], states: ReadonlyArray<readonly [string, StateType]>, { triage = false, isPrivate = false } = {}): void {
    this.teams.push({ id: uuidOf(`linear/team/${key}`), key, shown: key, before: [], name, description: isPrivate ? null : `The work of ${name}`, isPrivate, members: new Set(members), triage, next: 1 })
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
    return `${this.teamOf(team).shown}-${number}`
  }
  urlOf(issue: Issue): string {
    return `https://${SITE}/${WORKSPACE}/issue/${this.identifier(issue)}/${slugOf(issue.title)}`
  }
  /** By its number or by its key, also by a key that it had before. */
  issue(ref: string): Issue | undefined {
    const found = this.byId.get(ref.toLowerCase())
    if (found) return found
    const key = ref.toUpperCase()
    const [, shown, number] = /^(.+)-(\d+)$/.exec(key) ?? []
    const team = this.teams.find((one) => one.shown === shown) ?? this.teams.find((one) => one.before.includes(shown ?? ''))
    return (team && this.byNumber.get(`${team.key}/${number}`)) ?? this.issues.find((one) => one.former.includes(key))
  }

  add(team: string, values: NewValues & { title: string }, by: string, at = this.now(), id = uuidOf(`linear/issue/${team}-${this.teamOf(team).next}`)): Issue {
    const state = values.state ?? this.firstState(team).id
    const issue: Issue = {
      id, team, number: this.teamOf(team).next++, former: [], title: values.title, description: values.description ?? null, state, assignee: values.assignee ?? null, delegate: values.delegate ?? null, creator: by, priority: values.priority ?? 0, estimate: values.estimate ?? null,
      dueDate: values.dueDate ?? null, labels: values.labels ?? [], parent: values.parent ?? null, project: values.project ?? null, milestone: values.milestone ?? null, cycle: values.cycle ?? null,
      createdAt: at, addedAt: at, updatedAt: at, startedAt: null, completedAt: null, canceledAt: null, archivedAt: null, trashed: false,
    }
    this.stamp(issue, at)
    this.issues.push(issue)
    this.byId.set(id, issue)
    this.byNumber.set(`${team}/${issue.number}`, issue)
    this.touched()
    if (at === this.now()) this.tell('create', 'Issue', issue.team, this.issueSent(issue), this.urlOf(issue), by)
    this.given(issue, by)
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
      this.byNumber.delete(`${issue.team}/${issue.number}`)
      issue.team = team
      issue.number = this.teamOf(team).next++
      issue.addedAt = at
      this.byNumber.set(`${team}/${issue.number}`, issue)
      issue.state = (this.states.find((one) => one.team === team && one.name === state.name) ?? this.states.find((one) => one.team === team && one.type === state.type) ?? this.firstState(team)).id
      issue.labels = issue.labels.filter((id) => [null, team].includes(this.labels.find((one) => one.id === id)!.team))
      issue.cycle = null
    }
    for (const field of ['title', 'state', 'assignee', 'priority', 'estimate', 'dueDate', 'parent', 'project', 'milestone', 'cycle'] as const) {
      const value = values[field]
      if (value === undefined || value === issue[field]) continue
      const name = field[0]!.toUpperCase() + field.slice(1)
      what[`from${name}`] = issue[field]
      what[`to${name}`] = value
      from[['state', 'assignee', 'parent', 'project', 'cycle'].includes(field) ? `${field}Id` : field] = field === 'assignee' && issue.assignee !== null ? this.member(issue.assignee).id : issue[field]
      Object.assign(issue, { [field]: value })
    }
    if (values.delegate !== undefined && values.delegate !== issue.delegate) {
      from.delegateId = issue.delegate === null ? null : this.member(issue.delegate).id
      Object.assign(what, { delegate: values.delegate, fromDelegate: issue.delegate, toDelegate: values.delegate })
      issue.delegate = values.delegate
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
    this.touched()
    this.stamp(issue, at)
    issue.updatedAt = Math.max(at, issue.updatedAt + 1)
    if (at - issue.createdAt >= STILL_NEW_MS) this.changes.push({ id: uuidOf(`linear/change/${this.around.next()}`), issue: issue.id, at, by, what })
    this.tell('update', 'Issue', issue.team, this.issueSent(issue), this.urlOf(issue), by, { ...from, updatedAt: iso(at) })
    if (what.delegate !== undefined) this.given(issue, by)
  }
  /** Put away, which Linear does by itself with what was closed long ago. It is not deleted. */
  archive(issue: Issue, isIn: boolean, by: string): void {
    const before = issue.archivedAt
    issue.archivedAt = isIn ? this.now() : null
    issue.updatedAt = Math.max(this.now(), issue.updatedAt + 1)
    this.touched()
    this.tell('update', 'Issue', issue.team, this.issueSent(issue), this.urlOf(issue), by, { archivedAt: iso(before) })
  }
  bin(issue: Issue, isIn: boolean, by: string): void {
    this.touched()
    issue.archivedAt = isIn ? this.now() : null
    issue.trashed = isIn
    issue.updatedAt = Math.max(this.now(), issue.updatedAt + 1)
    this.changes.push({ id: uuidOf(`linear/change/${this.around.next()}`), issue: issue.id, at: this.now(), by, what: { trashed: isIn } })
    this.tell(isIn ? 'remove' : 'restore', 'Issue', issue.team, this.issueSent(issue), this.urlOf(issue), by)
  }

  say(issue: Issue, body: string, by: string, { at = this.now(), parent = null, id = uuidOf(`linear/comment/new/${this.around.next()}`) }: { at?: number; parent?: string | null; id?: string } = {}): Comment {
    const comment: Comment = { id, issue: issue.id, parent, body, by, createdAt: at, updatedAt: at, editedAt: null }
    this.comments.push(comment)
    this.touched()
    if (at === this.now()) this.tell('create', 'Comment', issue.team, this.commentSent(comment), this.commentUrl(comment), by)
    if (!this.member(by).app) this.hears(issue, comment)
    return comment
  }
  edit(comment: Comment, body: string, by: string): void {
    this.touched()
    const before = comment.body
    comment.body = body
    comment.updatedAt = comment.editedAt = Math.max(this.now(), comment.updatedAt + 1)
    this.tell('update', 'Comment', this.issue(comment.issue)!.team, this.commentSent(comment), this.commentUrl(comment), by, { body: before })
  }
  unsay(comment: Comment, by: string): void {
    this.touched()
    this.comments.splice(0, this.comments.length, ...this.comments.filter((one) => one !== comment && one.parent !== comment.id))
    this.tell('remove', 'Comment', this.issue(comment.issue)!.team, this.commentSent(comment), this.commentUrl(comment), by)
  }
  commentUrl(comment: Comment): string {
    return `${this.urlOf(this.issue(comment.issue)!)}#comment-${comment.id.slice(0, 8)}`
  }

  // ── Agents ────────────────────────────────────────────────────────────────

  /** "Assigning an issue to an agent sets it as the delegate": the person stays who it is assigned to, and the agent gets a session. */
  private given({ delegate, ...issue }: Issue, by: string): void {
    if (delegate !== null && by !== delegate) this.open(this.issue(issue.id)!, delegate, { creator: by })
  }
  /** Without a comment that it is about, a session gets a thread of its own. */
  open(issue: Issue, app: string, { creator = null, comment = null, source = null }: { creator?: string | null; comment?: Comment | null; source?: Comment | null }): Session {
    const at = this.now()
    const root = comment ?? this.say(issue, `This thread is for an agent session with ${this.member(app).name}.`, app)
    const session: Session = { id: uuidOf(`linear/session/${this.around.next()}`), app, issue: issue.id, comment: root.id, source: source?.id ?? null, creator, status: 'pending', plan: null, links: [], activities: [], createdAt: at, updatedAt: at, endedAt: null, dismissed: null }
    this.sessions.push(session)
    this.touched()
    return session
  }
  /** What a person wrote: in the thread of a session it is for its agent, and elsewhere for the one that it names. */
  private hears(issue: Issue, comment: Comment): void {
    const session = this.sessions.findLast((one) => one.comment === comment.parent && comment.parent !== null)
    if (session) return void this.act(session, { by: comment.by, content: { type: 'prompt', body: comment.body }, source: comment.id })
    const app = this.members.find((one) => one.app && [`https://${SITE}/${WORKSPACE}/profiles/${one.displayName}`, `@${one.displayName}`].some((name) => comment.body.includes(name)))
    if (app && (app.key !== DEV_LINEAR.program || this.programScopes.includes('app:mentionable'))) this.open(issue, app.key, { creator: comment.by, comment: comment.parent === null ? comment : this.comments.find(({ id }) => id === comment.parent)!, source: comment })
  }
  /** "Dismissal stops its work and removes the issue delegate if no other active session needs it". */
  dismiss(session: Session, by: string): void {
    session.dismissed = { by, at: this.now() }
    session.endedAt = session.updatedAt = this.now()
    this.touched()
    const issue = this.issue(session.issue)!
    if (issue.delegate === session.app && !this.sessions.some((one) => one.issue === issue.id && one.app === session.app && one.dismissed === null && one.endedAt === null)) this.change(issue, { delegate: null }, by)
  }
  /** The last thing that was done says how a session stands. */
  act(session: Session, { by, content, source = null, ephemeral = false, signal = null, signalMetadata = null, id = uuidOf(`linear/activity/${this.around.next()}`) }: Pick<Activity, 'by' | 'content'> & Partial<Activity>): Activity {
    const at = this.now()
    // "Thoughts and actions" are seen in the session only
    const said = ['elicitation', 'response', 'error'].includes(content.type) ? this.say(this.issue(session.issue)!, content.body!, by, { parent: session.comment }) : null
    const activity: Activity = { id, by, content, ephemeral, signal, signalMetadata, source: said?.id ?? source, createdAt: at }
    // "ephemeral activities disappear after the next activity"
    session.activities = [...session.activities.filter((one) => !one.ephemeral), activity]
    session.status = signal === 'stop' ? 'stopping' : ({ elicitation: 'awaitingInput', response: 'complete', error: 'error' } as const)[content.type as 'response'] ?? 'active'
    session.updatedAt = at
    session.endedAt = ['complete', 'error'].includes(session.status) ? at : null
    this.touched()
    return activity
  }

  // ── Events ────────────────────────────────────────────────────────────────

  private issueSent(issue: Issue): Record<string, unknown> {
    const state = this.states.find(({ id }) => id === issue.state)!
    const { id, shown: key, name } = this.teamOf(issue.team)
    const labels = issue.labels.map((label) => ({ id: label, name: this.labels.find((one) => one.id === label)!.name }))
    return {
      id: issue.id, createdAt: iso(issue.createdAt), updatedAt: iso(issue.updatedAt), number: issue.number, title: issue.title, description: issue.description, priority: issue.priority, estimate: issue.estimate, dueDate: issue.dueDate, identifier: this.identifier(issue),
      teamId: id, team: { id, key, name }, stateId: state.id, state: { id: state.id, name: state.name, type: state.type }, labelIds: issue.labels, labels, creatorId: this.member(issue.creator).id, ...(issue.assignee !== null && { assigneeId: this.member(issue.assignee).id }), ...(issue.delegate !== null && { delegateId: this.member(issue.delegate).id }), url: this.urlOf(issue),
      previousIdentifiers: issue.former, ...(issue.parent !== null && { parentId: issue.parent }), ...(issue.archivedAt !== null && { archivedAt: iso(issue.archivedAt) }), ...(issue.trashed && { trashed: true }),
    }
  }
  private commentSent(comment: Comment): Record<string, unknown> {
    const issue = this.issue(comment.issue)!
    const { id: teamId, shown: key, name } = this.teamOf(issue.team)
    const by = this.member(comment.by)
    return {
      id: comment.id, createdAt: iso(comment.createdAt), updatedAt: iso(comment.updatedAt), body: comment.body, issueId: comment.issue, userId: by.id, ...(comment.parent !== null && { parentId: comment.parent }),
      issue: { id: issue.id, identifier: this.identifier(issue), title: issue.title, url: this.urlOf(issue), teamId, team: { id: teamId, key, name } }, user: { id: by.id, name: by.name, email: by.email, url: `https://${SITE}/${WORKSPACE}/profiles/${by.displayName}` },
    }
  }
  /** "Linear-Signature": over the bytes of the body, in which the time stands. */
  private tell(action: string, type: 'Issue' | 'Comment', team: string, data: Record<string, unknown>, url: string, by: string, updatedFrom?: Record<string, unknown>): void {
    const { id, name, email, app, displayName } = this.member(by)
    for (const hook of this.hooks) {
      // without a team it is for all public ones
      if (!hook.enabled || !hook.types.includes(type) || (hook.team === null ? this.teamOf(team).isPrivate : hook.team !== team)) continue
      const make = (at: number) => JSON.stringify({
        action, actor: { id, type: app ? 'oauthClient' : 'user', name, ...(!app && { email, url: `https://${SITE}/${WORKSPACE}/profiles/${displayName}` }) }, createdAt: iso(this.now()), data, ...(updatedFrom && { updatedFrom }), url, type, organizationId: uuidOf('linear/workspace'), webhookTimestamp: at, webhookId: hook.id,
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
        issue: this.identifier(one), id: one.id, title: one.title, text: one.description, state: this.states.find(({ id }) => id === one.state)!.name, assignee: one.assignee, delegate: one.delegate, by: one.creator, priority: one.priority, estimate: one.estimate, due: one.dueDate, labels: labelNames(one.labels),
        parent: one.parent === null ? null : this.identifier(this.issue(one.parent)!), project: this.projects.find(({ id }) => id === one.project)?.name ?? null, cycle: this.cycles.find(({ id }) => id === one.cycle)?.number ?? null, in_trash: one.trashed, is_archived: one.archivedAt !== null,
        comments: this.comments.filter(({ issue }) => issue === one.id).map(({ id, body, by, parent }) => ({ id, body, by, parent })), links: this.links.filter(({ issue }) => issue === one.id).map(({ id, url, title }) => ({ id, url, title })),
        relations: this.relations.filter(({ issue }) => issue === one.id).map(({ id, type, related }) => ({ id, type, issue: this.identifier(this.issue(related)!) })),
      })),
      changes: [...this.calls],
      webhooks: this.hooks.map(({ id, url, team, enabled, types }) => ({ id, url, team, enabled, types })),
      sessions: this.sessions.map(({ id, app, issue, comment, status, plan, links, activities }) => ({ id, agent: app, issue: this.identifier(this.issue(issue)!), comment, status, plan, links, activities: activities.map(({ by, content, ephemeral, signal, signalMetadata }) => ({ by, ...content, ephemeral, signal, signalMetadata })) })),
    }
  }
}

// ── Questions and changes ─────────────────────────────────────────────────────

/** Linear keeps a text in a form of its own and writes it as Markdown again, so it comes back with other signs. */
const asKept = (text: string): string => text.replace(/\r\n/g, '\n').split(/(^```[^\n]*\n[\s\S]*?^```$)/m)
  // what stands between two fences is code, and stays as it is
  .map((part, n) => (n % 2 === 1 ? part : part.replace(/^(\s*)[-+] (?=\S)/gm, '$1* ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n'))).join('').trim()

const isDate = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)
type Facts = { [name: string]: unknown }

const orderOf = (value: unknown, other: unknown): number => {
  if (typeof value === 'number') return value - Number(other)
  const at = Date.parse(String(other))
  if (Number.isNaN(at)) throw invalid(`"${String(other).slice(0, 40)}" is no date.`)
  return Date.parse(String(value)) - at
}
const small = (value: unknown): string | undefined => (typeof value === 'string' ? value.toLowerCase() : undefined)
const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
/** What a filter can say of a value. */
const CHECKS: Readonly<Record<string, (value: unknown, other: never) => boolean>> = {
  eq: (value, other) => (/^\d{4}-\d\d-\d\dT/.test(textOf(value) ?? '') ? orderOf(value, other) === 0 : value === other), neq: (value, other) => value !== other, in: (value, other: unknown[]) => other.includes(value), nin: (value, other: unknown[]) => !other.includes(value),
  lt: (value, other) => value !== null && orderOf(value, other) < 0, lte: (value, other) => value !== null && orderOf(value, other) <= 0, gt: (value, other) => value !== null && orderOf(value, other) > 0, gte: (value, other) => value !== null && orderOf(value, other) >= 0,
  null: (value, other) => (value === null) === other,
  eqIgnoreCase: (value, other: string) => small(value) === other.toLowerCase(), neqIgnoreCase: (value, other: string) => small(value) !== other.toLowerCase(),
  startsWith: (value, other: string) => textOf(value)?.startsWith(other) === true, startsWithIgnoreCase: (value, other: string) => small(value)?.startsWith(other.toLowerCase()) === true, notStartsWith: (value, other: string) => !textOf(value)?.startsWith(other),
  endsWith: (value, other: string) => textOf(value)?.endsWith(other) === true, notEndsWith: (value, other: string) => !textOf(value)?.endsWith(other),
  contains: (value, other: string) => textOf(value)?.includes(other) === true, notContains: (value, other: string) => !textOf(value)?.includes(other),
  containsIgnoreCase: (value, other: string) => small(value)?.includes(other.toLowerCase()) === true, notContainsIgnoreCase: (value, other: string) => !small(value)?.includes(other.toLowerCase()), containsIgnoreCaseAndAccent: (value, other: string) => typeof value === 'string' && plainText(value).includes(plainText(other)),
}
/** Whether a value fits what a filter says of it. */
const isLike = (value: unknown, said: Facts): boolean => Object.entries(said).every(([name, other]) => {
  const check = Object.hasOwn(CHECKS, name) ? CHECKS[name] : undefined
  if (!check) throw new Error(`The made-up Linear does not play the comparator "${name}".`)
  return check(value, other as never)
})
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
    return isAt(value) || (value === null && /assignee|delegate|project|cycle|parent/.test(name)) ? fits(value as Facts | null, said as Facts) : isLike(value, said as Facts)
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

interface PageArgs { first?: number | null; last?: number | null; after?: string | null; before?: string | null; includeArchived?: boolean | null; orderBy?: 'createdAt' | 'updatedAt' | null; filter?: Facts | null; sort?: Array<Partial<Record<'createdAt' | 'updatedAt', { order?: 'Ascending' | 'Descending' | null } | null>>> | null }
interface Times { createdAt: number; updatedAt?: number; archivedAt?: number | null }

/** What one account sees and does. */
class Asked {
  constructor(private readonly company: Company, private readonly who: Who, private readonly pageSize: number | null) {}

  private get at() { return this.company }
  private seen(issue: Issue | undefined): issue is Issue {
    return issue !== undefined && this.sees(issue.team)
  }
  /** What the person sees, as far as the key is for it. */
  private sees(team: string): boolean {
    return (this.who.teams?.includes(team) ?? true) && this.at.sees(team, this.who.member)
  }

  // ── What a filter looks at ──
  private readonly userFacts = (key: string | null): Facts | null => {
    if (key === null) return null
    const { id, name, displayName, email, app, active } = this.at.member(key)
    return { id, name, displayName, email, app, active, isMe: key === this.who.member.key }
  }
  private readonly teamFacts = ({ id, shown, name }: Team): Facts => ({ id, key: shown, name })
  private readonly stateFacts = ({ id, name, type, team }: State): Facts => ({ id, name, type, team: this.teamFacts(this.at.teamOf(team)) })
  private readonly labelFacts = ({ id, name, isGroup, team }: Label): Facts => ({ id, name, isGroup, team: team === null ? null : this.teamFacts(this.at.teamOf(team)) })
  private readonly projectFacts = ({ id, name, slugId, teams }: Project): Facts => ({ id, name, slugId, accessibleTeams: teams.map((key) => this.teamFacts(this.at.teamOf(key))) })
  private readonly cycleFacts = ({ id, number, name, startsAt, endsAt, team }: Cycle): Facts => ({ id, number, name, isActive: startsAt <= this.at.now() && this.at.now() < endsAt, isNext: this.at.nextCycle(team) === id, team: this.teamFacts(this.at.teamOf(team)) })
  /** Each is worked out when a filter asks for it: a list is looked through whole. */
  private readonly issueFacts = (issue: Issue): Facts => {
    const { at, userFacts, issueFacts, stateFacts, teamFacts, labelFacts, projectFacts, cycleFacts, commentFacts } = this
    return {
      id: issue.id, number: issue.number, title: issue.title, priority: issue.priority, dueDate: issue.dueDate,
      get createdAt() { return iso(issue.createdAt) }, get updatedAt() { return iso(issue.updatedAt) },
      get state() { return stateFacts(at.states.find(({ id }) => id === issue.state)!) }, get team() { return teamFacts(at.teamOf(issue.team)) },
      get assignee() { return userFacts(issue.assignee) }, get delegate() { return userFacts(issue.delegate) }, get creator() { return userFacts(issue.creator) }, get labels() { return issue.labels.map((id) => labelFacts(at.labels.find((one) => one.id === id)!)) },
      get project() { return ((found) => (found ? projectFacts(found) : null))(at.projects.find(({ id }) => id === issue.project)) }, get cycle() { return ((found) => (found ? cycleFacts(found) : null))(at.cycles.find(({ id }) => id === issue.cycle)) },
      get parent() { return issue.parent === null ? null : issueFacts(at.issue(issue.parent)!) }, get comments() { return at.commentsOf(issue.id).map(commentFacts) },
    }
  }
  private readonly commentFacts = ({ id, body, createdAt, updatedAt, issue, by }: Comment): Facts => {
    const { at, issueFacts, userFacts } = this
    return { id, body, get createdAt() { return iso(createdAt) }, get updatedAt() { return iso(updatedAt) }, get issue() { return issueFacts(at.issue(issue)!) }, get user() { return userFacts(by) } }
  }

  /** One page of a list, the newest first. `name`: its order is kept until something changes. */
  private list<T extends { id: string }>(from: readonly T[] | (() => readonly T[]), view: (one: T) => unknown, facts: (one: T) => Facts, times: (one: T) => Times = () => ({ createdAt: 0 }), name?: string) {
    return (args: PageArgs) => {
      if (args.last != null || args.before != null) throw new Error('The made-up Linear does not play "last" and "before".')
      const first = args.first ?? USUAL_ENTRIES
      if (first < 1 || first > MOST_ENTRIES) throw invalid(`first must not be greater than ${MOST_ENTRIES}`)
      const size = Math.min(first, this.pageSize ?? first)
      const by = (args.sort ?? []).flatMap((one) => Object.entries(one).flatMap(([field, how]) => (how == null ? [] : [{ field: field as 'createdAt' | 'updatedAt', up: how.order !== 'Descending' }])))
      if (by.length === 0) by.push({ field: args.orderBy ?? 'createdAt', up: false })
      const order = (a: T, b: T): number => by.reduce((found, { field, up }) => found || ((times(a)[field] ?? 0) - (times(b)[field] ?? 0)) * (up ? 1 : -1), 0)
      const { filter, includeArchived } = args
      const make = () => {
        const all = typeof from === 'function' ? from() : from
        return { all, rows: all.filter((one) => (includeArchived === true || (times(one).archivedAt ?? null) === null) && (filter == null || fits(facts(one), filter))).sort(order) }
      }
      // whether a cycle is the one of now changes by itself
      const what = name === undefined ? null : JSON.stringify([name, this.who.member.key, this.who.teams, by, includeArchived, filter])
      const { all, rows } = what === null || what.includes('"cycle"') ? make() : this.at.keep(what, make)
      let start = 0
      if (args.after != null) {
        const last = all.findIndex(({ id }) => id === args.after)
        if (last < 0) throw invalid('after is no cursor of this list')
        // a cursor is a place in the order: it stays one when its entry fits the filter no more
        const isBehind = (one: T) => order(one, all[last]!) > 0 || (order(one, all[last]!) === 0 && all.indexOf(one) > last)
        const place = rows.indexOf(all[last]!)
        start = place >= 0 ? place + 1 : rows.findIndex(isBehind)
        if (start < 0) start = rows.length
      }
      const { part, next } = pageOf(rows, start, size)
      return { nodes: part.map(view), pageInfo: { hasNextPage: next !== null, hasPreviousPage: start > 0, startCursor: part[0]?.id ?? null, endCursor: part.at(-1)?.id ?? null }, totalCount: rows.length }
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
    teams: this.list(() => this.at.teams.filter(({ key }) => one.teams.includes(key) && this.sees(key)), this.team, this.teamFacts),
  })
  private readonly cycle = (one: Cycle): unknown => ({ ...one, startsAt: iso(one.startsAt), endsAt: iso(one.endsAt), isActive: this.cycleFacts(one).isActive, team: () => this.team(this.at.teamOf(one.team)) })
  private readonly team = (one: Team): unknown => {
    const { at } = this
    return {
      id: one.id, key: one.shown, name: one.name, description: one.description, private: one.isPrivate, triageEnabled: one.triage, cyclesEnabled: one.key === 'ENG', issueEstimationType: ['OPS', 'PAY'].includes(one.key) ? 'notUsed' : 'fibonacci',
      // one in the trash is archived too
      issueCount: ({ includeArchived }: { includeArchived?: boolean | null }) => at.issues.filter(({ team, archivedAt }) => team === one.key && (includeArchived === true || archivedAt === null)).length,
      states: this.list(at.states.filter(({ team }) => team === one.key), this.state, this.stateFacts), members: this.list(at.members.filter(({ key }) => one.members.has(key)), ({ key }) => this.user(key), ({ key }) => this.userFacts(key)!),
      labels: this.list(at.labels.filter(({ team }) => team === one.key || team === null), this.label, this.labelFacts), projects: this.list(at.projects.filter(({ teams }) => teams.includes(one.key)), this.project, this.projectFacts), cycles: this.list(at.cycles.filter(({ team }) => team === one.key), this.cycle, this.cycleFacts),
    }
  }
  private readonly link = (one: Link): unknown => ({ ...one, createdAt: iso(one.createdAt), updatedAt: iso(one.createdAt), creator: () => this.person(one.by), issue: () => this.issue(this.at.issue(one.issue)!), sourceType: null })
  private readonly relation = (one: Relation): unknown => ({ id: one.id, type: one.type, createdAt: iso(one.createdAt), issue: () => this.issue(this.at.issue(one.issue)!), relatedIssue: () => this.issue(this.at.issue(one.related)!) })
  private readonly comment = (one: Comment): unknown => ({
    ...one, createdAt: iso(one.createdAt), updatedAt: iso(one.updatedAt), editedAt: iso(one.editedAt), resolvedAt: null, url: this.at.commentUrl(one), user: () => this.person(one.by), botActor: () => this.bot(one.by), externalUser: null,
    parentId: one.parent, parent: () => (one.parent === null ? null : this.comment(this.at.comments.find(({ id }) => id === one.parent)!)), issueId: one.issue, issue: () => this.issue(this.at.issue(one.issue)!),
    agentSession: () => ((found) => (found ? this.session(found) : null))(this.at.sessions.findLast(({ comment }) => comment === one.id)),
  })
  private readonly activity = (one: Activity): unknown => ({
    ...one, agentSession: () => this.session(this.at.sessions.find(({ activities }) => activities.includes(one))!), createdAt: iso(one.createdAt), updatedAt: iso(one.createdAt), user: () => this.user(one.by), sourceComment: () => this.commentAt(one.source),
    content: { ...one.content, __typename: `AgentActivity${one.content.type[0]!.toUpperCase()}${one.content.type.slice(1)}Content` },
  })
  private commentAt(id: string | null): unknown {
    const found = id === null ? undefined : this.at.comments.find((one) => one.id === id)
    return found ? this.comment(found) : null
  }
  private readonly session = (one: Session): unknown => ({
    id: one.id, createdAt: iso(one.createdAt), updatedAt: iso(one.updatedAt), endedAt: iso(one.endedAt), dismissedAt: iso(one.dismissed?.at ?? null), dismissedBy: () => (one.dismissed ? this.user(one.dismissed.by) : null), plan: one.plan, externalLinks: one.links, url: `${this.at.urlOf(this.at.issue(one.issue)!)}#agent-session-${one.id.slice(0, 8)}`,
    status: ['pending', 'active'].includes(one.status) && this.at.now() - one.updatedAt > STALE_MS ? 'stale' : one.status,
    appUser: () => this.user(one.app), creator: () => this.user(one.creator), issue: () => this.issue(this.at.issue(one.issue)!), comment: () => this.commentAt(one.comment), sourceComment: () => this.commentAt(one.source),
    activities: this.list(one.activities, this.activity, ({ id }) => ({ id }), ({ createdAt }) => ({ createdAt })),
  })
  private readonly changed = (one: Change): unknown => {
    const { what } = one
    const { at } = this
    const labels = (ids: unknown) => (Array.isArray(ids) ? ids.map((id) => this.label(at.labels.find((label) => label.id === id)!)) : null)
    const shown = <T>(value: unknown, view: (value: T) => unknown) => (value === undefined || value === null ? null : view(value as T))
    const both = <T>(field: string, view: (value: T) => unknown) => ({ [`from${field}`]: () => shown(what[`from${field}`], view), [`to${field}`]: () => shown(what[`to${field}`], view) })
    return {
      id: one.id, createdAt: iso(one.at), updatedAt: iso(one.at), actorId: at.member(one.by).id, actor: () => this.person(one.by), botActor: () => this.bot(one.by), issue: () => this.issue(at.issue(one.issue)!),
      ...both<string>('State', (id) => this.state(at.states.find((state) => state.id === id)!)), ...both<string>('Assignee', this.user), ...both<string>('Delegate', this.user), ...both<string>('Parent', (id) => this.issue(at.issue(id)!)), ...both<string>('Project', (id) => this.project(at.projects.find((project) => project.id === id)!)),
      ...both<string>('Cycle', (id) => this.cycle(at.cycles.find((cycle) => cycle.id === id)!)), ...both<string>('Team', (key) => this.team(at.teamOf(key))), ...both('Title', String), ...both('Priority', Number), ...both('Estimate', Number), ...both('DueDate', String),
      addedLabels: () => labels(what.added), removedLabels: () => labels(what.removed), addedLabelIds: what.added ?? null, removedLabelIds: what.removed ?? null, updatedDescription: what.description === true, archived: null, trashed: what.trashed ?? null,
    }
  }
  private readonly issue = (one: Issue): unknown => {
    const { at } = this
    const commentTimes = ({ createdAt, updatedAt }: Comment) => ({ createdAt, updatedAt })
    return {
      ...one, identifier: at.identifier(one), url: at.urlOf(one), priorityLabel: PRIORITIES[one.priority], createdAt: iso(one.createdAt), updatedAt: iso(one.updatedAt), archivedAt: iso(one.archivedAt), completedAt: iso(one.completedAt), canceledAt: iso(one.canceledAt), startedAt: iso(one.startedAt),
      trashed: one.trashed || null, addedToTeamAt: iso(one.addedAt), projectMilestone: one.milestone === null ? null : { id: uuidOf(`linear/milestone/${one.milestone}`), name: one.milestone }, delegate: () => this.user(one.delegate), previousIdentifiers: one.former, labelIds: one.labels, state: () => this.state(at.states.find(({ id }) => id === one.state)!), team: () => this.team(at.teamOf(one.team)), assignee: () => this.user(one.assignee), creator: () => this.person(one.creator), botActor: () => this.bot(one.creator),
      project: () => (one.project === null ? null : this.project(at.projects.find(({ id }) => id === one.project)!)), cycle: () => (one.cycle === null ? null : this.cycle(at.cycles.find(({ id }) => id === one.cycle)!)), parent: () => ((above) => (this.seen(above) ? this.issue(above) : null))(one.parent === null ? undefined : at.issue(one.parent)),
      labels: this.list(one.labels.map((id) => at.labels.find((label) => label.id === id)!), this.label, this.labelFacts), children: this.list(() => at.below(one.id).filter((child) => this.seen(child)), this.issue, this.issueFacts, (child) => child),
      comments: this.list(() => at.commentsOf(one.id), this.comment, this.commentFacts, commentTimes), attachments: this.list(() => at.linksOf(one.id), this.link, ({ id, url }) => ({ id, url }), ({ createdAt }) => ({ createdAt })),
      relations: this.list(() => at.relations.filter((relation) => relation.issue === one.id && this.seen(at.issue(relation.related))), this.relation, ({ id }) => ({ id })), inverseRelations: this.list(() => at.relations.filter((relation) => relation.related === one.id && this.seen(at.issue(relation.issue))), this.relation, ({ id }) => ({ id })),
      history: this.list(() => at.changesOf(one.id), this.changed, ({ id }) => ({ id }), (change) => ({ createdAt: change.at })),
    }
  }

  // ── What somebody can ask ──
  private issueNamed(ref: string): Issue {
    const found = this.at.issue(ref)
    if (!this.seen(found)) throw notFound('Issue')
    return found
  }
  private sessionNamed(id: string): Session {
    const found = this.at.sessions.find((one) => one.id === id)
    if (!found || !this.seen(this.at.issue(found.issue))) throw notFound('AgentSession')
    return found
  }
  /** "Only workspace admins, or OAuth applications with the admin scope": a program that signs in for itself has none. */
  private administers(): void {
    if (this.who.member.app || !ADMINS.includes(this.who.member.key) || !this.who.scopes.includes('admin')) throw new No('Invalid role: admin required', 'FORBIDDEN', 'You need to be an admin of the workspace to do this.', 403)
  }
  private hookNamed(id: string): Hook {
    this.administers()
    const found = this.at.hooks.find((one) => one.id === id)
    if (!found) throw notFound('Webhook')
    return found
  }
  private readonly hook = (one: Hook): unknown => ({ id: one.id, url: one.url, label: one.label, enabled: one.enabled, allPublicTeams: one.team === null, resourceTypes: one.types, team: () => (one.team === null ? null : this.team(this.at.teamOf(one.team))) })
  private commentNamed(id: string): Comment {
    const found = this.at.comments.find((one) => one.id === id)
    if (!found || !this.seen(this.at.issue(found.issue))) throw notFound('Comment')
    return found
  }
  readonly questions = {
    viewer: () => this.user(this.who.member.key),
    organization: () => ({ id: uuidOf('linear/workspace'), name: 'Acme', urlKey: WORKSPACE }),
    issue: ({ id }: { id: string }) => this.issue(this.issueNamed(id)),
    issues: (args: PageArgs) => this.list(() => this.at.issues.filter((one) => this.seen(one)), this.issue, this.issueFacts, (one) => one, 'issues')(args),
    searchIssues: ({ term, includeComments, ...args }: PageArgs & { term: string; includeComments?: boolean | null }) => {
      const words = plainText(term).split(/\s+/).filter((word) => word !== '')
      if (words.length === 0) throw invalid('term should not be empty')
      const from = this.at.now() - INDEX_MS
      const textOf = (one: Issue) => plainText([this.at.identifier(one), one.title, one.description ?? '', ...(includeComments === true ? this.at.comments.filter(({ issue }) => issue === one.id).map(({ body }) => body) : [])].join('\n'))
      return this.list(this.at.issues.filter((one) => this.seen(one) && one.updatedAt <= from && words.every((word) => textOf(one).includes(word))), this.issue, this.issueFacts, (one) => one)(args)
    },
    team: ({ id }: { id: string }) => {
      const found = this.at.teams.find((one) => one.id === id || one.shown === id)
      if (!found || !this.sees(found.key)) throw notFound('Team')
      return this.team(found)
    },
    teams: (args: PageArgs) => this.list(this.at.teams.filter(({ key }) => this.sees(key)), this.team, this.teamFacts)(args),
    comment: ({ id }: { id?: string | null }) => this.comment(this.commentNamed(id ?? '')),
    comments: (args: PageArgs) => this.list(() => this.at.comments.filter(({ issue }) => this.seen(this.at.issue(issue))), this.comment, this.commentFacts, ({ createdAt, updatedAt }) => ({ createdAt, updatedAt }), 'comments')(args),
    user: ({ id }: { id: string }) => {
      const found = id === 'me' ? this.who.member : this.at.members.find((one) => one.id === id)
      if (!found) throw notFound('User')
      return this.user(found.key)
    },
    // "By default only returns active users"
    users: ({ includeDisabled, ...args }: PageArgs & { includeDisabled?: boolean | null }) => this.list(this.at.members.filter(({ active }) => active || includeDisabled === true), ({ key }) => this.user(key), ({ key }) => this.userFacts(key)!)(args),
    projects: (args: PageArgs) => this.list(this.at.projects.filter(({ teams }) => teams.some((key) => this.sees(key))), this.project, this.projectFacts)(args),
    issueLabels: (args: PageArgs) => this.list(this.at.labels.filter(({ team }) => team === null || this.sees(team)), this.label, this.labelFacts)(args),
    workflowStates: (args: PageArgs) => this.list(this.at.states.filter(({ team }) => this.sees(team)), this.state, this.stateFacts)(args),
    cycles: (args: PageArgs) => this.list(this.at.cycles.filter(({ team }) => this.sees(team)), this.cycle, this.cycleFacts)(args),
    attachments: (args: PageArgs) => this.list(this.at.links.filter(({ issue }) => this.seen(this.at.issue(issue))), this.link, ({ id, url }) => ({ id, url }), ({ createdAt }) => ({ createdAt }))(args),
    webhook: ({ id }: { id: string }) => this.hook(this.hookNamed(id)),
    agentSession: ({ id }: { id: string }) => this.session(this.sessionNamed(id)),
    agentSessions: (args: PageArgs) => this.list(this.at.sessions.filter(({ issue }) => this.seen(this.at.issue(issue))), this.session, ({ id }) => ({ id }), ({ createdAt, updatedAt }) => ({ createdAt, updatedAt }))(args),
    agentActivities: (args: PageArgs) => {
      const all = this.at.sessions.filter(({ issue }) => this.seen(this.at.issue(issue))).flatMap((session) => session.activities.map((one) => ({ one, session, id: one.id })))
      return this.list(all, ({ one }) => this.activity(one), ({ one, session }) => ({ id: one.id, agentSessionId: session.id, type: one.content.type, createdAt: iso(one.createdAt), updatedAt: iso(one.createdAt) }), ({ one }) => ({ createdAt: one.createdAt, updatedAt: one.createdAt }))(args)
    },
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
    const [title, description, state, assignee, parent, project, cycle, due, delegate] = ['title', 'description', 'stateId', 'assigneeId', 'parentId', 'projectId', 'cycleId', 'dueDate', 'delegateId'].map(given)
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
      // "The app is set as the delegate, not the assignee"
      if (values.assignee !== null && at.member(values.assignee).app) throw invalid('assigneeId: an app user can only be the delegate of an issue')
      if (values.assignee !== null && !at.sees(team, { key: values.assignee })) throw invalid('assigneeId: this user has no access to the team')
    }
    if (delegate !== undefined) {
      values.delegate = delegate === null ? null : one(at.members, delegate, 'User', ({ active, app }) => active && app).key
      if (values.delegate !== null && (!at.programScopes.includes('app:assignable') || !at.sees(team, { key: values.delegate }))) throw invalid('delegateId: this app cannot be given issues')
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
      if (!team || !this.sees(team.key)) throw notFound('Team')
      const id = this.newId(input.id, this.at.issues.some((one) => one.id === input.id), 'Issue')
      return this.done({ issue: this.issue(this.at.add(team.key, this.valuesIn(input, team.key, null) as NewValues & { title: string }, this.own, this.at.now(), id)) })
    },
    issueUpdate: ({ id, input }: { id: string; input: Facts }) => {
      this.may('issues:create')
      const issue = this.issueNamed(id)
      const team = input.teamId === undefined || input.teamId === null ? undefined : this.at.teams.find((one) => one.id === input.teamId)
      if (input.teamId != null && (!team || !this.sees(team.key))) throw notFound('Team')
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
      if (comment.by !== this.own && !ADMINS.includes(this.own)) throw forbidden('Only the author or an admin can delete a comment.')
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
      this.at.touched()
      return this.done({ attachment: this.link(link) })
    },
    attachmentDelete: ({ id }: { id: string }) => {
      this.may()
      const place = this.at.links.findIndex((one) => one.id === id && this.seen(this.at.issue(one.issue)))
      if (place < 0) throw notFound('Attachment')
      this.at.links.splice(place, 1)
      this.at.touched()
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
    issueLabelCreate: ({ input }: { input: { id?: string; name: string; teamId?: string | null; parentId?: string | null; isGroup?: boolean | null } }) => {
      this.may()
      const name = input.name.trim()
      if (name === '') throw invalid('name should not be empty')
      const team = input.teamId == null ? null : (this.at.teams.find(({ id }) => id === input.teamId) ?? null)
      if (input.teamId != null && (!team || !this.sees(team.key))) throw notFound('Team')
      const parent = input.parentId == null ? null : this.at.labels.find(({ id }) => id === input.parentId)
      if (parent === undefined || (parent && !parent.isGroup)) throw notFound('IssueLabel')
      if (this.at.labels.some((one) => one.name.toLowerCase() === name.toLowerCase() && (one.team === null || team === null || one.team === team.key))) throw new No('duplicate label name', 'INPUT_ERROR', `The label "${name}" exists already.`)
      const label: Label = { id: this.newId(input.id, this.at.labels.some(({ id }) => id === input.id), 'IssueLabel'), name, isGroup: input.isGroup === true, parent: parent?.id ?? null, team: team?.key ?? null }
      this.at.labels.push(label)
      this.at.touched()
      return this.done({ issueLabel: this.label(label) })
    },
    webhookCreate: ({ input }: { input: { id?: string; url: string; label?: string | null; secret?: string | null; teamId?: string | null; allPublicTeams?: boolean | null; enabled?: boolean | null; resourceTypes: string[] } }) => {
      this.administers()
      if (!isHookUrl(input.url)) throw invalid('url must be a URL address with https')
      const team = input.teamId == null ? null : (this.at.teams.find(({ id }) => id === input.teamId) ?? null)
      if (input.teamId != null && (!team || !this.sees(team.key))) throw notFound('Team')
      if (team === null && input.allPublicTeams !== true) throw invalid('Either teamId or allPublicTeams must be set')
      const unknown = input.resourceTypes.find((type) => !RESOURCES.includes(type))
      if (input.resourceTypes.length === 0 || unknown !== undefined) throw invalid(`resourceTypes: ${unknown ?? 'at least one'} is wrong`)
      if (this.at.hooks.some((one) => one.url === input.url && one.team === (team?.key ?? null))) throw new No('conflict on insert of Webhook: url is not unique', 'INPUT_ERROR', 'There is a webhook with this address already.')
      const hook: Hook = { id: this.newId(input.id, this.at.hooks.some(({ id }) => id === input.id), 'Webhook'), url: input.url, label: input.label ?? null, secret: input.secret ?? idOf('lin_wh_', String(this.at.around.next()), 24), team: team?.key ?? null, enabled: input.enabled !== false, types: input.resourceTypes }
      this.at.hooks.push(hook)
      return this.done({ webhook: this.hook(hook) })
    },
    webhookUpdate: ({ id, input }: { id: string; input: { url?: string | null; label?: string | null; secret?: string | null; enabled?: boolean | null; resourceTypes?: string[] | null } }) => {
      const hook = this.hookNamed(id)
      if (input.url != null && !isHookUrl(input.url)) throw invalid('url must be a URL address with https')
      Object.assign(hook, { ...(input.url != null && { url: input.url }), ...(input.label !== undefined && { label: input.label }), ...(input.secret != null && { secret: input.secret }), ...(input.enabled != null && { enabled: input.enabled }), ...(input.resourceTypes != null && { types: input.resourceTypes }) })
      return this.done({ webhook: this.hook(hook) })
    },
    webhookDelete: ({ id }: { id: string }) => {
      this.at.hooks.splice(this.at.hooks.indexOf(this.hookNamed(id)), 1)
      return this.done({ entityId: id })
    },
    agentSessionCreateOnIssue: ({ input }: { input: { issueId: string; externalLink?: string | null; externalUrls?: Array<{ label: string; url: string }> | null } }) => {
      this.isAgent()
      const session = this.at.open(this.issueNamed(input.issueId), this.own, {})
      this.linked(session, input)
      return this.done({ agentSession: this.session(session) })
    },
    agentSessionCreateOnComment: ({ input }: { input: { commentId: string; externalLink?: string | null; externalUrls?: Array<{ label: string; url: string }> | null } }) => {
      this.isAgent()
      const comment = this.commentNamed(input.commentId)
      // "The root comment that this session will be associated with"
      if (comment.parent !== null) throw invalid('commentId must be the first comment of a thread')
      const session = this.at.open(this.at.issue(comment.issue)!, this.own, { comment })
      this.linked(session, input)
      return this.done({ agentSession: this.session(session) })
    },
    agentSessionUpdate: ({ id, input }: { id: string; input: { externalLink?: string | null; externalUrls?: Array<{ label: string; url: string }> | null; addedExternalUrls?: Array<{ label: string; url: string }> | null; removedExternalUrls?: string[] | null; plan?: unknown } }) => {
      const session = this.ownSession(id)
      if (input.plan !== undefined) {
        const steps = input.plan
        if (steps !== null && !(Array.isArray(steps) && steps.length > 0 && steps.length <= 100 && steps.every((one) => isRecord(one) && typeof one.content === 'string' && one.content !== '' && STEPS.includes(String(one.status)) && Object.keys(one).length === 2))) {
          throw invalid('plan is a list of 1 to 100 steps { content, status: pending | inProgress | completed | canceled }')
        }
        session.plan = steps as unknown[] | null
      }
      this.linked(session, input)
      session.updatedAt = this.at.now()
      return this.done({ agentSession: this.session(session) })
    },
    agentActivityCreate: ({ input }: { input: { id?: string; agentSessionId: string; content: Record<string, unknown>; ephemeral?: boolean | null; signal?: string | null; signalMetadata?: unknown } }) => {
      const session = this.ownSession(input.agentSessionId)
      const { type, ...rest } = input.content
      const fields = Object.hasOwn(CONTENTS, String(type)) ? CONTENTS[String(type)]! : null
      if (!fields) throw invalid(`content.type is one of ${Object.keys(CONTENTS).join(', ')}`)
      if (Object.keys(rest).some((name) => !(name in fields)) || Object.entries(fields).some(([name, isNeeded]) => (rest[name] == null ? isNeeded : typeof rest[name] !== 'string' || rest[name] === ''))) throw invalid(`content of "${type}" has ${Object.keys(fields).join(', ')}`)
      if (input.ephemeral === true && !['thought', 'action'].includes(String(type))) throw invalid('Only a thought or an action can be ephemeral')
      const { signal = null, signalMetadata = null } = input
      if (signal === 'stop' || signal === 'continue') throw invalid(`The signal ${signal} comes from a person`)
      if (signal !== null && type !== 'elicitation') throw invalid(`The signal ${signal} goes with an elicitation only`)
      const options = isRecord(signalMetadata) ? signalMetadata.options : null
      if (signal === 'select' && !(Array.isArray(options) && options.length > 0 && options.every((one) => isRecord(one) && typeof one.value === 'string' && one.value !== ''))) throw invalid('signalMetadata.options is a list of { label, value }')
      const id = this.newId(input.id, this.at.sessions.some(({ activities }) => activities.some((one) => one.id === input.id)), 'AgentActivity')
      return this.done({ agentActivity: this.activity(this.at.act(session, { id, by: this.own, content: input.content as unknown as Content, ephemeral: input.ephemeral === true, signal, signalMetadata })) })
    },
  }

  /** Only a program that may be given issues, or be named, has sessions. */
  private isAgent(): void {
    this.may()
    if (!this.who.member.app || !AGENT_SCOPES.some((scope) => this.who.scopes.includes(scope))) throw forbidden('Only an app with the scope app:assignable or app:mentionable has agent sessions.')
  }
  private ownSession(id: string): Session {
    this.isAgent()
    const session = this.sessionNamed(id)
    if (session.app !== this.own) throw forbidden('This is the session of another agent.')
    return session
  }
  private linked(session: Session, { externalLink, externalUrls, addedExternalUrls, removedExternalUrls }: { externalLink?: string | null; externalUrls?: Session['links'] | null; addedExternalUrls?: Session['links'] | null; removedExternalUrls?: string[] | null }): void {
    if (externalUrls != null && (addedExternalUrls != null || removedExternalUrls != null)) throw invalid('externalUrls cannot be combined with addedExternalUrls or removedExternalUrls')
    const links = [...(externalUrls ?? session.links.filter(({ url }) => !removedExternalUrls?.includes(url))), ...(addedExternalUrls ?? []), ...(externalLink != null ? [{ label: 'Open', url: externalLink }] : [])]
    if (links.some(({ url, label }) => !/^https?:\/\/\S+$/.test(url) || label.trim() === '')) throw invalid('externalUrls: each has a label and the address of a page')
    if (new Set(links.map(({ url }) => url)).size < links.length) throw invalid('externalUrls: each address stands there once')
    session.links = links
  }
}

/** What a webhook can tell of; the made-up one tells of the first two. */
const RESOURCES = ['Issue', 'Comment', 'IssueLabel', 'IssueAttachment', 'Reaction', 'Project', 'ProjectUpdate', 'Document', 'Initiative', 'InitiativeUpdate', 'Cycle', 'Customer', 'CustomerNeed', 'User', 'IssueRelation']
const STEPS = ['pending', 'inProgress', 'completed', 'canceled']
/** What an agent can say, and with which fields; true: it needs the field. */
const CONTENTS: Readonly<Record<string, Readonly<Record<string, boolean>>>> = { thought: { body: true }, elicitation: { body: true }, response: { body: true }, error: { body: true }, action: { action: true, parameter: true, result: false } }
/** Linear reaches public addresses with https only. This one also reaches the machine that it runs on. */
const isHookUrl = (text: string): boolean => {
  const { protocol, hostname } = URL.canParse(text) ? new URL(text) : { protocol: '', hostname: '' }
  return protocol === 'https:' || (protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname))
}

export function createLinear(around: Around): AppService {
  const { limits, now } = around
  const signIn = new DeskSignIn(now, { system: 'linear', title: 'Linear', clientId: DEV_LINEAR.clientId, clientSecret: DEV_LINEAR.clientSecret, scopes: [...SCOPES, ...AGENT_SCOPES], between: ',', lasts: 86_400, replacesRefresh: true, itself: 'olivia', asksItself: (field) => {
    if (!signsInItself) return { error: 'Error', why: 'Client does not support the client_credentials grant type' }
    return (field('scope') ?? '').split(',').includes('admin') ? { error: 'invalid_scope', why: 'The scope admin is for people only' } : null
  } })
  /** Whether "client credentials" are turned on for the program. */
  let signsInItself = true
  /** Personal keys that a person has narrowed down: to scopes, and to teams. */
  const keys = new Map<string, { person: string; scopes: string[]; teams: string[] | null }>()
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
    const narrow = keys.get(given)
    if (narrow) return { member: here().member(narrow.person), scopes: narrow.scopes, teams: narrow.teams, way: 'key' }
    const isKey = signIn.who({ headers: { authorization: `Bearer ${given}` } })
    if (typeof isKey !== 'string' && PEOPLE.some(({ key }) => deskToken('linear', key) === given)) return { member: here().member(isKey.person.key), scopes: SCOPES, teams: null, way: 'key' }
    if (token === null || PEOPLE.some(({ key }) => deskToken('linear', key) === token)) return null
    const found = signIn.who({ headers })
    if (typeof found === 'string') return null
    return { member: here().member(ofProgram.has(token) ? DEV_LINEAR.program : found.person.key), scopes: found.scopes, teams: null, way: 'program' }
  }

  async function atToken(call: AppCall): Promise<Answer> {
    const isProgram = Buffer.from(call.body).toString().includes('client_credentials')
    const answer = await signIn.token(call)
    if (!isRecord(answer.body) || typeof answer.body.access_token !== 'string') return answer
    if (isProgram) {
      const token = answer.body.access_token
      const scopesOf = (one: string) => {
        const found = signIn.who({ headers: { authorization: `Bearer ${one}` } })
        return typeof found === 'string' ? '' : found.scopes.toSorted().join(',')
      }
      // "Requesting a token with different scopes" ends the ones before
      for (const one of ofProgram) {
        if (scopesOf(one) === scopesOf(token)) continue
        signIn.grants.end(one)
        ofProgram.delete(one)
      }
      ofProgram.add(token)
      here().programScopes = scopesOf(token).split(',')
    }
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
  /** By what people read today. */
  const teamIn = (input: Input, usual?: string): string => {
    const shown = maybeText(input, 'team')
    const found = here().teams.find((one) => (shown === undefined ? one.key === usual : one.shown === shown))
    if (!found) throw new BadCommand(`team is one of ${here().teams.map((one) => one.shown).join(', ')}`)
    return found.key
  }
  const who = (input: Input, usual: string): string => (input.person === DEV_LINEAR.program ? DEV_LINEAR.program : personOf(input.person ?? usual).key)
  /** Only a program that asked for it can be given an issue. */
  const agentIn = (value: unknown): string | null => {
    if (value === null) return null
    if (value !== DEV_LINEAR.program) throw new BadCommand(`agent is ${DEV_LINEAR.program}, or null`)
    if (!here().programScopes.includes('app:assignable')) throw new BadCommand(`${DEV_LINEAR.program} cannot be given issues: it has not signed in with the scope app:assignable`)
    return DEV_LINEAR.program
  }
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
      ...(input.assignee !== undefined && { assignee: input.assignee === null ? null : personOf(input.assignee).key }), ...(input.agent !== undefined && { delegate: agentIn(input.agent) }), ...(input.milestone !== undefined && { milestone: input.milestone === null ? null : textIn(input, 'milestone') }), ...(input.labels !== undefined && { labels: listIn(input, 'labels').map((one) => named(labels, one, 'labels')) }), ...(typeof input.priority === 'number' && { priority: input.priority }),
      ...(input.due !== undefined && { dueDate: input.due as string | null }), ...(input.estimate !== undefined && { estimate: input.estimate as number | null }), ...(input.parent !== undefined && { parent: input.parent === null ? null : issueIn(input, 'parent').id }),
      ...(typeof input.cycle === 'number' && { cycle: cycles.find((one) => one.team === team && one.number === input.cycle)?.id ?? null }),
    }
  }
  const VALUES = ['title', 'text', 'state', 'assignee', 'agent', 'labels', 'priority', 'due', 'estimate', 'parent', 'project', 'milestone', 'cycle']
  const VALUES_SAID = '"text"?, "state"?: "Todo", "assignee"?: "mia", "agent"?: "acme-agents", "labels"?: ["Bug"], "priority"?: 1, "due"?, "estimate"?, "parent"?: "ENG-1", "project"?, "cycle"?: 12'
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
      notPlayed: ['documents, initiatives, project updates, customers and releases', 'templates, and what a team does by itself, such as closing an old issue', 'the upload of a file', "the webhook of an app itself, with its AgentSessionEvent: an agent finds its sessions by asking", 'changes in the history that are put together', 'an old refresh token that is taken once more for 30 minutes'],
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
        { what: 'A webhook made, seen or deleted by somebody who is no administrator, by a key without the scope admin, or by a program', answer: '200 with errors: FORBIDDEN', document: `${DOCS}/webhooks` },
        { what: 'A webhook without a team and without allPublicTeams, for something that is not told, with an address that is not https, or a second one with the same address', answer: '200 with errors', document: `${DOCS}/webhooks` },
        { what: 'A program that signs in for itself, when that is turned off for it', answer: '400 "Client does not support the client_credentials grant type"', document: `${DOCS}/oauth-2-0-authentication#client-credentials-tokens` },
        { what: 'A token of a program after it asked for one with other scopes', answer: '401', document: `${DOCS}/oauth-2-0-authentication#client-credentials-tokens` },
        { what: 'A program as the person who has an issue, or as its agent without the scope app:assignable', answer: '200 with errors: INVALID_INPUT', document: `${DOCS}/agents` },
        { what: 'What an agent says without a session of its own, in a form that is none, or with a signal that does not go with it', answer: '200 with errors', document: `${DOCS}/agent-interaction` },
        { what: 'A second label with a name that the team or the workspace has', answer: '200 with errors: "duplicate label name"', document: 'https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql' },
        { what: 'A file without the sign-in', answer: '401', document: `${DOCS}/file-storage-authentication` },
      ],
    },
    commands: Object.fromEntries(Object.entries({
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
      restore: { takes: '{ "issue": "ENG-3", "person"?: "eddie" } takes it out of the trash again', run: (input) => (onlyFields(input, 'issue', 'person'), here().bin(issueIn(input), false, who(input, 'eddie'))) },
      archive: {
        takes: '{ "issue": "ENG-3", "person"?: "eddie", "in"?: false } puts an issue away, or brings it back. Linear does that by itself with what was closed long ago',
        run: (input) => (onlyFields(input, 'issue', 'person', 'in'), here().archive(issueIn(input), input.in !== false, who(input, 'eddie'))),
      },
      new_team: {
        takes: '{ "key": "WEB", "name": "Web", "private"?: true } makes a team',
        run(input) {
          onlyFields(input, 'key', 'name', 'private')
          const key = textIn(input, 'key')
          if (!/^[A-Z][A-Z0-9]{0,6}$/.test(key) || here().teams.some((one) => one.key === key || one.shown === key)) throw new BadCommand('key is a new one of up to seven capitals and digits')
          here().newTeam(key, textIn(input, 'name'), input.private === true)
        },
      },
      new_label: {
        takes: '{ "name": "Vouchers", "team"?: "ENG" } makes a label, for every team or for one',
        run(input) {
          onlyFields(input, 'name', 'team')
          const [name, team] = [textIn(input, 'name'), input.team === undefined ? null : teamIn(input)]
          if (here().labels.some((one) => one.name.toLowerCase() === name.toLowerCase() && (one.team === null || team === null || one.team === team))) throw new BadCommand('name is a new one')
          here().labels.push({ id: uuidOf(`linear/label/${team}/${name}`), name, isGroup: false, parent: null, team })
        },
      },
      rename_team: {
        takes: '{ "team": "ENG", "to": "PLAT", "name"?: "Platform" }: the key of a team, and of all its issues, is another one. The old one still finds them',
        run(input) {
          onlyFields(input, 'team', 'to', 'name')
          const [team, to] = [teamIn(input), textIn(input, 'to')]
          if (!/^[A-Z][A-Z0-9]{0,6}$/.test(to) || here().teams.some((one) => one.shown === to && one.key !== team)) throw new BadCommand('to is a new key of up to seven capitals and digits')
          here().rename(team, to, maybeText(input, 'name'))
        },
      },
      edit_comment: {
        takes: '{ "comment": "its number", "text"?: "…" } changes a comment as the person who wrote it. Without a text it is deleted',
        run(input) {
          onlyFields(input, 'comment', 'text')
          const found = here().comments.find(({ id }) => id === textIn(input, 'comment'))
          if (!found) throw new BadCommand('comment is one that is there')
          const text = maybeText(input, 'text')
          if (text === undefined) here().unsay(found, found.by)
          else here().edit(found, text, found.by)
        },
      },
      stop: {
        takes: '{ "issue": "ENG-2", "person"?: "mia" }: a person presses Stop at the agent of an issue',
        run(input) {
          onlyFields(input, 'issue', 'person')
          const session = here().sessions.findLast(({ issue }) => issue === issueIn(input).id)
          if (!session) throw new BadCommand('this issue has no agent')
          here().act(session, { by: who(input, 'mia'), content: { type: 'prompt', body: 'Stop' }, signal: 'stop' })
        },
      },
      dismiss: {
        takes: '{ "issue": "ENG-2", "person"?: "mia" }: a person sends the agent of an issue away',
        run(input) {
          onlyFields(input, 'issue', 'person')
          const session = here().sessions.findLast(({ issue, dismissed }) => issue === issueIn(input).id && dismissed === null)
          if (!session) throw new BadCommand('this issue has no agent')
          here().dismiss(session, who(input, 'mia'))
        },
      },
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
        takes: '{ "request_url": "http://127.0.0.1:…", "secret"?: "…", "team"?: "ENG" }: an administrator enters a webhook, without a team for all public ones. Linear thinks of the secret, and tells it, where none is given. An empty address: there is none any more',
        run(input) {
          onlyFields(input, 'request_url', 'secret', 'team')
          const { hooks } = here()
          if (input.request_url === '') return void (hooks.length = 0)
          const url = appAddress(input.request_url, 'request_url')
          const hook: Hook = { id: uuidOf(`linear/hook/${url}/${around.next()}`), url, secret: maybeText(input, 'secret') ?? idOf('lin_wh_', String(around.next()), 24), team: input.team === undefined ? null : teamIn(input), enabled: true, label: null, types: ['Issue', 'Comment'] }
          hooks.push(hook)
          return { webhook: hook.id, secret: hook.secret }
        },
      },
      webhook_off: { takes: 'nothing: Linear turns off every webhook, as it does with one whose address never answers', run: (input) => (onlyFields(input), here().hooks.forEach((hook) => (hook.enabled = false))) },
      key: {
        takes: '{ "person": "eddie", "scopes": ["read"], "teams"?: ["ENG"], "key"?: "…" } makes a personal key that may do less than the person, also with a text of your own. The usual one has every scope: `made-up-linear-token-of-<person>`',
        run(input) {
          onlyFields(input, 'person', 'scopes', 'teams', 'key')
          const [person, scopes] = [personOf(input.person).key, listIn(input, 'scopes')]
          const unknown = scopes.find((scope) => !(SCOPES as readonly string[]).includes(scope))
          if (unknown !== undefined) throw new BadCommand(`scopes are ${SCOPES.join(', ')}`)
          const key = maybeText(input, 'key') ?? `made-up-linear-key-${idOf('', String(around.next()), 16)}`
          keys.set(key, { person, scopes, teams: input.teams === undefined ? null : listIn(input, 'teams').map((team) => teamIn({ team })) })
          return { key }
        },
      },
      client_credentials: { takes: '{ "on": false }: whether the program can sign in for itself. That is turned on in its settings', run: (input) => (onlyFields(input, 'on'), void (signsInItself = input.on !== false)) },
      ...signIn.commands,
    } satisfies Record<string, Command>).map(([name, { takes, run }]) => [name, { takes, run: (input: Input) => {
      try {
        return run(input)
      } finally {
        here().touched()
      }
    } }])),
    account: (person: Person) => signIn.account(person),
    reset() {
      company = null
      signsInItself = true
      keys.clear()
      ofProgram.clear()
      signIn.reset()
    },
  }
}

/** The personal key of a person. It goes into the header without "Bearer". */
export const linearKey = (person: string): string => deskToken('linear', person)
