/**
 * A made-up ClickUp (CNX-7, #2015): a workspace with spaces, folders, lists and their states, tasks with tags, own fields, comments and files, and webhooks
 * that tell what happened. A personal token or a token of its OAuth signs in. Sources: `guide` at the end of this file.
 */
import { createHmac } from 'node:crypto'
import { type Answer, appAddress, type AppCall, type AppService, type Around, BadCommand, bearerOf, formOf, type Input, isRecord, jsonOf, listIn, mediaType, numberOf, onlyFields, partsOf, PEOPLE, personOf, textIn, uuidOf } from './core.ts'
import { deskToken, maybeText } from './desk.ts'
import { agreedAs, agreePage, backTo, Grants, html, isLoopback } from './oauth.ts'

const API = 'api.clickup.com'
const APP = 'app.clickup.com'
export const CLICKUP_WORKSPACE = '9010000001'
/** Another one, in which the owner, the administrator and the editor are too: one token reaches both. */
export const CLICKUP_OTHER_WORKSPACE = '9010000002'
const IN_OTHER = ['olivia', 'adam', 'eddie']
/** Each workspace has a host for its files. */
const FILES = `t${CLICKUP_WORKSPACE}.p.clickup-attachments.com`
export const DEV_CLICKUP = { clientId: 'made-up-clickup-app', clientSecret: 'made-up-clickup-secret' } as const

/** "FreeForever, Unlimited, Business: 100 requests per minute per token" */
const PER_MINUTE = 100
/** "Responses are limited to 100 tasks per page" */
const TASKS = 100
/** "By default, the request returns the 25 most recent comments" */
const COMMENTS = 25
const DAY = 86_400_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const

type StatusType = 'open' | 'custom' | 'done' | 'closed'
interface Status { id: string; name: string; type: StatusType; color: string }
interface Space { id: string; team: string; name: string; members: string[] | null; tags: string[]; archived: boolean }
interface Folder { id: string; space: string; name: string }
interface List { id: string; space: string; folder: string | null; name: string; about: string; statuses: Status[]; archived: boolean }
type FieldType = 'number' | 'currency' | 'short_text' | 'text' | 'url' | 'email' | 'phone' | 'date' | 'checkbox' | 'drop_down' | 'labels' | 'emoji' | 'users' | 'tasks' | 'manual_progress'
interface Option { id: string; name: string }
/** `space`: for each list in it. */
interface Field { id: string; space: string; list: string | null; name: string; type: FieldType; options: Option[]; config: Record<string, unknown> }
interface Stored { id: string; name: string; type: string; bytes: Uint8Array; at: number; by: string; deleted: boolean }
interface Comment { id: string; task: string; parent: string | null; by: string; at: number; blocks: Shape[]; notifies: string[] }
interface Task {
  id: string; number: number; list: string; name: string; text: string; status: string; statusSince: number; history: Array<{ status: string; since: number }>; priority: number | null; due: number | null; hasDueTime: boolean; start: number | null; hasStartTime: boolean; assignees: string[]; watchers: string[]; tags: string[]; parent: string | null; archived: boolean; points: number | null
  values: Map<string, unknown>; files: Stored[]; checklists: Array<{ id: string; name: string; items: Array<{ id: string; name: string; done: boolean; by: string | null }> }>; by: string; at: number; changedAt: number; closedAt: number | null; deleted: boolean
}
interface Hook { id: string; team: string; by: string; url: string; events: string[]; secret: string; list: string | null; space: string | null }
type Shape = Record<string, unknown>

class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}
/** The newer part of the API says it in other words. */
class NoV3 extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}
const foreign = () => new No(401, 'OAUTH_027', 'Team not authorized')
const wrong = (message: string, code = 'INPUT_001') => new No(400, code, message)

