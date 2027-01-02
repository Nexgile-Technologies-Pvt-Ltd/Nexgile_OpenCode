/**
 * A made-up GitLab with work items, for the tests and the local stack: gitlab.com, or a GitLab at an address of its own.
 *
 * - **What it holds:** people, groups in groups with their statuses, fields and labels, projects, and work items (issues, tasks,
 *   incidents, and epics of a group) with comments, links and the one above each. A `free` one has no epics, statuses, fields
 *   and weight, as GitLab's plan without a price.
 * - **Questions and changes** are answered from a part of GitLab's own schema (`gitlab-issues.graphql`). `age: 'plain'` makes it
 *   an older server without statuses and fields.
 * - **Who sees what:** the members of a project or of a group above it. What an account may not see is `null` without a word,
 *   and what it may not change is an error at the top of the answer.
 * - **Orders:** a line `/close` in a text or a comment closes the item and is taken out of the text, as in GitLab.
 * - **Webhooks:** each change makes a message for each webhook of the project, which waits in `messages()`.
 *
 * Read on 27 December 2026: https://docs.gitlab.com/api/graphql/reference/, https://docs.gitlab.com/user/project/quick_actions/ and
 * https://docs.gitlab.com/user/project/integrations/webhook_events/. The reading was compared with gitlab.com's public projects.
 */
import { writtenInPlace } from '../../../../infra/dev/exchanges.ts'
import type { GraphQLSchema } from 'graphql'
import { answerGraphql, pageOf, refusal, schemaOf, type Resolvers } from './graphql-source.ts'
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

export type GitlabAge = 'statuses' | 'plain'
export type GitlabRole = 'guest' | 'planner' | 'reporter' | 'developer' | 'maintainer' | 'owner'
type Category = 'triage' | 'to_do' | 'in_progress' | 'done' | 'canceled'
type TypeName = 'Issue' | 'Task' | 'Incident' | 'Epic'

const WITHOUT: Readonly<Record<GitlabAge, readonly string[]>> = {
  statuses: [],
  plain: ['WorkItemWidgetStatus', 'WorkItemWidgetCustomFields', 'WorkItemWidgetDefinitionStatus', 'WorkItemWidgetDefinitionCustomFields', 'WorkItemWidgetType.STATUS', 'WorkItemWidgetType.CUSTOM_FIELDS'],
}
const TYPES: Readonly<Record<TypeName, { id: number; enum: string }>> = { Issue: { id: 1, enum: 'ISSUE' }, Incident: { id: 2, enum: 'INCIDENT' }, Task: { id: 5, enum: 'TASK' }, Epic: { id: 8, enum: 'EPIC' } }
const isTypeName = (name: unknown): name is TypeName => typeof name === 'string' && Object.hasOwn(TYPES, name)

export interface GitlabField {
  name: string
  kind: 'SINGLE_SELECT' | 'MULTI_SELECT' | 'NUMBER' | 'TEXT' | 'DATE'
  options?: string[]
}
export interface GitlabGroup {
  statuses?: Array<{ name: string; category: Category }>
  fields?: GitlabField[]
}
export interface AddGitlabItem {
  title: string
  type?: TypeName
  text?: string
  /** The one above it: the number that `add` gave. */
  parent?: number | null
  closed?: boolean
  status?: string
  labels?: string[]
  /** A user name. */
  assignee?: string | null
  milestone?: string | null
  due?: string | null
  weight?: number | null
  /** Values by the name of the field. */
  fields?: Record<string, string | number | string[]>
  by?: string
  /** Milliseconds; the fake's clock without it. */
  at?: number
}
export type ChangeGitlabItem = Partial<Omit<AddGitlabItem, 'type' | 'by' | 'at'>>
/** A work item as a person sees it. */
export interface GitlabItemView {
  key: string
  type: TypeName
  title: string
  text: string
  open: boolean
  status: string | null
  parent: string | null
  labels: string[]
  assignee: string | null
  due: string | null
  fields: Record<string, string | number | string[]>
  comments: string[]
}
export interface GitlabWrite {
  item: string
  what: 'create' | 'edit' | 'comment' | 'label'
  /** The parts that were set. */
  said: string
  by: string
}
export interface GitlabMessage {
  url: string
  headers: Record<string, string>
  body: string
}

