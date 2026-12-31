/**
 * What the made-up Asana has beside its tasks (ACT-10, #2144): projects that are made, copied and archived, templates with their dates and roles, jobs
 * that take their time, how a project stands, who works in it, teams, portfolios, goals, periods, and who works how much. `asana.ts` has the rest.
 */
import type { Asked, Field, Project, Section, Task, Workspace } from './asana.ts'
import { bad, escaped, isDate, iso, isTime, No, none, notYours, wordsOf } from './asana.ts'
import { type Answer, isRecord, numberOf } from './core.ts'

type Shape = Record<string, unknown>
const DAY = 86_400_000
/** What each plan has, from the smallest: https://asana.com/pricing */
export const PLANS = ['free', 'starter', 'advanced', 'enterprise'] as const
export type Plan = (typeof PLANS)[number]
const NAMES: Record<Plan, string> = { free: 'Personal', starter: 'Starter', advanced: 'Advanced', enterprise: 'Enterprise' }
const PROJECT_LEVELS = ['admin', 'editor', 'commenter', 'viewer']
const COLORS = [...['pink', 'green', 'blue', 'red', 'teal', 'brown', 'orange', 'purple', 'warm-gray'].flatMap((one) => [`dark-${one}`, `light-${one}`]), 'none']
const OPTION_COLORS = ['none', 'red', 'orange', 'yellow-orange', 'yellow', 'yellow-green', 'green', 'blue-green', 'aqua', 'blue', 'indigo', 'purple', 'magenta', 'hot-pink', 'pink', 'cool-gray']
/** "a comma-separated list of elements to include" */
const OF_PROJECT = ['allocations', 'forms', 'members', 'notes', 'permissions', 'task_assignee', 'task_attachments', 'task_dates', 'task_dependencies', 'task_followers', 'task_notes', 'task_projects', 'task_subtasks', 'task_tags', 'task_templates', 'task_type_default']
const OF_TASK = ['assignee', 'attachments', 'dates', 'dependencies', 'followers', 'notes', 'parent', 'projects', 'subtasks', 'tags']
const STATES = ['on_track', 'at_risk', 'off_track', 'on_hold', 'complete']

interface Team { gid: string; name: string; about: string; people: Map<string, { isGuest: boolean; leads: boolean }> }
interface OfTemplate { name: string; section: string; start?: number; due?: number; date?: string; role?: string; html?: string; below?: Array<{ name: string; due: number }> }
interface Template { gid: string; name: string; about: string; team: string; dates: Array<{ gid: string; name: string; about: string }>; roles: Array<{ gid: string; name: string }>; sections: string[]; fields: string[]; tasks: OfTemplate[] }
interface Job { gid: string; kind: 'project' | 'task'; doneAt: number; made: string; fill: (() => void) | null; fails: boolean }
interface Update { gid: string; project: string; state: string; title: string; html: string; by: string; at: number }
interface Portfolio { gid: string; name: string; owner: string; due: string | null; people: Set<string>; items: string[] }
interface Metric { unit: 'none' | 'currency' | 'percentage'; currency: string | null; from: number; target: number; now: number; source: string }
interface Goal { gid: string; name: string; html: string; owner: string | null; team: string | null; period: string; due: string | null; status: string | null; metric: Metric | null; above: string[]; helps: Array<{ kind: 'project' | 'goal'; gid: string; weight: number }> }
interface Period { gid: string; period: string; name: string; start: string; end: string }
interface Allocation { gid: string; person: string; project: string; start: string; end: string; effort: { type: 'hours' | 'percent'; value: number } | null; by: string }

const dayAfter = (day: string, count: number): string => new Date(Date.parse(day) + count * DAY).toISOString().slice(0, 10)
const isWeekend = (day: string): boolean => [0, 6].includes(new Date(day).getUTCDay())
/** "should_skip_weekends": what would lie on one goes to the Monday after it. */
const offWeekend = (day: string): string => { let at = day; while (isWeekend(at)) at = dayAfter(at, 1); return at }