/** What somebody wrote, as ClickUp gives it back: it keeps a text in blocks, and writes Markdown of its own from them. */
const itsMarkdown = (text: string): string => text.replaceAll('\r\n', '\n').replace(/^(\s*)[*+] /gm, '$1- ').replaceAll(/__([^_\n]+)__/g, '**$1**').trimEnd()
const itsPlain = (text: string): string => text.replace(/^#{1,6} /gm, '').replaceAll(/\*\*|`/g, '').replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1')
const wordsOf = (blocks: readonly Shape[]): string => blocks.map((one) => (one.type === 'tag' ? `@${personOfId((one.user as Shape).id)?.name ?? ''}` : String(one.text ?? ''))).join('')

const idOfPerson = (key: string): number => 81_000_000 + (numberOf(`clickup/${key}`) % 900_000)
const personOfId = (id: unknown) => PEOPLE.find(({ key, outside }) => !outside && idOfPerson(key) === Number(id))
export const clickupSignature = (secret: string, body: string): string => createHmac('sha256', secret).update(body).digest('hex')

// ── What stands in it ─────────────────────────────────────────────────────────

class World {
  readonly spaces: Space[] = []
  readonly folders: Folder[] = []
  readonly lists: List[] = []
  readonly fields: Field[] = []
  readonly tasks: Task[] = []
  comments: Comment[] = []
  hooks: Hook[] = []
  /** "The Total time in Status ClickApp must first be enabled" */
  knowsTimes = true
  /** Where a program may go that somebody has let in. */
  readonly workspaces = [{ id: CLICKUP_WORKSPACE, name: 'Acme' }, { id: CLICKUP_OTHER_WORKSPACE, name: 'Partners' }]
  private count = 0
  constructor(readonly now: () => number, private readonly around: Around) {
    const start = this.now()
    const at = (days: number) => start - days * DAY
    const space = (name: string, tags: string[], members: string[] | null = null, team = CLICKUP_WORKSPACE): Space => { const made = { team, id: `9012${this.next(8)}`, name, members, tags, archived: false }; this.spaces.push(made); return made }
    const folder = (of: Space, name: string): Folder => { const made = { id: `9013${this.next(8)}`, space: of.id, name }; this.folders.push(made); return made }
    const list = (of: Space, into: Folder | null, name: string, statuses: Array<[string, StatusType]>, more: Partial<List> = {}): List => {
      const id = `9014${this.next(8)}`
      const made: List = { id, space: of.id, folder: into?.id ?? null, name, about: '', statuses: statuses.map(([status, type], index) => ({ id: `sc${id}_${String.fromCharCode(97 + index)}Xy${index}`, name: status, type, color: ['#87909e', '#5f55ee', '#f8ae00', '#008844'][index % 4]! })), archived: false, ...more }
      this.lists.push(made)
      return made
    }
    const field = (of: Space, name: string, type: FieldType, options: string[] = [], config: Record<string, unknown> = {}, only: List | null = null): Field => {
      const id = uuidOf(`clickup/field/${of.name}/${only?.name ?? ''}/${name}`)
      const made: Field = { id, space: of.id, list: only?.id ?? null, name, type, options: options.map((one) => ({ id: uuidOf(`${id}/${one}`), name: one })), config }
      this.fields.push(made)
      return made
    }
    const flow: Array<[string, StatusType]> = [['to do', 'open'], ['in progress', 'custom'], ['in review', 'custom'], ['complete', 'closed']]
    const product = space('Product', ['urgent', 'internal', 'customer: kunde gmbh'])
    const office = space('Office', ['urgent'])
    const money = space('Salaries', [], ['olivia', 'adam'])
    const web = folder(product, 'Website')
    const shop = list(product, web, 'Shop', flow, { about: 'What is wrong in the shop, and what is new.' })
    const ideas = list(product, web, 'Ideas', [['open', 'open'], ['closed', 'closed']])
    list(product, null, 'Tasks', flow)
    const move = list(office, null, 'Tasks', [['before', 'open'], ['after', 'closed']])
    list(product, web, 'Old', flow, { archived: true })
    const pay = list(money, null, 'January', flow)
    const [area, effort, order, promised, legal, channels] = [
      field(product, 'Area', 'drop_down', ['Shop', 'Blog', 'Help']), field(product, 'Effort', 'number'), field(product, 'Order number', 'short_text'), field(product, 'Promised on', 'date'), field(product, 'Checked by legal', 'checkbox'), field(product, 'Channels', 'labels', ['Web', 'Phone', 'Letter']),
    ]
    field(product, 'Stars', 'emoji', [], { code_point: '2b50', count: 5 })
    field(product, 'Cost', 'currency', [], { precision: 2, currency_type: 'EUR' })
    field(product, 'Page', 'url')
    field(product, 'Contact', 'email')
    field(product, 'Reviewers', 'users', [], { single_user: false, include_guests: true, include_team_members: true })
    field(product, 'Like this one', 'tasks')
    field(product, 'How far', 'manual_progress', [], { method: 'manual', start: 0, end: 100, current: 0 })
    field(office, 'Area', 'drop_down', ['Kitchen', 'Cellar'], {}, move)
    const task = (name: string, by: string, days: number, into: List, more: Partial<Task> = {}, status = into.statuses[0]!.name) => this.add({ name, list: into.id, status, ...more }, by, at(days), false)
    const menu = task('The menu is broken on phones', 'mia', 9, shop, {
      text: 'It opens **outside** of the screen.\n\n- Phone A\n- Phone B\n\nSee [the report](https://status.acme.test/7).', assignees: ['eddie'], tags: ['urgent'], priority: 2, due: Date.parse('2027-04-14T15:00:00Z'), hasDueTime: true, points: 3,
      values: new Map<string, unknown>([[area!.id, area!.options[2]!.id], [effort!.id, '1.5'], [order!.id, 'A-100'], [channels!.id, [channels!.options[0]!.id, channels!.options[1]!.id]]]),
    }, 'in progress')
    this.say(menu, [{ text: 'Since the last release, ' }, { type: 'tag', user: { id: idOfPerson('eddie') } }, { text: '.' }], 'mia', at(8), null, false)
    const second = this.say(menu, [{ text: 'I look at ' }, { text: 'it', attributes: { bold: true } }, { text: '.' }], 'eddie', at(7), null, false)
    this.say(menu, [{ text: 'Thank you.' }], 'mia', at(6), second.id, false)
    menu.checklists.push({ id: uuidOf('clickup/checklist/1'), name: 'Before the release', items: [{ id: uuidOf('clickup/item/1'), name: 'Try it on Phone A', done: true, by: null }, { id: uuidOf('clickup/item/2'), name: 'Try it on Phone B', done: false, by: 'mia' }] })
    menu.files.push({ id: `${uuidOf('clickup/file/1')}.png`, name: 'menu.png', type: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), at: at(9), by: 'mia', deleted: false })
    task('Ask the makers of Phone B', 'eddie', 8, shop, { parent: menu.id, assignees: ['mia'] })
    task('Write the page about prices', 'adam', 5, shop, { assignees: ['mia'], tags: ['customer: kunde gmbh'], values: new Map<string, unknown>([[promised!.id, String(Date.parse('2027-04-20T04:00:00Z'))], [legal!.id, 'true']]) })
    task('Choose a colour', 'olivia', 30, shop, { closedAt: at(10) }, 'complete')
    task('An idea of last year', 'mia', 60, ideas, { archived: true })
    task('Order boxes', 'mia', 3, move)
    task('Salaries of January', 'olivia', 2, pay)
    const outside = list(space('Partners', ['urgent'], IN_OTHER, CLICKUP_OTHER_WORKSPACE), null, 'Outside', flow)
    this.say(task('A task of the partners', 'adam', 2, outside, { tags: ['urgent'] }), [{ text: 'Not for Acme.' }], 'adam', at(1), null, false)
  }
  /** Numbers that only grow. */
  next(digits: number): string {
    return String(++this.count).padStart(digits, '0')
  }
  space = (id: string) => this.spaces.find((one) => one.id === id)!
  list = (id: string) => this.lists.find((one) => one.id === id)
  task = (id: string) => this.tasks.find((one) => one.id === id)
  /** The workspace of a task or a list. */
  teamOf = (one: { space: string } | Task): string => ('space' in one ? this.space(one.space).team : this.teamOf(this.list(one.list)!))
  /** The number that people see. */
  shownNumber = (task: Task): string => `${this.teamOf(task) === CLICKUP_WORKSPACE ? 'ACME' : 'PART'}-${task.number}`
  mayTeam = (team: string, who: string): boolean => team === CLICKUP_WORKSPACE || (team === CLICKUP_OTHER_WORKSPACE && IN_OTHER.includes(who))
  mayList = (list: List, who: string) => { const { members } = this.space(list.space); return members === null || members.includes(who) }
  statusOf = (task: Task): Status => this.list(task.list)!.statuses.find(({ name }) => name === task.status)!
  fieldsOf = (list: List) => this.fields.filter((one) => (one.list === null ? one.space === list.space : one.list === list.id))

  add(values: Partial<Task> & { name: string; list: string }, by: string, at = this.now(), tells = true): Task {
    const status = values.status ?? this.list(values.list)!.statuses[0]!.name
    const made: Task = {
      id: `86ade0${(1_296 + ++this.count).toString(36)}`, number: 1 + Math.max(0, ...this.tasks.map(({ number }) => number)), text: '', status, statusSince: at, history: [{ status, since: at }], priority: null, due: null, hasDueTime: false, start: null, hasStartTime: false, assignees: [], watchers: [by], tags: [], parent: null, archived: false, points: null, values: new Map(), files: [], checklists: [],
      by, at, changedAt: at, closedAt: null, deleted: false, ...values,
    }
    this.tasks.push(made)
    if (tells) {
      const status = this.item(made, by, 'status', { status: null, color: '#000000', type: 'removed', orderindex: -1 }, this.statusSent(made), { status_type: this.statusOf(made).type })
      this.tell('taskCreated', made, [status, this.item(made, by, 'task_creation', null, null)])
      this.tell('taskStatusUpdated', made, [status])
    }
    return made
  }
  private statusSent = (task: Task): Shape => { const list = this.list(task.list)!; const one = this.statusOf(task); return { status: one.name, color: one.color, type: one.type, orderindex: list.statuses.indexOf(one) } }
  /** One line of what happened, as an event has it. */
  private item(task: Task, by: string, field: string, before: unknown, after: unknown, data: Shape = {}, more: Shape = {}): Shape {
    return { id: `28007${this.next(14)}`, type: 1, date: String(this.now()), field, parent_id: task.list, data, source: null, user: personSent(by), before, after, ...more }
  }

  /** Changes a task. What is another one afterwards is told, each with an event of its own and with one for any change. */
  change(task: Task, values: Partial<Pick<Task, 'name' | 'text' | 'status' | 'priority' | 'due' | 'hasDueTime' | 'start' | 'hasStartTime' | 'assignees' | 'tags' | 'parent' | 'archived' | 'points' | 'list'>>, by: string): void {
    const events: Array<[string | null, Shape]> = []
    const before = { ...task }
    const [listBefore, statusBefore] = [this.list(task.list)!, this.statusSent(task)]
    Object.assign(task, values)
    if (task.list !== before.list) {
      const named = (list: List): Shape => { const folder = this.folders.find(({ id }) => id === list.folder); const { id, name } = this.space(list.space); return { id: list.id, name: list.name, category: folder ? { id: folder.id, name: folder.name, hidden: false } : { id: `${list.id}0`, name: 'hidden', hidden: true }, project: { id, name } } }
      events.push(['taskMoved', this.item(task, by, 'section_moved', named(listBefore), named(this.list(task.list)!), { mute_notifications: true })])
    }
    if (task.status !== before.status) {
      task.statusSince = this.now()
      task.history = [...task.history.filter(({ status }) => status !== task.status), { status: task.status, since: task.statusSince }]
      task.closedAt = this.statusOf(task).type === 'closed' ? this.now() : null
      events.push(['taskStatusUpdated', this.item(task, by, 'status', statusBefore, this.statusSent(task), { status_type: this.statusOf(task).type })])
    }
    if (task.name !== before.name) events.push([null, this.item(task, by, 'name', before.name, task.name)])
    if (task.text !== before.text) events.push([null, this.item(task, by, 'content', JSON.stringify({ ops: [{ insert: before.text }] }), JSON.stringify({ ops: [{ insert: task.text }] }))])
    const priority = (value: number | null) => (value === null ? null : { id: String(value), priority: PRIORITIES[value - 1], color: '#6fddff', orderindex: String(value) })
    if (task.priority !== before.priority) events.push(['taskPriorityUpdated', this.item(task, by, 'priority', priority(before.priority), priority(task.priority))])
    if (task.due !== before.due) events.push(['taskDueDateUpdated', this.item(task, by, 'due_date', before.due === null ? null : String(before.due), task.due === null ? null : String(task.due), { due_date_time: task.hasDueTime, old_due_date_time: before.hasDueTime })])
    if (task.start !== before.start) events.push([null, this.item(task, by, 'start_date', before.start === null ? null : String(before.start), task.start === null ? null : String(task.start))])
    for (const key of task.assignees) if (!before.assignees.includes(key)) events.push(['taskAssigneeUpdated', this.item(task, by, 'assignee_add', null, personSent(key))])
    for (const key of before.assignees) if (!task.assignees.includes(key)) events.push(['taskAssigneeUpdated', this.item(task, by, 'assignee_rem', personSent(key), null)])
    for (const tag of task.tags) if (!before.tags.includes(tag)) events.push(['taskTagUpdated', this.item(task, by, 'tag', null, [{ name: tag, tag_fg: '#ffffff', tag_bg: '#000000' }])])
    for (const tag of before.tags) if (!task.tags.includes(tag)) events.push(['taskTagUpdated', this.item(task, by, 'tag_removed', [{ name: tag, tag_fg: '#ffffff', tag_bg: '#000000' }], null)])
    for (const name of ['parent', 'archived', 'points'] as const) if (task[name] !== before[name]) events.push([null, this.item(task, by, name, before[name], task[name])])
    if (events.length > 0) task.changedAt = this.now()
    for (const [name, item] of events) {
      if (name !== null) this.tell(name, task, [item])
      this.tell('taskUpdated', task, [item])
    }
  }
  setValue(task: Task, field: Field, value: unknown, by: string): void {
    const before = task.values.get(field.id) ?? null
    if (value === null) task.values.delete(field.id)
    else task.values.set(field.id, value)
    task.changedAt = this.now()
    this.tell('taskUpdated', task, [this.item(task, by, 'custom_field', before, value, {}, { custom_field: fieldSent(field) })])
  }
  say(task: Task, blocks: Shape[], by: string, at = this.now(), parent: string | null = null, tells = true): Comment {
    const comment: Comment = { id: `9015${this.next(10)}`, task: task.id, parent, by, at, blocks, notifies: blocks.flatMap((one) => (one.type === 'tag' ? [personOfId((one.user as Shape).id)!.key] : [])) }
    this.comments.push(comment)
    task.changedAt = Math.max(task.changedAt, at)
    // an answer in a thread is not told
    if (tells && parent === null) {
      const item = this.item(task, by, 'comment', null, comment.id, {}, { comment: { id: comment.id, date: String(at), parent: task.id, type: 1, comment: blocks, text_content: `${wordsOf(blocks)}\n`, user: personSent(by), reactions: [] } })
      this.tell('taskCommentPosted', task, [item])
      this.tell('taskUpdated', task, [item])
    }
    return comment
  }
  remove(task: Task): void {
    for (const one of this.tasks) if (one === task || one.parent === task.id) one.deleted = true
    this.tell('taskDeleted', task, [])
  }

  /** `X-Signature`: over the bytes of the body, with the secret of the webhook. "We will retry the webhook up to five times for each event" */
  private tell(event: string, task: Task, items: Shape[]): void {
    const list = this.list(task.list)!
    for (const hook of this.hooks) {
      if (!hook.events.includes('*') && !hook.events.includes(event)) continue
      if (hook.team !== this.teamOf(list) || (hook.list !== null && hook.list !== list.id) || (hook.space !== null && hook.space !== list.space) || !this.mayList(list, hook.by)) continue
      const body = JSON.stringify({ event, ...(items.length > 0 && { history_items: items }), task_id: task.id, webhook_id: hook.id })
      void this.around.send({
        service: 'clickup', kind: `event/${event}`, url: hook.url, body, timeoutMs: 7_000, again: [5_000, 10_000, 30_000, 60_000],
        headers: (signed) => ({ 'content-type': 'application/json', 'user-agent': 'node-fetch/1.0', 'x-signature': clickupSignature(signed === 'wrong' ? 'another secret' : hook.secret, body) }),
      }).catch(() => {})
    }
  }

  state(): Record<string, unknown> {
    return {
      lists: this.lists.map((one) => ({ id: one.id, name: one.name, folder: this.folders.find(({ id }) => id === one.folder)?.name ?? null, space: this.space(one.space).name, archived: one.archived, statuses: one.statuses.map(({ name }) => name) })),
      tasks: this.tasks.map((one) => ({
        id: one.id, number: this.shownNumber(one), name: one.name, text: one.text, list: this.list(one.list)!.name, space: this.space(this.list(one.list)!.space).name, status: one.status, priority: one.priority === null ? null : PRIORITIES[one.priority - 1], start: one.start === null ? null : new Date(one.start).toISOString(), due: one.due === null ? null : new Date(one.due).toISOString(), assignees: one.assignees, tags: one.tags, by: one.by, parent: one.parent, archived: one.archived, deleted: one.deleted,
        values: Object.fromEntries([...one.values].map(([id, value]) => { const field = this.fields.find((each) => each.id === id)!; return [field.name, shownValue(field, value)] })), comments: this.comments.filter(({ task }) => task === one.id).map(({ id, by, blocks, parent, notifies }) => ({ id, by, text: wordsOf(blocks), blocks, parent, notifies })),
        files: one.files.filter(({ deleted }) => !deleted).map(({ id, name, by }) => ({ id, name, by })),
      })),
      webhooks: this.hooks.map(({ id, url, events, list }) => ({ id, url, events, list })),
    }
  }
}
const shownValue = (field: Field, value: unknown): unknown => (field.type === 'drop_down' ? (field.options.find(({ id }) => id === value)?.name ?? value) : field.type === 'labels' ? (value as string[]).map((id) => field.options.find((one) => one.id === id)?.name ?? id) : value)
function personSent(key: string): Shape {
  const { name, email } = personOf(key)
  return { id: idOfPerson(key), username: name, email, color: '#7b68ee', initials: name.split(' ').map((one) => one[0]).join(''), profilePicture: null }
}
/** The choices of a drop-down field have a "name", and those of labels a "label". */
function fieldSent(field: Field): Shape {
  const options = field.options.map(({ id, name }, orderindex) => ({ id, [field.type === 'labels' ? 'label' : 'name']: name, color: null, orderindex }))
  return { id: field.id, name: field.name, type: field.type, type_config: { ...field.config, ...(options.length > 0 && { options }) }, date_created: '1577378759142', hide_from_guests: false }
}

