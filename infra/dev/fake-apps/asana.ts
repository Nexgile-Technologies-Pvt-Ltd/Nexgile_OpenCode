/**
 * A made-up Asana (CNX-7, #2015): one workspace, projects with sections and own fields, tasks with subtasks, comments, files, and the story of each
 * change. The search is only there on a paid plan, and is behind by a minute. Sources: `guide` at the end of this file.
 */
import { createHmac } from 'node:crypto'
import { type Answer, type AppCall, type AppService, type Around, BadCommand, type FileIn, formOf, isRecord, jsonOf, listIn, mediaType, numberOf, onlyFields, partsOf, PEOPLE, personOf, textIn, type Input } from './core.ts'
import { More, moreRoutes, type Plan, planName, PLANS, suggestedMore } from './asana-more.ts'
import { cursorOf, deskToken, DeskSignIn, fromCursor, maybeText, pageOf, plainText, sizeOf } from './desk.ts'

const API = 'app.asana.com'
/** Where the files lie. Asana gives a link there, which ends soon. */
const FILES = 'asana-user-private-us-east-1.s3.amazonaws.com'
const BASE = '/api/1.0'
/** The program of the company, as it stands in the developer console. */
export const DEV_ASANA = { clientId: 'made-up-asana-app', clientSecret: 'made-up-asana-secret', workspace: String(numberOf('asana/workspace')) } as const
const SCOPES = [
  'attachments:read', 'attachments:write', 'attachments:delete', 'custom_fields:read', 'custom_fields:write', 'goals:read', 'jobs:read', 'portfolios:read', 'portfolios:write', 'project_templates:read', 'projects:read', 'projects:write', 'projects:delete',
  'stories:read', 'stories:write', 'stories:delete', 'tags:read', 'tags:write', 'tasks:read', 'tasks:write', 'tasks:delete', 'team_memberships:read', 'teams:read', 'users:read', 'workspaces:read', 'workspaces.typeahead:read',
  // "Full permissions": the only one for what has no scope of its own yet
  'default',
] as const

/** "The value must be between 1 and 100." */
const MOST_ENTRIES = 100
/** Without a limit, a list that is longer is refused. */
const MOST_AT_ONCE = 1_000
/** Requests in a minute, on a free and on a paid plan, and those of the search. */
const LIMITS = { free: 150, starter: 1_500, advanced: 1_500, enterprise: 1_500, search: 60 } as const
/** "This process can take between 10 and 60 seconds to complete under normal operation" */
const INDEX_MS = 60_000
/** "this URL may only be valid for two minutes" */
const LINK_MS = 120_000
const DAY = 86_400_000
const GID = /^\d{1,20}$/

type FieldType = 'text' | 'number' | 'enum' | 'multi_enum' | 'date' | 'people'
export interface Option { gid: string; name: string; enabled: boolean; color?: string }
export interface Field { about?: string; gid: string; name: string; type: FieldType; options: Option[]; precision: number; isFixed: boolean }
export interface Project {
  gid: string; name: string; notes: string; html: string; isPrivate: boolean; members: Set<string>; fields: string[]; archived: boolean; team: string | null; owner: string | null; start: string | null; due: string | null; view: string; color: string | null; at: number
  /** What each member may do, where that is said. */
  levels: Map<string, string>
  brief: { gid: string; title: string; html: string } | null
}
export interface Section { gid: string; name: string; project: string }
interface Tag { gid: string; name: string; color?: string | null }
type Value = string | number | string[] | null
export interface Task {
  gid: string; name: string; html: string; by: string; assignee: string | null; followers: Set<string>; completed: boolean; completedAt: number | null; completedBy: string | null
  due: string | null; dueAt: string | null; start: string | null; places: Map<string, string>; parent: string | null; tags: string[]; values: Map<string, Value>; createdAt: number; modifiedAt: number; touchedAt: number; needs: string[]
}
interface Story { gid: string; task: string; subtype: string; by: string | null; at: number; html: string; comment: string | null; answers: string | null; isEdited: boolean; more: Record<string, unknown> }
interface Stored { gid: string; parent: string; name: string; type: string; bytes: Uint8Array; at: number; by: string; subtype: 'asana' | 'external'; url: string | null }

export class No extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}
export const bad = (message: string) => new No(400, message)
export const none = (field: string, gid: string) => new No(404, `${field}: Unknown object: ${gid}`)
export const notYours = (what: string) => new No(403, `You do not have access to this ${what}.`)
export const iso = (at: number) => new Date(at).toISOString()
export const isDate = (text: unknown): text is string => typeof text === 'string' && /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text))
export const isTime = (text: unknown): text is string => typeof text === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,6})?)?(Z|[+-]\d\d:?\d\d)$/.test(text)

// ── Rich text ─────────────────────────────────────────────────────────────────

const EVERYWHERE = ['body', 'strong', 'em', 'i', 'u', 's', 'code', 'ol', 'ul', 'li', 'a', 'blockquote', 'pre']
const IN_TASKS = [...EVERYWHERE, 'h1', 'h2', 'hr', 'img', 'table', 'tr', 'td']
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescaped = (text: string) => text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, name: string) => (name.startsWith('#') ? String.fromCodePoint(Number(name.replace('#', '').replace(/^x/i, '0x'))) : (ENTITIES[name] ?? all)))
export const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** "Invalid XML, as well as unsupported tags, will be rejected with a 400 Bad Request error." What is right comes back as Asana writes it. */
function richText(html: string, field: string, isTask: boolean, nameOf: (gid: string) => { type: string; name: string; href: string } | null): string {
  const no = (why: string) => bad(`${field}: XML is invalid: ${why}`)
  const open: string[] = []
  let out = ''
  let at = 0
  const known = isTask ? IN_TASKS : EVERYWHERE
  const text = (words: string) => {
    if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(words) || words.includes('<')) throw no('a sign that is not escaped')
    if (words !== '' && open.length === 0 && words.trim() !== '') throw no('text outside of the body')
    return words
  }
  for (const found of html.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:\s+[a-z-]+="[^"<]*")*)\s*(\/?)>/g)) {
    const [all, closes, name, given, single] = found as unknown as [string, string, string, string, string]
    out += text(html.slice(at, found.index))
    at = found.index! + all.length
    if (!known.includes(name)) throw no(`the tag "${name}" is not supported here`)
    if (closes) {
      if (open.pop() !== name) throw no(`"${name}" is closed and was not open`)
      out += all
      continue
    }
    if ((open.length === 0) !== (name === 'body')) throw no('everything stands in one body')
    if (open.includes('li') && ['h1', 'h2', 'blockquote', 'pre'].includes(name)) throw no(`"${name}" cannot stand in a list`)
    if (open.some((one) => ['h1', 'h2', 'blockquote', 'pre'].includes(one)) && ['ol', 'ul', 'li'].includes(name)) throw no(`a list cannot stand in "${open.at(-1)}"`)
    if (name === 'li' && !['ol', 'ul'].includes(open.at(-1)!)) throw no('"li" stands in a list')
    const attrs = Object.fromEntries([...given.matchAll(/([a-z-]+)="([^"]*)"/g)].map(([, key, value]) => [key!, unescaped(value!)]))
    if (name === 'a') {
      const gid = attrs['data-asana-gid']
      const object = gid === undefined ? null : nameOf(gid)
      if (!object && !/^(https?|mailto):/.test(attrs.href ?? '')) throw bad(`${field}: a link needs an object that you can see, or an address`)
      if (object) {
        const isOwn = attrs['data-asana-dynamic'] === 'false'
        // the words are the name of the object, whatever stood there
        out += `<a href="${escaped(object.href)}" data-asana-accessible="true" data-asana-dynamic="${!isOwn}" data-asana-type="${object.type}" data-asana-gid="${gid}">${isOwn ? '' : `${object.type === 'user' ? '@' : ''}${escaped(object.name)}</a>`}`
        if (single && isOwn) out += '</a>'
        if (!single && !isOwn) {
          const end = html.indexOf('</a>', at)
          if (end < 0) throw no('"a" is not closed')
          throw bad(`${field}: a link to an object has no words of its own here: write <a data-asana-gid="${gid}"/>`)
        }
        if (!single) open.push(name)
        continue
      }
    }
    out += single ? all.replace(/\s*\/>$/, '/>') : all
    if (!single) open.push(name)
  }
  out += text(html.slice(at))
  if (open.length > 0) throw no(`"${open.at(-1)}" is not closed`)
  if (!out.startsWith('<body')) throw no('the text is not in a body')
  return out
}
export const wordsOf = (html: string) => unescaped(html.replace(/<\/(h1|h2|li|tr|blockquote|pre)>/g, '\n').replace(/<[^>]+>/g, '')).trimEnd()

// ── What stands in it ─────────────────────────────────────────────────────────

const PLACES: ReadonlySet<string> = new Set(['added_to_project', 'removed_from_project', 'section_changed'])

