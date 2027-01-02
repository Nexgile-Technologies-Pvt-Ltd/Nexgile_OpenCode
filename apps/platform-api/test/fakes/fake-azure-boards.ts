/**
 * The Boards of the made-up Azure DevOps (JSY-4, #1093): `fake-azure-devops.ts` has the sign-in, the organisations and their
 * projects, and asks here for the areas `wit` (work items) and `hooks` (service hooks) of an organisation.
 *
 * - **What it holds:** per project one of the four processes (`azure-processes.ts`), which a test can add states and types
 *   to; work items with their fields, links, files, comments and the list of their updates. Ids are of the whole
 *   organisation, with gaps when a test wants them.
 * - **Who sees what:** the members of a project see its work items, also with the access level Stakeholder. A reader's change
 *   is refused with `TF237111`. A personal token needs `vso.work` to read and `vso.work_write` to write.
 * - **Queries** (WIQL) know what the product asks: the project, ids, the date of the last change and types, joined by `AND`,
 *   by id. One that finds more than 20,000 is refused with `VS402337`, whatever `$top` is; or cut off without a word
 *   (`tooMany('cut')`), because Azure DevOps' own pages say both.
 * - **By id** up to 200 at once; with `errorPolicy: omit` one that is not there is `null`.
 * - **Changes** are JSON Patch. A rule that is broken is an answer with `RuleValidationErrors`, and `validateOnly` saves nothing.
 *   `writes` has every change that came by a call, in order.
 * - **Service hooks:** each change of a work item makes a message for each subscription that wants it, which waits in
 *   `messages()`: the caller brings it to its address, loses it or brings it twice.
 *
 * Shapes and numbers are of https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/ and …/hooks/ (7.1), read on 23 December 2026,
 * and are compared with them in `test/fake-documents-shapes.test.ts`. It was not compared with a real one: the steps for
 * that are in #1104. What the pages leave open is marked `Not documented` where it is decided here.
 */
import { createHash } from 'node:crypto'
import { COMMON, FIELD, FIELDS, PROCESSES, REASONS, type AzureCategory, type AzureProcess, type FakeType } from './azure-processes.ts'
import { countOf, type SourceAnswer, type SourceRequest } from './source-server.ts'

const HOST = 'dev.azure.com'
const RESULTS_MAX = 20_000
const BATCH_MAX = 200
const PAGE_MAX = 200
const NEVER = '9999-01-01T00:00:00Z'
const TREE = 'System.LinkTypes.Hierarchy'
const RELATED = 'System.LinkTypes.Related'