// ── The API ───────────────────────────────────────────────────────────────────

type Handler = (at: Record<string, string>) => Answer | Promise<Answer>
const LIST_QUERY = ['archived', 'include_markdown_description', 'page', 'order_by', 'reverse', 'subtasks', 'statuses[]', 'include_closed', 'assignees[]', 'tags[]', 'due_date_gt', 'due_date_lt', 'date_created_gt', 'date_created_lt', 'date_updated_gt', 'date_updated_lt', 'date_done_gt', 'date_done_lt', 'custom_fields', 'custom_items[]']

class Asked {
  private readonly used = new Set<string>()
  private body: Shape = {}
  constructor(readonly at: World, readonly who: string, readonly call: AppCall) {}

  // ── What the call says ────

  /** ClickUp does not mind a name that it does not know. Here such a call is wrong, so that nobody waits for what never comes. */
  private q(...known: readonly string[]): URLSearchParams {
    const other = [...this.call.query.keys()].find((name) => !known.includes(name))
    if (other !== undefined) throw wrong(`this made-up copy knows no "${other}" here`)
    return this.call.query
  }
  /** "please always use the content type application/json" */
  private json(known: Readonly<Record<string, 'text' | 'number' | 'whole' | 'flag' | 'texts' | 'numbers' | 'any' | 'people'>>): Shape {
    if (mediaType(this.call.headers) !== 'application/json') throw wrong('Content type is not application/json')
    const sent = jsonOf(this.call.body)
    if (!isRecord(sent)) throw wrong('Unexpected token in JSON')
    const is = (kind: string, value: unknown): boolean => {
      switch (kind) {
        case 'text': return typeof value === 'string'
        case 'number': return typeof value === 'number'
        case 'whole': return Number.isInteger(value)
        case 'flag': return typeof value === 'boolean'
        case 'texts': return Array.isArray(value) && value.every((one) => typeof one === 'string')
        case 'numbers': return Array.isArray(value) && value.every((one) => Number.isInteger(one))
        case 'people': return isRecord(value) && ['add', 'rem'].every((name) => is('numbers', value[name]))
        default: return true
      }
    }
    for (const [name, value] of Object.entries(sent)) {
      if (!(name in known)) throw wrong(`this made-up copy knows no "${name}" here`)
      const kind = known[name]!
      // nothing at all empties a day or a priority
      if (value === null ? !['priority', 'due_date', 'start_date', 'parent', 'points', 'value'].includes(name) : !is(kind, value)) throw wrong(`${name} is not valid`)
    }
    return (this.body = sent)
  }
  private has = (name: string) => name in this.body
  private flagOf(value: string | null, usual: boolean): boolean {
    if (value === null) return usual
    if (value !== 'true' && value !== 'false') throw wrong('A flag is true or false')
    return value === 'true'
  }
  private ok = (body: unknown): Answer => ({ status: 200, body })

  // ── What is meant ────

  workspace(id: string): void {
    if (!this.at.mayTeam(id, this.who)) throw foreign()
  }
  private spaceAt(id: string): Space {
    const found = this.at.spaces.find((one) => one.id === id)
    if (!found || (found.members !== null && !found.members.includes(this.who))) throw foreign()
    return found
  }
  private listAt(id: string): List {
    if (!/^\d+$/.test(id)) throw wrong('List ID invalid', 'INPUT_003')
    const found = this.at.list(id)
    if (!found || !this.at.mayList(found, this.who)) throw foreign()
    return found
  }
  /** A task by its number, or by the one that people see, when the call says so. */
  private taskAt(id: string, isBoth = false): Task {
    const { query } = this.call
    const isCustom = query.get('custom_task_ids') === 'true'
    if (isCustom) this.workspace(query.get('team_id') ?? '')
    const found = isCustom || (isBoth && /^[A-Z]+-\d+$/.test(id)) ? this.at.tasks.find((one) => this.at.shownNumber(one) === id && (!isCustom || this.at.teamOf(one) === query.get('team_id'))) : this.at.task(id)
    // it does not say whether there is none, or whether somebody else has it
    if (!found || !this.at.mayList(this.at.list(found.list)!, this.who)) throw foreign()
    if (found.deleted) throw new No(404, 'ITEM_013', 'Task not found, deleted')
    return found
  }
  /** Whoever only looks changes nothing: victor is a guest who may read. */
  private changed(task: Task): Task {
    if (this.who === 'victor') throw new No(401, 'ACCESS_083', 'You do not have access to do this')
    return task
  }
  private people = (ids: unknown): string[] => (ids as number[]).map((id) => { const found = personOfId(id); if (!found) throw wrong('Assignee invalid', 'ITEM_023'); return found.key })
  private statusIn(list: List, value: unknown): string {
    const found = list.statuses.find(({ name }) => name === String(value).toLowerCase())
    if (!found) throw new No(400, 'CRTSK_001', 'Status not found')
    return found.name
  }
  private priority(value: unknown): number | null {
    if (value === null) return null
    if (![1, 2, 3, 4].includes(value as number)) throw wrong('Priority invalid', 'INPUT_009')
    return value as number
  }

  // ── What a record looks like ────