export class Workspace {
  readonly gid = DEV_ASANA.workspace
  plan: Plan = 'enterprise'
  /** An organisation has teams, and each project belongs to one. A workspace has none. */
  isOrganization = true
  readonly more: More
  readonly projects: Project[] = []
  readonly sections: Section[] = []
  readonly fields: Field[] = []
  readonly tags: Tag[] = []
  tasks: Task[] = []
  stories: Story[] = []
  files: Stored[] = []
  readonly gone = new Set<string>()
  private count = 0
  constructor(readonly now: () => number) {
    const start = this.now()
    const project = (name: string, sections: string[], more: Partial<Project> = {}) => {
      const made: Project = { gid: this.id(), name, notes: '', html: `<body>${escaped(more.notes ?? '')}</body>`, team: null, owner: 'olivia', start: null, due: null, view: 'list', color: null, at: start - 60 * DAY, levels: new Map(), brief: null, isPrivate: false, members: new Set(['olivia', 'adam', 'eddie', 'mia', 'victor']), fields: [], archived: false, ...more }
      this.projects.push(made)
      for (const one of sections) this.sections.push({ gid: this.id(), name: one, project: made.gid })
      return made
    }
    const field = (name: string, type: FieldType, options: string[] = [], more: Partial<Field> = {}) => {
      const made: Field = { gid: this.id(), name, type, options: options.map((one) => ({ gid: this.id(), name: one, enabled: true })), precision: 0, isFixed: false, ...more }
      this.fields.push(made)
      return made.gid
    }
    const own = [field('Priority', 'enum', ['Low', 'Medium', 'High']), field('Contract level', 'enum', ['Basic', 'Gold']), field('Channels', 'multi_enum', ['Web', 'Mail', 'Phone']), field('Effort', 'number', [], { precision: 2 }), field('Order number', 'text'), field('Promised on', 'date'), field('Reviewer', 'people'), field('Score', 'number', [], { isFixed: true })]
    this.fields[1]!.options.push({ gid: this.id(), name: 'Old', enabled: false })
    const web = project('Website', ['To do', 'Doing', 'Done'], { fields: own, notes: 'The new site.' })
    project('Office move', ['Before', 'After'], { fields: [own[0]!] })
    const pay = project('Salaries', ['January'], { isPrivate: true, members: new Set(['olivia', 'adam']) })
    project('Website', ['To do'], { archived: true })
    for (const name of ['urgent', 'customer: Kunde GmbH', 'internal']) this.tags.push({ gid: this.id(), name })
    const make = (name: string, by: string, days: number, place: Project, section: string, more: Partial<Task> = {}) => this.add({ name, places: new Map([[place.gid, this.sectionOf(place.gid, section)!.gid]]), ...more }, by, start - days * DAY)
    const menu = make('The menu is broken on phones', 'mia', 9, web, 'Doing', {
      html: '<body>It opens <strong>outside</strong> of the screen.\n<ul><li>Phone A</li><li>Phone B</li></ul>See <a href="https://status.acme.test/7">the report</a>.</body>', assignee: 'eddie', due: '2027-04-14',
      tags: [this.tags[0]!.gid], values: new Map<string, Value>([[own[0]!, this.fields[0]!.options[2]!.gid], [own[3]!, 1.5], [own[4]!, 'A-100'], [own[7]!, 42]]),
    })
    const first = this.say(menu, `<body>Since the last release, ${this.mention('eddie')}.</body>`, 'mia', start - 8 * DAY)
    this.say(menu, '<body>I look at it.</body>', 'eddie', start - 7 * DAY, first.comment)
    this.add({ name: 'Try it on Phone B', parent: menu.gid, assignee: 'mia' }, 'eddie', start - 6 * DAY)
    this.files.push({ gid: this.id(), parent: menu.gid, name: 'menu.png', type: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), at: start - 9 * DAY, by: 'mia', subtype: 'asana', url: null })
    make('Write the page about prices', 'adam', 5, web, 'To do', { assignee: 'mia', values: new Map([[own[0]!, this.fields[0]!.options[0]!.gid]]) })
    make('Choose a colour', 'olivia', 30, web, 'Done', { completed: true, completedAt: start - 20 * DAY, completedBy: 'olivia' })
    make('Order boxes', 'mia', 3, this.projects[1]!, 'Before')
    make('Salaries of January', 'olivia', 2, pay, 'January')
    this.more = new More(this)
  }
  /** Numbers that only grow, as people see them. */
  id(): string {
    return String(1_209_000_000_000_000 + ++this.count * 37)
  }
  personGid = (key: string) => String(numberOf(`asana/person/${key}`))
  keyOf = (gid: string) => PEOPLE.find(({ key, outside }) => !outside && this.personGid(key) === gid)?.key ?? null
  mention = (key: string) => `<a href="https://${API}/0/${this.personGid(key)}/list" data-asana-accessible="true" data-asana-dynamic="true" data-asana-type="user" data-asana-gid="${this.personGid(key)}">@${escaped(personOf(key).name)}</a>`
  task = (gid: string) => this.tasks.find((one) => one.gid === gid)
  project = (gid: string) => this.projects.find((one) => one.gid === gid)
  sectionOf = (project: string, name: string) => this.sections.find((one) => one.project === project && one.name === name)
  mayProject = (project: Project, who: string) => !project.isPrivate || project.members.has(who)
  maySee(task: Task, who: string): boolean {
    if (task.assignee === who || task.by === who || task.followers.has(who) || [...task.places.keys()].some((gid) => this.mayProject(this.project(gid)!, who))) return true
    const above = task.parent === null ? undefined : this.task(task.parent)
    return above !== undefined && this.maySee(above, who)
  }

  add(values: Partial<Task> & { name: string }, by: string, at = this.now()): Task {
    const task: Task = {
      gid: this.id(), html: '<body></body>', by, assignee: null, followers: new Set([by, ...(values.assignee ? [values.assignee] : [])]), completed: false, completedAt: null, completedBy: null, due: null, dueAt: null, start: null, places: new Map(), parent: null, tags: [], values: new Map(), createdAt: at, modifiedAt: at, touchedAt: at, needs: [], ...values,
    }
    this.tasks.push(task)
    for (const gid of task.places.keys()) this.tell(task, 'added_to_project', by, { project: this.named(this.project(gid)!, 'project') }, at)
    if (task.assignee !== null) this.tell(task, 'assigned', by, { assignee: this.person(task.assignee) }, at)
    return task
  }
  /** "modified_at" says nothing of a new project, and the lists with "modified_since" know of it all the same. */
  private touch(task: Task, at: number, isPlace = false): void {
    task.touchedAt = Math.max(task.touchedAt, at)
    if (!isPlace) task.modifiedAt = Math.max(task.modifiedAt, at)
  }
  tell(task: Task, subtype: string, by: string | null, more: Record<string, unknown> = {}, at = this.now()): void {
    this.stories.push({ gid: this.id(), task: task.gid, subtype, by, at, html: `<body>${escaped(subtype.replaceAll('_', ' '))}</body>`, comment: null, answers: null, isEdited: false, more })
    this.touch(task, at, PLACES.has(subtype))
  }
  say(task: Task, html: string, by: string, at = this.now(), answers: string | null = null): Story {
    const story: Story = { gid: this.id(), task: task.gid, subtype: 'comment_added', by, at, html, comment: this.id(), answers, isEdited: false, more: {} }
    this.stories.push(story)
    this.touch(task, at)
    return story
  }
  named = (one: { gid: string; name: string }, type: string) => ({ gid: one.gid, resource_type: type, name: one.name })
  person = (key: string) => this.named({ gid: this.personGid(key), name: personOf(key).name }, 'user')

  /** Changes a task, and writes what happened into its stories. */
  change(task: Task, values: Partial<Pick<Task, 'name' | 'html' | 'assignee' | 'completed' | 'due' | 'dueAt' | 'start'>> & { values?: Map<string, Value> }, by: string): void {
    const at = this.now()
    const before = { ...task }
    const { values: own, ...plain } = values
    Object.assign(task, plain)
    if (values.name !== undefined && values.name !== before.name) this.tell(task, 'name_changed', by, { old_name: before.name, new_name: values.name })
    if (values.html !== undefined && values.html !== before.html) this.tell(task, 'notes_changed', by)
    // "Asana doesn't save the previous assignee in our data model": only the new one stands there
    if (values.assignee !== undefined && values.assignee !== before.assignee) {
      if (values.assignee !== null) task.followers.add(values.assignee)
      this.tell(task, values.assignee === null ? 'unassigned' : 'assigned', by, values.assignee === null ? {} : { assignee: this.person(values.assignee) })
    }
    if (values.completed !== undefined && values.completed !== before.completed) {
      Object.assign(task, values.completed ? { completedAt: at, completedBy: by } : { completedAt: null, completedBy: null })
      this.tell(task, values.completed ? 'marked_complete' : 'marked_incomplete', by)
    }
    if (task.due !== before.due || task.dueAt !== before.dueAt || task.start !== before.start) this.tell(task, 'due_date_changed', by, { old_dates: { start_on: before.start, due_at: before.dueAt, due_on: before.due }, new_dates: { start_on: task.start, due_at: task.dueAt, due_on: task.due } })
    for (const [gid, value] of own ?? []) {
      const field = this.fields.find((one) => one.gid === gid)!
      const old = task.values.get(gid) ?? null
      if (JSON.stringify(old) === JSON.stringify(value)) continue
      task.values.set(gid, value)
      this.tell(task, `${field.type}_custom_field_changed`, by, { custom_field: { gid, resource_type: 'custom_field', name: field.name, resource_subtype: field.type, type: field.type }, ...this.changed('old', field, old), ...this.changed('new', field, value) })
    }
  }
  private changed(when: 'old' | 'new', field: Field, value: Value): Record<string, unknown> {
    const option = (gid: string) => { const one = field.options.find((other) => other.gid === gid)!; return { gid, resource_type: 'enum_option', name: one.name, enabled: one.enabled } }
    switch (field.type) {
      case 'text': return { [`${when}_text_value`]: value }
      case 'number': return { [`${when}_number_value`]: value }
      case 'enum': return { [`${when}_enum_value`]: value === null ? null : option(value as string) }
      case 'multi_enum': return { [`${when}_multi_enum_values`]: ((value ?? []) as string[]).map(option) }
      case 'people': return { [`${when}_people_value`]: ((value ?? []) as string[]).map((key) => this.person(key)) }
      case 'date': return { [`${when}_date_value`]: value === null ? null : { date: value, date_time: null } }
    }
  }
  /** Into a project or another section of it. "If no location arguments are given, the task will be added to the end of the project." */
  place(task: Task, project: Project, section: Section | null, by: string): void {
    const before = task.places.get(project.gid)
    const to = section?.gid ?? before ?? this.sections.find((one) => one.project === project.gid)!.gid
    task.places.set(project.gid, to)
    const named = (gid: string) => this.named(this.sections.find((one) => one.gid === gid)!, 'section')
    if (before === undefined) this.tell(task, 'added_to_project', by, { project: this.named(project, 'project') })
    else if (before !== to) this.tell(task, 'section_changed', by, { old_section: named(before), new_section: named(to) })
  }
  remove(task: Task): void {
    this.gone.add(task.gid)
    this.tasks = this.tasks.filter((one) => one !== task)
    for (const below of this.tasks.filter(({ parent }) => parent === task.gid)) this.remove(below)
  }

  state(): Record<string, unknown> {
    const project = (gid: string) => this.project(gid)!.name
    return {
      plan: this.plan, projects: this.projects.map(({ gid, name, isPrivate, archived, members }) => ({ gid, name, private: isPrivate, archived, members: [...members] })), sections: this.sections.map(({ gid, name, project: of }) => ({ gid, name, project: project(of) })),
      tasks: this.tasks.map((one) => ({
        gid: one.gid, name: one.name, html: one.html, by: one.by, assignee: one.assignee, followers: [...one.followers], done: one.completed, due: one.dueAt ?? one.due, start: one.start, parent: one.parent, tags: one.tags.map((gid) => this.tags.find((tag) => tag.gid === gid)!.name),
        places: [...one.places].map(([gid, section]) => ({ project: project(gid), section: this.sections.find((other) => other.gid === section)!.name })), values: Object.fromEntries([...one.values].map(([gid, value]) => [this.fields.find((field) => field.gid === gid)!.name, this.shown(gid, value)])),
        comments: this.stories.filter(({ task, subtype }) => task === one.gid && subtype === 'comment_added').map(({ gid, html, by, comment, answers }) => ({ gid, html, by, comment, answers })), files: this.files.filter(({ parent }) => parent === one.gid).map(({ gid, name }) => ({ gid, name })),
      })),
    }
  }
  shown(gid: string, value: Value): string | null {
    if (value === null) return null
    const { options, type } = this.fields.find((one) => one.gid === gid)!
    const word = (one: string) => (type === 'people' ? personOf(one).name : (options.find((option) => option.gid === one)?.name ?? one))
    return Array.isArray(value) ? value.map(word).join(', ') : typeof value === 'string' ? word(value) : String(value)
  }
}