const guidOf = (text: string) => {
  const h = createHash('sha256').update(text).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** `2026-12-23T09:15:00.51Z`: Azure DevOps leaves out the zeros at the end. */
const stamp = (at: number) => new Date(at).toISOString().replace(/\.?0+Z$/, 'Z')

export interface AzurePerson {
  id: string
  name: string
  email: string
  app: boolean
}
export interface AddWorkItem {
  title: string
  type?: string
  state?: string
  reason?: string
  /** HTML; or Markdown, when the field was turned to it. */
  text?: string
  format?: 'html' | 'markdown'
  parent?: number
  tags?: string[]
  priority?: number | null
  assignee?: AzurePerson | null
  /** `2027-01-31T00:00:00Z`; the first field for it that the type has. */
  due?: string | null
  /** Below the project: `Web\\Checkout`. */
  area?: string
  iteration?: string
  /** Values by reference name. */
  fields?: Record<string, unknown>
  by?: AzurePerson
  /** Milliseconds; the fake's clock without it. */
  at?: number
}
export type ChangeWorkItem = Partial<Omit<AddWorkItem, 'at'>>

export interface AddBoardsFile {
  name: string
  bytes: Uint8Array
  by?: AzurePerson
}
/** A change that came by a call. */
export interface AzureWrite {
  id: number
  what: 'create' | 'edit' | 'comment'
  /** The fields that were set, by reference name. */
  said: string
  by: string
}
/** A work item as a person sees it. */
export interface AzureItemView {
  id: number
  title: string
  type: string
  state: string
  reason: string
  priority: number | null
  assignee: string | null
  due: string | null
  tags: string[]
  text: string | null
  comments: string[]
}
/** A message as Azure DevOps sends it. */
export interface AzureMessage {
  url: string
  headers: Record<string, string>
  body: string
}
export type AzureHookStatus = 'enabled' | 'onProbation' | 'disabledByUser' | 'disabledBySystem' | 'disabledByInactiveIdentity'
export interface AzureSubscription {
  readonly id: string
  readonly event: string
  /** A project's id. */
  readonly project: string
  readonly url: string
  status: AzureHookStatus
}

export interface FakeAzureBoards {
  person(name: string, email: string, options?: { app?: boolean; id?: string }): AzurePerson
  /** Gives a project this process, with nothing changed in it. */
  process(project: string, process: AzureProcess): void
  /** A state of the customer's own, in one type. */
  state(project: string, type: string, name: string, category: AzureCategory): void
  /** Takes a state out of a type; the work items that are in it stay in it. */
  dropState(project: string, type: string, name: string): void
  /** A type of the customer's own. */
  type(project: string, type: FakeType): void
  /** Another name for a type; its reference name stays. */
  renameType(project: string, from: string, to: string): void
  /** Names a field of the customer's own, for every type of the project. */
  field(project: string, reference: string, name: string, type: string): void
  /** A field that a new work item of a type has to have. `byRule`: a rule of the process says so, and the type does not tell it. */
  demand(project: string, type: string, reference: string, of?: { allowed?: string[]; hasDefault?: string; byRule?: boolean }): void
  /** Areas or iterations below the project, each as `Web\\Checkout`; those above one are made with it. */
  places(project: string, of: { areas?: string[]; iterations?: string[] }): void
  /** Answers its id. */
  add(project: string, item: AddWorkItem): number
  /** Many work items in one call, a year apart from the first to the last, whose ids are `step` apart (1). */
  fill(project: string, options: { items: number; step?: number; text?: (index: number) => string }): number[]
  change(id: number, change: ChangeWorkItem): void
  link(from: number, type: string, to: number): void
  /** Answers the comment's id. HTML without a format. */
  comment(id: number, comment: { text: string; format?: 'html' | 'markdown'; by?: AzurePerson; at?: number }): number
  changeComment(id: number, comment: number, text: string): void
  removeComment(id: number, comment: number): void
  /** Answers the id of its link. */
  attach(id: number, file: AddBoardsFile): number
  /** To another project; its id stays. */
  move(id: number, project: string): void
  remove(id: number): void
  restore(id: number): void
  see(id: number): AzureItemView
  /** Every field of a work item, by its reference name. */
  fieldsOf(id: number): Record<string, unknown>
  /** The reference name of a type. */
  typeId(project: string, name: string): string
  /** The work item above it. */
  parentOf(id: number): number | null
  /** A field that nobody can change from now on, with what a rule says; null: again. */
  refuse(field: string, words: string | null): void
  tooMany(how: 'error' | 'cut'): void
  /** Whether the list of types says their states too (true); the example in the documentation does not. */
  statesInTypes(are: boolean): void
  /** Who may make service hooks: administrators of the project by default. */
  hooksFor(identity: string, may: boolean): void
  /** A service hook that somebody made by hand: `workitem.created`, …; with no more than the work item's id. */
  hook(project: string, event: string, url: string, headers?: Record<string, string>): AzureSubscription
  readonly writes: AzureWrite[]
  readonly subscriptions: AzureSubscription[]
  /** The messages that wait to be sent, which are then gone. */
  messages(): AzureMessage[]
}

/** What the organisation knows of who asks. */
export interface BoardsCaller {
  /** Its id in the organisation. */
  id: string
  /** The client id of an app, or an e-mail address. */
  identity: string
  name: string
  /** The scopes of a personal token; null: an app, which its permissions alone hold back. */
  scopes: readonly string[] | null
  may(project: string): 'reader' | 'contributor' | null
}
export interface BoardsProject {
  id: string
  name: string
}
export interface BoardsContext {
  organisation: string
  projects(): readonly BoardsProject[]
  now(): number
}

type Json = Record<string, unknown>
interface Update {
  at: number
  by: AzurePerson
  fields: Record<string, { oldValue?: unknown; newValue?: unknown }>
}
interface Relation {
  rel: string
  /** The other work item. */
  to?: number
  file?: { id: string; name: string; size: number; at: number }
  number: number
}
interface Comment {
  id: number
  version: number
  text: string
  format: 'html' | 'markdown'
  by: AzurePerson
  at: number
  changedAt: number
  deleted: boolean
}
interface Item {
  id: number
  project: string
  /** As it was made; never changed. */
  made: Json
  /** Another object as soon as it was changed. */
  fields: Json
  formats: Record<string, 'Markdown'>
  updates: Update[]
  relations: Relation[]
  comments: Comment[]
  deleted: boolean
}
interface Subscription extends AzureSubscription {
  headers: Record<string, string>
  details: string
  messages: string
}

const LINKS: ReadonlyArray<readonly [string, string, string, string]> = [
  [RELATED, 'Related', RELATED, 'Related'],
  [`${TREE}-Forward`, 'Child', `${TREE}-Reverse`, 'Parent'],
  [`${TREE}-Reverse`, 'Parent', `${TREE}-Forward`, 'Child'],
  ['System.LinkTypes.Dependency-Forward', 'Successor', 'System.LinkTypes.Dependency-Reverse', 'Predecessor'],
  ['System.LinkTypes.Dependency-Reverse', 'Predecessor', 'System.LinkTypes.Dependency-Forward', 'Successor'],
  ['System.LinkTypes.Duplicate-Forward', 'Duplicate', 'System.LinkTypes.Duplicate-Reverse', 'Duplicate Of'],
  ['System.LinkTypes.Duplicate-Reverse', 'Duplicate Of', 'System.LinkTypes.Duplicate-Forward', 'Duplicate'],
]
const DUE = [FIELD.due, FIELD.target, FIELD.finish]
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

export function createFakeAzureBoards(context: BoardsContext): { boards: FakeAzureBoards; answer(request: SourceRequest, who: BoardsCaller, project: BoardsProject | undefined, parts: string[]): SourceAnswer } {
  const base = `https://${HOST}/${context.organisation}`
  const processes = new Map<string, { types: FakeType[]; fields: Record<string, readonly [string, string]> }>()
  const items = new Map<number, Item>()
  const people = new Map<string, AzurePerson>()
  const files = new Map<string, Uint8Array>()
  const subscriptions: Subscription[] = []
  const writes: AzureWrite[] = []
  const refused = new Map<string, string>()
  /** By `project type`, and the field there. */
  const demands = new Map<string, Map<string, { allowed?: string[]; hasDefault?: string; byRule?: boolean }>>()
  const demandsOf = (project: string, type: string) => demands.get(`${project} ${type}`) ?? new Map<string, { allowed?: string[]; hasDefault?: string; byRule?: boolean }>()
  /** By `project area`: the paths below the project. */
  const places = new Map<string, Set<string>>()
  const administrators = new Map<string, boolean>()
  let waiting: AzureMessage[] = []
  let last = 0
  let lastSmall = 0
  let overLimit: 'error' | 'cut' = 'error'
  let withStates = true

  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new Error(`the fake Azure Boards has no ${what}`)
    return value
  }
  const person: FakeAzureBoards['person'] = (name, email, o = {}) => {
    const p = { id: o.id ?? guidOf(`person:${context.organisation}:${email.toLowerCase()}`), name, email, app: o.app ?? false }
    people.set(p.id, p)
    return p
  }
  const author = person('Boards Author', 'boards-author@fabrikam.test')
  const projectBy = (ref: string) => context.projects().find((p) => p.id === ref.toLowerCase() || same(p.name, ref))
  const processOf = (projectId: string) => {
    const known = processes.get(projectId) ?? { types: PROCESSES.Agile(), fields: { ...FIELDS } }
    processes.set(projectId, known)
    return known
  }
  const typeIn = (projectId: string, name: string) => processOf(projectId).types.find((t) => same(t.name, name))
  const itemBy = (id: number) => need(items.get(id), `work item ${id}`)
  const textField = (type: FakeType) => (type.fields.includes(FIELD.steps) ? FIELD.steps : FIELD.description)
  const categoryOf = (type: FakeType, state: unknown) => type.states.find((s) => s.name === state)?.category ?? null

  const identityOf = (p: AzurePerson) => ({
    displayName: p.name,
    url: `https://spsprodweu1.vssps.visualstudio.com/${guidOf(context.organisation)}/_apis/Identities/${p.id}`,
    _links: { avatar: { href: `${base}/_apis/GraphProfile/MemberAvatars/${p.app ? 'aadsp' : 'aad'}.${p.id}` } },
    id: p.id,
    uniqueName: p.email,
    imageUrl: `${base}/_apis/GraphProfile/MemberAvatars/${p.app ? 'aadsp' : 'aad'}.${p.id}`,
    descriptor: `${p.app ? 'aadsp' : 'aad'}.${p.id}`,
  })

  // ── changes ──────────────────────────────────────────────────────────────

  const urlOf = (item: Item, more = '') => `${base}/${item.project}/_apis/wit/workItems/${item.id}${more}`

  /** `changes`: the fields of an update, which the message of one holds instead of all of them. */
  function tell(event: string, item: Item, by: AzurePerson, changes?: Update['fields']): void {
    for (const s of subscriptions) {
      if (s.event !== event || s.project !== item.project || (s.status !== 'enabled' && s.status !== 'onProbation')) continue
      const number = updateCount(item)
      const said = (words: string) => ({ text: words, html: escaped(words), markdown: words })
      const words = `${String(item.fields[FIELD.type])} #${item.id} (${String(item.fields[FIELD.title])}) ${event.split('.')[1]} by ${by.name}.`
      // Not documented: what "minimal" leaves of a work item. "Only key fields like URL and ID" is all that is said.
      const key = event === 'workitem.updated' ? { id: number, workItemId: item.id, url: urlOf(item, `/updates/${number}`) } : { id: item.id, url: urlOf(item) }
      const resource = s.details === 'none' ? null : s.details === 'minimal' ? key : { ...key, rev: number, ...(changes ? { revisedBy: identityOf(by), fields: changes } : { fields: shown(item.fields) }) }
      waiting.push({
        url: s.url,
        headers: { 'content-type': 'application/json; charset=utf-8', ...s.headers },
        body: JSON.stringify({
          subscriptionId: s.id, notificationId: ++lastSmall, id: crypto.randomUUID(), eventType: event, publisherId: 'tfs',
          ...(s.messages === 'none' ? {} : { message: said(words), detailedMessage: said(words) }),
          ...(resource ? { resource } : {}),
          resourceVersion: '1.0',
          resourceContainers: { collection: { id: guidOf(`collection:${context.organisation}`), baseUrl: `${base}/` }, account: { id: guidOf(`account:${context.organisation}`), baseUrl: `${base}/` }, project: { id: item.project, baseUrl: `${base}/` } },
          createdDate: stamp(context.now()),
        }),
      })
    }
  }

  /** Sets fields, with everything that follows from a change of the state, as one update. */
  function apply(item: Item, set: Json, by: AzurePerson, at = context.now(), event = 'workitem.updated'): void {
    const type = need(typeIn(item.project, String(set[FIELD.type] ?? item.fields[FIELD.type])), `type ${String(item.fields[FIELD.type])}`)
    const next: Json = { ...item.fields, ...set }
    if (set[FIELD.state] !== undefined && set[FIELD.state] !== item.fields[FIELD.state]) {
      const [before, after] = [categoryOf(type, item.fields[FIELD.state]), categoryOf(type, set[FIELD.state])]
      next[FIELD.reason] = set[FIELD.reason] ?? REASONS[String(set[FIELD.state])] ?? `Moved to state ${String(set[FIELD.state])}`
      next[FIELD.stateChangedAt] = stamp(at)
      if (after === 'Completed') next[FIELD.closedAt] = stamp(at)
      else delete next[FIELD.closedAt]
      if (type.fields.includes(FIELD.resolvedReason)) {
        if (after === 'Resolved') next[FIELD.resolvedReason] = next[FIELD.reason]
        else if (after === 'Completed' && before !== 'Resolved') next[FIELD.resolvedReason] = next[FIELD.reason]
        else if (after === 'Proposed' || after === 'InProgress') delete next[FIELD.resolvedReason]
      }
    }
    next[FIELD.changedAt] = stamp(at)
    next[FIELD.changedBy] = by
    for (const [k, v] of Object.entries(next)) if (v === null || v === undefined || v === '') delete next[k]
    const changed = [...new Set([...Object.keys(item.fields), ...Object.keys(next)])].filter((k) => JSON.stringify(item.fields[k]) !== JSON.stringify(next[k]))
    const fields = Object.fromEntries(changed.map((k) => [k, { ...(item.fields[k] === undefined ? {} : { oldValue: item.fields[k] }), ...(next[k] === undefined ? {} : { newValue: next[k] }) }]))
    item.updates.push({ at, by, fields })
    item.fields = next
    tell(event, item, by, event === 'workitem.updated' ? fields : undefined)
  }
  const updateCount = (item: Item) => 1 + item.updates.length

  function make(project: BoardsProject, type: FakeType, set: Json, by: AzurePerson, at: number, id?: number): Item {
    const first = type.states[0]!.name
    const state = String(set[FIELD.state] ?? first)
    const category = categoryOf(type, state)
    const fields: Json = {
      [FIELD.area]: project.name, [FIELD.project]: project.name, [FIELD.iteration]: project.name, [FIELD.type]: type.name, [FIELD.state]: state, [FIELD.reason]: REASONS[state] ?? `Moved to state ${state}`,
      [FIELD.createdAt]: stamp(at), [FIELD.createdBy]: by, [FIELD.changedAt]: stamp(at), [FIELD.changedBy]: by, [FIELD.comments]: 0, [FIELD.stateChangedAt]: stamp(at), ...(category === 'Completed' ? { [FIELD.closedAt]: stamp(at) } : {}), [FIELD.priority]: 2, ...set,
    }
    if ((category === 'Completed' || category === 'Resolved') && type.fields.includes(FIELD.resolvedReason)) fields[FIELD.resolvedReason] = fields[FIELD.reason]
    for (const [k, v] of Object.entries(fields)) if (v === null || v === undefined || v === '') delete fields[k]
    last = Math.max(last + 1, id ?? 0)
    const item: Item = { id: last, project: project.id, made: fields, fields, formats: {}, updates: [], relations: [], comments: [], deleted: false }
    items.set(item.id, item)
    return item
  }

  /** What a test says, as fields. */
  function fieldsOf(project: BoardsProject, type: FakeType, c: ChangeWorkItem): Json {
    const path = (below: string) => (below === '' ? project.name : `${project.name}\\${below}`)
    const due = DUE.find((f) => type.fields.includes(f))
    return {
      ...(c.title === undefined ? {} : { [FIELD.title]: c.title }),
      ...(c.type === undefined ? {} : { [FIELD.type]: need(typeIn(project.id, c.type), `type ${c.type}`).name }),
      ...(c.state === undefined ? {} : { [FIELD.state]: need(type.states.find((s) => s.name === c.state), `state ${c.state} of ${type.name}`).name }),
      ...(c.reason === undefined ? {} : { [FIELD.reason]: c.reason }),
      ...(c.text === undefined ? {} : { [textField(type)]: c.text }),
      ...(c.tags === undefined ? {} : { [FIELD.tags]: c.tags.join('; ') }),
      ...(c.priority === undefined ? {} : { [FIELD.priority]: c.priority }),
      ...(c.assignee === undefined ? {} : { [FIELD.assignee]: c.assignee }),
      ...(c.due === undefined ? {} : { [need(due, `field for a due date of ${type.name}`)]: c.due }),
      ...(c.area === undefined ? {} : { [FIELD.area]: path(c.area) }),
      ...(c.iteration === undefined ? {} : { [FIELD.iteration]: path(c.iteration) }),
      ...(c.parent === undefined ? {} : { [FIELD.parent]: c.parent }),
      ...c.fields,
    }
  }

  function linkUp(from: Item, rel: string, to: Item): void {
    const known = need(LINKS.find(([r, name]) => same(r, rel) || same(name, rel)), `link ${rel}`)
    const number = ++lastSmall
    from.relations.push({ rel: known[0], to: to.id, number })
    to.relations.push({ rel: known[2], to: from.id, number })
  }
  function say(item: Item, c: { text: string; format?: 'html' | 'markdown'; by: AzurePerson; at?: number }): Comment {
    const at = c.at ?? context.now()
    const comment: Comment = { id: ++lastSmall, version: 1, text: c.text, format: c.format ?? 'html', by: c.by, at, changedAt: at, deleted: false }
    item.comments.push(comment)
    apply(item, { [FIELD.comments]: item.comments.filter((x) => !x.deleted).length }, c.by, at, 'workitem.commented')
    return comment
  }

  // ── answers ──────────────────────────────────────────────────────────────

  const failed = (status: number, message: string, typeKey: string, more: Json = {}): SourceAnswer => ({ status, body: { $id: '1', ...more, innerException: null, message, typeName: `Microsoft.TeamFoundation.WorkItemTracking.Server.${typeKey}, Microsoft.TeamFoundation.WorkItemTracking.Server`, typeKey, errorCode: 0, eventId: 3200 } })
  const gone = (id: string | number) => failed(404, `TF401232: Work item ${id} does not exist, or you do not have permissions to read it.`, 'WorkItemUnauthorizedAccessException')
  const nowhere = (): SourceAnswer => ({ status: 404, headers: { 'content-type': 'text/html' }, body: '<html><body>The resource cannot be found.</body></html>' })
  const notAllowed = (): SourceAnswer => failed(403, 'TF237111: The current user does not have permissions to save work items under the specified area path.', 'WorkItemUnauthorizedAccessException')
  const listOf = (value: unknown[]): SourceAnswer => ({ status: 200, body: { count: value.length, value } })

  const isPerson = (value: unknown): value is AzurePerson => isObject(value) && typeof value.email === 'string' && typeof value.app === 'boolean'
  const shown = (fields: Json): Json => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, isPerson(v) ? identityOf(v) : v]))
  function relationOf(item: Item, r: Relation): Json {
    if (r.file) return { rel: 'AttachedFile', url: `${base}/${item.project}/_apis/wit/attachments/${r.file.id}`, attributes: { authorizedDate: stamp(r.file.at), id: r.number, resourceCreatedDate: stamp(r.file.at), resourceModifiedDate: stamp(r.file.at), revisedDate: NEVER, resourceSize: r.file.size, name: r.file.name } }
    const other = items.get(r.to!)
    return { rel: r.rel, url: `${base}/${other?.project ?? item.project}/_apis/wit/workItems/${r.to}`, attributes: { isLocked: false, name: LINKS.find(([rel]) => rel === r.rel)![1] } }
  }
  function itemJson(item: Item, expand: string | null): Json {
    const all = expand !== null && /^all$/i.test(expand)
    const relations = item.relations.filter((r) => r.file || !items.get(r.to!)?.deleted)
    return {
      id: item.id,
      rev: updateCount(item),
      fields: shown(item.fields),
      ...(Object.keys(item.formats).length > 0 ? { multilineFieldsFormat: item.formats } : {}),
      ...((all || /^relations$/i.test(expand ?? '')) && relations.length > 0 ? { relations: relations.map((r) => relationOf(item, r)) } : {}),
      ...(all || /^links$/i.test(expand ?? '') ? { _links: { self: { href: urlOf(item) }, html: { href: `${base}/${item.project}/_workitems/edit/${item.id}` } } } : {}),
      url: urlOf(item),
    }
  }
  function typeJson(project: BoardsProject, t: FakeType): Json {
    const at = `${base}/${project.id}/_apis/wit`
    const { fields } = processOf(project.id)
    const fieldsHere = t.fields.map((f) => ({ alwaysRequired: f === FIELD.title || f === FIELD.state, referenceName: f, name: fields[f]?.[0] ?? f, url: `${at}/fields/${f}` }))
    const ways = Object.fromEntries(t.states.map(({ name }) => [name, [name, ...waysFrom(t, name)].map((to) => ({ to, actions: null }))]))
    return {
      name: t.name, referenceName: t.reference, description: '', color: '009CCC', icon: { id: 'icon_book', url: `${base}/_apis/wit/workItemIcons/icon_book?color=009CCC&v=2` }, isDisabled: false, xmlForm: '<FORM></FORM>',
      fields: fieldsHere, fieldInstances: fieldsHere, transitions: { ...ways, '': [{ to: t.states[0]!.name, actions: null }] },
      ...(withStates ? { states: t.states.map((s) => ({ ...s, color: 'b2b2b2' })) } : {}),
      url: `${at}/workItemTypes/${encodeURIComponent(t.name)}`,
    }
  }
  /** A root of the areas or the iterations, with what is below it as deep as was asked for. */
  function treeOf(project: BoardsProject, kind: 'area' | 'iteration', depth: number): Json {
    const paths = [...(places.get(`${project.id} ${kind}`) ?? [])]
    const node = (path: string[], left: number): Json => {
      const below = paths.map((p) => p.split('\\')).filter((p) => p.length === path.length + 1 && path.every((x, i) => p[i] === x))
      const [name, at] = [path.at(-1) ?? project.name, [project.name, kind === 'area' ? 'Area' : 'Iteration', ...path]]
      return { id: Number.parseInt(guidOf(at.join('\\')).slice(0, 6), 16), identifier: guidOf(at.join('/')), name, structureType: kind, hasChildren: below.length > 0, ...(left > 0 && below.length > 0 ? { children: below.map((p) => node(p, left - 1)) } : {}), path: `\\${at.join('\\')}`, url: `${base}/${project.id}/_apis/wit/classificationNodes/${kind === 'area' ? 'Areas' : 'Iterations'}${path.map((p) => `/${encodeURIComponent(p)}`).join('')}` }
    }
    return node([], depth)
  }
  const waysFrom = (t: FakeType, state: string): string[] => {
    if (t.ways?.[state]) return t.ways[state]
    const others = t.states.map((s) => s.name).filter((name) => name !== state)
    return categoryOf(t, state) === 'Removed' ? others.slice(0, 1) : others
  }

  /** What a query asks, or the refusal. */
  function wiql(request: SourceRequest, who: BoardsCaller, project: BoardsProject | undefined): SourceAnswer {
    const bad = (message: string) => failed(400, message, 'WorkItemTrackingQueryException')
    const said = JSON.parse(Buffer.from(request.body).toString()) as { query?: string }
    const m = /^\s*select\s+(.+?)\s+from\s+workitems\s+where\s+(.+?)(?:\s+order\s+by\s+\[(System\.Id|System\.ChangedDate)\](?:\s+(asc|desc))?)?\s*$/is.exec(said.query ?? '')
    if (!m) return bad('TF51006: The query statement is missing a FROM clause.')
    const tests: Array<(item: Item) => boolean> = []
    for (const part of m[2]!.split(/\s+and\s+/i)) {
      const c = /^\[([\w.]+)\]\s*(=|<>|<=|>=|<|>)\s*(@project|\d+|'(?:[^']|'')*')$/i.exec(part.trim())
      if (!c) return bad(`TF51005: The query references a field or an operator that is not known here: ${part}.`)
      const [field, op, raw] = [c[1]!, c[2]!, c[3]!]
      if (raw.toLowerCase() === '@project' && !project) return bad('TF51011: The specified @project macro needs a project.')
      const value = raw.toLowerCase() === '@project' ? project!.name : raw.startsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : Number(raw)
      const date = [FIELD.changedAt, FIELD.createdAt].find((f) => same(field, f))
      if (date) {
        const day = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
        if (!day && !/^true$/i.test(request.url.searchParams.get('timePrecision') ?? '')) return bad('TF51600: You cannot supply a time with the date when running a query using date precision.')
        const at = Date.parse(String(value))
        if (Number.isNaN(at)) return bad(`TF51007: The date ${String(value)} is not known.`)
        tests.push((item) => compare(Date.parse(String(item.fields[date])), op, at))
      } else if (field === 'System.Id') tests.push((item) => compare(item.id, op, Number(value)))
      else tests.push((item) => compare(String(item.fields[field] ?? '').toLowerCase(), op, String(value).toLowerCase()))
    }
    const mine = new Set(context.projects().filter((p) => who.may(p.id) !== null).map((p) => p.id))
    const found = [...items.values()].filter((item) => !item.deleted && mine.has(item.project) && tests.every((t) => t(item))).sort((a, b) => (same(m[3] ?? '', FIELD.changedAt) && Date.parse(String(a.fields[FIELD.changedAt])) - Date.parse(String(b.fields[FIELD.changedAt]))) || a.id - b.id)
    if (m[4]?.toLowerCase() === 'desc') found.reverse()
    if (found.length > RESULTS_MAX && overLimit === 'error') return bad(`VS402337: The number of work items returned exceeds the size limit of ${RESULTS_MAX}. Change your query to return fewer items.`)
    const top = countOf(request.url.searchParams.get('$top'), RESULTS_MAX, RESULTS_MAX)
    const column = (reference: string) => ({ referenceName: reference, name: FIELDS[reference]?.[0] ?? reference, url: `${base}/_apis/wit/fields/${reference}` })
    return { status: 200, body: { queryType: 'flat', queryResultType: 'workItem', asOf: stamp(context.now()), columns: [...m[1]!.matchAll(/\[([\w.]+)\]/g)].map(([, f]) => column(f!)), sortColumns: [{ field: column('System.Id'), descending: m[3]?.toLowerCase() === 'desc' }], workItems: found.slice(0, top).map((item) => ({ id: item.id, url: `${base}/_apis/wit/workItems/${item.id}` })) } }
  }
  const compare = <T>(a: T, op: string, b: T): boolean => (op === '=' ? a === b : op === '<>' ? a !== b : op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b)

  function updates(item: Item, query: URLSearchParams): SourceAnswer {
    const all: Update[] = [{ at: Date.parse(String(item.made[FIELD.createdAt])), by: item.made[FIELD.createdBy] as AzurePerson, fields: Object.fromEntries(Object.entries(item.made).map(([k, v]) => [k, { newValue: v }])) }, ...item.updates]
    const skip = countOf(query.get('$skip'), 0, 1_000_000, 0)
    const size = countOf(query.get('$top'), PAGE_MAX, PAGE_MAX)
    return listOf(
      all.slice(skip, skip + size).map((u, i) => {
        const next = all[skip + i + 1]
        const revised = next ? stamp(next.at) : NEVER
        const rev = skip + i + 1
        return {
          id: rev, workItemId: item.id, rev, revisedBy: identityOf(u.by), revisedDate: revised,
          fields: { ...Object.fromEntries(Object.entries(u.fields).map(([k, v]) => [k, shown(v)])), 'System.Rev': { ...(rev === 1 ? {} : { oldValue: rev - 1 }), newValue: rev }, 'System.RevisedDate': { newValue: revised } },
          url: urlOf(item, `/updates/${rev}`),
        }
      }),
    )
  }

  function comments(item: Item, query: URLSearchParams): SourceAnswer {
    if (!/-preview/.test(query.get('api-version') ?? '')) return failed(400, 'The requested version "7.1" of the resource is under preview. The -preview flag must be supplied in the api-version for such requests.', 'VssInvalidPreviewVersionException')
    const all = item.comments.filter((c) => !c.deleted || query.get('includeDeleted') === 'true').sort((a, b) => a.at - b.at || a.id - b.id)
    if (query.get('order')?.toLowerCase() !== 'asc') all.reverse()
    const start = query.get('continuationToken') === null ? 0 : Number(Buffer.from(query.get('continuationToken')!, 'base64url').toString())
    const some = all.slice(start, start + countOf(query.get('$top'), PAGE_MAX, PAGE_MAX))
    const token = start + some.length < all.length ? Buffer.from(String(start + some.length)).toString('base64url') : null
    const rendered = /renderedText/i.test(query.get('$expand') ?? '')
    return {
      status: 200,
      body: {
        totalCount: all.length,
        count: some.length,
        comments: some.map((c) => ({
          workItemId: item.id, id: c.id, version: c.version, text: c.text, format: c.format, ...(rendered ? { renderedText: c.format === 'html' ? c.text : `<p>${escaped(c.text).replace(/@&lt;([0-9a-f-]{36})&gt;/gi, (_all, id: string) => `<a href="#" data-vss-mention="version:2.0,${id}">@${escaped(people.get(id.toLowerCase())?.name ?? 'Unknown')}</a>`)}</p>` } : {}),
          createdBy: identityOf(c.by), createdDate: stamp(c.at), modifiedBy: identityOf(c.by), modifiedDate: stamp(c.changedAt), ...(c.deleted ? { isDeleted: true } : {}), url: urlOf(item, `/comments/${c.id}`),
        })),
        ...(token === null ? {} : { nextPage: `${urlOf(item)}/comments?continuationToken=${token}`, continuationToken: token }),
      },
    }
  }

  // ── writing ──────────────────────────────────────────────────────────────

  /** A broken rule of a field, as `RuleValidationErrors` says it. */
  const broken = (field: string, code: string, words?: string): SourceAnswer => {
    const name = FIELDS[field]?.[0] ?? field
    const message = words ?? `TF401320: Rule Error for field ${name}. Error code: ${code}.`
    return failed(400, message, 'RuleValidationException', { customProperties: { ErrorMessage: message, FieldReferenceName: field, FieldStatusFlags: code, FieldStatusCode: 0, RuleValidationErrors: [{ fieldReferenceName: field, fieldStatusFlags: code, errorMessage: message, fieldStatusCode: 0, ruleValidationErrors: null }] } })
  }

  /** The changes of a JSON Patch, or the refusal. */
  function patchOf(request: SourceRequest, item: Item | null, project: BoardsProject, type: FakeType): { set: Json; formats: Record<string, 'Markdown'>; comment: string | null; said: string[]; parent: Item | null } | SourceAnswer {
    if (!/^application\/json-patch\+json\b/i.test(request.headers['content-type'] ?? '')) return failed(415, 'The request indicated a Content-Type that is not supported for method type.', 'VssRequestContentTypeNotSupportedException')
    const changes = JSON.parse(Buffer.from(request.body).toString()) as Array<{ op?: string; path?: string; value?: unknown }>
    const [set, formats, said]: [Json, Record<string, 'Markdown'>, string[]] = [{}, {}, []]
    const known = processOf(project.id).fields
    let comment: string | null = null
    let parent: Item | null = null
    for (const { op, path = '', value } of changes) {
      if (op === 'add' && path === '/relations/-') {
        const link = value as { rel?: string; url?: string }
        const to = items.get(Number(/\/_apis\/wit\/workItems\/(\d+)$/i.exec(link.url ?? '')?.[1]))
        if (link.rel !== `${TREE}-Reverse` || !to || to.deleted) return failed(400, `TF401232: The work item of the link ${link.url} does not exist.`, 'WorkItemUnauthorizedAccessException')
        parent = to
        continue
      }
      if (op === 'test' && path === '/rev') {
        if (item && value !== updateCount(item)) return failed(412, 'VS403351: Test Operation for path /rev failed.', 'TestPatchOperationFailedException')
        continue
      }
      const format = /^\/multilineFieldsFormat\/(.+)$/.exec(path)
      if (format) {
        if (value !== 'Markdown') return failed(400, 'VS404400: A field cannot be turned back from Markdown.', 'VssPropertyValidationException')
        formats[format[1]!] = 'Markdown'
        continue
      }
      const reference = /^\/fields\/(.+)$/.exec(path)?.[1]
      const field = reference === undefined ? undefined : Object.keys(known).find((f) => same(f, reference))
      if (!field) return failed(400, reference === undefined ? `VS402625: The path ${path} is not known here.` : `TF51535: Cannot find field ${reference}.`, 'WorkItemTrackingFieldDefinitionNotFoundException')
      said.push(field)
      const removes = op === 'remove'
      if (removes && item?.fields[field] === undefined) return failed(400, `VS402303: The field ${field} is not set, so it cannot be removed.`, 'VssPropertyValidationException')
      const rule = refused.get(field)
      if (rule !== undefined) return broken(field, 'ReadOnly', rule)
      if (field === FIELD.history) {
        comment = String(value ?? '')
        continue
      }
      if (field.startsWith('System.Created') || field.startsWith('System.Changed') || field === FIELD.comments || field === 'System.Id') return broken(field, 'ReadOnly')
      if (field === FIELD.assignee) {
        const wanted = isObject(value) ? String(value.id ?? value.uniqueName ?? '') : String(value ?? '')
        const found = removes || wanted === '' ? null : [...people.values()].find((p) => p.id === wanted.toLowerCase() || same(p.email, wanted) || same(`${p.name} <${p.email}>`, wanted))
        if (found === undefined) return broken(field, 'InvalidListValue', `The identity value '${wanted}' for field 'Assigned To' is an unknown identity.`)
        set[field] = found
      } else if (field === FIELD.tags) {
        const tags = (text: unknown) => String(text ?? '').split(';').map((t) => t.trim()).filter(Boolean)
        // "add" puts them to the ones that are there: https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/update#add-a-tag
        set[field] = removes ? null : [...new Set([...(op === 'add' ? tags(item?.fields[field]) : []), ...tags(value)])].join('; ')
      } else if (/dateTime/.test(known[field]![1])) {
        const at = removes || value === null || value === '' ? null : Date.parse(String(value))
        if (at !== null && Number.isNaN(at)) return broken(field, 'InvalidType')
        set[field] = at === null ? null : stamp(at)
      } else set[field] = removes ? null : value
      if (!type.fields.includes(field)) return broken(field, 'InvalidNotSupported', `TF401326: Invalid field status 'InvalidNotSupported' for field '${field}'.`)
    }
    const now = { ...item?.fields, ...set }
    const title = now[FIELD.title]
    if (typeof title !== 'string' || title.trim() === '') return broken(FIELD.title, 'Required, InvalidEmpty')
    if (title.length > 255) return broken(FIELD.title, 'InvalidTooLong')
    if (!item) for (const [field, d] of demandsOf(project.id, type.name)) {
      if (now[field] === undefined || now[field] === null || now[field] === '') {
        if (d.hasDefault === undefined) return broken(field, 'Required, InvalidEmpty')
        set[field] = d.hasDefault
      } else if (d.allowed && !d.allowed.includes(String(now[field]))) return broken(field, 'LimitedToValues, InvalidListValue')
    }
    for (const [field, kind] of [[FIELD.area, 'area'], [FIELD.iteration, 'iteration']] as const) {
      const path = set[field]
      if (path !== undefined && path !== project.name && !places.get(`${project.id} ${kind}`)?.has(String(path).slice(project.name.length + 1))) return failed(400, `TF401347: Invalid tree name given for work item -1, field '${field}'.`, 'WorkItemTrackingTreeNodeNotFoundException')
    }
    const priority = now[FIELD.priority]
    if (priority !== undefined && priority !== null && ![1, 2, 3, 4].includes(Number(priority))) return broken(FIELD.priority, 'LimitedToValues, InvalidListValue')
    const from = item?.fields[FIELD.state]
    const to = set[FIELD.state]
    if (to !== undefined && to !== from) {
      const ways = typeof from === 'string' ? waysFrom(type, from) : [type.states[0]!.name]
      if (!ways.includes(String(to))) return broken(FIELD.state, 'LimitedToValues, HasValues, InvalidListValue')
    }
    return { set, formats, comment, said, parent }
  }

  function write(request: SourceRequest, who: BoardsCaller, item: Item | null, project: BoardsProject, type: FakeType): SourceAnswer {
    if (who.may(project.id) !== 'contributor') return notAllowed()
    const patch = patchOf(request, item, project, type)
    if ('status' in patch) return patch
    const by = people.get(who.id) ?? { id: who.id, name: who.name, email: who.identity, app: who.scopes === null }
    people.set(by.id, by)
    if (/^true$/i.test(request.url.searchParams.get('validateOnly') ?? '')) return { status: 200, body: itemJson(item ?? { id: -1, project: project.id, made: {}, fields: { [FIELD.type]: type.name, [FIELD.state]: type.states[0]!.name, ...patch.set }, formats: {}, updates: [], relations: [], comments: [], deleted: false }, null) }
    const made = item === null
    const target = item ?? make(project, type, patch.set, by, context.now())
    Object.assign(target.formats, patch.formats)
    if (patch.parent) linkUp(target, 'Parent', patch.parent)
    if (made) tell('workitem.created', target, by)
    else if (Object.keys(patch.set).length > 0) apply(target, patch.set, by)
    if (patch.comment !== null) say(target, { text: patch.comment, by })
    writes.push({ id: target.id, what: made ? 'create' : patch.said.every((f) => f === FIELD.history) ? 'comment' : 'edit', said: patch.said.join(' '), by: who.identity })
    return { status: 200, body: itemJson(target, request.url.searchParams.get('$expand')) }
  }

  // ── service hooks ────────────────────────────────────────────────────────

  const hookJson = (s: Subscription) => ({
    id: s.id, url: `${base}/_apis/hooks/subscriptions/${s.id}`, status: s.status, publisherId: 'tfs', eventType: s.event, resourceVersion: '1.0', eventDescription: '', consumerId: 'webHooks', consumerActionId: 'httpRequest', actionDescription: `To host ${new URL(s.url).host}`,
    publisherInputs: { projectId: s.project }, consumerInputs: { url: s.url, httpHeaders: Object.entries(s.headers).map(([name, value]) => `${name}:${value}`).join('\n'), resourceDetailsToSend: s.details, messagesToSend: s.messages },
  })
  function hooks(request: SourceRequest, who: BoardsCaller, [resource, id]: string[]): SourceAnswer {
    if (resource?.toLowerCase() !== 'subscriptions') return nowhere()
    const mayHook = administrators.get(who.identity.toLowerCase()) ?? false
    const refusal = failed(403, 'TF400813: The user is not authorized to access this resource.', 'UnauthorizedRequestException')
    if (request.method === 'POST' && !id) {
      const s = JSON.parse(Buffer.from(request.body).toString()) as { publisherId: string; eventType: string; consumerId: string; consumerActionId: string; publisherInputs?: Record<string, string>; consumerInputs?: Record<string, string> }
      const project = projectBy(s.publisherInputs?.projectId ?? '')
      if (!mayHook || !project || who.may(project.id) === null) return refusal
      if (s.publisherId !== 'tfs' || !/^workitem\.(?:created|updated|deleted|restored|commented)$/.test(s.eventType) || s.consumerId !== 'webHooks' || s.consumerActionId !== 'httpRequest' || !URL.canParse(s.consumerInputs?.url ?? '')) return failed(400, 'Subscription input is not valid.', 'SubscriptionInputException')
      const headers = Object.fromEntries((s.consumerInputs!.httpHeaders ?? '').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf(':')).trim().toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]))
      const made: Subscription = { id: guidOf(`hook:${context.organisation}:${++lastSmall}`), event: s.eventType, project: project.id, url: s.consumerInputs!.url!, status: 'enabled', headers, details: s.consumerInputs!.resourceDetailsToSend ?? 'all', messages: s.consumerInputs!.messagesToSend ?? 'all' }
      subscriptions.push(made)
      return { status: 200, body: hookJson(made) }
    }
    const found = subscriptions.find((s) => same(s.id, id ?? ''))
    if (!mayHook) return refusal
    if (request.method === 'GET' && !id) return { status: 200, body: { count: subscriptions.length, value: subscriptions.map(hookJson) } }
    if (!found) return failed(404, `Subscription ${id} was not found.`, 'SubscriptionNotFoundException')
    if (request.method === 'DELETE') {
      subscriptions.splice(subscriptions.indexOf(found), 1)
      return { status: 204, body: '' }
    }
    return { status: 200, body: hookJson(found) }
  }

  // ── the areas ────────────────────────────────────────────────────────────

  function wit(request: SourceRequest, who: BoardsCaller, project: BoardsProject | undefined, [resource = '', id, sub, more]: string[]): SourceAnswer {
    const query = request.url.searchParams
    if (project && who.may(project.id) === null) return failed(404, `TF200016: The following project does not exist: ${project.name}. Verify that the name of the project is correct and that the project exists on the specified Azure DevOps Server.`, 'ProjectDoesNotExistWithNameException')
    const visible = (ref: string | number): Item | null => {
      const item = items.get(Number(ref))
      return item && !item.deleted && who.may(item.project) !== null && (!project || project.id === item.project) ? item : null
    }
    switch (resource.toLowerCase()) {
      case 'workitemrelationtypes':
        return listOf(LINKS.map(([referenceName, name]) => ({ attributes: { usage: 'workItemLink', editable: true, enabled: true, acyclic: false, directional: referenceName !== RELATED, singleTarget: false, topology: 'network' }, referenceName, name, url: `${base}/_apis/wit/workItemRelationTypes/${referenceName}` })))
      case 'fields': {
        if (!project) return nowhere()
        const { fields } = processOf(project.id)
        return listOf(Object.entries(fields).map(([referenceName, [name, type]]) => ({ name, referenceName, type, usage: 'workItem', readOnly: false, canSortBy: true, isQueryable: true, supportedOperations: [], isIdentity: /(?:By|AssignedTo)$/.test(referenceName), isPicklist: false, isPicklistSuggested: false, url: `${base}/${project.id}/_apis/wit/fields/${referenceName}` })))
      }
      case 'workitemtypecategories': {
        if (!project) return nowhere()
        const { types } = processOf(project.id)
        return listOf([...new Set(types.flatMap((t) => t.categories))].map((referenceName) => {
          const inside = types.filter((t) => t.categories.includes(referenceName)).map((t) => ({ name: t.name, url: `${base}/${project.id}/_apis/wit/workItemTypes/${encodeURIComponent(t.name)}` }))
          return { name: referenceName.replace(/^Microsoft\.|Category$/g, ''), referenceName, defaultWorkItemType: inside[0], workItemTypes: inside, url: `${base}/${project.id}/_apis/wit/workItemTypeCategories/${referenceName}` }
        }))
      }
      case 'workitemtypes': {
        if (!project) return nowhere()
        if (!id) return listOf(processOf(project.id).types.map((t) => typeJson(project, t)))
        const type = typeIn(project.id, id)
        if (!type) return failed(404, `VS402323: Work item type ${id} does not exist in project ${project.name} or you do not have permission to access it.`, 'WorkItemTypeNotFoundException')
        if (sub?.toLowerCase() === 'states') return listOf(type.states.map((s) => ({ name: s.name, color: 'b2b2b2', category: s.category })))
        if (sub?.toLowerCase() === 'fields' && !more) {
          const [known, wants, all] = [processOf(project.id).fields, demandsOf(project.id, type.name), /allowedValues|all/i.test(query.get('$expand') ?? '')]
          return listOf(type.fields.map((f) => {
            const d = wants.get(f)
            return { ...(all ? { allowedValues: d?.allowed ?? (f === FIELD.priority ? ['1', '2', '3', '4'] : f === FIELD.state ? type.states.map((s) => s.name) : []) } : {}), defaultValue: d?.hasDefault ?? (f === FIELD.priority ? '2' : f === FIELD.state ? type.states[0]!.name : null), helpText: '', alwaysRequired: f === FIELD.title || f === FIELD.state || f === FIELD.area || f === FIELD.iteration || (d !== undefined && !d.byRule), dependentFields: [], name: known[f]?.[0] ?? f, referenceName: f, url: `${base}/${project.id}/_apis/wit/fields/${f}` }
          }))
        }
        if (sub?.toLowerCase() === 'fields' && more) {
          const field = type.fields.find((f) => same(f, more))
          if (!field) return failed(404, `TF51535: Cannot find field ${more}.`, 'WorkItemTrackingFieldDefinitionNotFoundException')
          const values = field === FIELD.priority ? ['1', '2', '3', '4'] : field === FIELD.state ? type.states.map((s) => s.name) : []
          return { status: 200, body: { ...(/allowedValues|all/i.test(query.get('$expand') ?? '') ? { allowedValues: values } : {}), defaultValue: field === FIELD.priority ? '2' : null, helpText: '', alwaysRequired: field === FIELD.title, dependentFields: [], referenceName: field, name: FIELDS[field]?.[0] ?? field, url: `${base}/${project.id}/_apis/wit/workItemTypes/${encodeURIComponent(type.name)}/fields/${field}` } }
        }
        return { status: 200, body: typeJson(project, type) }
      }
      case 'classificationnodes': {
        if (!project) return nowhere()
        const depth = Number(query.get('$depth') ?? 0)
        return listOf([treeOf(project, 'area', depth), treeOf(project, 'iteration', depth)])
      }
      case 'wiql':
        return request.method === 'POST' ? wiql(request, who, project) : nowhere()
      case 'workitemsbatch': {
        const asked = JSON.parse(Buffer.from(request.body).toString()) as { ids?: number[]; $expand?: string; fields?: string[]; errorPolicy?: string }
        const ids = asked.ids ?? []
        if (ids.length === 0 || ids.length > BATCH_MAX) return failed(400, `VS402337: You requested ${ids.length} work items; between 1 and ${BATCH_MAX} can be read at once.`, 'VssPropertyValidationException')
        if (asked.$expand && asked.fields) return failed(400, 'The expand parameter can not be used with the fields parameter.', 'VssPropertyValidationException')
        const missing = ids.find((x) => !visible(x))
        if (missing !== undefined && !/^omit$/i.test(asked.errorPolicy ?? '')) return gone(missing)
        // Not documented: that one which is left out is null in the list
        return listOf(ids.map((x) => {
          const item = visible(x)
          return item && itemJson(item, asked.$expand ?? null)
        }))
      }
      case 'attachments': {
        const bytes = files.get((id ?? '').toLowerCase())
        const of = [...items.values()].find((item) => item.relations.some((r) => r.file?.id === id?.toLowerCase()))
        if (!bytes || !of || !visible(of.id)) return failed(404, `VS403282: Attachment ${id} was not found.`, 'AttachmentNotFoundException')
        return { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${encodeURIComponent(query.get('fileName') ?? 'file')}"` }, body: bytes }
      }
      case 'workitems': {
        if (request.method === 'POST' && id?.startsWith('$')) {
          if (!project) return nowhere()
          const type = typeIn(project.id, id.slice(1))
          if (!type) return failed(404, `VS402323: Work item type ${id.slice(1)} does not exist in project ${project.name} or you do not have permission to access it.`, 'WorkItemTypeNotFoundException')
          return write(request, who, null, project, type)
        }
        if (!id) return nowhere()
        const item = visible(id)
        if (!item) return gone(id)
        if (sub?.toLowerCase() === 'updates') return updates(item, query)
        if (sub?.toLowerCase() === 'comments') return project ? comments(item, query) : nowhere()
        if (request.method === 'PATCH') return write(request, who, item, projectBy(item.project)!, typeIn(item.project, String(item.fields[FIELD.type]))!)
        return { status: 200, body: itemJson(item, query.get('$expand')) }
      }
      default:
        return nowhere()
    }
  }

  const boards: FakeAzureBoards = {
    person,
    process(project, process) {
      processes.set(need(projectBy(project), `project ${project}`).id, { types: PROCESSES[process](), fields: { ...FIELDS } })
    },
    state(project, type, name, category) {
      // types of one process share their list of states
      const of = need(typeIn(need(projectBy(project), `project ${project}`).id, type), `type ${type}`)
      of.states = [...of.states, { name, category }]
    },
    dropState(project, type, name) {
      const from = need(typeIn(need(projectBy(project), `project ${project}`).id, type), `type ${type}`)
      from.states = from.states.filter((s) => s.name !== name)
    },
    type(project, type) {
      processOf(need(projectBy(project), `project ${project}`).id).types.push({ ...type, fields: [...new Set([...COMMON, ...type.fields])] })
    },
    renameType(project, from, to) {
      need(typeIn(need(projectBy(project), `project ${project}`).id, from), `type ${from}`).name = to
    },
    field(project, reference, name, type) {
      const process = processOf(need(projectBy(project), `project ${project}`).id)
      process.fields[reference] = [name, type]
      for (const t of process.types) t.fields.push(reference)
    },
    demand(project, type, reference, of = {}) {
      const at = need(projectBy(project), `project ${project}`).id
      const { name } = need(typeIn(at, type), `type ${type}`)
      demands.set(`${at} ${name}`, new Map([...demandsOf(at, name), [reference, of]]))
    },
    places(project, { areas = [], iterations = [] }) {
      const at = need(projectBy(project), `project ${project}`).id
      const withAbove = (paths: string[]) => new Set(paths.flatMap((p) => p.split('\\').map((_, i, all) => all.slice(0, i + 1).join('\\'))))
      places.set(`${at} area`, withAbove(areas))
      places.set(`${at} iteration`, withAbove(iterations))
    },
    add(projectName, a) {
      const project = need(projectBy(projectName), `project ${projectName}`)
      const type = need(typeIn(project.id, a.type ?? processOf(project.id).types.find((t) => t.categories.includes('Microsoft.RequirementCategory'))!.name), `type ${a.type}`)
      const item = make(project, type, fieldsOf(project, type, { ...a, type: undefined }), a.by ?? author, a.at ?? context.now())
      if (a.format === 'markdown') item.formats[textField(type)] = 'Markdown'
      if (a.parent !== undefined) linkUp(item, 'Parent', itemBy(a.parent))
      tell('workitem.created', item, a.by ?? author)
      return item.id
    },
    fill(projectName, { items: count, step = 1, text }) {
      const project = need(projectBy(projectName), `project ${projectName}`)
      const { types } = processOf(project.id)
      const shownTypes = types.filter((t) => !t.categories.includes('Microsoft.HiddenCategory') && !t.categories.includes('Microsoft.TestCaseCategory'))
      const from = context.now() - 365 * 86_400_000
      const ids: number[] = []
      const start = last
      for (let i = 0; i < count; i++) {
        const type = shownTypes[i % shownTypes.length]!
        const { name } = type.states[i % type.states.length]!
        ids.push(make(project, type, { [FIELD.title]: `Work item ${i + 1}`, [FIELD.state]: name, [textField(type)]: text?.(i) ?? `<div>Text ${i + 1}</div>` }, author, from + Math.floor((i / count) * 365 * 86_400_000), start + 1 + i * step).id)
      }
      return ids
    },
    change(id, c) {
      const item = itemBy(id)
      const project = need(projectBy(item.project), 'project')
      const type = need(typeIn(item.project, c.type ?? String(item.fields[FIELD.type])), 'type')
      if (c.format === 'markdown') item.formats[textField(type)] = 'Markdown'
      if (c.parent !== undefined) linkUp(item, 'Parent', itemBy(c.parent))
      apply(item, fieldsOf(project, type, c), c.by ?? author)
    },
    link: (from, type, to) => linkUp(itemBy(from), type, itemBy(to)),
    comment: (id, c) => say(itemBy(id), { ...c, by: c.by ?? author }).id,
    changeComment(id, comment, text) {
      const c = need(itemBy(id).comments.find((x) => x.id === comment), `comment ${comment}`)
      Object.assign(c, { text, version: c.version + 1, changedAt: context.now() })
      apply(itemBy(id), {}, c.by)
    },
    removeComment(id, comment) {
      const item = itemBy(id)
      need(item.comments.find((x) => x.id === comment), `comment ${comment}`).deleted = true
      apply(item, { [FIELD.comments]: item.comments.filter((x) => !x.deleted).length }, author)
    },
    attach(id, file) {
      const item = itemBy(id)
      const number = ++lastSmall
      const guid = guidOf(`file:${context.organisation}:${number}`)
      files.set(guid, file.bytes)
      item.relations.push({ rel: 'AttachedFile', number, file: { id: guid, name: file.name, size: file.bytes.byteLength, at: context.now() } })
      apply(item, {}, file.by ?? author)
      return number
    },
    move(id, projectName) {
      const item = itemBy(id)
      const project = need(projectBy(projectName), `project ${projectName}`)
      item.project = project.id
      apply(item, { [FIELD.project]: project.name, [FIELD.area]: project.name, [FIELD.iteration]: project.name }, author)
    },
    remove(id) {
      itemBy(id).deleted = true
      tell('workitem.deleted', itemBy(id), author)
    },
    restore(id) {
      itemBy(id).deleted = false
      apply(itemBy(id), {}, author, context.now(), 'workitem.restored')
    },
    parentOf: (id) => itemBy(id).relations.find((r) => r.rel === `${TREE}-Reverse`)?.to ?? null,
    fieldsOf: (id) => ({ ...itemBy(id).fields }),
    typeId: (project, name) => need(typeIn(need(projectBy(project), `project ${project}`).id, name), `type ${name}`).reference,
    see(id) {
      const item = itemBy(id)
      const f = item.fields
      const type = need(typeIn(item.project, String(f[FIELD.type])), 'type')
      return {
        id, title: String(f[FIELD.title]), type: type.name, state: String(f[FIELD.state]), reason: String(f[FIELD.reason] ?? ''), priority: (f[FIELD.priority] as number | undefined) ?? null, assignee: (f[FIELD.assignee] as AzurePerson | undefined)?.name ?? null,
        due: (DUE.map((d) => f[d]).find((v) => v !== undefined) as string | undefined) ?? null, tags: String(f[FIELD.tags] ?? '').split('; ').filter(Boolean), text: (f[textField(type)] as string | undefined) ?? null, comments: item.comments.filter((c) => !c.deleted).map((c) => c.text),
      }
    },
    refuse: (field, words) => void (words === null ? refused.delete(field) : refused.set(field, words)),
    tooMany(how) {
      overLimit = how
    },
    statesInTypes(are) {
      withStates = are
    },
    hooksFor: (identity, may) => void administrators.set(identity.toLowerCase(), may),
    hook(project, event, url, headers = {}) {
      const made: Subscription = { id: guidOf(`hook:${context.organisation}:${++lastSmall}`), event, project: need(projectBy(project), `project ${project}`).id, url, status: 'enabled', headers, details: 'minimal', messages: 'none' }
      subscriptions.push(made)
      return made
    },
    writes,
    subscriptions,
    messages() {
      const all = waiting
      waiting = []
      return all
    },
  }

  return {
    boards,
    answer(request, who, project, [area, ...rest]) {
      return area === 'hooks' ? hooks(request, who, rest) : wit(request, who, project, rest)
    },
  }
}