  private place(list: List): Shape {
    const folder = this.at.folders.find(({ id }) => id === list.folder)
    const shown = folder ? { id: folder.id, name: folder.name, hidden: false, access: true } : { id: `${list.id}0`, name: 'hidden', hidden: true, access: true }
    return { list: { id: list.id, name: list.name, access: true }, project: shown, folder: shown, space: { id: list.space } }
  }
  private status = (list: List, one: Status): Shape => ({ id: one.id, status: one.name, color: one.color, orderindex: list.statuses.indexOf(one), type: one.type })
  /** Only a field with a value has a "value". */
  private value(field: Field, value: unknown): Shape {
    if (value === undefined) return {}
    if (field.type === 'drop_down') return { value: field.options.findIndex(({ id }) => id === value) }
    if (field.type === 'users') return { value: (value as string[]).map(personSent) }
    if (field.type === 'tasks') return { value: (value as string[]).map((id) => ({ id, name: this.at.task(id)?.name ?? '' })) }
    if (field.type === 'manual_progress') return { value: { current: value, percent_completed: Number(value) / 100 } }
    return { value }
  }
  private file = (one: Stored): Shape => ({ id: one.id, date: String(one.at), title: one.name, type: 1, source: 1, version: 0, extension: one.name.split('.').at(-1), thumbnail_small: null, thumbnail_medium: null, thumbnail_large: null, is_folder: null, mimetype: one.type, hidden: false, size: one.bytes.length, total_comments: 0, resolved_comments: 0, user: personSent(one.by), deleted: false, url: `https://${FILES}/t${CLICKUP_WORKSPACE}/${one.id.replace(/\.[^.]*$/, '')}/${encodeURIComponent(one.name)}`, parent_id: '', email_data: null })
  private task(one: Task, { markdown = false, whole = false }: { markdown?: boolean; whole?: boolean } = {}): Shape {
    const list = this.at.list(one.list)!
    const time = (value: number | null) => (value === null ? null : String(value))
    return {
      id: one.id, custom_id: this.at.shownNumber(one), custom_item_id: 0, name: one.name, text_content: itsPlain(one.text), description: itsPlain(one.text), ...(markdown && { markdown_description: itsMarkdown(one.text) }), status: this.status(list, this.at.statusOf(one)), orderindex: `${one.number}.00000000000000000000000000000000`,
      date_created: String(one.at), date_updated: String(one.changedAt), date_closed: time(one.closedAt), date_done: time(one.closedAt), archived: one.archived, creator: personSent(one.by), assignees: one.assignees.map(personSent), group_assignees: [], watchers: one.watchers.map(personSent),
      checklists: one.checklists.map((each, orderindex) => ({ id: each.id, task_id: one.id, name: each.name, date_created: String(one.at), orderindex, creator: idOfPerson(one.by), resolved: each.items.filter(({ done }) => done).length, unresolved: each.items.filter(({ done }) => !done).length, items: each.items.map((item, index) => ({ id: item.id, name: item.name, orderindex: index, assignee: item.by === null ? null : personSent(item.by), group_assignee: null, resolved: item.done, parent: null, date_created: String(one.at), children: [] })) })),
      tags: one.tags.map((name) => ({ name, tag_fg: '#ffffff', tag_bg: '#000000', creator: idOfPerson('olivia') })), parent: one.parent, top_level_parent: one.parent, priority: one.priority === null ? null : { color: '#6fddff', id: String(one.priority), orderindex: String(one.priority), priority: PRIORITIES[one.priority - 1] },
      due_date: time(one.due), start_date: time(one.start), points: one.points, time_estimate: null, custom_fields: this.at.fieldsOf(list).map((field) => ({ ...fieldSent(field), ...this.value(field, one.values.get(field.id)), required: false })), dependencies: [], linked_tasks: [], locations: [], team_id: this.at.teamOf(one), url: `https://${APP}/t/${one.id}`,
      sharing: { public: false, public_share_expires_on: null, public_fields: ['assignees'], token: null, seo_optimized: false }, permission_level: 'create', ...this.place(list), ...(whole && { attachments: one.files.filter(({ deleted }) => !deleted).map(this.file) }),
    }
  }
  private listOf(one: List): Shape {
    const { list: _, project: __, folder } = this.place(one) as { list: unknown; project: unknown; folder: unknown }
    return { id: one.id, name: one.name, orderindex: this.at.lists.indexOf(one), content: one.about, status: null, priority: null, assignee: null, task_count: this.at.tasks.filter(({ list, deleted }) => list === one.id && !deleted).length, due_date: null, start_date: null, folder, space: { id: one.space, name: this.at.space(one.space).name, access: true }, archived: one.archived, override_statuses: true, statuses: one.statuses.map((each) => this.status(one, each)), permission_level: this.who === 'victor' ? 'read' : 'create' }
  }
  private comment = (one: Comment): Shape => ({ id: one.id, comment: one.blocks, comment_text: wordsOf(one.blocks), user: personSent(one.by), resolved: false, assignee: null, assigned_by: null, reactions: [], date: String(one.at), reply_count: String(this.at.comments.filter(({ parent }) => parent === one.id).length) })

  // ── Lists of tasks ────

  private tasksIn(all: readonly Task[], places: readonly string[]): Answer {
    // only a list can say which of its tasks are put away
    const q = this.q(...LIST_QUERY.filter((name) => name !== 'archived' || places.length === 0), ...places)
    const page = Number(q.get('page') ?? 0)
    if (!Number.isInteger(page) || page < 0) throw wrong('Page invalid', 'PAGE_001')
    const [withClosed, withSubtasks, isArchived, markdown] = [this.flagOf(q.get('include_closed'), false), this.flagOf(q.get('subtasks'), false), this.flagOf(q.get('archived'), false), this.flagOf(q.get('include_markdown_description'), false)]
    const [statuses, assignees, tags] = [q.getAll('statuses[]').map((one) => one.toLowerCase()), q.getAll('assignees[]').map(Number), q.getAll('tags[]').map((one) => one.toLowerCase())]
    const time = (name: string): number | null => {
      const value = q.get(name)
      if (value !== null && !/^\d{1,15}$/.test(value)) throw wrong(`${name} is a time in milliseconds`)
      return value === null ? null : Number(value)
    }
    const inside = (field: string, of: (task: Task) => number | null) => {
      const [from, to] = [time(`${field}_gt`), time(`${field}_lt`)]
      return (task: Task) => { const value = of(task); return (from === null || (value !== null && value > from)) && (to === null || (value !== null && value < to)) }
    }
    const tests = [inside('due_date', ({ due }) => due), inside('date_created', ({ at }) => at), inside('date_updated', ({ changedAt }) => changedAt), inside('date_done', ({ closedAt }) => closedAt)]
    const order = q.get('order_by') ?? 'created'
    if (!['id', 'created', 'updated', 'due_date'].includes(order)) throw wrong('order_by invalid')
    const by = (task: Task) => (order === 'updated' ? task.changedAt : order === 'due_date' ? (task.due ?? 0) : task.at)
    const found = all.filter((task) => !task.deleted && task.archived === isArchived && (withClosed || this.at.statusOf(task).type !== 'closed') && (withSubtasks || task.parent === null) && (statuses.length === 0 || statuses.includes(task.status))
      && (assignees.length === 0 || task.assignees.some((key) => assignees.includes(idOfPerson(key)))) && (tags.length === 0 || task.tags.some((tag) => tags.includes(tag))) && tests.every((test) => test(task)))
    // the newest one comes first, and "reverse" turns it round
    found.sort((a, b) => by(b) - by(a) || b.number - a.number)
    if (this.flagOf(q.get('reverse'), false)) found.reverse()
    const size = Math.min(TASKS, this.call.pageSize ?? TASKS)
    return this.ok({ tasks: found.slice(page * size, (page + 1) * size).map((task) => this.task(task, { markdown })), last_page: found.length <= (page + 1) * size })
  }

  // ── Comments ────

  /** Text, Markdown, or the parts of it, each with how it looks. */
  private blocks(): Shape[] {
    const sent = this.json({ comment_text: 'text', comment: 'any', comment_markdown: 'text', assignee: 'whole', group_assignee: 'text', notify_all: 'flag' })
    const ways = ['comment_text', 'comment', 'comment_markdown'].filter((name) => this.has(name))
    if (ways.length !== 1) throw wrong('Comment text required', 'COMMENT_002')
    if (typeof sent.comment_text === 'string') return [{ text: sent.comment_text, attributes: {} }]
    if (typeof sent.comment_markdown === 'string') return [{ text: itsPlain(sent.comment_markdown), attributes: {} }]
    if (!Array.isArray(sent.comment) || sent.comment.length === 0) throw wrong('Comment invalid', 'COMMENT_002')
    const LOOKS: Record<string, (value: unknown) => boolean> = {
      bold: (value) => value === true, italic: (value) => value === true, code: (value) => value === true, link: (value) => typeof value === 'string' && /^(https?|mailto):/.test(value), indent: (value) => Number.isInteger(value),
      'code-block': (value) => isRecord(value) && typeof value['code-block'] === 'string', list: (value) => isRecord(value) && ['bullet', 'ordered', 'checked', 'unchecked', 'toggled', 'none'].includes(String(value.list)),
    }
    return sent.comment.map((one): Shape => {
      if (!isRecord(one)) throw wrong('Comment invalid', 'COMMENT_002')
      if (one.type === 'tag') {
        const person = isRecord(one.user) ? personOfId(one.user.id) : undefined
        if (!person || Object.keys(one).length !== 2) throw wrong('User invalid', 'COMMENT_005')
        return { type: 'tag', text: `@${person.name}`, user: personSent(person.key) }
      }
      const attributes = one.attributes ?? {}
      if (typeof one.text !== 'string' || !isRecord(attributes) || Object.keys(one).some((name) => name !== 'text' && name !== 'attributes')) throw wrong('Comment invalid', 'COMMENT_002')
      const other = Object.entries(attributes).find(([name, value]) => !LOOKS[name]?.(value))
      if (other) throw wrong(`this made-up copy knows no look "${other[0]}"`)
      // how a whole line looks stands at its end
      if (['list', 'code-block', 'indent'].some((name) => name in attributes) && one.text !== '\n') throw wrong('this made-up copy wants the look of a line at the end of the line')
      return { text: one.text, attributes }
    })
  }
  private commentAt(id: string): Comment {
    const found = this.at.comments.find((one) => one.id === id)
    if (!found) throw new No(404, 'COMMENT_010', 'Comment not found')
    this.taskAt(found.task)
    return found
  }

  // ── Fields ────