// ── The API ───────────────────────────────────────────────────────────────────

type Shape = Record<string, unknown>
/** The fields that an answer has when nobody names one: those of the full record without the ones that are "Opt In". */
const OPT_IN = new Set(['html_notes', 'project_brief', 'html_text', 'created_by', 'dependencies', 'dependents', 'num_subtasks', 'is_rendered_as_separator', 'comment_gid', 'anchor_gid', 'external'])
const COMPACT: Record<string, readonly string[]> = {
  task: ['name', 'resource_subtype'], project: ['name'], section: ['name'], user: ['name'], tag: ['name'], workspace: ['name'], story: ['created_at', 'created_by', 'resource_subtype', 'text', 'type'], attachment: ['name', 'resource_subtype'], custom_field: ['name', 'resource_subtype', 'type', 'enum_options'], custom_field_setting: ['project', 'custom_field'],
}
/** "opt_fields": what is named, and what is named inside of it. Asana leaves out a name that it does not know; here a question with one is wrong, so that nobody waits for a field that never comes. */
function picked(value: unknown, fields: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((one) => picked(one, fields))
  if (!isRecord(value)) return value
  const out: Shape = { ...('gid' in value && { gid: value.gid, resource_type: value.resource_type }) }
  for (const name of new Set(fields.map((one) => one.split('.')[0]!))) {
    if (name === 'gid' || name === 'resource_type') continue
    if (!(name in value)) {
      if ('resource_type' in value && !KNOWN.has(name)) throw bad(`opt_fields: this made-up copy knows no field "${name}"`)
      continue
    }
    const inside = fields.filter((one) => one.startsWith(`${name}.`)).map((one) => one.slice(name.length + 1))
    out[name] = inside.length > 0 ? picked(value[name], inside) : compact(value[name])
  }
  return out
}
/** Fields that only some of the records have. */
const KNOWN = new Set(['old_section', 'new_section', 'assignee', 'project', 'old_name', 'new_name', 'old_dates', 'new_dates', 'custom_field', 'old_text_value', 'new_text_value', 'old_number_value', 'new_number_value', 'old_enum_value', 'new_enum_value', 'old_multi_enum_values', 'new_multi_enum_values', 'old_people_value', 'new_people_value', 'old_date_value', 'new_date_value', 'is_edited', 'tag', 'follower', 'text_value', 'number_value', 'enum_value', 'multi_enum_values', 'date_value', 'people_value', 'precision', 'enum_options', 'comment_gid', 'anchor_gid'])
function compact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compact)
  if (!isRecord(value) || !('gid' in value)) return value
  return picked(value, COMPACT[String(value.resource_type)] ?? Object.keys(value))
}
const whole = (value: Shape) => picked(value, Object.keys(value).filter((name) => !OPT_IN.has(name)))

interface Who { key: string; scopes: readonly string[] | null }

export class Asked {
  constructor(readonly at: Workspace, readonly who: Who, readonly call: AppCall, readonly around: Around) {}
  may(scope: (typeof SCOPES)[number]): void {
    if (this.who.scopes && !this.who.scopes.includes('default') && !this.who.scopes.includes(scope)) throw new No(403, `Your app does not have the scope that this request needs: ${scope}`)
  }

  // ── What a record looks like ────

  user = (key: string): Shape => ({ ...this.at.person(key), email: personOf(key).email, workspaces: [{ gid: this.at.gid, resource_type: 'workspace', name: 'Acme' }] })
  project(one: Project): Shape {
    const { at } = this
    const team = at.more.teams.find(({ gid }) => gid === one.team)
    const newest = at.more.updates.filter(({ project }) => project === one.gid).toSorted((a, b) => b.at - a.at)[0]
    return {
      ...at.named(one, 'project'), notes: one.notes, html_notes: one.html, archived: one.archived, color: one.color, default_view: one.view, start_on: one.start, due_on: one.due, privacy_setting: one.isPrivate ? 'private' : 'public_to_workspace', default_access_level: 'editor', created_at: iso(one.at),
      owner: one.owner === null ? null : at.person(one.owner), team: team ? at.named(team, 'team') : null, members: [...one.members].map(at.person), project_brief: one.brief === null ? null : { gid: one.brief.gid, resource_type: 'project_brief' },
      current_status_update: newest ? { gid: newest.gid, resource_type: 'status_update', resource_subtype: 'project_status_update', title: newest.title, status_type: newest.state, created_at: iso(newest.at) } : null,
      permalink_url: `https://${API}/1/${at.gid}/project/${one.gid}`, workspace: { gid: at.gid, resource_type: 'workspace', name: 'Acme' },
    }
  }
  field(one: Field): Shape {
    return { ...this.at.named(one, 'custom_field'), type: one.type, resource_subtype: one.type, is_value_read_only: one.isFixed, is_formula_field: one.isFixed, description: one.about ?? '', ...(['enum', 'multi_enum'].includes(one.type) && { enum_options: one.options.map((option) => ({ color: 'none', ...option, resource_type: 'enum_option' })) }), ...(one.type === 'number' && { precision: one.precision }) }
  }
  private value(gid: string, value: Value): Shape {
    const field = this.at.fields.find((one) => one.gid === gid)!
    const option = (one: string) => { const found = field.options.find((other) => other.gid === one)!; return { ...found, resource_type: 'enum_option' } }
    return {
      ...this.field(field), display_value: this.at.shown(gid, value),
      ...(field.type === 'text' && { text_value: value }), ...(field.type === 'number' && { number_value: value }), ...(field.type === 'enum' && { enum_value: value === null ? null : option(value as string) }),
      ...(field.type === 'multi_enum' && { multi_enum_values: ((value ?? []) as string[]).map(option) }), ...(field.type === 'people' && { people_value: ((value ?? []) as string[]).map(this.at.person) }), ...(field.type === 'date' && { date_value: value === null ? null : { date: value, date_time: null } }),
    }
  }
  /** The fields of a task are those of its projects. */
  fieldsOf(task: Pick<Task, 'places' | 'parent'>): string[] {
    return [...new Set([...task.places.keys()].flatMap((gid) => this.at.project(gid)!.fields))]
  }
  task(one: Task): Shape {
    const { at } = this
    const section = (gid: string) => at.named(at.sections.find((other) => other.gid === gid)!, 'section')
    const above = one.parent === null ? null : at.task(one.parent)
    const [place] = one.places.keys()
    // "this field is not set when nobody of us sees the project"
    const places = [...one.places].filter(([gid]) => at.mayProject(at.project(gid)!, this.who.key))
    return {
      ...at.named(one, 'task'), resource_subtype: 'default_task', notes: wordsOf(one.html), html_notes: one.html, created_at: iso(one.createdAt), created_by: at.person(one.by), modified_at: iso(one.modifiedAt), completed: one.completed, completed_at: one.completedAt === null ? null : iso(one.completedAt),
      completed_by: one.completedBy === null ? null : at.person(one.completedBy), assignee: one.assignee === null ? null : at.person(one.assignee), followers: [...one.followers].map(at.person), due_on: one.dueAt?.slice(0, 10) ?? one.due, due_at: one.dueAt, start_on: one.start, start_at: null,
      parent: above ? { ...at.named(above, 'task'), resource_subtype: 'default_task' } : null, projects: places.map(([gid]) => at.named(at.project(gid)!, 'project')), memberships: places.map(([gid, to]) => ({ project: at.named(at.project(gid)!, 'project'), section: section(to) })), tags: one.tags.map((gid) => at.named(at.tags.find((tag) => tag.gid === gid)!, 'tag')),
      custom_fields: this.fieldsOf(one).map((gid) => this.value(gid, one.values.get(gid) ?? null)), num_subtasks: at.tasks.filter(({ parent }) => parent === one.gid).length, dependencies: one.needs.map((gid) => ({ gid, resource_type: 'task' })), workspace: { gid: at.gid, resource_type: 'workspace', name: 'Acme' },
      permalink_url: `https://${API}/1/${at.gid}${place === undefined ? '' : `/project/${place}`}/task/${one.gid}`, num_likes: 0, liked: false,
    }
  }
  story = (one: Story): Shape => ({
    gid: one.gid, resource_type: 'story', resource_subtype: one.subtype, type: one.subtype === 'comment_added' ? 'comment' : 'system', created_at: iso(one.at), created_by: one.by === null ? null : this.at.person(one.by), text: wordsOf(one.html), html_text: one.html, target: { gid: one.task, resource_type: 'task', resource_subtype: 'default_task', name: this.at.tasks.find(({ gid }) => gid === one.task)?.name ?? '' }, ...one.more,
    ...(one.comment !== null && { comment_gid: one.comment, anchor_gid: one.answers ?? one.task, is_edited: one.isEdited }),
  })
  attachment(one: Stored): Shape {
    const until = this.at.now() + LINK_MS
    const path = `/assets/${one.gid}/${encodeURIComponent(one.name)}`
    return {
      gid: one.gid, resource_type: 'attachment', name: one.name, resource_subtype: one.subtype, host: one.subtype, created_at: iso(one.at), size: one.bytes.length, parent: { ...this.at.named(this.at.task(one.parent)!, 'task'), resource_subtype: 'default_task' }, permanent_url: `https://${API}/app/asana/-/get_asset?asset_id=${one.gid}`,
      download_url: one.subtype === 'external' ? one.url : `https://${FILES}${path}?X-Amz-Expires=120&until=${until}&X-Amz-Signature=${signatureOf(path, until)}`, view_url: null,
    }
  }

