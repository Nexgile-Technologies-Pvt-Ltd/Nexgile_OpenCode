/**
 * A made-up Todoist (CNX-3, #2011), for the first ready connection of the catalogue: the API v1 with tasks, projects and comments, the
 * commands of `/sync` with their numbers against repeats, the consent page, tokens that end and are renewed, and the signed events.
 *
 * Every person has a list of their own, and no token shows the one of somebody else. Sources: `guide` at the end of this file. Where a
 * document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHmac } from 'node:crypto'
import { appAddress, BadCommand, bearerOf, formOf, idOf, isRecord, jsonOf, mediaType, numberOf, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person, type SentAnswer } from './core.ts'
import { agreedAs, agreePage, backTo, clientOf, Grants, html, isLoopback } from './oauth.ts'

export const DEV_TODOIST = {
  clientId: 'made0up0todoist0client',
  clientSecret: 'made-up-todoist-client-secret',
  /** The personal token from the settings of a person. It has no end and may do everything. */
  personalToken: (person: string): string => `made-up-todoist-token-of-${person}`,
  scopes: ['task:add', 'data:read', 'data:read_write', 'data:delete', 'project:delete', 'backups:read'],
  /** "expires_in": 3600 */
  lasts: 3600,
} as const

const DOCS = 'https://developer.todoist.com/api/v1/'
const HOSTS = { page: 'app.todoist.com', api: 'api.todoist.com' } as const
const MB = 1024 * 1024
/** "reattempted after 15 minutes. Each notification will be reattempted for at most three times." */
const AGAIN_MS = [15 * 60_000, 15 * 60_000, 15 * 60_000]
/** "If the same (already-consumed) refresh token is presented again within 60 seconds" */
const GRACE_MS = 60_000

interface Due { date: string; string: string; lang: 'en'; is_recurring: boolean }
interface Task { id: string; owner: string; project: string; content: string; description: string; due: Due | null; priority: number; labels: string[]; checked: boolean; addedAt: string; updatedAt: string; completedAt: string | null; order: number }
interface Project { id: string; owner: string; name: string; isInbox: boolean }
interface Comment { id: string; owner: string; task: string; content: string; postedAt: string }

/** An error in the shape of the API: "error_tag", "error_code", "error", "http_code", "error_extra". */
class No extends Error {
  constructor(readonly status: number, readonly tag: string, readonly code: number, message: string, readonly extra: Record<string, unknown> = {}, readonly headers: Record<string, string> = {}) {
    super(message)
  }
  get body(): Record<string, unknown> {
    return { error_tag: this.tag, error_code: this.code, error: this.message, http_code: this.status, error_extra: this.extra }
  }
}
const badArgument = (argument: string, explanation: string) => new No(400, 'INVALID_ARGUMENT_VALUE', 20, 'Invalid argument value', { argument, explanation })
/** Not documented: the numbers of these two. */
const notFound = (tag: 'ITEM_NOT_FOUND' | 'PROJECT_NOT_FOUND') => new No(404, tag, tag === 'ITEM_NOT_FOUND' ? 22 : 21, tag === 'ITEM_NOT_FOUND' ? 'Task not found' : 'Project not found')

const dayOf = (at: Date, add = 0): string => new Date(at.getTime() + add * 86_400_000).toISOString().slice(0, 10)
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
/** Some of the phrases that Todoist reads. One that it does not know is refused: a real task would have no date then, and nobody would see it. */
function dueOf(text: string, now: Date): Due {
  const phrase = text.trim().toLowerCase()
  const repeats = phrase.startsWith('every ')
  const inner = repeats ? phrase.slice('every '.length) : phrase
  const weekday = WEEKDAYS.findIndex(day => inner === day || inner === `next ${day}`)
  const date = /^\d{4}-\d\d-\d\d$/.test(inner) && dayOf(new Date(`${inner}T00:00:00Z`)) === inner ? inner
    : inner === 'today' || inner === 'day' ? dayOf(now)
    : inner === 'tomorrow' ? dayOf(now, 1)
    : weekday >= 0 ? dayOf(now, ((weekday - now.getUTCDay() + 6) % 7) + 1)
    : null
  if (date === null) throw badArgument('due', `the date ${JSON.stringify(text.slice(0, 100))} is not understood`)
  return { date, string: text, lang: 'en', is_recurring: repeats }
}

// ── The filters ─────────────────────────────────────────────────────────────────────────────────────────────────────

type Holds = (task: Task) => boolean
const badQuery = (token?: string) => new No(400, 'INVALID_SEARCH_QUERY', 480, 'The search query is incorrect', token === undefined ? {} : { unrecognized_token: token })