  /** What a field takes, and how it is kept. */
  private taken(field: Field, value: unknown): unknown {
    const no = (what: string) => wrong(`Value is not a valid ${what}`, 'FIELD_019')
    if (value === null) return null
    switch (field.type) {
      case 'number':
      case 'currency': if (typeof value !== 'number') throw no('number'); return String(value)
      case 'date': if (!Number.isInteger(value)) throw no('date'); return String(value)
      case 'checkbox': if (typeof value !== 'boolean') throw no('boolean'); return String(value)
      case 'drop_down': if (!field.options.some(({ id }) => id === value)) throw wrong('Value must be an option index or uuid', 'FIELD_011'); return value
      case 'labels': if (!Array.isArray(value) || value.some((one) => !field.options.some(({ id }) => id === one))) throw no('label'); return value.length === 0 ? null : value
      case 'emoji': if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > (field.config.count as number)) throw no('rating'); return String(value)
      case 'url': if (typeof value !== 'string' || !/^https?:\/\/[^\s]+$/.test(value)) throw no('URL'); return value
      case 'email': if (typeof value !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw no('email'); return value
      case 'phone': if (typeof value !== 'string' || !/^\+\d[\d ]+$/.test(value)) throw no('phone number'); return value
      case 'users': { if (!isRecord(value) || !Array.isArray(value.add)) throw no('user'); return this.people(value.add) }
      case 'tasks': { if (!isRecord(value) || !Array.isArray(value.add)) throw no('task'); return value.add.map((id) => this.taskAt(String(id)).id) }
      case 'manual_progress': { if (!isRecord(value) || typeof value.current !== 'number') throw no('progress'); return value.current }
      default: if (typeof value !== 'string') throw no('string'); return value
    }
  }
  private fieldFor(list: List, id: unknown): Field {
    if (typeof id !== 'string' || !UUID.test(id)) throw wrong('Custom field id must be a valid UUID', 'FIELD_006')
    const found = this.at.fieldsOf(list).find((one) => one.id === id)
    if (!found) throw wrong('Custom field not enabled for this task', 'FIELD_033')
    return found
  }

  // ── The routes ────