interface Person {
  id: number
  name: string
  username: string
  bot: boolean
}
interface Place {
  kind: 'group' | 'project'
  id: number
  path: string
  name: string
  members: Map<string, GitlabRole>
  labels: Array<{ id: number; title: string }>
  next: number
}
interface Group extends Place, GitlabGroup {
  kind: 'group'
}
interface Project extends Place {
  kind: 'project'
  issues: boolean
  hooks: Array<{ url: string; secret: string }>
}
interface Note {
  id: number
  body: string
  by: Person
  internal: boolean
  createdAt: number
  updatedAt: number
}
interface Item {
  id: number
  place: Place
  iid: number
  type: TypeName
  title: string
  text: string
  open: boolean
  status: string | null
  parent: Item | null
  links: Array<{ type: 'blocks' | 'relates_to'; to: Item }>
  labels: Array<{ id: number; title: string }>
  assignee: Person | null
  milestone: string | null
  due: string | null
  weight: number | null
  fields: Record<string, string | number | string[]>
  notes: Note[]
  by: Person
  createdAt: number
  updatedAt: number
  closedAt: number | null
}
interface Token {
  person: Person
  scopes: string[]
}

const ROLES: readonly GitlabRole[] = ['guest', 'planner', 'reporter', 'developer', 'maintainer', 'owner']
const gid = (kind: string, id: number | string) => `gid://gitlab/${kind}/${id}`
const numberOf = (id: unknown): number => Number(String(id).slice(String(id).lastIndexOf('/') + 1))
const stamp = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')
const DONE: ReadonlySet<Category> = new Set(['done', 'canceled'])

export interface FakeGitlabIssues extends SourceFake {
  readonly address: string
  /** Every change that came by a call, in order. */
  readonly writes: GitlabWrite[]
  person(name: string, username: string, options?: { bot?: boolean }): number
  group(path: string, has?: GitlabGroup): void
  /** Answers its number. */
  project(path: string, members?: Record<string, GitlabRole>, options?: { issues?: boolean }): string
  /** Whether there is such a project or group. */
  has(path: string): boolean
  /** In a project or a group; `null` takes the person out. */
  role(path: string, username: string, role: GitlabRole | null): void
  token(value: string, token: { username: string; scopes?: string[] }): void
  label(path: string, title: string): void
  /** In a project, or an epic in a group. Answers its number among all of GitLab. */
  add(path: string, item: AddGitlabItem): number
  fill(path: string, count: number, text?: (index: number) => string): void
  change(id: number, change: ChangeGitlabItem): void
  link(from: number, type: 'blocks' | 'relates_to', to: number): void
  comment(id: number, comment: { body: string; by?: string; internal?: boolean; at?: number }): number
  changeComment(id: number, comment: number, body: string): void
  remove(id: number): void
  /** To another project, where it is a new item: the answer; the old one stays and is closed. */
  move(id: number, to: string): number
  key(id: number): string
  /** The number among all of GitLab of the one with this key. */
  find(key: string): number
  view(id: number): GitlabItemView
  hook(path: string, hook: { url: string; secret: string }): void
  /** The messages that wait, and none after that. */
  messages(): GitlabMessage[]
}

/** What a list of work items is asked with: which ones, and which page of them. */
type Asked = Parameters<typeof pageOf>[1] & { ids?: string[] | null; updatedAfter?: string | null }