  // ── How a list is given ────

  /** `opt_fields` of the call, or the short form of a list, or the whole record. */
  given(value: Shape | Shape[]): unknown {
    const named = this.call.query.get('opt_fields')
    if (named !== null) return picked(value, named.split(',').map((one) => one.trim()).filter((one) => one !== ''))
    return Array.isArray(value) ? value.map(compact) : whole(value)
  }
  list(all: readonly Shape[]): Answer {
    const { query, pageSize } = this.call
    const asked = sizeOf(query.get('limit'), 0, MOST_ENTRIES)
    if (asked === null) throw bad('limit: The value must be between 1 and 100')
    if (asked === 0) {
      if (query.has('offset')) throw bad('offset: You can only pass in an offset with a limit')
      if (all.length > MOST_AT_ONCE) throw bad('The result is too large. You should use pagination (may require specifying a workspace)!')
      return { status: 200, body: { data: this.given([...all]) } }
    }
    const from = query.has('offset') ? fromCursor(query.get('offset')!) : 0
    if (from === null) throw bad('offset: Your pagination token is invalid.')
    const { part, next } = pageOf(all, from, Math.min(asked, pageSize ?? asked))
    const offset = next === null ? null : cursorOf(next)
    const page = (at: string) => `${this.call.path}?${new URLSearchParams([...[...query].filter(([name]) => name !== 'offset'), ['offset', at]])}`
    return { status: 200, body: { data: this.given(part), next_page: offset === null ? null : { offset, path: page(offset).slice(BASE.length), uri: `https://${API}${page(offset)}` } } }
  }

  // ── What a call names ────

  taskAt(gid: string, field = 'task'): Task {
    if (!GID.test(gid)) throw bad(`${field}: Not a recognized ID: ${gid}`)
    const found = this.at.task(gid)
    if (!found) throw none(field, gid)
    if (!this.at.maySee(found, this.who.key)) throw notYours('task')
    return found
  }
  projectAt(gid: string, field = 'project'): Project {
    if (!GID.test(gid)) throw bad(`${field}: Not a recognized ID: ${gid}`)
    const found = this.at.project(gid)
    if (!found) throw none(field, gid)
    if (!this.at.mayProject(found, this.who.key)) throw notYours('project')
    return found
  }
  sectionAt(gid: string): Section {
    const found = this.at.sections.find((one) => one.gid === gid)
    if (!found) throw none('section', gid)
    this.projectAt(found.project)
    return found
  }
  /** "an email, or the gid of a user", or "me" */
  personAt(asked: string, field = 'user'): string {
    if (asked === 'me') return this.who.key
    const found = asked.includes('@') ? PEOPLE.find(({ email, outside }) => !outside && email === asked.toLowerCase())?.key : this.at.keyOf(asked)
    if (!found) throw GID.test(asked) || asked.includes('@') ? none(field, asked) : bad(`${field}: Not a recognized ID: ${asked}`)
    return found
  }
  workspaceAt(gid: string | null): void {
    if (gid === null) throw bad('workspace: Missing input')
    if (gid !== this.at.gid) throw none('workspace', gid)
  }
  /** What the body says, in `data`, and nothing that the made-up copy does not know. */
  data(...known: string[]): Shape {
    const sent = jsonOf(this.call.body)
    if (mediaType(this.call.headers) !== 'application/json' || !isRecord(sent)) throw bad('Could not parse request data, invalid JSON')
    if (!isRecord(sent.data)) throw bad('data: Missing input')
    const other = Object.keys(sent.data).find((name) => !known.includes(name))
    if (other !== undefined) throw bad(`${other}: this made-up copy knows no such field here`)
    return sent.data
  }
  rich(html: unknown, field: string, isTask: boolean): string {
    if (typeof html !== 'string') throw bad(`${field}: Value is not a string`)
    return richText(html, field, isTask, (gid) => {
      const key = this.at.keyOf(gid)
      if (key) return { type: 'user', name: personOf(key).name, href: `https://${API}/0/${gid}/list` }
      const task = this.at.task(gid)
      if (task && this.at.maySee(task, this.who.key)) return { type: 'task', name: task.name, href: `https://${API}/0/0/${gid}/f` }
      const project = this.at.project(gid)
      return project && this.at.mayProject(project, this.who.key) ? { type: 'project', name: project.name, href: `https://${API}/0/${gid}/list` } : null
    })
  }
  private values(sent: unknown, task: Pick<Task, 'places' | 'parent'>): Map<string, Value> {
    if (!isRecord(sent)) throw bad('custom_fields: Value is not an object')
    const there = this.fieldsOf(task)
    return new Map(Object.entries(sent).map(([gid, value]): [string, Value] => {
      const field = this.at.fields.find((one) => one.gid === gid)
      if (!field || !there.includes(gid)) throw bad(`custom_fields: Custom field with ID ${gid} is not on given object`)
      if (field.isFixed) throw bad(`custom_fields: Custom field with ID ${gid} cannot be changed by a request`)
      const no = () => bad(`custom_fields: Custom field with ID ${gid} has a value of the wrong kind`)
      const isOption = (one: unknown): one is string => field.options.some((option) => option.gid === one && option.enabled)
      if (value === null) return [gid, null]
      switch (field.type) {
        case 'text': if (typeof value !== 'string' || value.length > 1_024) throw no(); return [gid, value === '' ? null : value]
        case 'number': if (typeof value !== 'number') throw no(); return [gid, Number(value.toFixed(field.precision))]
        case 'enum': if (!isOption(value)) throw bad(`enum_value: Not a recognized ID: ${String(value)}`); return [gid, value]
        case 'multi_enum': if (!Array.isArray(value) || !value.every(isOption)) throw no(); return [gid, value.length === 0 ? null : value]
        case 'people': if (!Array.isArray(value)) throw no(); return [gid, value.length === 0 ? null : value.map((one) => this.personAt(String(one), 'custom_fields'))]
        case 'date': if (!isRecord(value) || !isDate(value.date)) throw no(); return [gid, value.date]
      }
    }))
  }
  private written(data: Shape, before: Task | null, places: Map<string, string>): Partial<Task> {
    const out: Partial<Task> = {}
    if (data.name !== undefined) {
      if (typeof data.name !== 'string' || data.name.length > 1_024) throw bad('name: Value is not a string of at most 1024 characters')
      out.name = data.name
    }
    if (data.html_notes !== undefined && data.notes !== undefined) throw bad('html_notes: You cannot send both "notes" and "html_notes"')
    if (data.html_notes !== undefined) out.html = this.rich(data.html_notes, 'html_notes', true)
    if (data.notes !== undefined) out.html = `<body>${escaped(String(data.notes))}</body>`
    if (data.assignee !== undefined) out.assignee = data.assignee === null ? null : this.personAt(String(data.assignee), 'assignee')
    if (data.completed !== undefined) {
      if (typeof data.completed !== 'boolean') throw bad('completed: Value is not a boolean')
      out.completed = data.completed
    }
    if (data.due_on !== undefined && data.due_at !== undefined) throw bad('due_on: You cannot send both "due_on" and "due_at"')
    if (data.due_on !== undefined) {
      if (data.due_on !== null && !isDate(data.due_on)) throw bad('due_on: Not a valid date')
      Object.assign(out, { due: data.due_on, dueAt: null })
    }
    if (data.due_at !== undefined) {
      if (data.due_at !== null && !isTime(data.due_at)) throw bad('due_at: Not a valid time')
      Object.assign(out, { due: null, dueAt: data.due_at === null ? null : iso(Date.parse(data.due_at as string)) })
    }
    if (data.start_on !== undefined) {
      if (data.due_on === undefined && data.due_at === undefined) throw bad('start_on: `due_on` or `due_at` must be present in the request when setting or unsetting the `start_on` parameter')
      if (data.start_on !== null && (!isDate(data.start_on) || (out.due ?? out.dueAt ?? '') < data.start_on)) throw bad('start_on: Not a valid date before the due date')
      out.start = data.start_on as string | null
    }
    if (data.custom_fields !== undefined) out.values = this.values(data.custom_fields, { places, parent: before?.parent ?? null })
    return out
  }