  readonly routes: ReadonlyArray<[method: string, pattern: string, run: Handler]> = [
    ['GET', '/v2/user', () => { this.q(); return this.ok({ user: { ...personSent(this.who), week_start_day: 1, global_font_support: true, timezone: 'Europe/Berlin' } }) }],
    ['GET', '/v2/team', () => {
      this.q()
      return this.ok({ teams: this.at.workspaces.filter(({ id }) => this.at.mayTeam(id, this.who)).map(({ id, name }) => ({ id, name, color: '#40BC86', avatar: null, members: PEOPLE.filter(({ outside, key }) => !outside && !['grace', 'gus', 'gina'].includes(key) && this.at.mayTeam(id, key)).map(({ key }) => ({ user: { ...personSent(key), role: key === 'olivia' ? 1 : key === 'adam' ? 2 : key === 'victor' ? 4 : 3 } })) })) })
    }],
    ['GET', '/v2/team/{team}/space', ({ team }) => {
      this.workspace(team!)
      const isArchived = this.flagOf(this.q('archived').get('archived'), false)
      return this.ok({ spaces: this.at.spaces.filter((one) => one.team === team && one.archived === isArchived && (one.members === null || one.members.includes(this.who))).map((one) => ({ id: one.id, name: one.name, private: one.members !== null, color: null, avatar: null, admin_can_manage: true, archived: one.archived, statuses: [], multiple_assignees: true, features: { tags: { enabled: true }, custom_fields: { enabled: true } } })) })
    }],
    ['GET', '/v2/space/{space}/folder', ({ space }) => {
      const { id } = this.spaceAt(space!)
      const isArchived = this.flagOf(this.q('archived').get('archived'), false)
      return this.ok({ folders: this.at.folders.filter((one) => one.space === id).map((one, orderindex) => ({ id: one.id, name: one.name, orderindex, override_statuses: false, hidden: false, space: { id, name: this.at.space(id).name, access: true }, task_count: '0', archived: false, statuses: [], lists: this.at.lists.filter(({ folder, archived }) => folder === one.id && archived === isArchived).map((list) => this.listOf(list)) })) })
    }],
    ['GET', '/v2/space/{space}/list', ({ space }) => {
      const { id } = this.spaceAt(space!)
      const isArchived = this.flagOf(this.q('archived').get('archived'), false)
      return this.ok({ lists: this.at.lists.filter((one) => one.space === id && one.folder === null && one.archived === isArchived).map((one) => this.listOf(one)) })
    }],
    ['GET', '/v2/space/{space}/tag', ({ space }) => { this.q(); return this.ok({ tags: this.spaceAt(space!).tags.map((name) => ({ name, tag_fg: '#ffffff', tag_bg: '#000000' })) }) }],
    ['GET', '/v2/list/{list}', ({ list }) => { this.q(); return this.ok(this.listOf(this.listAt(list!))) }],
    ['GET', '/v2/list/{list}/field', ({ list }) => { this.q('include_applied_objects'); return this.ok({ fields: this.at.fieldsOf(this.listAt(list!)).map(fieldSent) }) }],
    ['GET', '/v2/list/{list}/task', ({ list }) => { const { id } = this.listAt(list!); return this.tasksIn(this.at.tasks.filter((one) => one.list === id), []) }],
    ['GET', '/v2/team/{team}/task', ({ team }) => {
      this.workspace(team!)
      const [spaces, lists] = [this.call.query.getAll('space_ids[]'), this.call.query.getAll('list_ids[]')]
      for (const id of spaces) this.spaceAt(id)
      for (const id of lists) this.listAt(id)
      return this.tasksIn(this.at.tasks.filter((one) => { const list = this.at.list(one.list)!; return this.at.teamOf(list) === team && this.at.mayList(list, this.who) && (spaces.length === 0 || spaces.includes(list.space)) && (lists.length === 0 || lists.includes(list.id)) }), ['space_ids[]', 'list_ids[]', 'project_ids[]', 'parent'])
    }],

    ['POST', '/v2/list/{list}/task', ({ list }) => {
      this.q()
      const into = this.listAt(list!)
      this.changed(null as unknown as Task)
      const sent = this.json({ name: 'text', description: 'text', markdown_content: 'text', assignees: 'numbers', archived: 'flag', group_assignees: 'texts', tags: 'texts', status: 'text', priority: 'whole', due_date: 'whole', due_date_time: 'flag', time_estimate: 'whole', start_date: 'whole', start_date_time: 'flag', points: 'number', notify_all: 'flag', parent: 'text', links_to: 'text', check_required_custom_fields: 'flag', custom_fields: 'any', custom_item_id: 'number' })
      if (typeof sent.name !== 'string' || sent.name.trim() === '') throw wrong('Task name invalid', 'INPUT_005')
      if (into.archived) throw wrong('List is archived', 'SUBCAT_015')
      const parent = typeof sent.parent === 'string' ? this.taskAt(sent.parent) : null
      if (parent && parent.list !== into.id) throw wrong('Parent not child of list', 'ITEM_137')
      const status = this.has('status') ? this.statusIn(into, sent.status) : into.statuses[0]!.name
      const values = new Map<string, unknown>()
      for (const one of Array.isArray(sent.custom_fields) ? sent.custom_fields : []) {
        const field = this.fieldFor(into, isRecord(one) ? one.id : null)
        const value = this.taken(field, (one as Shape).value)
        if (value !== null) values.set(field.id, value)
      }
      const tags = ((sent.tags ?? []) as string[]).map((one) => one.toLowerCase())
      // a tag that is not there is made with the task
      const known = this.at.space(into.space).tags
      known.push(...tags.filter((one) => !known.includes(one)))
      const made = this.at.add({
        name: sent.name, list: into.id, status, text: String(sent.markdown_content ?? sent.description ?? ''), assignees: this.people(sent.assignees ?? []), tags, priority: this.has('priority') ? this.priority(sent.priority) : null, due: (sent.due_date ?? null) as number | null, hasDueTime: sent.due_date_time === true, start: (sent.start_date ?? null) as number | null, hasStartTime: sent.start_date_time === true, parent: parent?.id ?? null, values, points: (sent.points ?? null) as number | null,
      }, this.who)
      return this.ok(this.task(made))
    }],
    ['GET', '/v2/task/{task}', ({ task }) => {
      const q = this.q('custom_task_ids', 'team_id', 'include_subtasks', 'include_markdown_description')
      const found = this.taskAt(task!)
      return this.ok({ ...this.task(found, { markdown: this.flagOf(q.get('include_markdown_description'), false), whole: true }), ...(this.flagOf(q.get('include_subtasks'), false) && { subtasks: this.at.tasks.filter((one) => one.parent === found.id && !one.deleted).map((one) => this.task(one)) }) })
    }],
    ['PUT', '/v2/task/{task}', ({ task }) => {
      this.q('custom_task_ids', 'team_id')
      const found = this.changed(this.taskAt(task!))
      const sent = this.json({ name: 'text', description: 'text', markdown_content: 'text', status: 'text', priority: 'whole', due_date: 'whole', due_date_time: 'flag', parent: 'text', time_estimate: 'whole', start_date: 'whole', start_date_time: 'flag', points: 'number', assignees: 'people', group_assignees: 'any', watchers: 'people', archived: 'flag', custom_item_id: 'number' })
      if (this.has('name') && String(sent.name).trim() === '') throw wrong('Task name invalid', 'INPUT_005')
      // "You cannot convert a subtask to a task by setting "parent" to null"
      if (this.has('parent') && (sent.parent === null || this.taskAt(String(sent.parent)) === found)) throw wrong('Parent invalid', 'ITEM_138')
      // "To clear the task description, include Description with " ""
      if (this.has('markdown_content') && sent.markdown_content === '') throw wrong('this made-up copy empties a text with a description of one space')
      const list = this.at.list(found.list)!
      const { add = [], rem = [] } = (sent.assignees ?? {}) as { add?: number[]; rem?: number[] }
      const [more, fewer] = [this.people(add), this.people(rem)]
      const text = this.has('markdown_content') ? String(sent.markdown_content) : this.has('description') ? String(sent.description).trim() : undefined
      this.at.change(found, {
        ...(this.has('name') && { name: String(sent.name) }), ...(text !== undefined && { text }), ...(this.has('status') && { status: this.statusIn(list, sent.status) }), ...(this.has('priority') && { priority: this.priority(sent.priority) }), ...(this.has('due_date') && { due: sent.due_date as number | null, hasDueTime: sent.due_date_time === true }), ...(this.has('start_date') && { start: sent.start_date as number | null, hasStartTime: sent.start_date_time === true }),
        ...(this.has('assignees') && { assignees: [...new Set([...found.assignees, ...more])].filter((one) => !fewer.includes(one)) }), ...(this.has('parent') && { parent: this.taskAt(String(sent.parent)).id }), ...(this.has('archived') && { archived: sent.archived as boolean }), ...(this.has('points') && { points: sent.points as number | null }),
      }, this.who)
      return this.ok(this.task(found))
    }],
    ['DELETE', '/v2/task/{task}', ({ task }) => { this.q('custom_task_ids', 'team_id'); this.at.remove(this.changed(this.taskAt(task!))); return { status: 204 } }],
    ['POST', '/v2/task/{task}/tag/{tag}', ({ task, tag }) => {
      this.q('custom_task_ids', 'team_id')
      const found = this.changed(this.taskAt(task!))
      const name = tag!.toLowerCase()
      const { tags } = this.at.space(this.at.list(found.list)!.space)
      if (!tags.includes(name)) tags.push(name)
      if (!found.tags.includes(name)) this.at.change(found, { tags: [...found.tags, name] }, this.who)
      return this.ok({})
    }],
    ['DELETE', '/v2/task/{task}/tag/{tag}', ({ task, tag }) => {
      this.q('custom_task_ids', 'team_id')
      const found = this.changed(this.taskAt(task!))
      if (!found.tags.includes(tag!.toLowerCase())) throw new No(404, 'TAGS_012', 'Tag not found')
      this.at.change(found, { tags: found.tags.filter((one) => one !== tag!.toLowerCase()) }, this.who)
      return this.ok({})
    }],
    ['POST', '/v2/task/{task}/field/{field}', ({ task, field }) => {
      this.q('custom_task_ids', 'team_id')
      const found = this.changed(this.taskAt(task!))
      const into = this.fieldFor(this.at.list(found.list)!, field)
      const sent = this.json({ value: 'any', value_options: 'any' })
      if (!this.has('value')) throw wrong('Value required', 'FIELD_017')
      this.at.setValue(found, into, this.taken(into, sent.value), this.who)
      return this.ok({})
    }],
    ['DELETE', '/v2/task/{task}/field/{field}', ({ task, field }) => {
      this.q('custom_task_ids', 'team_id')
      const found = this.changed(this.taskAt(task!))
      this.at.setValue(found, this.fieldFor(this.at.list(found.list)!, field), null, this.who)
      return this.ok({})
    }],
    ['GET', '/v2/task/bulk_time_in_status/task_ids', () => {
      const ids = this.q('task_ids').getAll('task_ids')
      if (ids.length < 1 || ids.length > 100) throw wrong('task_ids has 1 to 100 numbers')
      if (!this.at.knowsTimes) throw new No(400, 'STATUS_009', 'Time in Status ClickApp is not enabled')
      return this.ok(Object.fromEntries(ids.map((id) => {
        const task = this.taskAt(id)
        const list = this.at.list(task.list)!
        const shown = ({ status, since }: { status: string; since: number }) => { const known = list.statuses.find(({ name }) => name === status); return { status, color: known?.color ?? '#d3d3d3', type: known?.type ?? 'custom', total_time: { by_minute: Math.floor((this.at.now() - since) / 60_000), since: String(since) }, orderindex: known ? list.statuses.indexOf(known) : -1 } }
        const { status, color, total_time } = shown({ status: task.status, since: task.statusSince })
        return [id, { current_status: { status, color, total_time }, status_history: task.history.map(shown) }]
      })))
    }],

    ['GET', '/v2/task/{task}/comment', ({ task }) => {
      const q = this.q('custom_task_ids', 'team_id', 'start', 'start_id')
      const found = this.taskAt(task!)
      const [start, startId] = [q.get('start'), q.get('start_id')]
      // "you must use the start and start_id parameters together"
      if ((start === null) !== (startId === null) || (start !== null && !/^\d+$/.test(start))) throw wrong('start and start_id go together')
      const all = this.at.comments.filter((one) => one.task === found.id && one.parent === null).toSorted((a, b) => b.at - a.at || Number(b.id) - Number(a.id))
      const from = startId === null ? 0 : all.findIndex((one) => one.at < Number(start) || (one.at === Number(start) && Number(one.id) < Number(startId)))
      const size = Math.min(COMMENTS, this.call.pageSize ?? COMMENTS)
      return this.ok({ comments: from < 0 ? [] : all.slice(from, from + size).map(this.comment) })
    }],
    ['POST', '/v2/task/{task}/comment', ({ task }) => {
      this.q('custom_task_ids', 'team_id')
      const found = this.taskAt(task!)
      const made = this.at.say(found, this.blocks(), this.who)
      return this.ok({ id: Number(made.id), hist_id: uuidOf(`clickup/deed/${made.id}`), date: made.at })
    }],
    ['GET', '/v2/comment/{comment}/reply', ({ comment }) => { this.q(); const found = this.commentAt(comment!); return this.ok({ comments: this.at.comments.filter((one) => one.parent === found.id).toReversed().map(this.comment) }) }],
    ['POST', '/v2/comment/{comment}/reply', ({ comment }) => {
      this.q()
      const parent = this.commentAt(comment!)
      const made = this.at.say(this.at.task(parent.task)!, this.blocks(), this.who, undefined, parent.id)
      return this.ok({ id: Number(made.id), hist_id: uuidOf(`clickup/deed/${made.id}`), date: made.at })
    }],
    ['DELETE', '/v2/comment/{comment}', ({ comment }) => {
      this.q()
      const found = this.commentAt(comment!)
      if (found.by !== this.who) throw new No(401, 'ACCESS_083', 'You do not have access to do this')
      this.at.comments = this.at.comments.filter((one) => one !== found && one.parent !== found.id)
      return this.ok({})
    }],

    ['POST', '/v2/task/{task}/attachment', async ({ task }) => {
      this.q('custom_task_ids', 'team_id')
      const found = this.changed(this.taskAt(task!))
      if (mediaType(this.call.headers) !== 'multipart/form-data') throw wrong('Content type is not multipart/form-data', 'ATTCH_024')
      const sent = (await formOf(this.call))?.get('attachment')
      if (typeof sent !== 'object') throw wrong('No attachment', 'ATTCH_039')
      const { name, type, bytes } = sent as { name: string; type: string; bytes: Uint8Array }
      const made: Stored = { id: `${uuidOf(`clickup/file/${this.at.next(3)}`)}.${name.split('.').at(-1)}`, name, type, bytes, at: this.at.now(), by: this.who, deleted: false }
      found.files.push(made)
      found.changedAt = this.at.now()
      const { id, date, title, extension, url } = this.file(made)
      return this.ok({ id, version: '0', date: Number(date), title, extension, thumbnail_small: null, thumbnail_large: null, url })
    }],
    ['DELETE', '/v3/workspaces/{workspace}/attachments/{file}', ({ workspace, file }) => {
      this.q()
      this.workspace(workspace!)
      const found = this.at.tasks.flatMap((one) => (one.deleted || this.at.teamOf(one) !== workspace ? [] : one.files)).find(({ id, deleted }) => id === file && !deleted)
      if (!found) throw new NoV3(404, 'Attachment not found')
      if (this.who === 'victor') throw new NoV3(403, 'You do not have access to do this')
      found.deleted = true
      return { status: 204 }
    }],
    ['PUT', '/v3/workspaces/{workspace}/tasks/{task}/home_list/{list}', ({ workspace, task, list }) => {
      this.q()
      this.workspace(workspace!)
      const sent = this.json({ move_custom_fields: 'flag', custom_fields_to_move: 'texts', status_mappings: 'any' })
      const found = this.taskAt(task!, true)
      if (this.who === 'victor') throw new NoV3(403, 'You do not have access to do this')
      const into = this.listAt(list!)
      if (this.at.teamOf(found) !== workspace || this.at.teamOf(into) !== workspace) throw new NoV3(404, 'Not found in this workspace')
      if (found.parent !== null) throw new NoV3(400, 'Subtasks cannot be moved')
      const mappings = (sent.status_mappings ?? []) as Array<{ source_status?: unknown; destination_status?: unknown }>
      if (!Array.isArray(mappings) || mappings.some((one) => !isRecord(one) || typeof one.source_status !== 'string' || typeof one.destination_status !== 'string')) throw new NoV3(400, 'status_mappings is not valid')
      const wanted = mappings.find((one) => one.source_status === found.status)?.destination_status ?? found.status
      const status = into.statuses.find(({ name }) => name === wanted)
      if (!status) throw new NoV3(400, `Status "${String(wanted)}" is not available in the new List`)
      // without a word about them, the fields that the new list does not have stay behind
      const kept = this.at.fieldsOf(into).map(({ id }) => id)
      found.values = new Map([...found.values].filter(([id]) => kept.includes(id)))
      this.at.change(found, { list: into.id, status: status.name }, this.who)
      return this.ok({ data: { task_id: found.id, new_list_id: into.id } })
    }],

    ['GET', '/v2/team/{team}/webhook', ({ team }) => { this.workspace(team!); this.q(); return this.ok({ webhooks: this.at.hooks.filter((one) => one.by === this.who && one.team === team).map((one) => this.hook(one)) }) }],
    ['POST', '/v2/team/{team}/webhook', ({ team }) => {
      this.workspace(team!)
      this.q()
      const sent = this.json({ endpoint: 'text', events: 'any', space_id: 'any', folder_id: 'any', list_id: 'any', task_id: 'text' })
      const events = Array.isArray(sent.events) ? sent.events.map(String) : [String(sent.events)]
      if (typeof sent.endpoint !== 'string' || events.length === 0) throw wrong('Webhook invalid', 'OAUTH_114')
      if (this.at.hooks.some((one) => one.url === sent.endpoint && one.by === this.who)) throw wrong('Webhook configuration already exists', 'OAUTH_171')
      const made: Hook = { id: uuidOf(`clickup/hook/${this.at.next(3)}`), team: team!, by: this.who, url: appAddress(sent.endpoint, 'endpoint'), events, secret: createHmac('sha256', 'the secrets of ClickUp').update(this.at.next(3)).digest('hex').toUpperCase(), list: this.has('list_id') ? this.listAt(String(sent.list_id)).id : null, space: this.has('space_id') ? this.spaceAt(String(sent.space_id)).id : null }
      this.at.hooks.push(made)
      return this.ok({ id: made.id, webhook: this.hook(made) })
    }],
    ['DELETE', '/v2/webhook/{webhook}', ({ webhook }) => {
      this.q()
      if (!this.at.hooks.some((one) => one.id === webhook && one.by === this.who)) throw new No(404, 'OAUTH_145', 'Webhook not found')
      this.at.hooks = this.at.hooks.filter((one) => one.id !== webhook)
      return this.ok({})
    }],
  ]
  private hook = (one: Hook): Shape => ({ id: one.id, userid: idOfPerson(one.by), team_id: Number(one.team), endpoint: one.url, client_id: 'QVOQP06ZXC6CMGVFKB0ZT7J9Y7APOYGO', events: one.events, task_id: null, list_id: one.list === null ? null : Number(one.list), folder_id: null, space_id: one.space === null ? null : Number(one.space), health: { status: 'active', fail_count: 0 }, secret: one.secret })
}