export class More {
  readonly teams: Team[] = []
  readonly templates: Template[] = []
  readonly portfolios: Portfolio[] = []
  readonly goals: Goal[] = []
  readonly periods: Period[] = []
  allocations: Allocation[] = []
  updates: Update[] = []
  jobs: Job[] = []
  /** So long a job takes, and how many of the next ones break. */
  takes = 0
  breaks = 0
  constructor(readonly at: Workspace) {
    const start = at.now()
    const team = (name: string, about: string, people: Record<string, { isGuest?: boolean; leads?: boolean }>): Team => {
      const made: Team = { gid: at.id(), name, about, people: new Map(Object.entries(people).map(([key, { isGuest = false, leads = false }]) => [key, { isGuest, leads }])) }
      this.teams.push(made)
      return made
    }
    const retail = team('Shops', 'Who opens and runs the shops', { olivia: { leads: true }, mia: {}, eddie: {}, victor: { isGuest: true } })
    const web = team('Website', '', { adam: { leads: true }, mia: {} })
    for (const one of at.projects) one.team = one.name === 'Website' ? web.gid : retail.gid
    const [opening, handover] = [at.id(), at.id()]
    this.templates.push(
      {
        gid: at.id(), name: 'Shop opening', about: 'Everything from the contract to the first day.', team: retail.gid, dates: [{ gid: '1', name: 'Project Start Date', about: 'The day on which the work begins' }, { gid: opening, name: 'Opening day', about: 'The day on which the shop opens' }],
        roles: [{ gid: at.id(), name: 'Shop lead' }, { gid: at.id(), name: 'Builder' }], sections: ['Contract', 'Building', 'Furnishing', 'Opening'], fields: [at.fields[0]!.gid],
        tasks: [
          { name: 'Sign the rent contract', section: 'Contract', start: 0, due: 2, role: 'Shop lead' }, { name: 'Ask three painters', section: 'Building', due: 7, role: 'Builder', html: '<body>Ask for a <strong>fixed</strong> price.</body>' },
          { name: 'Paint the walls', section: 'Building', start: 14, due: 18, role: 'Builder', below: [{ name: 'Buy the paint', due: 14 }] }, { name: 'Order the lamps', section: 'Furnishing', due: 21 },
          { name: 'Sign for the door', section: 'Furnishing', due: 25 }, { name: 'Open the doors', section: 'Opening', date: opening, role: 'Shop lead' },
        ],
      },
      { gid: at.id(), name: 'Team meeting', about: '', team: web.gid, dates: [], roles: [], sections: ['Topics', 'Decided'], fields: [], tasks: [{ name: 'What went well', section: 'Topics' }] },
      { gid: at.id(), name: 'Handover', about: '', team: retail.gid, dates: [{ gid: '2', name: 'Project Due Date', about: '' }, { gid: handover, name: 'Keys', about: '' }], roles: [], sections: ['Before'], fields: [], tasks: [{ name: 'Give the keys', section: 'Before', date: handover }] },
    )
    for (const [period, from, to] of [['Q1', '01-01', '03-31'], ['Q2', '04-01', '06-30'], ['Q3', '07-01', '09-30'], ['Q4', '10-01', '12-31'], ['H1', '01-01', '06-30'], ['H2', '07-01', '12-31'], ['FY', '01-01', '12-31']] as const) this.periods.push({ gid: at.id(), period, name: period === 'FY' ? 'FY27' : `${period} FY27`, start: `2027-${from}`, end: `2027-${to}` })
    const named = (name: string): Project => at.projects.find((one) => one.name === name && !one.archived)!
    this.portfolios.push({ gid: at.id(), name: 'Openings 2027', owner: 'olivia', due: '2027-12-31', people: new Set(['olivia', 'adam', 'mia']), items: [named('Office move').gid, named('Website').gid] }, { gid: at.id(), name: 'Board only', owner: 'adam', due: null, people: new Set(['adam']), items: [named('Salaries').gid] })
    const goal = (name: string, more: Partial<Goal>): Goal => {
      const made: Goal = { gid: at.id(), name, html: '<body></body>', owner: 'olivia', team: null, period: this.periods.at(-1)!.gid, due: '2027-12-31', status: null, metric: null, above: [], helps: [], ...more }
      this.goals.push(made)
      return made
    }
    const all = goal('Be in every larger city', { html: '<body>By the end of the year.</body>' })
    goal('Open five shops', { status: 'green', metric: { unit: 'none', currency: null, from: 0, target: 5, now: 2, source: 'manual' }, above: [all.gid], helps: [{ kind: 'project', gid: named('Office move').gid, weight: 1 }] })
    goal('Turnover of the new shops', { team: retail.gid, status: 'yellow', metric: { unit: 'currency', currency: 'EUR', from: 0, target: 500_000, now: 120_000, source: 'external' }, above: [all.gid] })
    goal('Finish the website', { team: web.gid, status: 'green', metric: { unit: 'percentage', currency: null, from: 0, target: 1, now: 0.5, source: 'project_task_completion' }, helps: [{ kind: 'project', gid: named('Website').gid, weight: 1 }] })
    this.updates.push({ gid: at.id(), project: named('Website').gid, state: 'on_track', title: 'The first pages are there', html: '<body>Two of them are <strong>online</strong>.</body>', by: 'adam', at: start - 6 * DAY })
    named('Website').brief = { gid: at.id(), title: 'What the website is for', html: '<body><h1>Goal</h1>Sell lamps, <em>and only lamps</em>.</body>' }
    this.allocations.push({ gid: at.id(), person: 'mia', project: named('Website').gid, start: '2027-04-01', end: '2027-04-30', effort: { type: 'percent', value: 50 }, by: 'adam' })
  }
  goalOf = (gid: string): Goal | undefined => this.goals.find((one) => one.gid === gid)
  /** Whatever is ready by now is there. */
  turn(): void {
    for (const job of this.jobs) if (job.fill !== null && job.doneAt <= this.at.now()) {
      if (!job.fails) job.fill()
      job.fill = null
    }
  }
  begin(kind: Job['kind'], made: string, fill: () => void): Job {
    const job: Job = { gid: this.at.id(), kind, doneAt: this.at.now() + this.takes, made, fill, fails: this.breaks > 0 }
    if (this.breaks > 0) this.breaks--
    this.jobs.push(job)
    return job
  }
  state(): Shape {
    const project = (gid: string) => this.at.project(gid)?.name ?? gid
    return {
      teams: this.teams.map(({ gid, name, people }) => ({ gid, name, people: [...people.keys()] })), templates: this.templates.map(({ gid, name, dates, roles }) => ({ gid, name, dates, roles })), jobs: this.jobs.map(({ gid, kind, made, fill, fails }) => ({ gid, kind, made, done: fill === null, fails })),
      updates: this.updates.map(({ project: of, ...one }) => ({ ...one, project: project(of) })), portfolios: this.portfolios.map(({ gid, name, items }) => ({ gid, name, items: items.map(project) })), periods: this.periods,
      goals: this.goals.map(({ gid, name, status, metric, due }) => ({ gid, name, status, reached: metric?.now ?? null, due })), allocations: this.allocations.map((one) => ({ ...one, project: project(one.project) })),
    }
  }
}

type Run = (at: Record<string, string>) => Answer | Promise<Answer>
type Route = readonly [method: string, path: string, scope: string, run: Run]