  // ── The calls ────

  routes = (): ReadonlyArray<readonly [method: string, path: string, scope: (typeof SCOPES)[number], run: (at: Record<string, string>) => Answer | Promise<Answer>]> => [
    ['GET', '/users/{user}', 'users:read', ({ user }) => this.one(this.user(this.personAt(user!)))],
    ['GET', '/users', 'users:read', () => {
      this.workspaceAt(this.call.query.get('workspace'))
      return this.list(PEOPLE.filter(({ outside, email }) => !outside && email.endsWith('@acme.test')).map(({ key }) => this.user(key)).toSorted((a, b) => String(a.gid).localeCompare(String(b.gid))))
    }],
    ['GET', '/workspaces', 'workspaces:read', () => this.list([{ gid: this.at.gid, resource_type: 'workspace', name: 'Acme', is_organization: this.at.isOrganization }])],
    ['GET', '/workspaces/{workspace}', 'workspaces:read', ({ workspace }) => { this.workspaceAt(workspace!); return this.one({ gid: this.at.gid, resource_type: 'workspace', name: 'Acme', is_organization: this.at.isOrganization }) }],
    ['GET', '/workspaces/{workspace}/typeahead', 'workspaces.typeahead:read', ({ workspace }) => this.typeahead(workspace!)],
    ['GET', '/workspaces/{workspace}/tasks/search', 'tasks:read', ({ workspace }) => this.search(workspace!)],
    ['GET', '/workspaces/{workspace}/custom_fields', 'custom_fields:read', ({ workspace }) => { this.workspaceAt(workspace!); this.paid('Custom fields'); return this.list(this.at.fields.map((one) => this.field(one))) }],
    ['GET', '/projects', 'projects:read', () => {
      const { query } = this.call
      this.workspaceAt(query.get('workspace'))
      const archived = query.get('archived')
      return this.list(this.at.projects.filter((one) => this.at.mayProject(one, this.who.key) && (archived === null || String(one.archived) === archived)).map((one) => this.project(one)))
    }],
    ['GET', '/projects/{project}', 'projects:read', ({ project }) => this.one(this.project(this.projectAt(project!)))],
    ['GET', '/projects/{project}/sections', 'projects:read', ({ project }) => { const { gid } = this.projectAt(project!); return this.list(this.at.sections.filter((one) => one.project === gid).map((one) => ({ ...this.at.named(one, 'section'), project: this.at.named(this.at.project(gid)!, 'project') }))) }],
    ['GET', '/projects/{project}/custom_field_settings', 'projects:read', ({ project }) => {
      const found = this.projectAt(project!)
      this.paid('Custom fields')
      return this.list(found.fields.map((gid) => ({ gid: String(numberOf(`asana/setting/${found.gid}/${gid}`)), resource_type: 'custom_field_setting', project: this.at.named(found, 'project'), custom_field: this.field(this.at.fields.find((one) => one.gid === gid)!) })))
    }],
    ['GET', '/tasks', 'tasks:read', () => this.tasks()],
    ['POST', '/tasks', 'tasks:write', () => this.make(null)],
    ['GET', '/tasks/{task}', 'tasks:read', ({ task }) => this.one(this.task(this.taskAt(task!)))],
    ['PUT', '/tasks/{task}', 'tasks:write', ({ task }) => {
      const found = this.taskAt(task!)
      const data = this.data('name', 'notes', 'html_notes', 'assignee', 'completed', 'due_on', 'due_at', 'start_on', 'custom_fields')
      this.at.change(found, this.written(data, found, found.places), this.who.key)
      return this.one(this.task(found))
    }],
    ['DELETE', '/tasks/{task}', 'tasks:delete', ({ task }) => { this.at.remove(this.taskAt(task!)); return this.empty() }],
    ['GET', '/tasks/{task}/subtasks', 'tasks:read', ({ task }) => { const { gid } = this.taskAt(task!); return this.list(this.at.tasks.filter(({ parent }) => parent === gid).map((one) => this.task(one))) }],
    ['POST', '/tasks/{task}/subtasks', 'tasks:write', ({ task }) => this.make(this.taskAt(task!))],
    ['POST', '/tasks/{task}/setParent', 'tasks:write', ({ task }) => {
      const [found, { parent, insert_after: after, insert_before: before }] = [this.taskAt(task!), this.data('parent', 'insert_after', 'insert_before')]
      if (parent === undefined) throw bad('parent: Missing input')
      const to = parent === null ? null : this.taskAt(String(parent), 'parent')
      if (after !== undefined && before !== undefined) throw bad('insert_before: Only one of insert_before and insert_after can be given')
      const beside = after ?? before ?? null
      if (beside !== null && (to === null || this.taskAt(String(beside), 'insert_after').parent !== to.gid)) throw bad('insert_after: Not a subtask of the given parent')
      for (let above = to; above; above = above.parent === null ? null : (this.at.task(above.parent) ?? null)) if (above === found) throw bad('parent: A task cannot be a subtask of itself')
      if (found.parent !== (to?.gid ?? null)) {
        found.parent = to?.gid ?? null
        this.at.tell(found, to ? 'added_to_task' : 'removed_from_task', this.who.key)
      }
      return this.one(this.task(found))
    }],
    ['POST', '/tasks/{task}/addProject', 'tasks:write', ({ task }) => {
      const found = this.taskAt(task!)
      const { project, section } = this.data('project', 'section', 'insert_before', 'insert_after')
      const to = this.projectAt(String(project ?? ''))
      const inside = section === undefined || section === null ? null : this.sectionAt(String(section))
      if (inside && inside.project !== to.gid) throw bad('section: The section is not in the project')
      this.at.place(found, to, inside, this.who.key)
      return this.empty()
    }],
    ['POST', '/tasks/{task}/removeProject', 'tasks:write', ({ task }) => {
      const found = this.taskAt(task!)
      const { gid, name } = this.projectAt(String(this.data('project').project ?? ''))
      if (found.places.delete(gid)) this.at.tell(found, 'removed_from_project', this.who.key, { project: { gid, resource_type: 'project', name } })
      return this.empty()
    }],
    ['POST', '/tasks/{task}/addFollowers', 'tasks:write', ({ task }) => {
      const [found, { followers }] = [this.taskAt(task!), this.data('followers')]
      if (!Array.isArray(followers)) throw bad('followers: Value is not an array')
      for (const key of followers.map((one) => this.personAt(String(one), 'followers'))) if (!found.followers.has(key)) {
        found.followers.add(key)
        this.at.tell(found, 'collaborator_added', this.who.key, { follower: this.at.person(key) })
      }
      return this.one(this.task(found))
    }],
    ...(['addTag', 'removeTag'] as const).map((name) => ['POST', `/tasks/{task}/${name}`, 'tasks:write', ({ task }: Record<string, string>) => {
      const [found, { tag }] = [this.taskAt(task!), this.data('tag')]
      const known = this.at.tags.find(({ gid }) => gid === tag)
      if (!known) throw none('tag', String(tag))
      if (found.tags.includes(known.gid) === (name === 'removeTag')) {
        found.tags = name === 'addTag' ? [...found.tags, known.gid] : found.tags.filter((gid) => gid !== known.gid)
        this.at.tell(found, name === 'addTag' ? 'added_to_tag' : 'removed_from_tag', this.who.key, { tag: this.at.named(known, 'tag') })
      }
      return this.empty()
    }] as const),
    ['GET', '/tasks/{task}/stories', 'stories:read', ({ task }) => {
      const { gid } = this.taskAt(task!)
      const { query } = this.call
      const [after, subtype, up] = [query.get('created_after'), query.get('resource_subtype'), query.get('sort_ascending')]
      if (after !== null && !isTime(after)) throw bad('created_after: Not a valid time')
      if (subtype !== null && subtype !== 'comment_added') throw bad('resource_subtype: Only comment_added is supported')
      const all = this.at.stories.filter((one) => one.task === gid && (after === null || one.at > Date.parse(after)) && (subtype === null || one.subtype === subtype)).toSorted((a, b) => a.at - b.at)
      return this.list((up === 'false' ? all.toReversed() : all).map(this.story))
    }],
    ['POST', '/tasks/{task}/stories', 'stories:write', ({ task }) => {
      const found = this.taskAt(task!)
      const { text, html_text: html, parent_comment: parent } = this.data('text', 'html_text', 'parent_comment')
      if ((text === undefined) === (html === undefined)) throw bad('text: Send either "text" or "html_text"')
      const words = html === undefined ? `<body>${escaped(String(text))}</body>` : this.rich(html, 'html_text', false)
      if (wordsOf(words).trim() === '') throw bad('text: Missing input')
      if (parent !== undefined && !this.at.stories.some((one) => one.task === found.gid && one.comment === parent && one.answers === null)) throw bad('parent_comment: Not a top-level comment of this task')
      return this.one(this.story(this.at.say(found, words, this.who.key, this.at.now(), parent === undefined ? null : String(parent))), 201)
    }],
    ['GET', '/stories/{story}', 'stories:read', ({ story }) => this.one(this.story(this.storyAt(story!)))],
    ['DELETE', '/stories/{story}', 'stories:delete', ({ story }) => {
      const found = this.storyAt(story!)
      if (found.by !== this.who.key || found.subtype !== 'comment_added') throw new No(403, 'You can only delete stories that you have created.')
      this.at.stories = this.at.stories.filter((one) => one !== found)
      this.at.task(found.task)!.modifiedAt = this.at.now()
      return this.empty()
    }],
    ['GET', '/attachments', 'attachments:read', () => {
      const { gid } = this.taskAt(this.call.query.get('parent') ?? '', 'parent')
      return this.list(this.at.files.filter(({ parent }) => parent === gid).map((one) => this.attachment(one)))
    }],
    ['GET', '/attachments/{attachment}', 'attachments:read', ({ attachment }) => this.one(this.attachment(this.fileAt(attachment!)))],
    ['DELETE', '/attachments/{attachment}', 'attachments:delete', ({ attachment }) => {
      const found = this.fileAt(attachment!)
      this.at.files = this.at.files.filter((one) => one !== found)
      this.at.task(found.parent)!.modifiedAt = this.at.now()
      return this.empty()
    }],
    ['POST', '/attachments', 'attachments:write', async () => {
      const form = await formOf(this.call)
      if (!form || !mediaType(this.call.headers)?.startsWith('multipart/form-data')) throw bad('This endpoint expects a multipart/form-data encoded request')
      const task = this.taskAt(String(form.get('parent') ?? ''), 'parent')
      const file = form.get('file')
      if (file === undefined || typeof file === 'string') throw bad('file: Missing input')
      const { name, type, bytes } = file as FileIn
      const made: Stored = { gid: this.at.id(), parent: task.gid, name, type, bytes, at: this.at.now(), by: this.who.key, subtype: 'asana', url: null }
      this.at.files.push(made)
      this.at.tell(task, 'attachment_added', this.who.key)
      return this.one(this.attachment(made))
    }],
    ...(moreRoutes(this) as Array<readonly [string, string, (typeof SCOPES)[number], (at: Record<string, string>) => Answer | Promise<Answer>]>),
  ]
  one = (value: Shape, status = 200): Answer => ({ status, body: { data: this.given(value) } })
  empty = (): Answer => ({ status: 200, body: { data: {} } })
  private storyAt(gid: string): Story {
    const found = this.at.stories.find((one) => one.gid === gid)
    if (!found || this.at.gone.has(found.task)) throw none('story', gid)
    this.taskAt(found.task)
    return found
  }
  private fileAt(gid: string): Stored {
    const found = this.at.files.find((one) => one.gid === gid)
    if (!found || this.at.gone.has(found.parent)) throw none('attachment', gid)
    this.taskAt(found.parent)
    return found
  }