/** A part of the filters of Todoist: `today | overdue`, `#Purchasing & p1`, `search: invoice`, `!no date`. https://www.todoist.com/help/articles/introduction-to-filters-V98wIH */
function filterOf(query: string, now: Date, projects: readonly Project[]): Holds {
  const parts = query.match(/[|&!()]|(?:\\.|[^|&!()\\])+/g)?.map(part => part.trim()).filter(part => part !== '') ?? []
  let at = 0
  const word = (text: string): Holds => {
    const small = text.toLowerCase()
    const today = dayOf(now)
    const priority = /^p([1-4])$/.exec(small)
    const days = /^(?:next )?(\d{1,3}) days$/.exec(small)
    if (small === 'all' || small === 'view all') return () => true
    if (small === 'today') return task => task.due?.date === today
    if (small === 'tomorrow') return task => task.due?.date === dayOf(now, 1)
    if (small === 'overdue' || small === 'od') return task => task.due !== null && task.due.date < today
    if (small === 'no date' || small === 'no due date') return task => task.due === null
    if (small === 'recurring') return task => task.due?.is_recurring === true
    if (days) return task => task.due !== null && task.due.date >= today && task.due.date < dayOf(now, Number(days[1]))
    // "very urgent is the priority 1 on clients. So, p1 will return 4 in the API"
    if (priority) return task => task.priority === 5 - Number(priority[1])
    if (small.startsWith('search:')) return task => task.content.toLowerCase().includes(small.slice('search:'.length).trim())
    if (small.startsWith('@')) return task => task.labels.some(label => label.toLowerCase() === small.slice(1))
    if (small.startsWith('#')) {
      const named = projects.filter(project => project.name.toLowerCase() === small.slice(1).replace(/\\(.)/g, '$1')).map(({ id }) => id)
      if (named.length > 0) return task => named.includes(task.project)
    }
    throw badQuery(text)
  }
  const one = (): Holds => {
    const part = parts[at++]
    if (part === undefined) throw badQuery()
    if (part === '!') {
      const inner = one()
      return task => !inner(task)
    }
    if (part === '(') {
      const inner = either()
      if (parts[at++] !== ')') throw badQuery()
      return inner
    }
    if ('|&)'.includes(part)) throw badQuery()
    return word(part)
  }
  const both = (): Holds => {
    let left = one()
    while (parts[at] === '&') {
      at++
      const [a, b] = [left, one()]
      left = task => a(task) && b(task)
    }
    return left
  }
  function either(): Holds {
    let left = both()
    while (parts[at] === '|') {
      at++
      const [a, b] = [left, both()]
      left = task => a(task) || b(task)
    }
    return left
  }
  // "Multiple filters (using the comma , operator) are not supported."
  if (/(?<!\\),/.test(query)) throw badQuery(',')
  const all = either()
  if (at < parts.length) throw badQuery()
  return all
}

/** What an area or a test wants to be there: `{ "tasks": [{ "person": "mia", "title": "Call the supplier", "due": "2027-03-31" }] }`. */
const START_FIELDS = ['person', 'id', 'title', 'text', 'due', 'priority', 'labels', 'project'] as const