export function createClickup(around: Around): AppService {
  const { limits, now } = around
  let world: World | null = null
  let grants = new Grants(now)
  const here = () => (world ??= new World(() => now().getTime(), around))
  const says = (status: number, err: string, code: string, headers?: Record<string, string>): Answer => ({ status, ...(headers && { headers }), body: { err, ECODE: code } })
  const trace = () => ({ trace_id: String(numberOf(String(around.next()))), timestamp: now().getTime() })
  const tooMany = (seconds: number): Answer => says(429, 'Rate limit reached', 'APP_002', { 'x-ratelimit-limit': String(PER_MINUTE), 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(now().getTime() / 1_000) + seconds) })
  const personal = (person: string) => `pk_${deskToken('clickup', person)}`

  /** "Authorization: {personal_token}", and "Authorization: Bearer {access_token}" for a token of the sign-in. */
  function signedIn(call: AppCall): string | Answer {
    const given = call.headers.authorization
    if (given === undefined || given === '') return says(400, 'Authorization header required', 'OAUTH_017')
    const owner = PEOPLE.find(({ key, outside }) => !outside && given === personal(key))
    if (owner) return owner.key
    const found = given.startsWith('Bearer ') ? grants.look(bearerOf(given)) : 'unknown'
    return typeof found === 'string' ? says(401, 'Token invalid', 'OAUTH_025') : found.grant.person!.key
  }

  async function api(call: AppCall): Promise<Answer> {
    const path = call.path.replace(/^\/api/, '')
    if (path === '/v2/oauth/token' && call.method === 'POST') return token(call)
    const who = signedIn(call)
    if (typeof who !== 'string') return who
    const wait = limits.take(`clickup/${who}`, PER_MINUTE, PER_MINUTE / 60)
    if (wait !== null) return tooMany(wait)
    const asked = new Asked(here(), who, call)
    const found = asked.routes.flatMap(([method, pattern, run]) => { const at = method === call.method ? partsOf(path, pattern) : null; return at ? [{ at, run, names: Object.keys(at).length }] : [] }).toSorted((a, b) => a.names - b.names)[0]
    if (!found) return says(404, 'Route not found', 'APP_001')
    try {
      return await found.run(found.at)
    } catch (error) {
      if (error instanceof NoV3) return { status: error.status, body: { status: error.status, message: error.message, ...trace() } }
      if (error instanceof No) return path.startsWith('/v3/') ? { status: error.status, body: { status: error.status, message: error.message, ...trace() } } : says(error.status, error.message, error.code)
      throw error
    }
  }

  /** "https://app.clickup.com/api?client_id={client_id}&redirect_uri={redirect_uri}&state={state}": nothing says what the program may do. */
  function authorize(call: AppCall): Answer {
    const { query } = call
    const redirectUri = query.get('redirect_uri') ?? ''
    if (query.get('client_id') !== DEV_CLICKUP.clientId) return html(400, 'Unknown app', '<h1>Unknown app</h1><p>The client_id is not one of this ClickUp.</p>')
    if (!isLoopback(redirectUri)) return html(400, 'Unknown address', '<h1>Unknown address</h1><p>The redirect_uri is not one that was entered for the app.</p>')
    const as = agreedAs(call)
    if (as === null) return agreePage(call, 'ClickUp: choose the workspaces', 'Nexgile Agents', ['everything that you may do in the workspace Acme'])
    if (as === 'denied') return backTo(redirectUri, { error: 'access_denied', state: query.get('state') })
    return backTo(redirectUri, { code: grants.code('made-up-clickup-code-', grants.grant({ clientId: DEV_CLICKUP.clientId, person: as, scopes: [], audience: 'clickup' }), { redirectUri, challenge: query.get('code_challenge'), seconds: 120 }), state: query.get('state') })
  }
  /** It answers with the token alone: no end, no refresh token and no rights. */
  async function token(call: AppCall): Promise<Answer> {
    const sent = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    const form: Map<string, unknown> | null = isRecord(sent) ? new Map(Object.entries(sent)) : await formOf(call)
    const field = (name: string) => { const value = form?.get(name); return typeof value === 'string' ? value : '' }
    if (field('client_id') !== DEV_CLICKUP.clientId || field('client_secret') !== DEV_CLICKUP.clientSecret) return says(401, 'Client not found', 'OAUTH_010')
    // the documents name three fields. An address beside them has to be the one of the page
    const found = grants.redeem(field('code'), { clientId: DEV_CLICKUP.clientId, redirectUri: field('redirect_uri') || (grants.codes.get(field('code'))?.redirectUri ?? ''), verifier: field('code_verifier') || undefined })
    if (typeof found === 'string') return says(400, 'Code invalid', 'OAUTH_014')
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { access_token: grants.issue(null, found, 100 * 365 * 86_400), token_type: 'Bearer' } }
  }

  function file(call: AppCall): Answer {
    if (call.headers.authorization !== undefined) return { status: 400, headers: { 'content-type': 'text/plain' }, body: 'this made-up copy takes no sign-in at the place of the files' }
    const found = here().tasks.flatMap(({ files, deleted }) => (deleted ? [] : files)).find(({ id, name, deleted }) => !deleted && call.path === `/t${CLICKUP_WORKSPACE}/${id.replace(/\.[^.]*$/, '')}/${encodeURIComponent(name)}`)
    return found && call.method === 'GET' ? { status: 200, headers: { 'content-type': found.type }, body: found.bytes } : { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not Found' }
  }

  const listNamed = (input: Input): List => {
    const [space, name] = [maybeText(input, 'space') ?? 'Product', maybeText(input, 'list') ?? 'Shop']
    const found = here().lists.find((one) => one.id === name || (one.name === name && here().space(one.space).name === space))
    if (!found) throw new BadCommand(`list is one of ${here().lists.map((one) => `${here().space(one.space).name}: ${one.name}`).join(', ')}`)
    return found
  }
  const taskIn = (input: Input): Task => {
    const asked = textIn(input, 'task')
    const found = here().tasks.find((one) => !one.deleted && (one.id === asked || one.name === asked || here().shownNumber(one) === asked))
    if (!found) throw new BadCommand('task is the number or the name of one that is there')
    return found
  }
  const who = (input: Input) => personOf(input.person ?? 'mia').key
  const timeIn = (input: Input, field: string): number | null | undefined => {
    const value = input[field]
    if (value === undefined || value === null) return value as null | undefined
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new BadCommand(`${field} is a time such as 2027-04-30T10:00:00Z`)
    return Date.parse(value)
  }
  const peopleIn = (input: Input, field: string) => (input[field] === undefined ? undefined : listIn(input, field).map((one) => personOf(one).key))
  const DOCS = 'https://developer.clickup.com/docs'
  const REFERENCE = 'https://developer.clickup.com/reference'

  return {
    name: 'clickup',
    label: 'ClickUp',
    hosts: [API, APP, FILES],
    handle(call) {
      if (call.host === FILES) return file(call)
      if (call.host === APP) return call.path === '/api' && (call.method === 'GET' || call.method === 'POST') ? authorize(call) : html(404, 'Nothing here', '<h1>Nothing here</h1>')
      return call.path.startsWith('/api/v') ? api(call) : says(404, 'Route not found', 'APP_001')
    },
    failure(kind, call) {
      if (kind === 'limit_429') return tooMany(30)
      if (kind === 'token_ended') {
        grants.end(bearerOf(call.headers.authorization))
        return says(401, 'Token invalid', 'OAUTH_025')
      }
      return call.path.startsWith('/api/v3/') ? { status: 500, body: { status: 500, message: 'Internal Server Error', ...trace() } } : says(500, 'Internal Server Error', 'SHARD_006')
    },
    state: () => ({ ...here().state(), sign_ins: [...grants.access.values()].map(({ grant, ended }) => ({ person: grant.person!.email, ended: ended || grant.ended })) }),
    signIns: () => ({ client_id: DEV_CLICKUP.clientId, client_secret: DEV_CLICKUP.clientSecret, redirect_uri: 'any address of this machine', workspace: CLICKUP_WORKSPACE, personal_tokens: Object.fromEntries(PEOPLE.filter(({ outside }) => !outside).map(({ key }) => [key, personal(key)])) }),
    guide: {
      follows: [`${DOCS}/authentication`, `${DOCS}/tasks`, `${DOCS}/customfields`, `${DOCS}/comment-formatting`, `${DOCS}/task-comments-pagination`, `${DOCS}/move-a-task-to-a-new-list`, `${DOCS}/webhooks`, `${DOCS}/webhooksignature`, `${DOCS}/webhooktaskpayloads`, `${DOCS}/rate-limits`, `${DOCS}/common_errors`, `${REFERENCE}/gettasks`, `${REFERENCE}/getfilteredteamtasks`, `${REFERENCE}/movetask`],
      read: '2026-12-29',
      notPlayed: ['Docs, Chat, goals, views, time and guests', 'Making spaces, folders, lists and fields', 'Tasks in more than one list, dependencies and other kinds of tasks', 'Fields that belong to a folder or to the whole workspace', 'Webhooks of a folder or of one task, and what becomes of one that fails too often', 'The limits of a plan, such as 60 uses of own fields'],
      refusals: [
        { what: 'No token, or a wrong one', answer: '400 OAUTH_017 and 401 OAUTH_025', document: `${DOCS}/common_errors` },
        { what: 'Another workspace, a private space, and a task or a list that is not there', answer: '401 OAUTH_027 "Team not authorized"', document: `${DOCS}/common_errors` },
        { what: 'A task that was deleted', answer: '404 ITEM_013', document: `${REFERENCE}/gettask` },
        { what: 'A change by somebody who only looks, and somebody else\'s comment', answer: '401', document: `${REFERENCE}/updatetask` },
        { what: 'A sign-in of an unknown program, or a code that was used before', answer: 'a page that says so, and 400', document: `${DOCS}/authentication` },
        { what: 'A task without a name, a state that the list does not have, a priority of 5', answer: '400', document: `${REFERENCE}/createtask` },
        { what: 'A subtask in another list than its task', answer: '400', document: `${REFERENCE}/createtask` },
        { what: 'A body that is no JSON, and a field or a filter that is not known', answer: '400, the second one only here', document: `${DOCS}/faq` },
        { what: 'A value of an own field that is of the wrong kind, and a field that the list does not have', answer: '400', document: `${DOCS}/customfields` },
        { what: 'Moving a subtask, and moving a task to a list without its state and without saying which one it gets', answer: '400', document: `${DOCS}/move-a-task-to-a-new-list` },
        { what: 'A comment with a look that comments do not have, or with nobody behind a tag', answer: '400', document: `${DOCS}/comment-formatting` },
        { what: '"start" of a page of comments without "start_id"', answer: '400', document: `${DOCS}/task-comments-pagination` },
        { what: 'How long tasks have their state, when the workspace has that switched off', answer: '400', document: `${REFERENCE}/getbulktaskstimeinstatus` },
        { what: 'A second webhook with the same address', answer: '400 OAUTH_171', document: `${DOCS}/common_errors` },
        { what: 'More than 100 calls in a minute of one token', answer: '429 APP_002 with X-RateLimit-Reset', document: `${DOCS}/rate-limits` },
        { what: 'A sign-in beside the link to a file', answer: '400, only here', document: `${DOCS}/attachments` },
      ],
    },
    commands: {
      task: {
        takes: '{ "name": "…", "person"?: "mia", "list"?: "Shop", "space"?: "Product", "text"?, "assignees"?: ["eddie"], "tags"?: ["urgent"], "status"?, "due"?: "2027-04-30T10:00:00Z", "parent"?: "a task" } makes a task as a person',
        run(input) {
          onlyFields(input, 'name', 'person', 'list', 'space', 'text', 'assignees', 'tags', 'status', 'due', 'parent')
          const [list, status] = [listNamed(input), maybeText(input, 'status')]
          if (status !== undefined && !list.statuses.some(({ name }) => name === status)) throw new BadCommand(`status is one of ${list.statuses.map(({ name }) => name).join(', ')}`)
          return { task: here().add({ name: textIn(input, 'name'), list: list.id, text: maybeText(input, 'text') ?? '', assignees: peopleIn(input, 'assignees') ?? [], tags: input.tags === undefined ? [] : listIn(input, 'tags').map(String), ...(status !== undefined && { status }), due: timeIn(input, 'due') ?? null, hasDueTime: true, parent: input.parent === undefined ? null : taskIn({ task: input.parent }).id }, who(input)).id }
        },
      },
      change: {
        takes: '{ "task": "its number or name", "person"?: "mia", "name"?, "text"?, "status"?: "in review", "priority"?: 1, "due"?: "…" or null, "assignees"?: ["mia"], "tags"?: ["urgent"], "archived"?: true, "area"?: "Blog" } changes a task as a person',
        run(input) {
          onlyFields(input, 'task', 'person', 'name', 'text', 'status', 'priority', 'due', 'assignees', 'tags', 'archived', 'area')
          const task = taskIn(input)
          const [name, status, due] = [maybeText(input, 'name'), maybeText(input, 'status'), timeIn(input, 'due')]
          const list = here().list(task.list)!
          if (status !== undefined && !list.statuses.some((one) => one.name === status)) throw new BadCommand(`status is one of ${list.statuses.map((one) => one.name).join(', ')}`)
          here().change(task, {
            ...(name !== undefined && { name }), ...(typeof input.text === 'string' && { text: input.text }), ...(status !== undefined && { status }), ...(typeof input.priority === 'number' && { priority: input.priority }), ...(due !== undefined && { due, hasDueTime: due !== null }), ...(input.assignees !== undefined && { assignees: peopleIn(input, 'assignees')! }), ...(input.tags !== undefined && { tags: listIn(input, 'tags').map(String) }),
            ...(typeof input.archived === 'boolean' && { archived: input.archived }),
          }, who(input))
          if (input.area !== undefined) {
            const field = here().fieldsOf(list).find((one) => one.name === 'Area')
            const option = field?.options.find((one) => one.name === input.area)
            if (!option) throw new BadCommand(`area is one of ${field?.options.map((one) => one.name).join(', ')}`)
            here().setValue(task, field!, option.id, who(input))
          }
        },
      },
      move: { takes: '{ "task": "its number or name", "list": "Ideas", "space"?: "Product", "person"?: "mia" } moves a task to another list', run(input) { onlyFields(input, 'task', 'list', 'space', 'person'); const [task, list] = [taskIn(input), listNamed(input)]; here().change(task, { list: list.id, status: list.statuses.some(({ name }) => name === task.status) ? task.status : list.statuses[0]!.name }, who(input)) } },
      comment: {
        takes: '{ "task": "its number or name", "text": "…", "person"?: "mia", "answerTo"?: "the number of a comment" } comments on a task as a person',
        run(input) {
          onlyFields(input, 'task', 'text', 'person', 'answerTo')
          return { comment: here().say(taskIn(input), [{ text: textIn(input, 'text'), attributes: {} }], who(input), undefined, maybeText(input, 'answerTo') ?? null).id }
        },
      },
      delete: { takes: '{ "task": "its number or name" } puts a task into the trash', run: (input) => (onlyFields(input, 'task'), here().remove(taskIn(input))) },
      times: { takes: '{ "on": false } switches off that ClickUp says how long a task has its state', run(input) { onlyFields(input, 'on'); if (typeof input.on !== 'boolean') throw new BadCommand('on is true or false'); here().knowsTimes = input.on } },
      webhook: {
        takes: '{ "request_url": "http://127.0.0.1:…", "secret": "…", "list"?: "Shop", "space"?: "Product", "events"?: ["taskCreated"] }: a webhook with this secret, without a list for the whole workspace. An empty address: there is none any more',
        run(input) {
          onlyFields(input, 'request_url', 'secret', 'list', 'space', 'events')
          if (input.request_url === '') return void (here().hooks = [])
          here().hooks.push({ id: uuidOf(`clickup/hook/${here().next(3)}`), team: CLICKUP_WORKSPACE, by: 'olivia', url: appAddress(input.request_url, 'request_url'), events: input.events === undefined ? ['*'] : listIn(input, 'events').map(String), secret: textIn(input, 'secret'), list: input.list === undefined ? null : listNamed(input).id, space: null })
        },
      },
      revoke: {
        takes: '{ "person": "mia" }: the person takes the access of the app away',
        run(input) {
          onlyFields(input, 'person')
          const person = personOf(input.person)
          for (const { grant } of grants.access.values()) if (grant.person === person) grant.ended = true
        },
      },
      expire_tokens: { takes: 'nothing: every token of a sign-in ends now. Personal tokens stay', run: () => ({ ended: grants.endAll() }) },
    },
    account: (person) => ({ access_token: grants.issue(null, grants.grant({ clientId: DEV_CLICKUP.clientId, person, scopes: [], audience: 'clickup' }), 100 * 365 * 86_400), token_type: 'Bearer' }),
    reset() {
      world = null
      grants = new Grants(now)
    },
  }
}

/** The token that a person has made on the page of their settings. */
export const clickupToken = (person: string): string => `pk_${deskToken('clickup', person)}`