  private make(parent: Task | null): Answer {
    const data = this.data('name', 'notes', 'html_notes', 'assignee', 'completed', 'due_on', 'due_at', 'start_on', 'custom_fields', 'workspace', 'projects', 'memberships', 'followers', 'tags', 'parent')
    const above = parent ?? (typeof data.parent === 'string' ? this.taskAt(data.parent, 'parent') : null)
    const projects = [...((data.projects as string[] | undefined) ?? [])].map((gid) => this.projectAt(gid, 'projects'))
    const places = new Map(projects.map(({ gid }) => [gid, this.at.sections.find((one) => one.project === gid)!.gid]))
    for (const { project, section } of (data.memberships as Array<{ project: string; section?: string }> | undefined) ?? []) {
      const { gid } = this.projectAt(project, 'memberships')
      if (section !== undefined && this.sectionAt(section).project !== gid) throw bad('memberships: The section is not in the project')
      places.set(gid, section ?? this.at.sections.find((one) => one.project === gid)!.gid)
    }
    if (!above && places.size === 0 && data.workspace === undefined) throw bad('You should specify one of workspace, parent, projects')
    if (data.workspace !== undefined) this.workspaceAt(String(data.workspace))
    const tags = ((data.tags as string[] | undefined) ?? []).map((gid) => { if (!this.at.tags.some((one) => one.gid === gid)) throw none('tags', gid); return gid })
    const followers = ((data.followers as string[] | undefined) ?? []).map((one) => this.personAt(one, 'followers'))
    const values = this.written(data, null, places)
    const task = this.at.add({ name: '', ...values, places, parent: above?.gid ?? null, tags }, this.who.key)
    for (const key of [...followers, ...(task.assignee ? [task.assignee] : [])]) task.followers.add(key)
    return this.one(this.task(task), 201)
  }
  /** "Specify exactly one of these filters" */
  private tasks(): Answer {
    const { query } = this.call
    const [project, section, assignee, workspace] = [query.get('project'), query.get('section'), query.get('assignee'), query.get('workspace')]
    if ([project, section, assignee].filter((one) => one !== null).length !== 1 || (assignee === null) !== (workspace === null)) throw bad('You should specify exactly one of project, section, or assignee and workspace')
    let all: Task[]
    if (project !== null) {
      const { gid } = this.projectAt(project)
      all = this.at.tasks.filter(({ places }) => places.has(gid))
    } else if (section !== null) {
      const { gid } = this.sectionAt(section)
      all = this.at.tasks.filter(({ places }) => [...places.values()].includes(gid))
    } else {
      this.workspaceAt(workspace)
      const key = this.personAt(assignee!, 'assignee')
      all = this.at.tasks.filter((one) => one.assignee === key && this.at.maySee(one, this.who.key))
    }
    const [open, since] = [query.get('completed_since'), query.get('modified_since')]
    for (const [name, value] of [['completed_since', open], ['modified_since', since]] as const) if (value !== null && value !== 'now' && !isTime(value)) throw bad(`${name}: Not a valid time`)
    const from = open === 'now' ? this.at.now() : Date.parse(open ?? '')
    return this.list(all.filter((one) => (open === null || !one.completed || one.completedAt! >= from) && (since === null || one.touchedAt >= Date.parse(since))).map((one) => this.task(one)))
  }
  private typeahead(workspace: string): Answer {
    this.workspaceAt(workspace)
    const { query } = this.call
    const [type, words, count] = [query.get('resource_type'), plainText(query.get('query') ?? ''), sizeOf(query.get('count'), 20, 100)]
    if (count === null) throw bad('count: The value must be between 1 and 100')
    const like = (name: string) => plainText(name).includes(words)
    const found = type === 'user' ? PEOPLE.filter(({ outside, email, name }) => !outside && email.endsWith('@acme.test') && (like(name) || like(email))).map(({ key }) => this.user(key))
      : type === 'project' ? this.at.projects.filter((one) => !one.archived && this.at.mayProject(one, this.who.key) && like(one.name)).map((one) => this.project(one))
        : type === 'tag' ? this.at.tags.filter((one) => like(one.name)).map((one) => ({ ...this.at.named(one, 'tag'), permalink_url: `https://app.asana.com/0/${one.gid}/list` }))
          : suggestedMore(this, type, like)
    if (!found) throw bad('resource_type: this made-up copy knows no such kind')
    return { status: 200, body: { data: this.given(found.slice(0, count)) } }
  }
  /** "The request was valid, but the queried object […] is only available to premium organizations and workspaces." The page of the prices says which plan has what. */
  paid(what: string, from: Plan = 'starter'): void {
    if (PLANS.indexOf(this.at.plan) < PLANS.indexOf(from)) throw new No(402, `Payment Required: ${what} are only available from the plan ${planName(from)} on. This workspace has ${planName(this.at.plan)}.`)
  }
  private search(workspace: string): Answer {
    this.workspaceAt(workspace)
    this.paid('Searches')
    const { query, pageSize } = this.call
    const wait = this.around.limits.take(`asana/${this.who.key}/search`, LIMITS.search, LIMITS.search / 60)
    if (wait !== null) throw new Slow(wait)
    const known = ['text', 'assignee.any', 'projects.any', 'sections.any', 'tags.all', 'tags.any', 'created_by.any', 'completed', 'due_on.before', 'due_on.after', 'due_on', 'created_at.after', 'created_at.before', 'modified_at.after', 'modified_at.before', 'sort_by', 'sort_ascending', 'limit', 'opt_fields']
    const other = [...query.keys()].find((name) => !known.includes(name))
    if (other !== undefined) throw bad(`${other}: this made-up copy knows no such parameter`)
    const limit = sizeOf(query.get('limit'), 20, MOST_ENTRIES)
    if (limit === null) throw bad('limit: The value must be between 1 and 100')
    const listed = (name: string) => query.get(name)?.split(',') ?? null
    const people = (name: string) => listed(name)?.map((one) => this.personAt(one, name)) ?? null
    const [assignees, authors, projects, sections, any, every] = [people('assignee.any'), people('created_by.any'), listed('projects.any')?.map((gid) => this.projectAt(gid).gid), listed('sections.any')?.map((gid) => this.sectionAt(gid).gid), listed('tags.any'), listed('tags.all')]
    const words = plainText(query.get('text') ?? '').split(/\s+/).filter((one) => one !== '')
    const time = (name: string) => { const value = query.get(name); if (value !== null && !isTime(value)) throw bad(`${name}: Not a valid time`); return value === null ? null : Date.parse(value) }
    const [madeAfter, madeBefore, after, before] = [time('created_at.after'), time('created_at.before'), time('modified_at.after'), time('modified_at.before')]
    const by = query.get('sort_by') ?? 'modified_at'
    if (!['created_at', 'modified_at', 'due_date'].includes(by)) throw bad('sort_by: this made-up copy knows created_at, modified_at and due_date')
    const knows = this.at.now() - INDEX_MS
    const all = this.at.tasks.filter((one) => {
      const text = plainText(`${one.name} ${wordsOf(one.html)}`)
      const due = one.dueAt?.slice(0, 10) ?? one.due
      const above = (task: Task): Task[] => [task, ...(task.parent === null ? [] : above(this.at.task(task.parent)!))]
      return one.modifiedAt <= knows && this.at.maySee(one, this.who.key) && words.every((word) => text.includes(word)) && (assignees === null || assignees.includes(one.assignee!)) && (authors === null || authors.includes(one.by))
        // "Returns tasks that are directly in these projects or inherit them from an ancestor task."
        && (!projects || above(one).some(({ places }) => projects.some((gid) => places.has(gid)))) && (!sections || [...one.places.values()].some((gid) => sections.includes(gid))) && (any === null || any.some((gid) => one.tags.includes(gid))) && (every === null || every.every((gid) => one.tags.includes(gid)))
        && (!query.has('completed') || String(one.completed) === query.get('completed')) && (!query.has('due_on.before') || (due !== null && due < query.get('due_on.before')!)) && (!query.has('due_on.after') || (due !== null && due > query.get('due_on.after')!))
        && (madeAfter === null || one.createdAt > madeAfter) && (madeBefore === null || one.createdAt < madeBefore) && (after === null || one.modifiedAt > after) && (before === null || one.modifiedAt < before)
    })
    const at = (one: Task): number => (by === 'created_at' ? one.createdAt : by === 'modified_at' ? one.modifiedAt : Date.parse(one.dueAt ?? one.due ?? '9999-01-01'))
    const sorted = all.toSorted((a, b) => (query.get('sort_ascending') === 'true' ? at(a) - at(b) : at(b) - at(a)))
    return { status: 200, body: { data: this.given(sorted.slice(0, Math.min(limit, pageSize ?? limit)).map((one) => this.task(one))) } }
  }
}
class Slow extends Error {
  constructor(readonly wait: number) {
    super('slow')
  }
}
const signatureOf = (path: string, until: number) => createHmac('sha256', 'the key of the store').update(`${path}?${until}`).digest('hex')