export function createFakeGitlabIssues(options: { address?: string; age?: GitlabAge; plan?: 'free' | 'paid'; now?: () => number } = {}): FakeGitlabIssues {
  const address = options.address ?? 'https://gitlab.com'
  const age = options.age ?? 'statuses'
  const paid = (options.plan ?? 'paid') === 'paid'
  const now = options.now ?? Date.now
  const { host, pathname } = new URL(address)
  const base = pathname.replace(/\/$/, '')
  const schema: GraphQLSchema = schemaOf('gitlab-issues.graphql', WITHOUT[age])

  const people = new Map<string, Person>()
  const groups = new Map<string, Group>()
  const projects = new Map<string, Project>()
  const tokens = new Map<string, Token>()
  /** In the order in which they were made. */
  let items: Item[] = []
  const writes: GitlabWrite[] = []
  let waiting: GitlabMessage[] = []
  let ids = 500

  const person = (username: string, name = username, bot = false): Person => {
    const known = people.get(username) ?? { id: ++ids, name, username, bot }
    people.set(username, known)
    return known
  }
  const placeAt = (path: string): Group | Project => {
    const place = projects.get(path.toLowerCase()) ?? groups.get(path.toLowerCase())
    if (!place) throw new Error(`there is no project or group ${path}`)
    return place
  }
  const itemOf = (id: number): Item => {
    const item = items.find((i) => i.id === id)
    if (!item) throw new Error(`there is no work item ${id}`)
    return item
  }
  /** The groups above a place, the nearest first. */
  const above = (place: Place): Group[] => {
    const parts = place.path.split('/')
    return parts.slice(0, -1).map((_, n) => parts.slice(0, parts.length - 1 - n).join('/')).flatMap((p) => groups.get(p.toLowerCase()) ?? [])
  }
  const groupsOf = (place: Place): Group[] => (place.kind === 'group' ? [place as Group, ...above(place)] : above(place))
  const roleIn = (place: Place, who: Person): GitlabRole | null => {
    const has = [place, ...above(place)].flatMap((p) => p.members.get(who.username) ?? [])
    return has.sort((a, b) => ROLES.indexOf(b) - ROLES.indexOf(a))[0] ?? null
  }
  /** A member of a project of a group sees the group and its epics. */
  const sees = (place: Place, who: Person): boolean => roleIn(place, who) !== null || (place.kind === 'group' && [...projects.values()].some((p) => above(p).includes(place as Group) && p.members.has(who.username)))
  const may = (place: Place, who: Person): boolean => ROLES.indexOf(roleIn(place, who) ?? 'guest') >= ROLES.indexOf('planner')
  const statusesOf = (place: Place) => (paid ? (groupsOf(place).find((g) => g.statuses)?.statuses ?? []) : [])
  const fieldsOf = (place: Place) => (paid ? (groupsOf(place).at(-1)?.fields ?? []) : [])
  const keyOf = (item: Item) => `${item.place.path}${item.place.kind === 'project' ? '#' : '&'}${item.iid}`

  // ── changes ────────────────────────────────────────────────────────────────

  function tell(item: Item, payload: Record<string, unknown>, event: string): void {
    if (item.place.kind !== 'project') return
    const project = item.place as Project
    for (const hook of project.hooks) waiting.push({ url: hook.url, headers: { 'content-type': 'application/json', 'x-gitlab-event': event, 'x-gitlab-token': hook.secret, 'user-agent': 'GitLab/made-up' }, body: JSON.stringify({ ...payload, project: { id: project.id, name: project.name, path_with_namespace: project.path } }) })
  }
  const told = (item: Item) => ({ id: item.id, iid: item.iid, title: item.title, state: item.open ? 'opened' : 'closed', url: `${address}/${item.place.path}/-/issues/${item.iid}` })
  function changed(item: Item, action: string): void {
    item.updatedAt = Math.max(item.updatedAt, now())
    const issue = item.type === 'Issue' || item.type === 'Incident'
    tell(item, { object_kind: issue ? 'issue' : 'work_item', event_type: issue ? 'issue' : 'work_item', object_attributes: { ...told(item), type: item.type, action } }, issue ? 'Issue Hook' : 'Work Item Hook')
  }
  function setOpen(item: Item, open: boolean): void {
    if (item.open === open) return
    Object.assign(item, { open, closedAt: open ? null : now() })
    const wanted = statusesOf(item.place).find((s) => DONE.has(s.category) !== open && s.category !== 'triage')
    if (wanted) item.status = wanted.name
  }
  function setStatus(item: Item, name: string): void {
    const status = statusesOf(item.place).find((s) => s.name === name)
    if (!status) throw new Error(`there is no status ${name}`)
    setOpen(item, !DONE.has(status.category))
    item.status = status.name
  }
  /** A line that is an order is done, and is not in the text. */
  function obeyed(item: Item, text: string): string {
    return text.split('\n').filter((line) => {
      const order = /^\/(close|reopen|confidential|title|unlabel)\b/.exec(line.trim())?.[1]
      if (order === 'close') setOpen(item, false)
      if (order === 'reopen') setOpen(item, true)
      return order === undefined
    }).join('\n')
  }
  const labelIn = (place: Place, title: string) => [place, ...above(place)].flatMap((p) => p.labels).find((l) => l.title === title)
  function makeLabel(place: Place, title: string) {
    const label = { id: ++ids, title }
    place.labels.push(label)
    return label
  }
  function set(item: Item, change: ChangeGitlabItem): void {
    if (change.title !== undefined) item.title = change.title
    if (change.text !== undefined) item.text = change.text
    if (change.parent !== undefined) item.parent = change.parent === null ? null : itemOf(change.parent)
    if (change.labels !== undefined) item.labels = change.labels.map((l) => labelIn(item.place, l) ?? makeLabel(item.place, l))
    if (change.assignee !== undefined) item.assignee = change.assignee === null ? null : person(change.assignee)
    if (change.milestone !== undefined) item.milestone = change.milestone
    if (change.due !== undefined) item.due = change.due
    if (change.weight !== undefined) item.weight = change.weight
    if (change.fields !== undefined) item.fields = { ...item.fields, ...change.fields }
    if (change.status !== undefined) setStatus(item, change.status)
    if (change.closed !== undefined) setOpen(item, !change.closed)
  }
  function make(place: Place, type: TypeName, by: Person, at: number): Item {
    if ((type === 'Epic') !== (place.kind === 'group')) throw new Error(`${type} is not made in ${place.path}`)
    const item: Item = {
      id: 90_000_000 + ++ids, place, iid: place.next++, type, title: '', text: '', open: true, status: statusesOf(place).find((s) => s.category === 'to_do')?.name ?? null, parent: null, links: [], labels: [], assignee: null, milestone: null, due: null, weight: null,
      fields: {}, notes: [], by, createdAt: at, updatedAt: at, closedAt: null,
    }
    items.push(item)
    return item
  }
  function say(item: Item, body: string, by: Person, internal: boolean, at: number): Note {
    const note = { id: 30_000_000 + ++ids, body, by, internal, createdAt: at, updatedAt: at }
    item.notes.push(note)
    item.updatedAt = Math.max(item.updatedAt, at)
    tell(item, { object_kind: 'note', event_type: 'note', object_attributes: { id: note.id, note: body, noteable_type: 'Issue' }, issue: told(item) }, 'Note Hook')
    return note
  }

  // ── answers ────────────────────────────────────────────────────────────────

  const userNode = (who: Person) => ({ id: gid('User', who.id), name: who.name, username: who.username, bot: who.bot })
  const statusNode = (place: Place, name: string | null) => {
    const all = statusesOf(place)
    const n = all.findIndex((s) => s.name === name)
    return n < 0 ? null : { id: gid('WorkItems::Statuses::Custom::Status', n + 21), name: all[n]!.name, category: all[n]!.category.toUpperCase() }
  }
  const optionNode = (field: number, option: number, value: string) => ({ id: gid('Issuables::CustomFieldSelectOption', 7000 + field * 100 + option), value })
  const fieldNode = (f: GitlabField, n: number) => ({ id: gid('Issuables::CustomField', 400 + n), name: f.name, fieldType: f.kind, selectOptions: f.options?.map((o, i) => optionNode(n, i, o)) ?? [] })
  const VALUES = { SINGLE_SELECT: 'WorkItemSelectFieldValue', MULTI_SELECT: 'WorkItemSelectFieldValue', NUMBER: 'WorkItemNumberFieldValue', TEXT: 'WorkItemTextFieldValue', DATE: 'WorkItemDateFieldValue' } as const
  const valueNode = (f: GitlabField, n: number, value: string | number | string[] | undefined) => ({
    __typename: VALUES[f.kind], customField: fieldNode(f, n),
    ...(f.options ? { selectedOptions: value === undefined ? null : (Array.isArray(value) ? value : [String(value)]).map((v) => optionNode(n, f.options!.indexOf(v), v)) } : { value: value ?? null }),
  })

  function itemNode(item: Item, who: Person): Record<string, unknown> {
    const shown = (other: Item | null) => (other && sees(other.place, who) ? itemNode(other, who) : null)
    const links = () => [
      ...item.links.map((l) => ({ linkType: l.type, workItem: shown(l.to) })),
      ...items.flatMap((i) => i.links.filter((l) => l.to === item).map((l) => ({ linkType: l.type === 'blocks' ? 'is_blocked_by' : 'relates_to', workItem: shown(i) }))),
    ].filter((l) => l.workItem !== null)
    const widgets: Record<string, () => Record<string, unknown>> = {
      DESCRIPTION: () => ({ __typename: 'WorkItemWidgetDescription', description: item.text }),
      ASSIGNEES: () => ({ __typename: 'WorkItemWidgetAssignees', assignees: (a: object) => pageOf(item.assignee ? [userNode(item.assignee)] : [], a) }),
      LABELS: () => ({ __typename: 'WorkItemWidgetLabels', labels: (a: object) => pageOf(item.labels.map((l) => ({ id: gid('ProjectLabel', l.id), title: l.title })), a) }),
      START_AND_DUE_DATE: () => ({ __typename: 'WorkItemWidgetStartAndDueDate', dueDate: item.due }),
      MILESTONE: () => ({ __typename: 'WorkItemWidgetMilestone', milestone: item.milestone === null ? null : { title: item.milestone } }),
      HIERARCHY: () => ({ __typename: 'WorkItemWidgetHierarchy', parent: () => shown(item.parent) }),
      LINKED_ITEMS: () => ({ __typename: 'WorkItemWidgetLinkedItems', linkedItems: (a: object) => pageOf(links(), a) }),
      NOTES: () => ({ __typename: 'WorkItemWidgetNotes', notes: (a: object) => pageOf(item.notes.filter((n) => !n.internal || may(item.place, who)).map((n) => ({ id: gid('Note', n.id), body: n.body, internal: n.internal, createdAt: stamp(n.createdAt), updatedAt: stamp(n.updatedAt), author: userNode(n.by) })), a) }),
      ...(paid
        ? {
            ITERATION: () => ({ __typename: 'WorkItemWidgetIteration', iteration: null }),
            WEIGHT: () => ({ __typename: 'WorkItemWidgetWeight', weight: item.weight }),
            STATUS: () => ({ __typename: 'WorkItemWidgetStatus', status: statusNode(item.place, item.status) }),
            CUSTOM_FIELDS: () => ({ __typename: 'WorkItemWidgetCustomFields', customFieldValues: fieldsOf(item.place).map((f, n) => valueNode(f, n, item.fields[f.name])) }),
          }
        : {}),
    }
    return {
      id: gid('WorkItem', item.id), iid: String(item.iid), title: item.title, state: item.open ? 'OPEN' : 'CLOSED', createdAt: stamp(item.createdAt), updatedAt: stamp(item.updatedAt), closedAt: item.closedAt === null ? null : stamp(item.closedAt),
      userDiscussionsCount: item.notes.length, author: userNode(item.by), workItemType: typeNode(item.place, item.type), project: item.place.kind === 'project' ? () => projectNode(item.place as Project, who) : null, namespace: { fullPath: item.place.path },
      widgets: ({ onlyTypes }: { onlyTypes?: string[] }) => (onlyTypes ?? Object.keys(widgets)).flatMap((type) => (Object.hasOwn(widgets, type) && (item.type !== 'Epic' || !['MILESTONE', 'ITERATION', 'WEIGHT'].includes(type)) ? [{ type, ...widgets[type]!() }] : [])),
    }
  }
  const typeNode = (place: Place, name: TypeName) => ({
    id: gid('WorkItems::Type', TYPES[name].id), name,
    widgetDefinitions: [
      { __typename: 'WorkItemWidgetDefinitionGeneric', type: 'DESCRIPTION' },
      ...(paid && name !== 'Epic' ? [{ __typename: 'WorkItemWidgetDefinitionWeight', type: 'WEIGHT' }] : []),
      ...(paid && age === 'statuses' ? [{ __typename: 'WorkItemWidgetDefinitionStatus', type: 'STATUS', allowedStatuses: statusesOf(place).map((s) => statusNode(place, s.name)) }, { __typename: 'WorkItemWidgetDefinitionCustomFields', type: 'CUSTOM_FIELDS', customFieldValues: fieldsOf(place).map((f, n) => valueNode(f, n, undefined)) }] : []),
    ],
  })
  const typesOf = (place: Place, names: readonly TypeName[]) => ({ name }: { name?: string }) => pageOf(names.filter((t) => name == null || TYPES[t].enum === name).map((t) => typeNode(place, t)), {})
  const labelsOf = (place: Place) => ({ title, includeAncestorGroups, ...a }: { title?: string; includeAncestorGroups?: boolean }) =>
    pageOf([place, ...(includeAncestorGroups ? above(place) : [])].flatMap((p) => p.labels).filter((l) => title == null || l.title === title).map((l) => ({ id: gid('ProjectLabel', l.id), title: l.title })), a)
  const chosen = (all: Item[], { ids: only, updatedAfter }: Asked) => all.filter((i) => (only == null || only.map(numberOf).includes(i.id)) && (updatedAfter == null || i.updatedAt > Date.parse(updatedAfter)))

  function projectNode(project: Project, who: Person): Record<string, unknown> {
    const its = () => items.filter((i) => i.place === project)
    const allowed = may(project, who)
    return {
      id: gid('Project', project.id), name: project.name, fullPath: project.path,
      workItemStateCounts: () => ({ all: its().length }),
      workItems: ({ sort: _sort, ...a }: Asked & { sort?: string }) => pageOf(chosen(its(), a).map((i) => itemNode(i, who)), a),
      userPermissions: { createWorkItem: roleIn(project, who) !== null, adminIssue: allowed, createLabel: allowed },
      workItemTypes: typesOf(project, ['Incident', 'Issue', 'Task']),
      group: () => (above(project)[0] && sees(above(project)[0]!, who) ? groupNode(above(project)[0]!, who) : null),
      labels: labelsOf(project),
    }
  }
  function groupNode(group: Group, who: Person): Record<string, unknown> {
    return {
      fullPath: group.path,
      workItems: ({ includeAncestors, excludeProjects: _projects, ...a }: Asked & { includeAncestors?: boolean; excludeProjects?: boolean }) => {
        const from = [group, ...(includeAncestors ? above(group) : [])]
        return pageOf(chosen(items.filter((i) => (from as Place[]).includes(i.place)), a).map((i) => itemNode(i, who)), a)
      },
      workItemTypes: typesOf(group, paid ? ['Epic'] : []),
      labels: labelsOf(group),
    }
  }

  function rootFor({ person: who, scopes }: Token): Resolvers {
    const seen = <T extends Place>(place: T | undefined): T | null => (place && sees(place, who) ? place : null)
    const NOT_THERE = "The resource that you are attempting to access does not exist or you don't have permission to perform this action"
    const writing = (place: Place | undefined): Place => {
      if (!scopes.includes('api') || !place || !may(place, who)) throw refusal('FORBIDDEN', NOT_THERE)
      return place
    }
    const itemHere = (id: unknown): Item => {
      const item = items.find((i) => i.id === numberOf(id))
      writing(item?.place)
      return item!
    }
    const wrote = (item: string, what: GitlabWrite['what'], said: string) => writes.push({ item, what, said, by: who.username })
    const named = (path: string) => projects.get(path.toLowerCase()) ?? groups.get(path.toLowerCase())
    return {
      projects: ({ ids: only, membership, withIssuesEnabled, ...a }: { ids?: string[]; membership?: boolean; withIssuesEnabled?: boolean }) =>
        pageOf([...projects.values()].filter((p) => (only == null || only.map(numberOf).includes(p.id)) && (!membership || roleIn(p, who) !== null) && (!withIssuesEnabled || p.issues) && sees(p, who)).sort((x, y) => y.id - x.id).map((p) => projectNode(p, who)), a),
      project: ({ fullPath }: { fullPath: string }) => {
        const project = seen(projects.get(fullPath.toLowerCase()))
        return project && projectNode(project, who)
      },
      group: ({ fullPath }: { fullPath: string }) => {
        const group = seen(groups.get(fullPath.toLowerCase()))
        return group && groupNode(group, who)
      },
      workItem: ({ id }: { id: string }) => {
        const item = items.find((i) => i.id === numberOf(id))
        return item && sees(item.place, who) ? itemNode(item, who) : null
      },
      workItemUpdate({ input }: { input: Record<string, any> }) {
        const item = itemHere(input.id)
        if (input.title !== undefined && (input.title ?? '').length > 255) return { errors: ['Title is too long (maximum is 255 characters)'], workItem: null }
        if (input.title === '') return { errors: ["Title can't be blank"], workItem: null }
        const labels = input.labelsWidget ? [...item.labels.filter((l) => !(input.labelsWidget.removeLabelIds ?? []).map(numberOf).includes(l.id)), ...[item.place, ...above(item.place)].flatMap((p) => p.labels).filter((l) => (input.labelsWidget.addLabelIds ?? []).map(numberOf).includes(l.id))] : null
        const fields: Record<string, string> = {}
        for (const { customFieldId, selectedOptionIds } of input.customFieldsWidget ?? []) {
          const n = numberOf(customFieldId) - 400
          const option = fieldsOf(item.place)[n]?.options?.[numberOf(selectedOptionIds[0]) - 7000 - n * 100]
          if (option === undefined) return { errors: ['Custom field option is not valid'], workItem: null }
          fields[fieldsOf(item.place)[n]!.name] = option
        }
        const assignee = input.assigneesWidget ? ([...people.values()].find((p) => p.id === numberOf(input.assigneesWidget.assigneeIds[0]) && sees(item.place, p))?.username ?? null) : undefined
        const status = input.statusWidget ? statusesOf(item.place)[numberOf(input.statusWidget.status) - 21] : undefined
        if (input.statusWidget && !status) return { errors: ['Status is not valid for this work item'], workItem: null }
        set(item, {
          ...(input.title === undefined ? {} : { title: input.title }), ...(input.descriptionWidget ? { text: obeyed(item, input.descriptionWidget.description ?? '') } : {}), ...(input.startAndDueDateWidget ? { due: input.startAndDueDateWidget.dueDate ?? null } : {}), ...(assignee === undefined ? {} : { assignee }), fields,
          ...(status ? { status: status.name } : {}), ...(input.stateEvent ? { closed: input.stateEvent === 'CLOSE' } : {}),
        })
        if (labels) item.labels = labels
        changed(item, 'update')
        wrote(keyOf(item), 'edit', Object.keys(input).filter((k) => k !== 'id').join(', '))
        return { errors: [], workItem: itemNode(item, who) }
      },
      workItemCreate({ input }: { input: Record<string, any> }) {
        const place = writing(named(input.namespacePath ?? ''))
        const type = Object.entries(TYPES).find(([, t]) => t.id === numberOf(input.workItemTypeId))?.[0]
        if (!isTypeName(type) || (type === 'Epic') !== (place.kind === 'group')) return { errors: ['Work item type is not available here'], workItem: null }
        if (input.title.length > 255) return { errors: ['Title is too long (maximum is 255 characters)'], workItem: null }
        const parent = input.hierarchyWidget?.parentId ? items.find((i) => i.id === numberOf(input.hierarchyWidget.parentId)) : undefined
        if (parent && !(parent.type === 'Epic' ? type === 'Issue' || type === 'Epic' : parent.type === 'Issue' && type === 'Task')) return { errors: [`${keyOf(parent)} cannot be added: it's not allowed to add this type of parent item`], workItem: null }
        const item = make(place, type, who, now())
        set(item, { title: input.title, text: obeyed(item, input.descriptionWidget?.description ?? ''), ...(parent ? { parent: parent.id } : {}) })
        changed(item, 'open')
        wrote(keyOf(item), 'create', Object.keys(input).join(', '))
        return { errors: [], workItem: itemNode(item, who) }
      },
      createNote({ input }: { input: { noteableId: string; body: string } }) {
        const item = itemHere(input.noteableId)
        const body = obeyed(item, input.body)
        if (body.trim() === '') return { errors: [], note: null }
        const note = say(item, body, who, false, now())
        wrote(keyOf(item), 'comment', body)
        return { errors: [], note: { id: gid('Note', note.id) } }
      },
      labelCreate({ input }: { input: { projectPath?: string; groupPath?: string; title: string } }) {
        const place = writing(named(input.projectPath ?? input.groupPath ?? ''))
        if (labelIn(place, input.title)) return { errors: ['Title has already been taken'], label: null }
        const label = makeLabel(place, input.title)
        wrote(place.path, 'label', input.title)
        return { errors: [], label: { id: gid('ProjectLabel', label.id), title: label.title } }
      },
    }
  }

  async function handle(request: SourceRequest): Promise<SourceAnswer> {
    const { authorization = '', 'private-token': own } = request.headers
    const token = tokens.get(own ?? /^bearer (.+)$/i.exec(authorization)?.[1] ?? '')
    if (!token) return { status: 401, body: { message: '401 Unauthorized' } }
    const path = request.url.pathname.slice(base.length)
    if (path === '/api/v4/personal_access_tokens/self') return { status: 200, body: { id: 42, name: 'Nexgile', revoked: false, created_at: '2026-12-01T00:00:00.000Z', scopes: token.scopes, user_id: token.person.id, active: true, expires_at: null } }
    const reads = token.scopes.includes('api') || token.scopes.includes('read_api')
    if (path === '/api/v4/user') return reads || token.scopes.includes('read_user') ? { status: 200, body: { id: token.person.id, username: token.person.username, name: token.person.name, bot: token.person.bot, email: `${token.person.username}@fabrikam.test` } } : NO_SCOPE
    if (path === '/api/graphql') return reads ? answerGraphql(schema, request.body, rootFor(token)) : NO_SCOPE
    return { status: 404, body: { message: '404 Not Found' } }
  }
  const NO_SCOPE: SourceAnswer = { status: 403, body: { error: 'insufficient_scope', error_description: 'The request requires higher privileges than provided by the access token.', scope: 'api read_api' } }

  return {
    address, writes, handle: writtenInPlace('gitlab', { handle }).handle,
    answersFor: (asked, path) => asked === host && (path === undefined || path.startsWith(`${base}/api/`)),
    failure: (status) => ({ status, body: { message: status === 429 ? 'Retry later' : `${status} Something went wrong` } }),
    person: (name, username, o = {}) => person(username, name, o.bot).id,
    group(path, has = {}) {
      const known = groups.get(path.toLowerCase())
      groups.set(path.toLowerCase(), { kind: 'group', id: known?.id ?? ++ids, path, name: path.split('/').at(-1)!, members: known?.members ?? new Map(), labels: known?.labels ?? [], next: known?.next ?? 1, ...has })
    },
    project(path, members = {}, o = {}) {
      const id = ++ids
      for (const who of Object.keys(members)) person(who)
      projects.set(path.toLowerCase(), { kind: 'project', id, path, name: path.split('/').at(-1)!, members: new Map(Object.entries(members)), labels: [], next: 1, issues: o.issues ?? true, hooks: [] })
      return String(id)
    },
    has: (path) => projects.has(path.toLowerCase()) || groups.has(path.toLowerCase()),
    role(path, username, role) {
      if (role === null) placeAt(path).members.delete(username)
      else placeAt(path).members.set(person(username).username, role)
    },
    token: (value, t) => void tokens.set(value, { person: person(t.username), scopes: t.scopes ?? ['read_api'] }),
    label: (path, title) => void makeLabel(placeAt(path), title),
    add(path, { type, by = 'olivia', at = now(), ...rest }) {
      const place = placeAt(path)
      const item = make(place, type ?? (place.kind === 'group' ? 'Epic' : 'Issue'), person(by), at)
      set(item, rest)
      changed(item, 'open')
      item.updatedAt = at
      return item.id
    },
    fill(path, count, text = (n) => `Issue ${n}`) {
      const place = placeAt(path)
      for (let n = 1; n <= count; n++) make(place, 'Issue', person('olivia'), now() - (count - n) * 60_000).title = text(n)
    },
    change(id, change) {
      set(itemOf(id), change)
      changed(itemOf(id), 'update')
    },
    link(from, type, to) {
      itemOf(from).links.push({ type, to: itemOf(to) })
      changed(itemOf(from), 'update')
    },
    comment: (id, { body, by = 'olivia', internal = false, at = now() }) => say(itemOf(id), body, person(by), internal, at).id,
    changeComment(id, comment, body) {
      const item = itemOf(id)
      Object.assign(item.notes.find((n) => n.id === comment)!, { body, updatedAt: now() })
      item.updatedAt = now()
      tell(item, { object_kind: 'note', event_type: 'note', object_attributes: { id: comment, note: body, noteable_type: 'Issue' }, issue: told(item) }, 'Note Hook')
    },
    remove(id) {
      const item = itemOf(id)
      items = items.filter((i) => i !== item)
      for (const other of items) if (other.parent === item) other.parent = null
    },
    move(id, to) {
      const item = itemOf(id)
      const made = make(placeAt(to), item.type, item.by, now())
      set(made, { title: item.title, text: item.text })
      setOpen(item, false)
      changed(item, 'close')
      return made.id
    },
    key: (id) => keyOf(itemOf(id)),
    find(key) {
      const found = items.find((i) => keyOf(i) === key)
      if (!found) throw new Error(`there is no ${key}`)
      return found.id
    },
    view(id) {
      const i = itemOf(id)
      return { key: keyOf(i), type: i.type, title: i.title, text: i.text, open: i.open, status: i.status, parent: i.parent ? keyOf(i.parent) : null, labels: i.labels.map((l) => l.title), assignee: i.assignee?.username ?? null, due: i.due, fields: { ...i.fields }, comments: i.notes.map((n) => n.body) }
    },
    hook: (path, hook) => void (placeAt(path) as Project).hooks.push(hook),
    messages() {
      const all = waiting
      waiting = []
      return all
    },
  }
}