export function moreRoutes(asked: Asked): Route[] {
  const { at, who, call } = asked
  const { more } = at
  const { query } = call
  const me = who.key
  const text = (value: unknown, field: string, most = 1_024): string => {
    if (typeof value !== 'string' || value.trim() === '' || value.length > most) throw bad(`${field}: Value is not a string of 1 to ${most} characters`)
    return value
  }
  const day = (value: unknown, field: string): string => {
    if (!isDate(value)) throw bad(`${field}: Not a valid date`)
    return value
  }
  const oneOf = (value: unknown, field: string, all: readonly string[]): string => {
    if (typeof value !== 'string' || !all.includes(value)) throw bad(`${field}: Value is not one of: ${all.join(', ')}`)
    return value
  }
  const teamAt = (gid: unknown): Team => {
    const found = more.teams.find((one) => one.gid === gid)
    if (!found) throw none('team', String(gid))
    return found
  }
  const teamShape = ({ gid, name, about }: Team): Shape => ({ gid, resource_type: 'team', name, description: about, permalink_url: `https://app.asana.com/1/${at.gid}/team/${gid}` })
  const templateShape = (one: Template): Shape => ({
    ...at.named(one, 'project_template'), description: one.about, team: at.named(teamAt(one.team), 'team'), public: false, requested_dates: one.dates.map(({ gid, name, about }) => ({ gid, name, description: about })), requested_roles: one.roles,
  })
  const jobShape = (one: Job): Shape => ({
    gid: one.gid, resource_type: 'job', resource_subtype: `duplicate_${one.kind}`, status: one.fill !== null ? (one.doneAt - more.takes === at.now() ? 'not_started' : 'in_progress') : one.fails ? 'failed' : 'succeeded',
    new_project: one.kind === 'project' ? at.named(at.project(one.made) ?? { gid: one.made, name: '' }, 'project') : null, new_task: one.kind === 'task' ? { ...at.named(at.task(one.made) ?? { gid: one.made, name: '' }, 'task'), resource_subtype: 'default_task' } : null,
  })
  const may = (project: Project, ...levels: string[]): void => {
    const level = project.owner === me ? 'admin' : (project.levels.get(me) ?? (project.isPrivate ? null : 'editor'))
    if (level === null || !levels.includes(level)) throw new No(403, 'You do not have the necessary permissions to perform this action on this project.')
  }
  const newProject = (name: string, team: string | null, options: Partial<Project> = {}): Project => {
    const made: Project = { gid: at.id(), name, notes: '', html: '<body></body>', isPrivate: false, members: new Set([me]), levels: new Map([[me, 'admin']]), fields: [], archived: false, team, owner: me, start: null, due: null, view: 'list', color: null, brief: null, at: at.now(), ...options }
    at.projects.push(made)
    return made
  }
  const section = (project: Project, name: string): Section => {
    const made: Section = { gid: at.id(), name, project: project.gid }
    at.sections.push(made)
    return made
  }
  const privacy = (value: unknown): Partial<Project> => (value === undefined ? {} : { isPrivate: oneOf(value, 'privacy_setting', ['public_to_workspace', 'private_to_team', 'private']) !== 'public_to_workspace' })
  /** What `POST /projects` and `PUT /projects/…` take. */
  const written = (data: Shape, before: Project | null): Partial<Project> => {
    const out: Partial<Project> = { ...privacy(data.privacy_setting) }
    if (data.name !== undefined) out.name = text(data.name, 'name')
    if (data.html_notes !== undefined && data.notes !== undefined) throw bad('html_notes: You cannot send both "notes" and "html_notes"')
    if (data.html_notes !== undefined) Object.assign(out, { html: asked.rich(data.html_notes, 'html_notes', false), notes: wordsOf(String(data.html_notes)) })
    if (data.notes !== undefined) Object.assign(out, { html: `<body>${escaped(String(data.notes))}</body>`, notes: String(data.notes) })
    if (data.due_on !== undefined || data.start_on !== undefined) asked.paid('Start dates and due dates of projects', 'starter')
    if (data.due_on !== undefined) out.due = data.due_on === null ? null : day(data.due_on, 'due_on')
    if (data.start_on !== undefined) {
      if (data.due_on === undefined) throw bad('start_on: `due_on` or `due_at` must be present in the request when setting or unsetting the `start_on` parameter')
      if (data.start_on !== null && (out.due === null || day(data.start_on, 'start_on') > out.due!)) throw bad('start_on: Not a valid date before the due date')
      out.start = data.start_on as string | null
    } else if (data.due_on === null && before?.start) throw bad('due_on: A project with a start date needs a due date')
    if (data.owner !== undefined) out.owner = data.owner === null ? null : asked.personAt(String(data.owner), 'owner')
    if (data.default_view !== undefined) out.view = oneOf(data.default_view, 'default_view', ['list', 'board', 'calendar', 'timeline'])
    if (data.color !== undefined) out.color = data.color === null || data.color === 'none' ? null : oneOf(data.color, 'color', COLORS)
    if (data.archived !== undefined) {
      if (typeof data.archived !== 'boolean') throw bad('archived: Value is not a boolean')
      out.archived = data.archived
    }
    return out
  }
  const teamFor = (value: unknown): string => {
    const found = teamAt(value)
    if (!found.people.has(me)) throw new No(403, 'You are not a member of this team.')
    return found.gid
  }
  const [IN_SECTION, IN_PROJECT] = ['An existing task within this section', 'section: The section is not in this project'] as const
  /** Puts one before or after another one of a list. */
  const beside = <T>(all: T[], one: T, before: T | null, after: T | null): void => {
    const from = all.indexOf(one)
    if (from >= 0) all.splice(from, 1)
    const to = before !== null ? all.indexOf(before) : after !== null ? all.indexOf(after) + 1 : all.length
    all.splice(to, 0, one)
  }
  const sectionIn = (gid: unknown, project: Project, field: string): Section => {
    const found = asked.sectionAt(String(gid))
    if (found.project !== project.gid) throw bad(`${field}: ${IN_PROJECT}`)
    return found
  }
  const updateShape = (one: Update): Shape => ({
    gid: one.gid, resource_type: 'status_update', resource_subtype: 'project_status_update', title: one.title, text: wordsOf(one.html), html_text: one.html, status_type: one.state, created_at: iso(one.at), modified_at: iso(one.at), created_by: at.person(one.by), author: at.person(one.by),
    parent: at.named(at.project(one.project)!, 'project'),
  })
  const updateAt = (gid: string): Update => {
    const found = more.updates.find((one) => one.gid === gid)
    if (!found) throw none('status_update', gid)
    asked.projectAt(found.project)
    return found
  }
  // ── Members ────
  const membershipGid = (project: Project, key: string): string => String(numberOf(`asana/membership/${project.gid}/${key}`))
  const membershipShape = (project: Project, key: string): Shape => ({ gid: membershipGid(project, key), resource_type: 'membership', resource_subtype: 'project_membership', parent: at.named(project, 'project'), member: at.person(key), access_level: project.owner === key ? 'admin' : (project.levels.get(key) ?? 'editor') })
  const membershipAt = (gid: string): { project: Project; key: string } => {
    for (const project of at.projects) for (const key of project.members) if (membershipGid(project, key) === gid && at.mayProject(project, me)) return { project, key }
    throw none('membership', gid)
  }
  // ── Above ────
  const portfolioAt = (gid: string): Portfolio => {
    asked.paid('Portfolios', 'advanced')
    const found = more.portfolios.find((one) => one.gid === gid)
    if (!found) throw none('portfolio', gid)
    if (!found.people.has(me)) throw notYours('portfolio')
    return found
  }
  const portfolioShape = (one: Portfolio): Shape => ({ ...at.named(one, 'portfolio'), owner: at.person(one.owner), start_on: null, due_on: one.due, archived: false, permalink_url: `https://app.asana.com/1/${at.gid}/portfolio/${one.gid}` })
  const goalAt = (gid: string): Goal => {
    asked.paid('Goals', 'advanced')
    const found = more.goalOf(gid)
    if (!found) throw none('goal', gid)
    return found
  }
  const goalShape = (one: Goal): Shape => ({
    ...at.named(one, 'goal'), html_notes: one.html, notes: wordsOf(one.html), owner: one.owner === null ? null : at.person(one.owner), team: one.team === null ? null : at.named(teamAt(one.team), 'team'), is_workspace_level: one.team === null, due_on: one.due, start_on: null, status: one.status,
    time_period: (({ gid, period, name, start, end }) => ({ gid, resource_type: 'time_period', period, display_name: name, start_on: start, end_on: end }))(more.periods.find(({ gid }) => gid === one.period)!), permalink_url: `https://app.asana.com/1/${at.gid}/goal/${one.gid}`,
    metric: one.metric === null ? null : { gid: `${one.gid}1`, resource_type: 'goal_metric', resource_subtype: 'number', unit: one.metric.unit, currency_code: one.metric.currency, precision: 2, initial_number_value: one.metric.from, target_number_value: one.metric.target, current_number_value: one.metric.now, current_display_value: String(one.metric.now), progress_source: one.metric.source },
  })
  const allocationShape = (one: Allocation): Shape => ({
    gid: one.gid, resource_type: 'allocation', resource_subtype: 'project_allocation', start_date: one.start, end_date: one.end, effort: one.effort, assignee: at.person(one.person), parent: { ...at.named(at.project(one.project)!, 'project'), resource_subtype: 'default_project' }, created_by: at.person(one.by),
  })
  const allocationAt = (gid: string): Allocation => {
    asked.paid('Allocations', 'enterprise')
    const found = more.allocations.find((one) => one.gid === gid)
    if (!found) throw none('allocation', gid)
    asked.projectAt(found.project)
    return found
  }
  const allocated = (data: Shape): Partial<Allocation> => {
    const out: Partial<Allocation> = {}
    if (data.start_date !== undefined) out.start = day(data.start_date, 'start_date')
    if (data.end_date !== undefined) out.end = day(data.end_date, 'end_date')
    if (data.assignee !== undefined) out.person = asked.personAt(String(data.assignee), 'assignee')
    if (data.effort !== undefined) {
      const { effort } = data
      if (effort !== null && !(isRecord(effort) && ['hours', 'percent'].includes(String(effort.type)) && typeof effort.value === 'number' && effort.value >= 0)) throw bad('effort: Value is not an object with "type" and "value"')
      out.effort = effort as Allocation['effort']
    }
    return out
  }
  // ── Fields and tags ────
  const fieldAt = (gid: string): Field => {
    asked.paid('Custom fields', 'starter')
    const found = at.fields.find((one) => one.gid === gid)
    if (!found) throw none('custom_field', gid)
    return found
  }
  const optionShape = (one: Field['options'][number]): Shape => ({ ...at.named(one, 'enum_option'), enabled: one.enabled, color: one.color ?? 'none' })
  const tagShape = (one: { gid: string; name: string; color?: string | null }): Shape => ({ ...at.named(one, 'tag'), color: one.color ?? 'none', notes: '', permalink_url: `https://app.asana.com/0/${one.gid}/list`, workspace: { gid: at.gid, resource_type: 'workspace', name: 'Acme' } })

  // ── Copies ────
  const included = (value: unknown, known: readonly string[]): Set<string> => {
    const all = value === undefined ? [] : String(value).split(',').map((one) => one.trim())
    const other = all.find((one) => !known.includes(one))
    if (other !== undefined) throw bad(`include: ${other} is not one of ${known.join(', ')}`)
    return new Set(all)
  }
  const copyOf = (task: Task, name: string, takes: ReadonlySet<string>, places: Map<string, string>, parent: string | null, move: (day: string) => string, prefix = ''): Task => {
    const has = (one: string) => takes.has(`${prefix}${one}`)
    const made = at.add({
      name, places, parent, ...(has('notes') && { html: task.html }), ...(has('assignee') && { assignee: task.assignee }), ...(has('tags') && { tags: [...task.tags] }), values: new Map(task.values),
      ...(has('dates') && { start: task.start === null ? null : move(task.start), due: task.due === null ? null : move(task.due), dueAt: task.dueAt === null ? null : `${move(task.dueAt.slice(0, 10))}${task.dueAt.slice(10)}` }),
    }, me)
    if (has('followers')) for (const key of task.followers) made.followers.add(key)
    if (has('attachments')) for (const file of at.files.filter(({ parent: of }) => of === task.gid)) at.files.push({ ...file, gid: at.id(), parent: made.gid, at: at.now(), by: me })
    if (has('subtasks')) for (const below of at.tasks.filter(({ parent: of }) => of === task.gid)) copyOf(below, below.name, takes, new Map(), made.gid, move, prefix)
    return made
  }
  const order = (job: Job): Answer => asked.one(jobShape(job), 201)

  return [
    // ── Projects ────
    ['POST', '/projects', 'projects:write', () => {
      const data = asked.data('name', 'notes', 'html_notes', 'team', 'workspace', 'due_on', 'start_on', 'default_view', 'color', 'privacy_setting', 'owner', 'archived')
      if (data.workspace !== undefined) asked.workspaceAt(String(data.workspace))
      if (data.workspace === undefined && data.team === undefined) throw bad('workspace: Missing input')
      if (at.isOrganization && data.team === undefined) throw bad('team: Missing input')
      if (!at.isOrganization && data.team !== undefined) throw bad('team: Only projects of an organization have a team')
      text(data.name, 'name')
      const options = written(data, null)
      const made = newProject(String(data.name), data.team === undefined ? null : teamFor(data.team), options)
      // "Untitled section": every project has at least one
      section(made, 'Untitled section')
      return asked.one(asked.project(made), 201)
    }],
    ['PUT', '/projects/{project}', 'projects:write', ({ project }) => {
      const found = asked.projectAt(project!)
      may(found, 'admin', 'editor')
      Object.assign(found, written(asked.data('name', 'notes', 'html_notes', 'due_on', 'start_on', 'default_view', 'color', 'privacy_setting', 'owner', 'archived', 'team'), found))
      return asked.one(asked.project(found))
    }],
    ['DELETE', '/projects/{project}', 'projects:delete', ({ project }) => {
      const found = asked.projectAt(project!)
      may(found, 'admin')
      at.projects.splice(at.projects.indexOf(found), 1)
      for (const task of [...at.tasks]) if (task.places.delete(found.gid) && task.places.size === 0) at.remove(task)
      for (const section of at.sections.filter(({ project: of }) => of === found.gid)) at.sections.splice(at.sections.indexOf(section), 1)
      more.updates = more.updates.filter(({ project: of }) => of !== found.gid)
      return asked.empty()
    }],
    ['POST', '/projects/{project}/duplicate', 'projects:write', ({ project }) => {
      const found = asked.projectAt(project!)
      const { name, team, include, schedule_dates: dates } = asked.data('name', 'team', 'include', 'schedule_dates')
      const takes = included(include, OF_PROJECT)
      let shift = 0
      let isSkipping = false
      if (dates !== undefined) {
        if (!isRecord(dates) || typeof dates.should_skip_weekends !== 'boolean' || (dates.start_on === undefined) === (dates.due_on === undefined)) throw bad('schedule_dates: Requires `should_skip_weekends` and either `start_on` or `due_on`, but not both.')
        if (!takes.has('task_dates')) throw bad('schedule_dates: `task_dates` must be included to use this option.')
        isSkipping = dates.should_skip_weekends
        const inside = at.tasks.filter(({ places }) => places.has(found.gid))
        const all = (dates.start_on === undefined ? [found.due, ...inside.flatMap((one) => [one.due, one.dueAt?.slice(0, 10) ?? null])] : [found.start, ...inside.flatMap((one) => [one.start ?? one.due ?? one.dueAt?.slice(0, 10) ?? null])]).filter((one): one is string => one !== null).sort()
        const from = dates.start_on === undefined ? all.at(-1) : all[0]
        if (from !== undefined) shift = Math.round((Date.parse(day(dates.start_on ?? dates.due_on, 'schedule_dates')) - Date.parse(from)) / DAY)
      }
      const move = (one: string): string => (isSkipping ? offWeekend(dayAfter(one, shift)) : dayAfter(one, shift))
      const made = newProject(text(name, 'name'), team === undefined ? found.team : teamFor(team), {
        ...(takes.has('notes') && { notes: found.notes, html: found.html }), ...(takes.has('members') && { members: new Set([...found.members, me]), levels: new Map([...found.levels, [me, 'admin']]) }), isPrivate: found.isPrivate, fields: [...found.fields], view: found.view, color: found.color,
        ...(takes.has('task_dates') && { start: found.start && move(found.start), due: found.due && move(found.due) }),
      })
      const places = new Map(at.sections.filter((one) => one.project === found.gid).map((one) => [one.gid, section(made, one.name).gid]))
      return order(more.begin('project', made.gid, () => {
        for (const task of at.tasks.filter((one) => one.places.has(found.gid))) copyOf(task, task.name, takes, new Map([[made.gid, places.get(task.places.get(found.gid)!)!]]), null, move, 'task_')
      }))
    }],
    ['GET', '/jobs/{job}', 'jobs:read', ({ job }) => {
      const found = more.jobs.find((one) => one.gid === job)
      if (!found) throw none('job', job!)
      return asked.one(jobShape(found))
    }],
    ['GET', '/project_templates', 'project_templates:read', () => {
      asked.paid('Project templates', 'starter')
      const team = query.get('team')
      if (team === null) asked.workspaceAt(query.get('workspace'))
      return asked.list(more.templates.filter((one) => team === null || one.team === teamAt(team).gid).map(templateShape))
    }],
    ['GET', '/project_templates/{template}', 'project_templates:read', ({ template }) => {
      asked.paid('Project templates', 'starter')
      const found = more.templates.find((one) => one.gid === template)
      if (!found) throw none('project_template', template!)
      return asked.one(templateShape(found))
    }],
    ['POST', '/project_templates/{template}/instantiateProject', 'projects:write', ({ template }) => {
      asked.paid('Project templates', 'starter')
      const found = more.templates.find((one) => one.gid === template)
      if (!found) throw none('project_template', template!)
      const data = asked.data('name', 'team', 'privacy_setting', 'is_strict', 'requested_dates', 'requested_roles')
      const pairs = (value: unknown, field: string): Map<string, string> => new Map(((value ?? []) as Shape[]).map((one) => {
        if (!isRecord(one) || typeof one.gid !== 'string' || typeof one.value !== 'string') throw bad(`${field}: Value is not a list of "gid" and "value"`)
        return [one.gid, one.value]
      }))
      const [dates, roles] = [pairs(data.requested_dates, 'requested_dates'), pairs(data.requested_roles, 'requested_roles')]
      for (const [gid, value] of dates) if (!found.dates.some((one) => one.gid === gid)) throw bad(`requested_dates: Not a date of this template: ${gid}`); else day(value, 'requested_dates')
      for (const gid of roles.keys()) if (!found.roles.some((one) => one.gid === gid)) throw bad(`requested_roles: Not a role of this template: ${gid}`)
      const missing = found.dates.filter((one) => !dates.has(one.gid))
      // "the endpoint returns an 'Unprocessable Entity' error if you fail to provide a calendar date value for any date variable"
      if (missing.length > 0 && data.is_strict === true) throw new No(422, `requested_dates: Missing a value for ${missing.map(({ name }) => name).join(', ')}`)
      for (const one of missing) dates.set(one.gid, iso(at.now()).slice(0, 10))
      const holders = new Map([...roles].map(([gid, value]) => [found.roles.find((one) => one.gid === gid)!.name, asked.personAt(value, 'requested_roles')]))
      const start = dates.get('1') ?? null
      const made = newProject(text(data.name, 'name'), data.team === undefined ? found.team : teamFor(data.team), { ...privacy(data.privacy_setting), fields: [...found.fields], notes: found.about, html: `<body>${escaped(found.about)}</body>`, due: dates.get('2') ?? null, start: dates.has('2') ? start : null, members: new Set([me, ...holders.values()]) })
      const places = new Map(found.sections.map((name) => [name, section(made, name).gid]))
      return order(more.begin('project', made.gid, () => {
        const when = (offset: number | undefined): string | null => (offset === undefined || start === null ? null : dayAfter(start, offset))
        for (const one of found.tasks) {
          const task = at.add({ name: one.name, places: new Map([[made.gid, places.get(one.section)!]]), html: one.html ?? '<body></body>', start: when(one.start), due: one.date === undefined ? when(one.due) : dates.get(one.date)!, assignee: (one.role && holders.get(one.role)) || null }, me)
          for (const below of one.below ?? []) at.add({ name: below.name, parent: task.gid, due: when(below.due) }, me)
        }
      }))
    }],

    // ── Sections ────
    ['POST', '/projects/{project}/sections', 'projects:write', ({ project }) => {
      const found = asked.projectAt(project!)
      may(found, 'admin', 'editor')
      const { name, insert_before: before, insert_after: after } = asked.data('name', 'insert_before', 'insert_after')
      if (before !== undefined && after !== undefined) throw bad('insert_before: Cannot be provided together with insert_after')
      const [first, last] = [before === undefined ? null : sectionIn(before, found, 'insert_before'), after === undefined ? null : sectionIn(after, found, 'insert_after')]
      const made = section(found, text(name, 'name'))
      if (first || last) beside(at.sections, made, first, last)
      return asked.one({ ...at.named(made, 'section'), created_at: iso(at.now()), project: at.named(found, 'project') }, 201)
    }],
    ['POST', '/projects/{project}/sections/insert', 'projects:write', ({ project }) => {
      const found = asked.projectAt(project!)
      may(found, 'admin', 'editor')
      const { section: gid, before_section: before, after_section: after } = asked.data('section', 'before_section', 'after_section')
      if ((before === undefined) === (after === undefined)) throw bad('before_section: One of before_section or after_section is required')
      const [one, first, last] = [sectionIn(gid, found, 'section'), before === undefined ? null : sectionIn(before, found, 'before_section'), after === undefined ? null : sectionIn(after, found, 'after_section')]
      if (one === (first ?? last)) throw bad('section: A section cannot be put beside itself')
      beside(at.sections, one, first, last)
      return asked.empty()
    }],
    ['GET', '/sections/{section}', 'projects:read', ({ section: gid }) => { const one = asked.sectionAt(gid!); return asked.one({ ...at.named(one, 'section'), project: at.named(at.project(one.project)!, 'project') }) }],
    ['PUT', '/sections/{section}', 'projects:write', ({ section: gid }) => {
      const one = asked.sectionAt(gid!)
      may(at.project(one.project)!, 'admin', 'editor')
      one.name = text(asked.data('name').name, 'name')
      return asked.one({ ...at.named(one, 'section'), project: at.named(at.project(one.project)!, 'project') })
    }],
    ['DELETE', '/sections/{section}', 'projects:write', ({ section: gid }) => {
      const one = asked.sectionAt(gid!)
      may(at.project(one.project)!, 'admin', 'editor')
      if (at.tasks.some(({ places }) => places.get(one.project) === one.gid)) throw bad('section: Cannot delete a section that has tasks in it')
      if (at.sections.filter(({ project }) => project === one.project).length === 1) throw bad('section: The last remaining section cannot be deleted')
      at.sections.splice(at.sections.indexOf(one), 1)
      return asked.empty()
    }],
    ['POST', '/sections/{section}/addTask', 'tasks:write', ({ section: gid }) => {
      const one = asked.sectionAt(gid!)
      const { task: number, insert_before: before, insert_after: after } = asked.data('task', 'insert_before', 'insert_after')
      if (before !== undefined && after !== undefined) throw bad('insert_before: Cannot be provided together with insert_after')
      const task = asked.taskAt(String(number))
      const inside = (value: unknown, field: string): Task => { const found = asked.taskAt(String(value), field); if (found.places.get(one.project) !== one.gid) throw bad(`${field}: ${IN_SECTION} is needed`); return found }
      const [first, last] = [before === undefined ? null : inside(before, 'insert_before'), after === undefined ? null : inside(after, 'insert_after')]
      // "The task will be inserted at the top of the section" unless it says where
      const top = first ?? (last ? null : (at.tasks.find((other) => other !== task && other.places.get(one.project) === one.gid) ?? null))
      at.place(task, at.project(one.project)!, one, me)
      if (top || last) beside(at.tasks, task, top, last)
      return asked.empty()
    }],

    // ── How it stands, and who works in it ────
    ['GET', '/status_updates', 'default', () => {
      const { gid } = asked.projectAt(query.get('parent') ?? '', 'parent')
      const since = query.get('created_since')
      if (since !== null && !isTime(since)) throw bad('created_since: Not a valid time')
      return asked.list(more.updates.filter((one) => one.project === gid && (since === null || one.at > Date.parse(since))).toSorted((a, b) => b.at - a.at || Number(b.gid) - Number(a.gid)).map(updateShape))
    }],
    ['GET', '/status_updates/{update}', 'default', ({ update }) => asked.one(updateShape(updateAt(update!)))],
    ['POST', '/status_updates', 'default', () => {
      const { parent, status_type: state, title, text: plain, html_text: html } = asked.data('parent', 'status_type', 'title', 'text', 'html_text')
      const project = asked.projectAt(String(parent ?? ''), 'parent')
      may(project, 'admin', 'editor')
      if ((plain === undefined) === (html === undefined)) throw bad('text: Send either "text" or "html_text"')
      const made: Update = { gid: at.id(), project: project.gid, state: oneOf(state, 'status_type', STATES), title: title === undefined ? '' : text(title, 'title'), html: html === undefined ? `<body>${escaped(String(plain))}</body>` : asked.rich(html, 'html_text', false), by: me, at: at.now() }
      more.updates.push(made)
      return asked.one(updateShape(made), 201)
    }],
    ['DELETE', '/status_updates/{update}', 'default', ({ update }) => {
      const found = updateAt(update!)
      if (found.by !== me) may(at.project(found.project)!, 'admin')
      more.updates = more.updates.filter((one) => one !== found)
      return asked.empty()
    }],
    ['GET', '/project_briefs/{brief}', 'default', ({ brief }) => {
      const found = at.projects.find((one) => one.brief?.gid === brief)
      if (!found) throw none('project_brief', brief!)
      asked.projectAt(found.gid)
      return asked.one({ gid: brief!, resource_type: 'project_brief', title: found.brief!.title, html_text: found.brief!.html, text: wordsOf(found.brief!.html), permalink_url: `https://app.asana.com/0/${found.gid}/${brief}`, project: at.named(found, 'project') })
    }],
    ['GET', '/memberships', 'default', () => {
      const project = asked.projectAt(query.get('parent') ?? '', 'parent')
      return asked.list([...project.members].map((key) => membershipShape(project, key)))
    }],
    ['POST', '/memberships', 'default', () => {
      const { parent, member, access_level: level } = asked.data('parent', 'member', 'access_level')
      const project = asked.projectAt(String(parent ?? ''), 'parent')
      may(project, 'admin', 'editor')
      const key = asked.personAt(String(member ?? ''), 'member')
      if (project.members.has(key)) throw bad('member: Already a member of this object')
      const given = level === undefined ? 'editor' : oneOf(level, 'access_level', PROJECT_LEVELS)
      project.members.add(key)
      project.levels.set(key, given)
      return asked.one(membershipShape(project, key), 201)
    }],
    ['PUT', '/memberships/{membership}', 'default', ({ membership }) => {
      const { project, key } = membershipAt(membership!)
      may(project, 'admin', 'editor')
      project.levels.set(key, oneOf(asked.data('access_level').access_level, 'access_level', PROJECT_LEVELS))
      return asked.one(membershipShape(project, key))
    }],
    ['DELETE', '/memberships/{membership}', 'default', ({ membership }) => {
      const { project, key } = membershipAt(membership!)
      may(project, 'admin', 'editor')
      if (project.owner === key) throw bad('member: The owner of a project cannot be removed')
      project.members.delete(key)
      project.levels.delete(key)
      return asked.empty()
    }],

    // ── Teams ────
    ['GET', '/workspaces/{workspace}/teams', 'teams:read', ({ workspace }) => { asked.workspaceAt(workspace!); return asked.list(at.isOrganization ? more.teams.map(teamShape) : []) }],
    ['GET', '/teams/{team}', 'teams:read', ({ team }) => asked.one(teamShape(teamAt(team)))],
    ['GET', '/teams/{team}/team_memberships', 'team_memberships:read', ({ team }) => {
      const found = teamAt(team)
      return asked.list([...found.people].map(([key, { isGuest, leads }]) => ({ gid: String(numberOf(`asana/team/${found.gid}/${key}`)), resource_type: 'team_membership', user: at.person(key), team: at.named(found, 'team'), is_guest: isGuest, is_admin: leads, is_limited_access: isGuest })))
    }],

    // ── Portfolios, goals, periods, allocations ────
    ['GET', '/portfolios', 'portfolios:read', () => {
      asked.paid('Portfolios', 'advanced')
      asked.workspaceAt(query.get('workspace'))
      // "Currently, API users can only get a list of portfolios that they themselves own"
      if (asked.personAt(query.get('owner') ?? 'me', 'owner') !== me) throw bad('owner: You can only get a list of portfolios that you own')
      return asked.list(more.portfolios.filter(({ owner }) => owner === me).map(portfolioShape))
    }],
    ['GET', '/portfolios/{portfolio}', 'portfolios:read', ({ portfolio }) => asked.one(portfolioShape(portfolioAt(portfolio!)))],
    ['GET', '/portfolios/{portfolio}/items', 'portfolios:read', ({ portfolio }) => asked.list(portfolioAt(portfolio!).items.map((gid) => at.project(gid)!).filter((one) => at.mayProject(one, me)).map((one) => asked.project(one)))],
    ...(['addItem', 'removeItem'] as const).map((name): Route => ['POST', `/portfolios/{portfolio}/${name}`, 'portfolios:write', ({ portfolio }) => {
      const [found, { item }] = [portfolioAt(portfolio!), asked.data('item', 'insert_before', 'insert_after')]
      const project = asked.projectAt(String(item ?? ''), 'item')
      if (found.items.includes(project.gid) === (name === 'addItem')) throw bad(name === 'addItem' ? 'item: Already in this portfolio' : 'item: Not in this portfolio')
      found.items = name === 'addItem' ? [...found.items, project.gid] : found.items.filter((gid) => gid !== project.gid)
      return asked.empty()
    }]),
    ['GET', '/goals', 'goals:read', () => {
      asked.paid('Goals', 'advanced')
      const [workspace, team, project, portfolio, periods] = ['workspace', 'team', 'project', 'portfolio', 'time_periods'].map((name) => query.get(name))
      if ([team, project, portfolio].every((one) => one === null)) asked.workspaceAt(workspace!)
      if (portfolio) portfolioAt(portfolio)
      return asked.list(more.goals.filter((one) => (!team || one.team === teamAt(team).gid) && (!project || one.helps.some(({ gid }) => gid === asked.projectAt(project).gid)) && (!portfolio || one.helps.some(({ gid }) => portfolioAt(portfolio).items.includes(gid)))
        && (query.get('is_workspace_level') !== 'true' || one.team === null) && (!periods || periods.split(',').includes(one.period))).map(goalShape))
    }],
    ['GET', '/goals/{goal}', 'goals:read', ({ goal }) => asked.one(goalShape(goalAt(goal!)))],
    ['GET', '/goals/{goal}/parentGoals', 'goals:read', ({ goal }) => asked.list(goalAt(goal!).above.map((gid) => goalShape(more.goalOf(gid)!)))],
    ['GET', '/goal_relationships', 'default', () => {
      const goal = goalAt(query.get('supported_goal') ?? '')
      const below = [...goal.helps, ...more.goals.filter(({ above }) => above.includes(goal.gid)).map(({ gid }) => ({ kind: 'goal' as const, gid, weight: 0 }))]
      return asked.list(below.filter(({ kind, gid }) => kind === 'goal' || at.mayProject(at.project(gid)!, me)).map(({ kind, gid, weight }) => ({ gid: `${goal.gid}${gid.slice(-4)}`, resource_type: 'goal_relationship', resource_subtype: kind === 'goal' ? 'subgoal' : 'supporting_work', contribution_weight: weight, supporting_resource: at.named(kind === 'goal' ? more.goalOf(gid)! : at.project(gid)!, kind), supported_goal: at.named(goal, 'goal') })))
    }],
    ['PUT', '/goals/{goal}', 'default', ({ goal }) => {
      const found = goalAt(goal!)
      if (found.owner !== me) throw new No(403, 'You do not have the necessary permissions to edit this goal.')
      const data = asked.data('name', 'due_on', 'status')
      if (data.status !== undefined) {
        if (found.metric === null) throw bad('status: You can only write to this property if `metric` is set.')
        found.status = data.status === null ? null : oneOf(data.status, 'status', ['green', 'yellow', 'red', 'achieved', 'partial', 'missed', 'dropped'])
      }
      if (data.name !== undefined) found.name = text(data.name, 'name')
      if (data.due_on !== undefined) found.due = data.due_on === null ? null : day(data.due_on, 'due_on')
      return asked.one(goalShape(found))
    }],
    ['POST', '/goals/{goal}/setMetricCurrentValue', 'default', ({ goal }) => {
      const found = goalAt(goal!)
      if (found.owner !== me) throw new No(403, 'You do not have the necessary permissions to edit this goal.')
      const { current_number_value: value } = asked.data('current_number_value')
      if (found.metric === null) throw bad('goal: This goal does not have a metric')
      if (!['manual', 'external'].includes(found.metric.source)) throw bad('current_number_value: Cannot be set when progress_source is not manual or external')
      if (typeof value !== 'number') throw bad('current_number_value: Value is not a number')
      found.metric.now = value
      return asked.one(goalShape(found))
    }],
    ['GET', '/time_periods', 'default', () => {
      asked.paid('Goals', 'advanced')
      asked.workspaceAt(query.get('workspace'))
      const [from, to] = [query.get('start_on'), query.get('end_on')]
      return asked.list(more.periods.filter((one) => (from === null || one.end >= day(from, 'start_on')) && (to === null || one.start <= day(to, 'end_on'))).map(({ gid, period, name, start, end }) => ({ gid, resource_type: 'time_period', period, display_name: name, start_on: start, end_on: end })))
    }],
    ['GET', '/allocations', 'default', () => {
      asked.paid('Allocations', 'enterprise')
      const [parent, assignee] = [query.get('parent'), query.get('assignee')]
      if (parent === null && assignee === null) throw bad('parent: Specify a parent or an assignee')
      if (query.has('workspace')) asked.workspaceAt(query.get('workspace'))
      const [project, key] = [parent === null ? null : asked.projectAt(parent, 'parent').gid, assignee === null ? null : asked.personAt(assignee, 'assignee')]
      return asked.list(more.allocations.filter((one) => (project === null || one.project === project) && (key === null || one.person === key) && at.mayProject(at.project(one.project)!, me)).map(allocationShape))
    }],
    ['POST', '/allocations', 'default', () => {
      asked.paid('Allocations', 'enterprise')
      const data = asked.data('assignee', 'parent', 'start_date', 'end_date', 'effort')
      for (const name of ['assignee', 'parent', 'start_date', 'end_date']) if (data[name] === undefined) throw bad(`${name}: Missing input`)
      const made = { gid: at.id(), project: asked.projectAt(String(data.parent), 'parent').gid, effort: null, by: me, ...allocated(data) } as Allocation
      if (made.end < made.start) throw bad('end_date: The end is before the start')
      more.allocations.push(made)
      return asked.one(allocationShape(made), 201)
    }],
    ['GET', '/allocations/{allocation}', 'default', ({ allocation }) => asked.one(allocationShape(allocationAt(allocation!)))],
    ['PUT', '/allocations/{allocation}', 'default', ({ allocation }) => {
      const found = allocationAt(allocation!)
      const changed = { ...found, ...allocated(asked.data('assignee', 'start_date', 'end_date', 'effort')) }
      if (changed.end < changed.start) throw bad('end_date: The end is before the start')
      return asked.one(allocationShape(Object.assign(found, changed)))
    }],
    ['DELETE', '/allocations/{allocation}', 'default', ({ allocation }) => {
      const found = allocationAt(allocation!)
      more.allocations = more.allocations.filter((one) => one !== found)
      return asked.empty()
    }],

    // ── Fields and tags ────
    ['POST', '/custom_fields', 'custom_fields:write', () => {
      asked.paid('Custom fields', 'starter')
      const data = asked.data('workspace', 'name', 'resource_subtype', 'description', 'enum_options', 'precision')
      asked.workspaceAt(data.workspace === undefined ? null : String(data.workspace))
      const [name, type] = [text(data.name, 'name', 255), oneOf(data.resource_subtype, 'resource_subtype', ['text', 'enum', 'multi_enum', 'number', 'date', 'people'])]
      // "A custom field's name must be unique within a workspace and not conflict with names of existing task properties"
      if (at.fields.some((one) => one.name.toLowerCase() === name.toLowerCase()) || ['due date', 'assignee', 'name', 'projects', 'tags'].includes(name.toLowerCase())) throw bad(`name: Name is already in use: ${name}`)
      const options = (data.enum_options ?? []) as Shape[]
      if (type.endsWith('enum') ? options.length === 0 || options.length > 500 : options.length > 0) throw bad('enum_options: Only for a field with choices, which needs at least one')
      if (data.precision !== undefined && (type !== 'number' || !Number.isInteger(data.precision) || (data.precision as number) < 0 || (data.precision as number) > 6)) throw bad('precision: Only for a number, between 0 and 6')
      const made: Field = { gid: at.id(), name, type: type as Field['type'], about: String(data.description ?? ''), options: options.map((one) => ({ gid: at.id(), name: text(one.name, 'enum_options'), enabled: true, color: one.color === undefined ? 'none' : oneOf(one.color, 'color', OPTION_COLORS) })), precision: Number(data.precision ?? 0), isFixed: false }
      at.fields.push(made)
      return asked.one(asked.field(made), 201)
    }],
    ['GET', '/custom_fields/{field}', 'custom_fields:read', ({ field }) => asked.one(asked.field(fieldAt(field!)))],
    ['DELETE', '/custom_fields/{field}', 'default', ({ field }) => {
      const found = fieldAt(field!)
      at.fields.splice(at.fields.indexOf(found), 1)
      for (const one of at.projects) one.fields = one.fields.filter((gid) => gid !== found.gid)
      for (const one of at.tasks) one.values.delete(found.gid)
      return asked.empty()
    }],
    ['POST', '/custom_fields/{field}/enum_options', 'custom_fields:write', ({ field }) => {
      const found = fieldAt(field!)
      if (!found.type.endsWith('enum')) throw bad('custom_field: This field has no options')
      const { name, color, insert_after: after } = asked.data('name', 'color', 'insert_after', 'insert_before')
      if (found.options.length >= 500) throw bad('enum_options: A custom field can have at most 500 enum options')
      const last = after === undefined ? null : found.options.find(({ gid }) => gid === after)
      if (last === undefined) throw bad('insert_after: Not an option of this field')
      const made = { gid: at.id(), name: text(name, 'name', 255), enabled: true, color: color === undefined ? 'none' : oneOf(color, 'color', OPTION_COLORS) }
      if (last) found.options.splice(found.options.indexOf(last) + 1, 0, made)
      else found.options.push(made)
      return asked.one(optionShape(made), 201)
    }],
    ['PUT', '/enum_options/{option}', 'custom_fields:write', ({ option }) => {
      asked.paid('Custom fields', 'starter')
      const [field, found] = at.fields.flatMap((one) => one.options.filter(({ gid }) => gid === option).map((each) => [one, each] as const))[0] ?? []
      if (!field || !found) throw none('enum_option', option!)
      const { name, color, enabled } = asked.data('name', 'color', 'enabled')
      if (enabled === false && field.options.every((one) => one === found || !one.enabled)) throw bad('enabled: Enum custom fields require at least one enabled enum option')
      Object.assign(found, { ...(name !== undefined && { name: text(name, 'name', 255) }), ...(color !== undefined && { color: oneOf(color, 'color', OPTION_COLORS) }), ...(typeof enabled === 'boolean' && { enabled }) })
      return asked.one(optionShape(found))
    }],
    ...(['addCustomFieldSetting', 'removeCustomFieldSetting'] as const).map((name): Route => ['POST', `/projects/{project}/${name}`, 'projects:write', ({ project }) => {
      const found = asked.projectAt(project!)
      may(found, 'admin', 'editor')
      const { gid } = fieldAt(String(asked.data('custom_field', 'is_important', 'insert_before', 'insert_after').custom_field ?? ''))
      if (found.fields.includes(gid) === (name === 'addCustomFieldSetting')) throw bad(name === 'addCustomFieldSetting' ? 'custom_field: Already on this project' : 'custom_field: Not on this project')
      found.fields = name === 'addCustomFieldSetting' ? [...found.fields, gid] : found.fields.filter((one) => one !== gid)
      return asked.empty()
    }]),
    ['GET', '/tags', 'tags:read', () => { asked.workspaceAt(query.get('workspace')); return asked.list(at.tags.map(tagShape)) }],
    ['POST', '/tags', 'tags:write', () => {
      const { workspace, name, color } = asked.data('workspace', 'name', 'color', 'notes', 'followers')
      asked.workspaceAt(workspace === undefined ? null : String(workspace))
      const made = { gid: at.id(), name: text(name, 'name'), color: color === undefined ? null : oneOf(color, 'color', COLORS) }
      at.tags.push(made)
      return asked.one(tagShape(made), 201)
    }],
    ['GET', '/tags/{tag}', 'tags:read', ({ tag }) => { const found = at.tags.find(({ gid }) => gid === tag); if (!found) throw none('tag', tag!); return asked.one(tagShape(found)) }],
    ['DELETE', '/tags/{tag}', 'default', ({ tag }) => {
      const found = at.tags.find(({ gid }) => gid === tag)
      if (!found) throw none('tag', tag!)
      at.tags.splice(at.tags.indexOf(found), 1)
      for (const one of at.tasks) one.tags = one.tags.filter((gid) => gid !== found.gid)
      return asked.empty()
    }],

    // ── Around a task ────
    ['POST', '/tasks/{task}/duplicate', 'tasks:write', ({ task }) => {
      const found = asked.taskAt(task!)
      const { name, include } = asked.data('name', 'include')
      const takes = included(include, OF_TASK)
      const made = copyOf(found, text(name, 'name'), new Set([...takes].filter((one) => one !== 'subtasks')), takes.has('projects') ? new Map(found.places) : new Map(), takes.has('parent') ? found.parent : null, (one) => one)
      return order(more.begin('task', made.gid, () => { if (takes.has('subtasks')) for (const below of at.tasks.filter(({ parent }) => parent === found.gid)) copyOf(below, below.name, takes, new Map(), made.gid, (one) => one) }))
    }],
    ['POST', '/tasks/{task}/removeFollowers', 'tasks:write', ({ task }) => {
      const [found, { followers }] = [asked.taskAt(task!), asked.data('followers')]
      if (!Array.isArray(followers)) throw bad('followers: Value is not an array')
      for (const one of followers) found.followers.delete(asked.personAt(String(one), 'followers'))
      return asked.one(asked.task(found))
    }],
  ]
}