export function createAsana(around: Around): AppService {
  const { limits, now } = around
  const signIn = new DeskSignIn(now, { system: 'asana', title: 'Asana', clientId: DEV_ASANA.clientId, clientSecret: DEV_ASANA.clientSecret, scopes: SCOPES, between: ' ', lasts: 3_600, itself: null })
  let workspace: Workspace | null = null
  const here = () => (workspace ??= new Workspace(() => now().getTime()))
  const no = (status: number, message: string, headers: Record<string, string> = {}): Answer => ({ status, headers, body: { errors: [{ message, help: 'For more information on API status codes and how to handle them, read the docs on errors: https://developers.asana.com/docs/errors' }] } })
  const tooMany = (wait: number) => no(429, "You've made too many requests and hit a rate limit. Please retry after the given amount of time.", { 'retry-after': String(wait) })

  /** The store of the files: the link holds the right, and a sign-in beside it is refused. */
  function file(call: AppCall): Answer {
    const xml = (status: number, code: string): Answer => ({ status, headers: { 'content-type': 'application/xml' }, body: `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code></Error>` })
    if (call.headers.authorization !== undefined) return xml(400, 'InvalidArgument')
    const until = Number(call.query.get('until'))
    if (call.method !== 'GET' || call.query.get('X-Amz-Signature') !== signatureOf(call.path, until) || until < now().getTime()) return xml(403, 'AccessDenied')
    const found = here().files.find(({ gid }) => call.path.startsWith(`/assets/${gid}/`))
    return found ? { status: 200, headers: { 'content-type': found.type }, body: found.bytes } : xml(404, 'NoSuchKey')
  }

  async function api(call: AppCall): Promise<Answer> {
    here().more.turn()
    const who = signIn.who(call)
    if (typeof who === 'string') return no(401, 'Not Authorized')
    const isOwn = PEOPLE.some(({ key }) => call.headers.authorization === `Bearer ${deskToken('asana', key)}`)
    const { plan } = here()
    const wait = limits.take(`asana/${who.person.key}`, LIMITS[plan], LIMITS[plan] / 60)
    if (wait !== null) return tooMany(wait)
    const asked = new Asked(here(), { key: who.person.key, scopes: isOwn ? null : who.scopes }, call, around)
    const path = call.path.slice(BASE.length)
    // a path that says more stands before one with a name in its place
    const found = asked.routes().flatMap(([method, pattern, scope, run]) => { const at = method === call.method ? partsOf(path, pattern) : null; return at ? [{ at, scope, run, names: Object.keys(at).length }] : [] }).toSorted((a, b) => a.names - b.names)[0]
    if (!found) return no(404, 'No matching route for request')
    try {
      asked.may(found.scope)
      return await found.run(found.at)
    } catch (error) {
      if (error instanceof Slow) return tooMany(error.wait)
      if (error instanceof No) return no(error.status, error.message)
      throw error
    }
  }

  const taskIn = (input: Input, field = 'task'): Task => {
    const asked = textIn(input, field)
    const found = here().tasks.find((one) => one.gid === asked || one.name === asked)
    if (!found) throw new BadCommand(`${field} is the number or the name of one that is there`)
    return found
  }
  const projectIn = (input: Input): Project => {
    const found = here().projects.find((one) => one.name === (input.project ?? 'Website') || one.gid === input.project)
    if (!found) throw new BadCommand(`project is one of ${here().projects.map(({ name }) => name).join(', ')}`)
    return found
  }
  const sectionIn = (input: Input, project: Project): Section => {
    const all = here().sections.filter((one) => one.project === project.gid)
    const found = input.section === undefined ? all[0] : all.find(({ name }) => name === input.section)
    if (!found) throw new BadCommand(`section is one of ${all.map(({ name }) => name).join(', ')}`)
    return found
  }
  const who = (input: Input, usual: string) => personOf(input.person ?? usual).key
  const DOCS = 'https://developers.asana.com'

  return {
    name: 'asana',
    label: 'Asana',
    hosts: [API, FILES],
    handle(call) {
      if (call.host === FILES) return file(call)
      // "When Full permissions is enabled, you cannot request specific scopes."
      const asked = (call.query.get('scope') ?? '').split(' ')
      if (call.path === '/-/oauth_authorize' && asked.includes('default') && asked.length > 1) return { status: 400, headers: { 'content-type': 'text/html' }, body: '<h1>forbidden_scopes</h1><p>Your app has Full permissions, and the address names single scopes beside them.</p>' }
      if (call.path === '/-/oauth_authorize' && call.method === 'GET') return signIn.authorize(call)
      if (call.path === '/-/oauth_token' && call.method === 'POST') return signIn.token(call)
      return call.path.startsWith(`${BASE}/`) ? api(call) : { status: 404, body: 'Not Found' }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return tooMany(retryAfter)
      if (kind === 'token_ended') {
        signIn.end(call)
        return no(401, 'Not Authorized')
      }
      return { status: 500, body: { errors: [{ message: 'Server Error', phrase: '6 sad squid snuggle softly' }] } }
    },
    state: () => (here().more.turn(), { ...here().state(), ...here().more.state(), sign_ins: signIn.state() }),
    signIns: () => signIn.signIns(),
    guide: {
      follows: [`${DOCS}/reference/rest-api-reference`, `${DOCS}/docs/rich-text`, `${DOCS}/docs/errors`, `${DOCS}/docs/rate-limits`, `${DOCS}/docs/oauth`, `${DOCS}/docs/oauth-scopes`, `${DOCS}/docs/custom-fields-guide`, 'https://forum.asana.com/t/no-more-parsing-story-text-new-fields-on-stories/42924'],
      read: '2026-12-31',
      notPlayed: ['webhooks, whose address has to answer a handshake, and the stream of events', 'milestones, approvals, own types of tasks, and members of portfolios and goals', 'the limits for calls at the same time and for costly questions', 'the web pages, and what a rule of a project does by itself', 'a request with a field or an `opt_fields` that it does not know is refused here, and Asana takes no notice of some'],
      refusals: [
        { what: 'No token, or one that ended', answer: '401 Not Authorized', document: `${DOCS}/docs/errors` },
        { what: 'A call outside the scopes of the token', answer: '403', document: `${DOCS}/docs/oauth#oauth-scopes` },
        { what: 'A task or a project that is not there', answer: '404 Unknown object', document: `${DOCS}/docs/errors` },
        { what: 'A private project of others, and a task in it', answer: '403', document: `${DOCS}/docs/errors` },
        { what: 'A list without a workspace, a project or an assignee, or with two of them', answer: '400', document: `${DOCS}/reference/gettasks` },
        { what: 'More than 100 entries on a page, or an offset that no list gave', answer: '400', document: `${DOCS}/docs/pagination` },
        { what: 'A body that is not in "data"', answer: '400', document: `${DOCS}/docs/inputoutput-options` },
        { what: 'HTML that is not well-formed, a tag that is not supported there, a heading or a quotation in a list, a list in a quotation', answer: '400 XML is invalid', document: `${DOCS}/docs/rich-text#writing-rich-text` },
        { what: 'A field that the projects of the task do not have, a choice that is switched off, a value of the wrong kind', answer: '400', document: `${DOCS}/docs/custom-fields-guide` },
        { what: 'A start without the due date beside it', answer: '400', document: `${DOCS}/reference/updatetask` },
        { what: 'An answer to an answer', answer: '400', document: `${DOCS}/reference/createstoryfortask` },
        { what: 'A comment of somebody else, to delete it', answer: '403', document: `${DOCS}/reference/deletestory` },
        { what: 'The search, own fields, templates and dates of projects on a free plan, portfolios and goals below Advanced, allocations below Enterprise', answer: '402 Payment Required', document: `${DOCS}/docs/errors` },
        { what: 'A template without a day for each of its dates', answer: '422', document: `${DOCS}/reference/instantiateproject` },
        { what: 'New dates of a copy without `task_dates`, or with a beginning and an end', answer: '400', document: `${DOCS}/reference/duplicateproject` },
        { what: 'A project of an organisation without a team, or in a team of others', answer: '400 or 403', document: `${DOCS}/reference/createproject` },
        { what: 'A section with tasks in it, or the last one of a project, to delete it', answer: '400', document: `${DOCS}/reference/deletesection` },
        { what: 'The number of a goal that Asana works out itself, or of a goal without one', answer: '400', document: `${DOCS}/reference/updategoalmetric` },
        { what: 'A second field with the same name, and the last choice of a field that is still offered, to hide it', answer: '400', document: `${DOCS}/reference/createcustomfield` },
        { what: 'A sign-in that asks for `default` and for single scopes', answer: '400 forbidden_scopes', document: `${DOCS}/docs/oauth#forbidden-scopes-despite-full-permissions` },
        { what: 'More than 1,500 calls in a minute, 150 on a free plan, or 60 of the search', answer: '429 with Retry-After', document: `${DOCS}/docs/rate-limits` },
        { what: 'A link to a file after two minutes, or with a sign-in beside it', answer: '403 or 400 of the store', document: `${DOCS}/reference/getattachment` },
      ],
    },
    commands: {
      task: {
        takes: '{ "name": "…", "person"?: "mia", "project"?: "Website", "section"?: "To do", "html"?: "<body>…</body>", "assignee"?: "eddie", "parent"?: "its number or name", "due"?: "2027-04-30" } makes a task as a person. With "parent", it is a subtask and in no project',
        run(input) {
          onlyFields(input, 'name', 'person', 'project', 'section', 'html', 'assignee', 'parent', 'due')
          const project = projectIn(input)
          const places = input.parent === undefined ? new Map([[project.gid, sectionIn(input, project).gid]]) : new Map<string, string>()
          return { task: here().add({ name: textIn(input, 'name'), places, html: maybeText(input, 'html') ?? '<body></body>', due: maybeText(input, 'due') ?? null, assignee: input.assignee === undefined ? null : personOf(input.assignee).key, parent: input.parent === undefined ? null : taskIn(input, 'parent').gid }, who(input, 'mia')).gid }
        },
      },
      change: {
        takes: '{ "task": "its number or name", "person"?: "mia", "name"?, "html"?, "assignee"?: "eddie" or null, "done"?: true, "due"?: "2027-04-30" or null, "priority"?: "High", "project"?: "Website", "section"?: "Doing" } changes a task as a person',
        run(input) {
          onlyFields(input, 'task', 'person', 'name', 'html', 'assignee', 'done', 'due', 'priority', 'project', 'section')
          const [task, by, first] = [taskIn(input), who(input, 'mia'), here().fields[0]!]
          const [name, html] = [maybeText(input, 'name'), maybeText(input, 'html')]
          const option = first.options.find((one) => one.name === input.priority)
          if (input.priority !== undefined && !option) throw new BadCommand('priority is Low, Medium or High')
          here().change(task, {
            ...(name !== undefined && { name }), ...(html !== undefined && { html }), ...(input.assignee !== undefined && { assignee: input.assignee === null ? null : personOf(input.assignee).key }), ...(typeof input.done === 'boolean' && { completed: input.done }), ...(input.due !== undefined && { due: input.due as string | null, dueAt: null }),
            ...(option && { values: new Map([[first.gid, option.gid]]) }),
          }, by)
          if (input.section !== undefined || input.project !== undefined) here().place(task, projectIn(input), sectionIn(input, projectIn(input)), by)
        },
      },
      comment: {
        takes: '{ "task": "its number or name", "text": "…", "person"?: "mia" } comments on a task as a person',
        run(input) {
          onlyFields(input, 'task', 'text', 'person')
          return { comment: here().say(taskIn(input), `<body>${escaped(textIn(input, 'text'))}</body>`, who(input, 'mia')).gid }
        },
      },
      delete: { takes: '{ "task": "its number or name" } puts a task into the trash', run: (input) => (onlyFields(input, 'task'), here().remove(taskIn(input))) },
      plan: {
        takes: '{ "plan": "free" }, or "starter", "advanced", "enterprise": what the workspace pays for. On a free plan there is no search, no field of your own and no template, and fewer calls',
        run(input) {
          onlyFields(input, 'plan')
          const plan = PLANS.find((one) => one === (input.plan === 'paid' ? 'enterprise' : input.plan))
          if (!plan) throw new BadCommand(`plan is one of ${PLANS.join(', ')}`)
          here().plan = plan
        },
      },
      jobs: {
        takes: '{ "seconds"?: 60, "break"?: 1 }: so long a copy of a project or of a task takes, and so many of the next ones break in the middle',
        run(input) {
          onlyFields(input, 'seconds', 'break')
          if (input.seconds !== undefined) here().more.takes = Number(input.seconds) * 1_000
          if (input.break !== undefined) here().more.breaks = Number(input.break)
        },
      },
      organization: { takes: '{ "is": false }: the workspace is one without teams', run: (input) => { onlyFields(input, 'is'); here().isOrganization = input.is !== false } },
      team: { takes: '{ "name": "…" } makes a team in which nobody is yet', run: (input) => { onlyFields(input, 'name'); here().more.teams.push({ gid: here().id(), name: textIn(input, 'name'), about: '', people: new Map() }) } },
      portfolios: {
        takes: '{ "count": 120 } makes so many more portfolios of Olivia',
        run(input) {
          onlyFields(input, 'count')
          for (let count = 1; count <= Number(input.count); count++) here().more.portfolios.push({ gid: here().id(), name: `Portfolio ${count}`, owner: 'olivia', due: null, people: new Set(['olivia']), items: [] })
        },
      },
      template: {
        takes: '{ "name": "Fair", "tasks": 40, "sections": ["Before", "After"], "date"?: "Day of the fair" } makes a template whose tasks follow each other day by day, or { "name": "…", "gone": true } takes one away',
        run(input) {
          onlyFields(input, 'name', 'tasks', 'sections', 'date', 'gone')
          const [{ more }, name] = [here(), textIn(input, 'name')]
          if (input.gone === true) return void more.templates.splice(more.templates.findIndex((one) => one.name === name), 1)
          const sections = listIn(input, 'sections')
          more.templates.push({
            gid: here().id(), name, about: '', team: more.teams[0]!.gid, dates: [{ gid: '1', name: 'Project Start Date', about: '' }, ...(typeof input.date === 'string' ? [{ gid: here().id(), name: input.date, about: '' }] : [])], roles: [], sections, fields: [],
            tasks: Array.from({ length: Number(input.tasks ?? 1) }, (_, index) => ({ name: `Task ${index + 1}`, section: sections[index % sections.length]!, start: index, due: index + 1 })),
          })
        },
      },
      state: {
        takes: '{ "project"?: "Website", "state": "at_risk", "title": "…", "text"?: "…", "person"?: "adam" } writes as a person how a project stands',
        run(input) {
          onlyFields(input, 'project', 'state', 'title', 'text', 'person')
          const update = { gid: here().id(), project: projectIn(input).gid, state: textIn(input, 'state'), title: textIn(input, 'title'), html: `<body>${escaped(maybeText(input, 'text') ?? '')}</body>`, by: who(input, 'adam'), at: now().getTime() }
          here().more.updates.push(update)
          return { update: update.gid }
        },
      },
      project: {
        takes: '{ "name": "…", "person"?: "mia", "sections"?: ["To do"], "private"?: true } makes a project as a person',
        run(input) {
          onlyFields(input, 'name', 'person', 'sections', 'private')
          const [name, by] = [textIn(input, 'name'), who(input, 'mia')]
          const made: Project = { gid: here().id(), name, notes: '', html: '<body></body>', isPrivate: input.private === true, members: new Set([by]), levels: new Map([[by, 'admin']]), fields: [], archived: false, team: here().more.teams[0]!.gid, owner: by, start: null, due: null, view: 'list', color: null, brief: null, at: now().getTime() }
          here().projects.push(made)
          for (const one of input.sections === undefined ? ['Untitled section'] : listIn(input, 'sections')) here().sections.push({ gid: here().id(), name: one, project: made.gid })
          return { project: made.gid }
        },
      },
      member: {
        takes: '{ "people": ["mia"], "project": "Salaries" } says who sees a private project',
        run(input) {
          onlyFields(input, 'people', 'project')
          const project = projectIn(input)
          Object.assign(project, { isPrivate: true, members: new Set(listIn(input, 'people').map((one) => personOf(one).key)) })
        },
      },
      ...signIn.commands,
    },
    account: (person) => signIn.account(person),
    reset() {
      workspace = null
      signIn.reset()
    },
  }
}

/** The personal access token of a person. */
export const asanaToken = (person: string): string => deskToken('asana', person)