export function createTodoist(around: Around): AppService {
  const { now, limits } = around
  let grants: Grants
  let lasts: number
  let hook: { url: string } | null
  let active: Set<string>
  let projects: Project[]
  let tasks: Task[]
  let comments: Comment[]
  /** The numbers of commands that went well: "UUIDs are matched per user and on the UUID alone". */
  let known: Map<string, string | null>
  let consumed: Map<string, { access: string; at: number }>
  /** What each access token may do: a renewal can ask for less than the person agreed to. */
  let fewer: Map<string, readonly string[]>

  const userId = (person: Person) => String(numberOf(`todoist/${person.email}`))
  const personWith = (id: string) => PEOPLE.find(person => userId(person) === id)!
  const newId = (kind: string) => idOf('6X', `todoist/${kind}/${around.next()}`, 14)
  const stamp = () => now().toISOString().replace(/Z$/, '000Z')
  const projectId = (person: Person, name: string) => idOf('6X', `todoist/project/${person.email}/${name}`, 14)

  function add(person: Person, of: { id?: string; title: string; text?: string; due?: Due | null; priority?: number; labels?: string[]; project?: string }): Task {
    const owner = userId(person)
    const at = stamp()
    const task: Task = { id: of.id ?? newId('task'), owner, project: of.project ?? projectId(person, 'Inbox'), content: of.title, description: of.text ?? '', due: of.due ?? null, priority: of.priority ?? 1, labels: of.labels ?? [], checked: false, addedAt: at, updatedAt: at, completedAt: null, order: tasks.length + 1 }
    tasks.push(task)
    return task
  }

  function reset(): void {
    grants = new Grants(now)
    lasts = DEV_TODOIST.lasts
    hook = null
    active = new Set()
    projects = PEOPLE.flatMap(person => ['Inbox', 'Purchasing'].map(name => ({ id: projectId(person, name), owner: userId(person), name, isInbox: name === 'Inbox' })))
    tasks = []
    comments = []
    known = new Map()
    consumed = new Map()
    fewer = new Map()
    for (const person of PEOPLE) {
      const id = (n: number) => idOf('6X', `todoist/start/${person.email}/${n}`, 14)
      add(person, { id: id(1), title: 'Call the supplier', text: 'About the late parts', due: dueOf('today', now()), priority: 4, labels: ['Phone'], project: projectId(person, 'Purchasing') })
      add(person, { id: id(2), title: 'Räder & Reifen bestellen 🚲', due: dueOf('2026-01-05', now()), project: projectId(person, 'Purchasing') })
      add(person, { id: id(3), title: `Private note of ${person.name}` })
    }
  }
  reset()

  // ── Signing in ────────────────────────────────────────────────────────────────────────────────────────────────────

  const plain = (status: number, error: string): Answer => ({ status, headers: { 'cache-control': 'no-store' }, body: { error } })

  function authorize({ query }: AppCall, call: AppCall): Answer {
    const redirectUri = query.get('redirect_uri') ?? ''
    if (query.get('client_id') !== DEV_TODOIST.clientId) return html(400, 'Unknown app', '<h1>Unknown app</h1><p>The client_id is not one of this Todoist.</p>')
    // "This JSON error will be returned to the requester (your user's browser) if redirect URI is not configured"
    if (!isLoopback(redirectUri)) return plain(400, 'redirect_uri_not_configured')
    const back = (fields: Record<string, string | null>) => backTo(redirectUri, { ...fields, state: query.get('state') })
    if (!query.get('state')) return back({ error: 'invalid_request' })
    if ((query.get('response_type') ?? 'code') !== 'code') return back({ error: 'unsupported_response_type' })
    // "A comma separated list of permissions"
    const scopes = (query.get('scope') ?? '').split(',').filter(scope => scope !== '')
    if (scopes.length === 0 || scopes.some(scope => !(DEV_TODOIST.scopes as readonly string[]).includes(scope))) return back({ error: 'invalid_scope' })
    const challenge = query.get('code_challenge')
    if (challenge !== null && (query.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9\-_]{43}$/.test(challenge))) return back({ error: 'invalid_request' })
    const as = agreedAs(call)
    if (as === null) return agreePage(call, 'Todoist: allow access', 'Nexgile Agents', scopes)
    if (as === 'denied') return back({ error: 'access_denied' })
    // Not documented: how long a code lives
    return back({ code: grants.code('made-up-todoist-code-', grants.grant({ clientId: DEV_TODOIST.clientId, person: as, scopes, audience: HOSTS.api }), { redirectUri, challenge, seconds: 60 }) })
  }

  /** "Applications created in the App Management Console get it comma-separated". */
  function tokens(grant: ReturnType<Grants['grant']>, scopes: readonly string[]): { access: string; body: Record<string, unknown> } {
    const access = grants.issue(null, grant, lasts)
    fewer.set(access, scopes)
    return { access, body: { access_token: access, token_type: 'Bearer', expires_in: lasts, scope: scopes.join(',') } }
  }

  async function token(call: AppCall): Promise<Answer> {
    const form = await formOf(call)
    if (!form) return plain(400, 'invalid_request')
    const field = (name: string) => (typeof form.get(name) === 'string' ? (form.get(name) as string) : undefined)
    const client = clientOf(call, form)
    const refreshes = field('grant_type') === 'refresh_token'
    if (client.ways > 1 || client.id !== DEV_TODOIST.clientId || client.secret !== DEV_TODOIST.clientSecret) return plain(refreshes ? 401 : 400, refreshes ? 'invalid_client' : 'incorrect_application_credentials')
    if (!refreshes) {
      // Not documented: the grant type may be left out, as in the example
      if ((field('grant_type') ?? 'authorization_code') !== 'authorization_code') return plain(400, 'unsupported_grant_type')
      const found = grants.redeem(field('code') ?? '', { clientId: client.id, redirectUri: field('redirect_uri') ?? '', verifier: field('code_verifier') })
      if (typeof found === 'string') return plain(400, 'bad_authorization_code')
      // "The webhook for a specific user is activated when that user completes the OAuth flow"
      active.add(userId(found.person!))
      return { status: 200, headers: { 'cache-control': 'no-store' }, body: { ...tokens(found, found.scopes).body, refresh_token: grants.issueRefresh('made-up-todoist-refresh-', found) } }
    }
    const given = field('refresh_token') ?? ''
    const old = grants.refresh.get(given)
    if (!old || old.grant.ended) return plain(400, 'invalid_grant')
    const before = consumed.get(given)
    if (before) {
      if (now().getTime() - before.at < GRACE_MS) {
        const { until } = grants.access.get(before.access)!
        return { status: 200, headers: { 'cache-control': 'no-store' }, body: { access_token: before.access, token_type: 'Bearer', expires_in: Math.max(0, Math.round((until - now().getTime()) / 1000)), scope: fewer.get(before.access)!.join(',') } }
      }
      // "All access and refresh tokens issued to the user for the application are revoked"
      old.grant.ended = true
      active.delete(userId(old.grant.person!))
      return plain(400, 'invalid_grant')
    }
    const asked = field('scope')?.split(',').filter(scope => scope !== '')
    if (asked?.some(scope => !old.grant.scopes.includes(scope))) return plain(400, 'invalid_scope')
    const { access, body } = tokens(old.grant, asked ?? old.grant.scopes)
    consumed.set(given, { access, at: now().getTime() })
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { ...body, refresh_token: grants.issueRefresh('made-up-todoist-refresh-', old.grant) } }
  }

  /** Who asks, with a scope that is enough. `data:read_write` has `task:add` and `data:read` in it. */
  function userOf(call: AppCall, scope: 'data:read'): Person
  function userOf(call: AppCall, scope: null): { person: Person; may(scope: string): boolean }
  function userOf(call: AppCall, scope: string | null): Person | { person: Person; may(scope: string): boolean } {
    const given = bearerOf(call.headers.authorization)
    const owner = PEOPLE.find(person => DEV_TODOIST.personalToken(person.key) === given)
    const found = owner ? null : grants.look(given)
    if (typeof found === 'string') throw new No(401, 'UNAUTHORIZED', 477, 'Unauthorized', { retry_after: 3 }, { 'retry-after': '3', 'www-authenticate': 'Bearer error="invalid_token", error_description="Unauthorized", resource_metadata="https://api.todoist.com/.well-known/oauth-protected-resource"' })
    const person = owner ?? found!.grant.person!
    const scopes = owner ? DEV_TODOIST.scopes : fewer.get(given!)!
    const may = (one: string) => (scopes as readonly string[]).includes(one) || ((one === 'data:read' || one === 'task:add') && (scopes as readonly string[]).includes('data:read_write'))
    // "a maximum of 1000 partial sync requests within a 15 minute period", for each user
    const wait = limits.take(`todoist/${person.key}`, 1000, 1000 / 900)
    if (wait !== null) throw tooMany(wait)
    if (scope === null) return { person, may }
    if (!may(scope)) throw withoutScope()
    return person
  }
  const tooMany = (seconds: number) => new No(429, 'LIMITS_REACHED', 35, 'Too many requests. Limits reached. Try again later', { retry_after: seconds }, { 'retry-after': String(seconds) })
  /** "Calls that need a scope the token does not have are refused with an insufficient scope error." Not documented: its number. */
  const withoutScope = () => new No(403, 'AUTH_INSUFFICIENT_TOKEN_SCOPE', 34, 'Insufficient token scope')

  // ── What it holds ─────────────────────────────────────────────────────────────────────────────────────────────────

  const shown = (task: Task): Record<string, unknown> => ({
    user_id: task.owner, id: task.id, project_id: task.project, section_id: null, parent_id: null, added_by_uid: task.owner, assigned_by_uid: null, responsible_uid: null, labels: task.labels, deadline: null, duration: null, is_collapsed: false, checked: task.checked, is_deleted: false,
    added_at: task.addedAt, completed_at: task.completedAt, completed_by_uid: task.completedAt === null ? null : task.owner, updated_at: task.updatedAt, due: task.due, priority: task.priority, child_order: task.order, content: task.content, description: task.description, note_count: comments.filter(({ task: of }) => of === task.id).length, day_order: -1,
  })
  const taskOf = (owner: string, id: unknown): Task => {
    const task = tasks.find(one => one.owner === owner && one.id === id)
    if (!task) throw notFound('ITEM_NOT_FOUND')
    return task
  }

  /** A page of a list with its cursor. `limit` is 1 to 200, and 50 when nobody says it. */
  function paged<T>(all: readonly T[], { query, pageSize }: AppCall, name: 'results' | 'items', show: (one: T) => unknown): Answer {
    const text = query.get('limit')
    if (text !== null && !(/^\d{1,4}$/.test(text) && Number(text) >= 1 && Number(text) <= 200)) throw badArgument('limit', 'limit is a number from 1 to 200')
    const cursor = query.get('cursor')
    const from = cursor === null ? 0 : Number(/^made-up-(\d+)$/.exec(Buffer.from(cursor, 'base64url').toString())?.[1] ?? NaN)
    if (Number.isNaN(from)) throw badArgument('cursor', 'the cursor is not one of this list')
    const size = pageSize ?? Number(text ?? 50)
    const next = from + size < all.length ? Buffer.from(`made-up-${from + size}`).toString('base64url') : null
    return { status: 200, body: { [name]: all.slice(from, from + size).map(show), next_cursor: next } }
  }

  // ── The commands of /sync ─────────────────────────────────────────────────────────────────────────────────────────

  /** What the command says about a task, checked. `null` takes a date away. */
  function changes(args: Input): Partial<Task> {
    const { content, description, due, priority, labels } = args
    const long = (value: unknown, name: string, most: number) => {
      if (typeof value !== 'string' || value.length > most) throw badArgument(name, `${name} is a text with at most ${most} characters`)
      return value
    }
    if (content !== undefined && long(content, 'content', 500).trim() === '') throw badArgument('content', 'content cannot be empty')
    if (priority !== undefined && ![1, 2, 3, 4].includes(priority as number)) throw badArgument('priority', 'priority is a number from 1 to 4')
    if (labels !== undefined && (!Array.isArray(labels) || labels.some(label => typeof label !== 'string' || label === ''))) throw badArgument('labels', 'labels is a list of names')
    if (due !== undefined && due !== null && (!isRecord(due) || (typeof due.string !== 'string' && typeof due.date !== 'string'))) throw badArgument('due', 'due is an object with "string" or "date"')
    return {
      ...(content !== undefined && { content: content as string }), ...(description !== undefined && { description: long(description, 'description', 16_383) }), ...(priority !== undefined && { priority: priority as number }), ...(labels !== undefined && { labels: labels as string[] }),
      ...(due !== undefined && { due: due === null ? null : dueOf(((due as Input).string ?? (due as Input).date) as string, now()) }),
    }
  }

  /** The events that a command tells the app about. */
  type Told = Array<[name: string, value: Record<string, unknown>]>
  const COMMANDS: Record<string, { scope: string; takes: readonly string[]; run(person: Person, args: Input, told: Told): string | void }> = {
    item_add: {
      scope: 'task:add',
      takes: ['content', 'description', 'due', 'priority', 'labels', 'project_id'],
      run(person, args, told) {
        if (typeof args.content !== 'string') throw badArgument('content', 'content is required')
        if (args.project_id !== undefined && args.project_id !== null && !projects.some(({ owner, id }) => owner === userId(person) && id === args.project_id)) throw notFound('PROJECT_NOT_FOUND')
        const { content, description = '', ...more } = changes(args)
        const task = add(person, { title: content!, text: description, ...more, ...(typeof args.project_id === 'string' && { project: args.project_id }) })
        told.push(['item:added', shown(task)])
        return task.id
      },
    },
    item_update: {
      scope: 'data:read_write',
      takes: ['id', 'content', 'description', 'due', 'priority', 'labels'],
      run(person, args, told) {
        const task = taskOf(userId(person), args.id)
        Object.assign(task, changes(args), { updatedAt: stamp() })
        told.push(['item:updated', shown(task)])
      },
    },
    item_close: {
      scope: 'data:read_write',
      takes: ['id'],
      run(person, args, told) {
        const task = taskOf(userId(person), args.id)
        task.updatedAt = stamp()
        // "regular tasks are completed and moved to the archive, recurring tasks are scheduled to their next occurrence"
        if (task.due?.is_recurring) task.due = { ...task.due, date: dayOf(new Date(`${task.due.date}T00:00:00Z`), /every (?:day|today)/i.test(task.due.string) ? 1 : 7) }
        else if (task.checked) return
        else Object.assign(task, { checked: true, completedAt: stamp() })
        told.push(['item:completed', shown(task)])
      },
    },
    item_uncomplete: {
      scope: 'data:read_write',
      takes: ['id'],
      run(person, args, told) {
        const task = taskOf(userId(person), args.id)
        if (!task.checked) return
        Object.assign(task, { checked: false, completedAt: null, updatedAt: stamp() })
        told.push(['item:uncompleted', shown(task)])
      },
    },
    item_delete: {
      scope: 'data:delete',
      takes: ['id'],
      run(person, args, told) {
        const task = taskOf(userId(person), args.id)
        tasks = tasks.filter(one => one !== task)
        comments = comments.filter(({ task: of }) => of !== task.id)
        told.push(['item:deleted', { ...shown(task), is_deleted: true }])
      },
    },
    note_add: {
      scope: 'data:read_write',
      takes: ['item_id', 'content'],
      run(person, args, told) {
        const task = taskOf(userId(person), args.item_id)
        if (typeof args.content !== 'string' || args.content.trim() === '' || args.content.length > 15_000) throw badArgument('content', 'content is a text with 1 to 15000 characters')
        const comment: Comment = { id: newId('comment'), owner: userId(person), task: task.id, content: args.content, postedAt: stamp() }
        comments.push(comment)
        told.push(['note:added', { id: comment.id, item_id: task.id, content: comment.content, posted_at: comment.postedAt, posted_uid: comment.owner }])
        return comment.id
      },
    },
  }

  async function sync(call: AppCall): Promise<Answer> {
    const { person, may } = userOf(call, null)
    // "There is a 1MiB HTTP request body limit on POST requests."
    if (call.body.byteLength > MB) throw new No(413, 'REQUEST_TOO_LARGE', 413, 'Request body too large')
    const form = mediaType(call.headers) === 'application/x-www-form-urlencoded' ? await formOf(call) : null
    const text = form?.get('commands')
    const commands = typeof text === 'string' ? jsonOf(Buffer.from(text)) : undefined
    if (!Array.isArray(commands)) throw badArgument('commands', 'commands is a list in JSON, in a form')
    // "for example it has more than 100 commands or a command without a uuid, it fails with 400 and no command runs"
    if (commands.length > 100) throw new No(400, 'MAX_COMMANDS_EXCEEDED', 36, 'At most 100 commands in a request', { max_count: 100 })
    if (commands.some(one => !isRecord(one) || typeof one.type !== 'string' || typeof one.uuid !== 'string' || one.uuid === '' || !isRecord(one.args))) throw badArgument('commands', 'every command has a type, a uuid and args')
    const list = commands as Array<{ type: string; uuid: string; temp_id?: unknown; args: Input }>
    if (list.some(({ type }) => Object.hasOwn(COMMANDS, type) && !may(COMMANDS[type]!.scope))) throw withoutScope()
    const status: Record<string, unknown> = {}
    const ids: Record<string, string> = {}
    for (const { type, uuid, temp_id: temporary, args } of list) {
      const key = `${userId(person)} ${uuid}`
      const told: Told = []
      try {
        if (!known.has(key)) {
          const command = Object.hasOwn(COMMANDS, type) ? COMMANDS[type]! : null
          if (!command) throw new No(400, 'INVALID_COMMAND', 1, `Unknown command ${type.slice(0, 40)}`)
          const odd = Object.keys(args).find(name => !command.takes.includes(name))
          // Not documented: the real one does not say what it does with a field that it does not know. It would hide a spelling mistake
          if (odd !== undefined) throw badArgument(odd, 'this command does not take it')
          known.set(key, command.run(person, Object.fromEntries(Object.entries(args).map(([name, value]) => [name, name.endsWith('id') && typeof value === 'string' && Object.hasOwn(ids, value) ? ids[value] : value])), told) ?? null)
        }
        status[uuid] = 'ok'
        const made = known.get(key)
        if (typeof temporary === 'string' && made != null) ids[temporary] = made
      } catch (error) {
        if (!(error instanceof No)) throw error
        status[uuid] = error.body
      }
      for (const [name, value] of told) tell(person, name, value)
    }
    return { status: 200, body: { sync_status: status, temp_id_mapping: ids, full_sync: true, sync_token: `made-up-sync-${around.next()}` } }
  }

  // ── The events ────────────────────────────────────────────────────────────────────────────────────────────────────

  function tell(person: Person, name: string, value: Record<string, unknown>): Promise<SentAnswer> | null {
    if (!hook || !active.has(userId(person)) || !['item:added', 'item:updated', 'item:completed', 'item:uncompleted', 'item:deleted', 'note:added'].includes(name)) return null
    const body = JSON.stringify({ event_name: name, user_id: userId(person), event_data: value, initiator: { id: userId(person), full_name: person.name, email: person.email, image_id: null, is_premium: true }, triggered_at: stamp(), version: '10' })
    const delivery = crypto.randomUUID()
    const sent = around.send({
      service: 'todoist', kind: `event/${name}`, url: hook.url, body, timeoutMs: 10_000, again: AGAIN_MS,
      // Todoist signs no time, so `old` changes nothing here
      headers: signed => ({ 'content-type': 'application/json', 'user-agent': 'Todoist-Webhooks', 'x-todoist-delivery-id': delivery, 'x-todoist-hmac-sha256': todoistSignature(body, signed === 'wrong' ? 'another secret' : DEV_TODOIST.clientSecret) }),
      // "A response other than HTTP 200 will be considered as a failed delivery"
      isGood: answer => answer.status === 200,
    })
    void sent.catch(() => {})
    return sent
  }

  // ── The addresses ─────────────────────────────────────────────────────────────────────────────────────────────────

  async function api(call: AppCall): Promise<Answer> {
    const { method, query } = call
    const path = call.path.replace(/^\/api\/v1/, '')
    const only = (allowed: string) => {
      if (method !== allowed) throw new No(405, 'METHOD_NOT_ALLOWED', 405, 'Method not allowed', {}, { allow: allowed })
    }
    if (path === '/sync') return only('POST'), sync(call)
    if (path === '/user') {
      only('GET')
      const person = userOf(call, 'data:read')
      return { status: 200, body: { id: userId(person), email: person.email, full_name: person.name, lang: 'en', inbox_project_id: projectId(person, 'Inbox'), is_premium: true } }
    }
    if (path === '/projects') {
      only('GET')
      const owner = userId(userOf(call, 'data:read'))
      return paged(projects.filter(one => one.owner === owner), call, 'results', ({ id, name, isInbox }) => ({ id, name, color: 'charcoal', is_archived: false, is_deleted: false, is_favorite: false, inbox_project: isInbox, creator_uid: owner }))
    }
    if (path === '/tasks/filter') {
      only('GET')
      const owner = userId(userOf(call, 'data:read'))
      const text = query.get('query') ?? ''
      if (text.length < 1 || text.length > 1024) throw badArgument('query', 'query has 1 to 1024 characters')
      const holds = filterOf(text, now(), projects.filter(one => one.owner === owner))
      const project = query.get('project_id')
      return paged(tasks.filter(task => task.owner === owner && !task.checked && (project === null || task.project === project) && holds(task)), call, 'results', shown)
    }
    if (path === '/tasks/completed/by_completion_date') {
      only('GET')
      const owner = userId(userOf(call, 'data:read'))
      const [since, until] = ['since', 'until'].map((name) => {
        const at = Date.parse(query.get(name) ?? '')
        if (Number.isNaN(at)) throw badArgument(name, `${name} is a time, such as 2025-02-01T00:00:00Z`)
        return at
      }) as [number, number]
      // "for a period of up to 3 months"
      if (until <= since || until - since > 93 * 86_400_000) throw badArgument('until', 'the period has at most 3 months')
      const project = query.get('project_id')
      // "Start of the completion date range, inclusive", "End of the completion date range, exclusive"; tasks that come again are not in it
      const done = tasks.filter(task => task.owner === owner && task.completedAt !== null && Date.parse(task.completedAt) >= since && Date.parse(task.completedAt) < until && (project === null || task.project === project))
      return paged(done.sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)), call, 'items', shown)
    }
    const parts = partsOf(path, '/tasks/{id}')
    if (parts) {
      only('GET')
      const task = taskOf(userId(userOf(call, 'data:read')), parts.id)
      // "Returns a single active (non-completed) task by ID"
      if (task.checked) throw notFound('ITEM_NOT_FOUND')
      return { status: 200, body: shown(task) }
    }
    throw new No(404, 'NOT_FOUND', 404, 'Not found')
  }

  const refusal = (no: No): Answer => ({ status: no.status, headers: no.headers, body: no.body })

  /** The task that a person means: by its id or its title. */
  function meant(input: Input): { person: Person; task: Task } {
    const person = personOf(input.person)
    const text = textIn(input, 'task')
    const task = tasks.find(one => one.owner === userId(person) && (one.id === text || one.content === text))
    if (!task) throw new BadCommand(`${person.name} has no task ${JSON.stringify(text.slice(0, 60))}`)
    return { person, task }
  }
  async function byHand(person: Person, type: string, args: Input): Promise<{ id: string | null; sent: SentAnswer | null }> {
    const told: Told = []
    try {
      const id = COMMANDS[type]!.run(person, args, told) ?? null
      const answers = await Promise.all(told.map(([name, value]) => tell(person, name, value)))
      return { id, sent: answers.find(answer => answer !== null) ?? null }
    } catch (error) {
      if (error instanceof No) throw new BadCommand(`${error.message}${typeof error.extra.explanation === 'string' ? `: ${error.extra.explanation}` : ''}`)
      throw error
    }
  }

  return {
    name: 'todoist',
    label: 'Todoist: tasks, projects and comments',
    hosts: [HOSTS.api, HOSTS.page],
    fixed: [`${HOSTS.api}/api/v1/tasks/filter`],
    async handle(call) {
      try {
        if (call.host === HOSTS.page) return call.path === '/oauth/authorize' && call.method === 'GET' ? authorize(call, call) : html(404, 'Not here', '<h1>Not here</h1>')
        if (call.path === '/oauth/access_token') return call.method === 'POST' ? await token(call) : plain(405, 'method_not_allowed')
        if (call.path.startsWith('/api/v1/')) return await api(call)
        throw new No(404, 'NOT_FOUND', 404, 'Not found')
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return refusal(tooMany(retryAfter))
      if (kind === 'error_500') return refusal(new No(500, 'INTERNAL_SERVER_ERROR', 500, 'Internal server error (ordered)'))
      grants.end(bearerOf(call.headers.authorization))
      return refusal(new No(401, 'UNAUTHORIZED', 477, 'Unauthorized', { retry_after: 3 }, { 'retry-after': '3', 'www-authenticate': 'Bearer error="invalid_token", error_description="Unauthorized"' }))
    },
    state: () => ({
      projects: projects.map(({ owner, ...project }) => ({ person: personWith(owner).email, ...project })),
      tasks: tasks.map(({ owner, ...task }) => ({ person: personWith(owner).email, ...task })),
      comments: comments.map(({ owner, ...comment }) => ({ person: personWith(owner).email, ...comment })),
      connected: [...grants.access].map(([token, { grant, until, ended }]) => ({ person: grant.person!.email, scopes: fewer.get(token), ends: new Date(until).toISOString(), ended: ended || grant.ended })),
      webhook: { url: hook?.url ?? '', people: [...active].map(id => personWith(id).email) },
    }),
    signIns: () => ({ client_id: DEV_TODOIST.clientId, client_secret: DEV_TODOIST.clientSecret, redirect_uri: 'any address of this machine', personal_tokens: Object.fromEntries(PEOPLE.map(({ key }) => [key, DEV_TODOIST.personalToken(key)])) }),
    guide: {
      follows: [DOCS, 'https://www.todoist.com/help/articles/introduction-to-filters-V98wIH'],
      read: '2026-12-28',
      notPlayed: ['reading with /sync', 'sections, sub-tasks, reminders, durations and shared projects', 'the other phrases for a date: it knows a day such as 2027-03-31, today, tomorrow, a weekday, and "every" before one of them', 'the other filters: it knows today, tomorrow, overdue, no date, recurring, "7 days", p1 to p4, #project, @label, search:, all, and |, &, ! and brackets', 'the registration of apps by themselves'],
      refusals: [
        { what: 'A token that is unknown or ran out', answer: '401 UNAUTHORIZED with WWW-Authenticate', document: `${DOCS}#tag/Authorization` },
        { what: 'A call that needs a right the token does not have', answer: '403, insufficient scope', document: `${DOCS}#tag/Authorization/OAuth` },
        { what: 'A renewal with a token that was used more than 60 seconds ago; everything that was given ends', answer: '400 invalid_grant', document: `${DOCS}#tag/Authorization` },
        { what: 'A second renewal with the same token within 60 seconds', answer: '200 with the same access token, and without a new refresh token', document: `${DOCS}#tag/Authorization` },
        { what: 'More than 100 commands, or one without a uuid: none of them runs', answer: '400', document: `${DOCS}#tag/Sync/Overview` },
        { what: 'A command with the uuid of one that went well', answer: '"ok", and nothing is done a second time', document: `${DOCS}#tag/Sync/Overview/Command-UUID` },
        { what: 'A command for a task that is not there, or with a value that is wrong', answer: '200, with the error in sync_status', document: `${DOCS}#tag/Sync/Overview` },
        { what: 'A filter that it does not understand, also one with a comma', answer: '400 INVALID_SEARCH_QUERY', document: `${DOCS}#operation/get_tasks_by_filter_api_v1_tasks_filter_get` },
        { what: 'A page with more than 200 entries', answer: '400 INVALID_ARGUMENT_VALUE', document: `${DOCS}#tag/Pagination` },
        { what: 'More than 1,000 requests of a person in 15 minutes', answer: '429 with Retry-After', document: `${DOCS}#tag/Request-limits` },
        { what: 'A webhook that answers anything but 200', answer: 'it comes again after 15 minutes, three times', document: `${DOCS}#tag/Webhooks` },
      ],
    },
    commands: {
      app: {
        takes: '{ "request_url": "http://127.0.0.1:…" } says where the events go, for people who have agreed to the app. An empty text: nowhere',
        run(input) {
          onlyFields(input, 'request_url')
          hook = input.request_url === '' ? null : { url: appAddress(input.request_url, 'request_url') }
        },
      },
      add_task: {
        takes: '{ "person": "mia", "title": "Call the supplier", "text"?, "due"?: "tomorrow", "priority"?: 1 to 4, "labels"?, "project"?: "Purchasing" }: the person writes it down in Todoist',
        run(input) {
          onlyFields(input, ...START_FIELDS)
          return byHand(personOf(input.person), 'item_add', argsOf(input))
        },
      },
      finish_task: {
        takes: '{ "person": "mia", "task": "<id or title>" }: the person ticks it off',
        run(input) {
          onlyFields(input, 'person', 'task')
          const { person, task } = meant(input)
          return byHand(person, 'item_close', { id: task.id })
        },
      },
      revoke: {
        takes: '{ "person": "mia" }: the person takes the access of the app away in the settings of Todoist',
        run(input) {
          onlyFields(input, 'person')
          const person = personOf(input.person)
          for (const { grant } of [...grants.access.values(), ...grants.refresh.values()]) if (grant.person === person) grant.ended = true
          active.delete(userId(person))
        },
      },
      lifetime: {
        takes: '{ "seconds": 5 } gives the tokens from now on that lifetime (3600 at the start)',
        run(input) {
          if (typeof input.seconds !== 'number' || !Number.isInteger(input.seconds) || input.seconds < 1 || input.seconds > 86_400) throw new BadCommand('seconds is a whole number from 1 to 86400')
          lasts = input.seconds
        },
      },
      expire_tokens: { takes: 'nothing: every access token of a sign-in ends now, refresh tokens and personal tokens stay', run: () => ({ ended: grants.endAll() }) },
    },
    begin(start) {
      if (!isRecord(start) || Object.keys(start).join() !== 'tasks' || !Array.isArray(start.tasks) || start.tasks.some(one => !isRecord(one))) throw new BadCommand('todoist begins with { "tasks": [{ "person": "mia", "title": "Call the supplier" }] }')
      tasks = []
      for (const one of start.tasks as Input[]) {
        onlyFields(one, ...START_FIELDS)
        const person = personOf(one.person ?? 'mia')
        const { project_id: project, ...args } = argsOf(one)
        const { content, description, ...more } = checkedStart(args)
        add(person, { ...(typeof one.id === 'string' && { id: one.id }), title: content!, text: description ?? '', ...more, ...(typeof project === 'string' && { project }) })
      }
    },
    account(person) {
      const grant = grants.grant({ clientId: DEV_TODOIST.clientId, person, scopes: ['data:read', 'data:read_write', 'data:delete'], audience: HOSTS.api })
      active.add(userId(person))
      return { ...tokens(grant, grant.scopes).body, refresh_token: grants.issueRefresh('made-up-todoist-refresh-', grant) }
    },
    reset,
  }

  function checkedStart(args: Input): Partial<Task> {
    try {
      return changes(args)
    } catch (error) {
      if (error instanceof No) throw new BadCommand(String(error.extra.explanation))
      throw error
    }
  }
  /** The words of a command as the API has them. */
  function argsOf(input: Input): Input {
    const person = personOf(input.person ?? 'mia')
    const name = input.project
    const project = name === undefined ? undefined : projects.find(one => one.owner === userId(person) && (one.name === name || one.id === name))
    if (name !== undefined && !project) throw new BadCommand(`${person.name} has no project ${JSON.stringify(String(name).slice(0, 60))}: there is ${projects.filter(one => one.owner === userId(person)).map(one => one.name).join(', ')}`)
    return Object.fromEntries(Object.entries({ content: textIn(input, 'title'), description: input.text, due: input.due === undefined ? undefined : { string: input.due }, priority: input.priority, labels: input.labels, project_id: project?.id }).filter(([, value]) => value !== undefined))
  }
}

/** "a SHA256 Hmac generated using your client_secret as the encryption key and the whole request payload as the message", in base64. */
export const todoistSignature = (body: string, secret: string): string => createHmac('sha256', secret).update(body).digest('base64')
export const todoistUser = (person: Person): string => String(numberOf(`todoist/${person.email}`))