/** What `typeahead` gives for the kinds beside people, projects and tags. Null: it knows no such kind. */
export function suggestedMore(asked: Asked, type: string | null, like: (name: string) => boolean): Shape[] | null {
  const { at, who } = asked
  const { more } = at
  const link = (kind: string, gid: string) => ({ permalink_url: `https://app.asana.com/1/${at.gid}/${kind}/${gid}` })
  const has = (plan: Plan): boolean => PLANS.indexOf(at.plan) >= PLANS.indexOf(plan)
  switch (type) {
    case 'task': return at.tasks.filter((one) => at.maySee(one, who.key) && like(one.name)).toSorted((a, b) => b.modifiedAt - a.modifiedAt).map((one) => asked.task(one))
    case 'portfolio': return has('advanced') ? more.portfolios.filter((one) => one.people.has(who.key) && like(one.name)).map((one) => ({ ...at.named(one, 'portfolio'), owner: at.person(one.owner), due_on: one.due, ...link('portfolio', one.gid) })) : []
    case 'goal': return has('advanced') ? more.goals.filter((one) => like(one.name)).map((one) => ({ ...at.named(one, 'goal'), owner: one.owner === null ? null : at.person(one.owner), ...link('goal', one.gid) })) : []
    case 'team': return at.isOrganization ? more.teams.filter((one) => like(one.name)).map((one) => ({ ...at.named(one, 'team'), ...link('team', one.gid) })) : []
    case 'project_template': return has('starter') ? more.templates.filter((one) => like(one.name)).map((one) => ({ ...at.named(one, 'project_template'), permalink_url: null })) : []
    case 'custom_field': return has('starter') ? at.fields.filter((one) => like(one.name)).map((one) => asked.field(one)) : []
    default: return null
  }
}
export const planName = (plan: Plan): string => NAMES[plan]
