/**
 * Planner and To Do of the made-up Microsoft 365 (BAS-3, #1982), over Microsoft Graph.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/planner-overview (versions, limits, common errors)
 * - https://learn.microsoft.com/en-us/graph/api/planner-post-tasks, plannertask-update, plannertaskdetails-update
 * - https://learn.microsoft.com/en-us/graph/api/resources/todo-overview and https://learn.microsoft.com/en-us/graph/api/todotasklist-post-tasks
 */
import { randomBytes } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, PEOPLE, personOf, textIn, uuidOf, type Answer, type Person, type Refusal } from '../core.ts'
import type { TeamsService } from '../teams.ts'
import { DEV_ENTRA, entraId, GRAPH } from './entra.ts'
import { DOCS, GraphError, type Area, type GraphBase, type GraphCall } from './graph.ts'

interface Bucket { id: string; name: string; version: number }
interface Plan { id: string; group: string; title: string; buckets: Bucket[]; tasks: Task[]; full: boolean }
interface Task {
  id: string
  plan: Plan
  /** The fields that Graph gives as they were written. */
  fields: { title: string; bucketId: string | null; percentComplete: number; priority: number; startDateTime: string | null; dueDateTime: string | null; appliedCategories: Record<string, boolean> }
  assignments: Map<string, { by: Person | null; at: string }>
  created: string
  createdBy: Person | null
  completed: { at: string; by: Person | null } | null
  version: number
  /** Which fields each version changed: an older version may still change what nobody else did. */
  changes: Map<number, string[]>
  details: { version: number; description: string; checklist: Record<string, unknown>; references: Record<string, unknown>; changes: Map<number, string[]> }
}
interface TodoList { id: string; person: Person; name: string; known: 'none' | 'defaultList'; tasks: { id: string; fields: Record<string, unknown>; linked: Record<string, unknown>[]; version: number }[] }

const planner = (status: number, code: string, message: string) => new GraphError(status, code, message)
const missing = () => planner(404, '', 'The requested item is not found.')
const wrong = (message: string) => planner(400, '', message)
/** https://learn.microsoft.com/en-us/office365/planner/planner-limits */
const MOST_ASSIGNED = 20
/** The document of a version is not said to have a form: it is only compared, and a later one is greater. */
const etagOf = (kind: string, version: number) => `W/"${Buffer.from(`1-${kind.padEnd(20, '@')}${String(version).padStart(6, '0')}`).toString('base64')}"`
const newId = () => randomBytes(21).toString('base64url')
const STATUS = ['notStarted', 'inProgress', 'completed', 'waitingOnOthers', 'deferred']

export function createTasks(base: GraphBase): Area {
  const { around } = base
  let plans: Plan[] = []
  let lists: TodoList[] = []
  const nowText = () => `${around.now().toISOString().slice(0, 19)}Z`
  const teams = () => around.service<TeamsService>('teams').rooms.teams()
  const membersOf = (plan: Plan) => teams().find(t => t.groupId === plan.group)?.channels[0]?.members ?? []

  function reset(): void {
    plans = [{ id: Buffer.from(uuidOf('planner/finance')).toString('base64url').slice(0, 28), group: uuidOf('teams/Finance'), title: 'Month end', full: false, tasks: [], buckets: ['To do', 'Doing', 'Done'].map(name => ({ id: Buffer.from(uuidOf(`planner/bucket/${name}`)).toString('base64url').slice(0, 28), name, version: 1 })) }]
    lists = PEOPLE.filter(p => !p.outside).map(person => ({ id: `AQMk${Buffer.from(uuidOf(`todo/${person.email}`)).toString('base64url')}=`, person, name: 'Tasks', known: 'defaultList', tasks: [] }))
  }
  reset()

  // ── Planner ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const inPlan = (c: GraphCall, plan: Plan) => c.person === null || membersOf(plan).some(m => m.person?.key === c.person!.key)
  function planOf(c: GraphCall, id: unknown): Plan {
    const plan = plans.find(p => p.id === id)
    if (!plan) throw missing()
    if (!inPlan(c, plan)) throw planner(403, '', 'You do not have the required permissions to access this item.')
    return plan
  }
  function taskOf(c: GraphCall): Task {
    const task = plans.flatMap(p => p.tasks).find(t => t.id === c.at.task)
    if (!task) throw missing()
    planOf(c, task.plan.id)
    return task
  }
  /** Who did it: a person, or the app in its own name. */
  const by = (person: Person | null) => ({ user: { id: person ? entraId(person) : null, displayName: null }, application: { id: DEV_ENTRA.connections.clientId, displayName: null } })
  const taskShown = (t: Task) => ({
    '@odata.etag': etagOf('Task', t.version), planId: t.plan.id, ...t.fields, orderHint: '8584', assigneePriority: '', createdDateTime: t.created, hasDescription: t.details.description !== '', previewType: 'automatic', id: t.id,
    completedDateTime: t.completed?.at ?? null, completedBy: t.completed ? by(t.completed.by) : null, referenceCount: Object.keys(t.details.references).length, checklistItemCount: Object.keys(t.details.checklist).length,
    activeChecklistItemCount: Object.values(t.details.checklist).filter(one => isRecord(one) && one.isChecked !== true).length, conversationThreadId: null, createdBy: by(t.createdBy),
    assignments: Object.fromEntries([...t.assignments].map(([id, a]) => [id, { '@odata.type': '#microsoft.graph.plannerAssignment', assignedDateTime: a.at, orderHint: '8584', assignedBy: by(a.by) }])),
  })
  const detailsShown = (t: Task) => ({ '@odata.etag': etagOf('Details', t.details.version), id: t.id, description: t.details.description, previewType: 'automatic', references: t.details.references, checklist: t.details.checklist })
  const planShown = (p: Plan) => ({ '@odata.etag': etagOf('Plan', 1), createdDateTime: '2026-01-01T00:00:00Z', owner: p.group, title: p.title, id: p.id, createdBy: by(personOf('olivia')), container: { containerId: p.group, type: 'group', url: `${GRAPH}/v1.0/groups/${p.group}` } })

  /** The version that the app knows. A newer one is no trouble while it changed other fields. */
  function known(c: GraphCall, kind: string, now: number, changes: Map<number, string[]>, fields: string[] | null): void {
    const match = c.call.headers['if-match']
    if (match === undefined || match === '') throw planner(412, '', 'The If-Match header must be specified for this type of request.')
    const version = Array.from({ length: now }, (_x, i) => i + 1).find(v => etagOf(kind, v) === match)
    if (version === undefined) throw planner(412, '', 'The request does not match the version of the item in the service.')
    for (let v = version + 1; v <= now; v++) if (fields === null || changes.get(v)?.some(field => fields.includes(field))) throw planner(409, '', 'The attempted changes conflicted with other changes accepted by the service. Refresh the affected resources and try the request again.')
  }
  const timeIn = (value: unknown, field: string): string | null => {
    if (value === null || value === undefined) return null
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw wrong(`${field} is a time such as 2027-01-31T12:00:00Z.`)
    return `${new Date(value).toISOString().slice(0, 19)}Z`
  }
  const wholeIn = (value: unknown, field: string, most: number): number => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > most) throw wrong(`${field} is a whole number from 0 to ${most}.`)
    return value
  }
  const WRITTEN = ['title', 'bucketId', 'percentComplete', 'priority', 'startDateTime', 'dueDateTime', 'appliedCategories', 'assignments', 'orderHint', 'assigneePriority', 'conversationThreadId']
  /** Reads all of it before it changes anything. */
  function changeTask(plan: Plan, t: Pick<Task, 'fields' | 'assignments' | 'completed'>, input: Record<string, unknown>, person: Person | null): void {
    const unknown = Object.keys(input).find(key => !key.startsWith('@') && !WRITTEN.includes(key) && key !== 'planId')
    if (unknown !== undefined) throw wrong(`The property '${unknown.slice(0, 60)}' does not exist on type 'microsoft.graph.plannerTask' or cannot be written.`)
    const fields = { ...t.fields }
    if (input.title !== undefined) {
      if (typeof input.title !== 'string' || input.title.trim() === '' || input.title.length > 255) throw wrong('title is a text of 1 to 255 characters.')
      fields.title = input.title
    }
    if (input.bucketId !== undefined) {
      if (input.bucketId !== null && !plan.buckets.some(b => b.id === input.bucketId)) throw wrong('The bucket is not in the plan of the task.')
      fields.bucketId = input.bucketId as string | null
    }
    if (input.percentComplete !== undefined) fields.percentComplete = wholeIn(input.percentComplete, 'percentComplete', 100)
    if (input.priority !== undefined) fields.priority = wholeIn(input.priority, 'priority', 10)
    if (input.startDateTime !== undefined) fields.startDateTime = timeIn(input.startDateTime, 'startDateTime')
    if (input.dueDateTime !== undefined) fields.dueDateTime = timeIn(input.dueDateTime, 'dueDateTime')
    // "start date of task is later than due date of the task"
    if (fields.startDateTime !== null && fields.dueDateTime !== null && fields.startDateTime > fields.dueDateTime) throw wrong('The start date of the task is later than its due date.')
    if (isRecord(input.appliedCategories)) fields.appliedCategories = Object.fromEntries(Object.entries({ ...fields.appliedCategories, ...input.appliedCategories }).filter(([, on]) => on === true)) as Record<string, boolean>
    const assignments = new Map(t.assignments)
    if (input.assignments !== undefined) {
      if (!isRecord(input.assignments)) throw wrong('assignments is a record with the ids of people.')
      const all = Object.entries({ ...Object.fromEntries(assignments), ...input.assignments }).filter(([, value]) => value !== null)
      if (all.length > MOST_ASSIGNED) throw planner(403, 'MaximumAssigneesInTasks', 'The assignments property on the plannerTask resource contains too many values.')
      for (const [id, value] of Object.entries(input.assignments)) {
        if (value === null) {
          assignments.delete(id)
          continue
        }
        // "plannerAssignments properties with complex values need to declare @odata.type"
        if (!isRecord(value) || !/^#?microsoft\.graph\.plannerAssignment$/.test(String(value['@odata.type'])) || typeof value.orderHint !== 'string') throw wrong('An assignment has "@odata.type": "#microsoft.graph.plannerAssignment" and an orderHint such as " !".')
        if (!/ !$/.test(value.orderHint)) throw wrong('The order hint value does not have the correct format.')
        if (!PEOPLE.some(p => entraId(p) === id)) throw wrong('The user that is assigned does not exist.')
        if (!assignments.has(id)) assignments.set(id, { by: person, at: nowText() })
      }
    }
    if (fields.percentComplete === 100 && t.fields.percentComplete !== 100) t.completed = { at: nowText(), by: person }
    if (fields.percentComplete !== 100) t.completed = null
    t.fields = fields
    t.assignments = assignments
  }
  function addTask(plan: Plan, input: Record<string, unknown>, person: Person | null): Task {
    if (plan.full) throw planner(403, 'MaximumTasksInProject', 'The maximum number of tasks in a plan limit has been exceeded.')
    if (input.title === undefined) throw wrong('A task has a title.')
    const task: Task = { id: newId(), plan, fields: { title: '', bucketId: null, percentComplete: 0, priority: 5, startDateTime: null, dueDateTime: null, appliedCategories: {} }, assignments: new Map(), created: nowText(), createdBy: person, completed: null, version: 1, changes: new Map(), details: { version: 1, description: '', checklist: {}, references: {}, changes: new Map() } }
    changeTask(plan, task, input, person)
    plan.tasks.push(task)
    return task
  }
  function patched(c: GraphCall, body: Record<string, unknown>): Answer {
    // "204 No Content … If the request specifies the Prefer header with return=representation … 200 OK"
    return /return=representation/i.test(c.call.headers.prefer ?? '') ? { status: 200, headers: { 'preference-applied': 'return=representation' }, body } : { status: 204 }
  }

  // ── To Do ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  const todo = (status: number, code: string, message: string) => new GraphError(status, code, message)
  const listsOf = (c: GraphCall) => {
    // To Do is the person's own: nobody else's list opens, whatever the right
    if (c.person && c.owner.person?.key !== c.person.key) throw todo(403, 'accessDenied', 'Access is denied. Check credentials and try again.')
    return lists.filter(l => l.person.key === c.owner.person?.key)
  }
  const listOf = (c: GraphCall): TodoList => {
    const found = listsOf(c).find(l => l.id === c.at.list || (l.known !== 'none' && l.known === c.at.list))
    if (!found) throw todo(404, 'ErrorItemNotFound', 'The specified object was not found in the store.')
    return found
  }
  const entryOf = (c: GraphCall) => {
    const list = listOf(c)
    const entry = list.tasks.find(t => t.id === c.at.task)
    if (!entry) throw todo(404, 'ErrorItemNotFound', 'The specified object was not found in the store.')
    return { list, entry }
  }
  const listShown = (l: TodoList) => ({ '@odata.etag': `W/"${Buffer.from(l.id).toString('base64').slice(0, 24)}"`, displayName: l.name, isOwner: true, isShared: false, wellknownListName: l.known, id: l.id })
  const entryShown = (t: TodoList['tasks'][number]) => ({ '@odata.etag': `W/"${Buffer.from(`${t.id.slice(-12)}/${t.version}`).toString('base64')}"`, id: t.id, ...t.fields })
  function todoFields(input: Record<string, unknown>, before: Record<string, unknown> | null): Record<string, unknown> {
    const bad = (message: string) => todo(400, 'invalidRequest', message)
    const KNOWN = ['title', 'body', 'categories', 'dueDateTime', 'importance', 'isReminderOn', 'recurrence', 'reminderDateTime', 'startDateTime', 'status', 'completedDateTime']
    const unknown = Object.keys(input).find(key => !key.startsWith('@') && !KNOWN.includes(key))
    if (unknown !== undefined) throw bad(`The property '${unknown.slice(0, 60)}' does not exist on type 'microsoft.graph.todoTask'.`)
    if (before === null ? typeof input.title !== 'string' || input.title === '' : input.title !== undefined && typeof input.title !== 'string') throw bad('title is a text.')
    if (input.status !== undefined && !STATUS.includes(String(input.status))) throw bad(`status is one of ${STATUS.join(', ')}.`)
    if (input.importance !== undefined && !['low', 'normal', 'high'].includes(String(input.importance))) throw bad('importance is one of low, normal, high.')
    for (const field of ['dueDateTime', 'startDateTime', 'reminderDateTime']) {
      const value = input[field]
      if (value !== undefined && value !== null && !(isRecord(value) && typeof value.dateTime === 'string' && !Number.isNaN(Date.parse(value.dateTime)) && typeof value.timeZone === 'string')) throw bad(`${field} is { "dateTime": "2027-01-31T12:00:00", "timeZone": "UTC" }.`)
    }
    const now = nowText()
    const fields: Record<string, unknown> = { importance: 'normal', isReminderOn: false, status: 'notStarted', createdDateTime: now, hasAttachments: false, categories: [], body: { content: '', contentType: 'text' }, ...before, ...input, lastModifiedDateTime: now }
    if (fields.status === 'completed') fields.completedDateTime ??= { dateTime: `${now.slice(0, 19)}.0000000`, timeZone: 'UTC' }
    else delete fields.completedDateTime
    return Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== null && !key.startsWith('@')))
  }
  const makeTodo = (list: TodoList, input: Record<string, unknown>) => {
    // What it leads to stands beside the task, not in it: https://learn.microsoft.com/en-us/graph/api/todotask-list-linkedresources
    const { linkedResources = [], ...rest } = input
    if (!Array.isArray(linkedResources) || linkedResources.some(one => !isRecord(one) || Object.keys(one).some(key => !['webUrl', 'applicationName', 'displayName', 'externalId'].includes(key)))) throw todo(400, 'invalidRequest', 'linkedResources is a list of { webUrl, applicationName, displayName, externalId }.')
    const entry = { id: `AAMk${randomBytes(48).toString('base64url')}=`, fields: todoFields(rest, null), linked: (linkedResources as Record<string, unknown>[]).map(one => ({ ...one, id: uuidOf(`linked/${randomBytes(8).toString('hex')}`) })), version: 1 }
    list.tasks.push(entry)
    return entry
  }

  const READ = { person: ['Tasks.Read', 'Tasks.ReadWrite', 'Group.Read.All', 'Group.ReadWrite.All'], app: ['Tasks.Read.All', 'Tasks.ReadWrite.All'] }
  const WRITE = { person: ['Tasks.ReadWrite', 'Group.ReadWrite.All'], app: ['Tasks.ReadWrite.All'] }
  const TODO = { person: ['Tasks.Read', 'Tasks.ReadWrite'], app: ['Tasks.Read.All', 'Tasks.ReadWrite.All'] }
  const many = (c: GraphCall, items: Record<string, unknown>[], context: string) => base.list(c, items, { context, usual: 400 })

  return {
    speaks: 'planner',
    routes: [
      { on: 'GET ~/planner/plans', person: READ.person, app: null, run: c => many(c, plans.filter(p => membersOf(p).some(m => m.person?.key === c.owner.person?.key)).map(planShown), 'planner/plans') },
      { on: 'GET ~/planner/tasks', ...READ, run: c => many(c, plans.flatMap(p => p.tasks).filter(t => t.assignments.has(c.owner.id)).map(taskShown), 'planner/tasks') },
      { on: 'GET /groups/{group}/planner/plans', ...READ, run: (c) => {
        const found = plans.filter(p => p.group === c.at.group)
        if (found.length === 0 && !teams().some(t => t.groupId === c.at.group)) throw missing()
        return many(c, found.filter(p => planOf(c, p.id)).map(planShown), 'planner/plans')
      } },
      { on: 'GET /planner/plans/{plan}', ...READ, run: c => base.one(c, planShown(planOf(c, c.at.plan))) },
      { on: 'GET /planner/plans/{plan}/tasks', ...READ, run: c => many(c, planOf(c, c.at.plan).tasks.map(taskShown), 'planner/tasks') },
      { on: 'GET /planner/plans/{plan}/buckets', ...READ, run(c) {
        const plan = planOf(c, c.at.plan)
        return many(c, plan.buckets.map(b => ({ '@odata.etag': etagOf('Bucket', b.version), name: b.name, planId: plan.id, orderHint: '8584', id: b.id })), 'planner/buckets')
      } },
      { on: 'POST /planner/tasks', ...WRITE, run(c) {
        // "The plannerTask planId property must be set to an existing plannerPlan object's ID"
        if (typeof c.body.planId !== 'string') throw wrong('The planId of the task is missing.')
        const task = addTask(planOf(c, c.body.planId), c.body, c.person)
        return { status: 201, body: taskShown(task) }
      } },
      { on: 'GET /planner/tasks/{task}', ...READ, run: c => base.one(c, taskShown(taskOf(c))) },
      { on: 'PATCH /planner/tasks/{task}', ...WRITE, run(c) {
        const task = taskOf(c)
        const fields = Object.keys(c.body).filter(key => !key.startsWith('@'))
        known(c, 'Task', task.version, task.changes, fields)
        if (c.body.planId !== undefined && c.body.planId !== task.plan.id) throw wrong('A task cannot be moved into another plan here.')
        changeTask(task.plan, task, c.body, c.person)
        task.changes.set(++task.version, fields)
        return patched(c, taskShown(task))
      } },
      { on: 'DELETE /planner/tasks/{task}', ...WRITE, run(c) {
        const task = taskOf(c)
        known(c, 'Task', task.version, task.changes, null)
        task.plan.tasks.splice(task.plan.tasks.indexOf(task), 1)
        return { status: 204 }
      } },
      { on: 'GET /planner/tasks/{task}/details', ...READ, run: c => base.one(c, detailsShown(taskOf(c))) },
      { on: 'PATCH /planner/tasks/{task}/details', ...WRITE, run(c) {
        const task = taskOf(c)
        const { details } = task
        const fields = Object.keys(c.body).filter(key => !key.startsWith('@'))
        known(c, 'Details', details.version, details.changes, fields)
        const unknown = fields.find(key => !['description', 'checklist', 'references', 'previewType'].includes(key))
        if (unknown !== undefined) throw wrong(`The property '${unknown.slice(0, 60)}' does not exist on type 'microsoft.graph.plannerTaskDetails'.`)
        const merged = (before: Record<string, unknown>, value: unknown, type: RegExp, what: string) => {
          if (value === undefined) return before
          if (!isRecord(value) || Object.values(value).some(one => one !== null && !(isRecord(one) && type.test(String(one['@odata.type']))))) throw wrong(`Each entry of ${what} has an @odata.type.`)
          return Object.fromEntries(Object.entries({ ...before, ...Object.fromEntries(Object.entries(value).map(([key, one]) => [key, one === null ? null : { ...(isRecord(before[key]) ? before[key] : {}), ...(one as object) }])) }).filter(([, one]) => one !== null))
        }
        const checklist = merged(details.checklist, c.body.checklist, /microsoft\.graph\.plannerChecklistItem$/, 'checklist')
        // "Once these changes to order hint values are sent, the service will calculate proper values that keep the order intended by the client"
        for (const [key, one] of Object.entries(isRecord(c.body.checklist) ? c.body.checklist : {})) {
          const hint = isRecord(one) ? one.orderHint : undefined
          if (hint !== undefined && hint !== (details.checklist[key] as { orderHint?: string } | undefined)?.orderHint && !/^\S* .*!$/.test(String(hint))) throw wrong('The order hint value does not have the correct format.')
        }
        const hintOf = (one: unknown) => String((one as { orderHint?: string }).orderHint ?? '')
        Object.values(checklist).toSorted((a, b) => hintOf(a) < hintOf(b) ? -1 : hintOf(a) > hintOf(b) ? 1 : 0).forEach((one, at) => Object.assign(one as object, { orderHint: `85847${String(at).padStart(3, '0')}` }))
        const references = merged(details.references, c.body.references, /microsoft\.graph\.plannerExternalReference$/, 'references')
        // "The maximum … checklist items in a task" is 20, references 10
        if (Object.keys(checklist).length > 20) throw planner(403, 'MaximumChecklistItemsOnTask', 'The checklist property on the plannerTaskDetails resource contains too many values.')
        if (Object.keys(references).length > 10) throw planner(403, 'MaximumReferencesOnTask', 'The references property on the plannerTaskDetails resource contains too many values.')
        if (c.body.description !== undefined && typeof c.body.description !== 'string') throw wrong('description is a text.')
        Object.assign(details, { checklist, references, description: c.body.description ?? details.description })
        details.changes.set(++details.version, fields)
        return patched(c, detailsShown(task))
      } },
      { on: 'GET ~/todo/lists', ...TODO, run: c => base.list(c, listsOf(c).map(listShown), { context: 'todo/lists' }) },
      { on: 'POST ~/todo/lists', person: ['Tasks.ReadWrite'], app: ['Tasks.ReadWrite.All'], run(c) {
        const own = listsOf(c)
        if (typeof c.body.displayName !== 'string' || c.body.displayName === '') throw todo(400, 'invalidRequest', 'displayName is a text.')
        if (own.length === 0) throw todo(404, 'ErrorItemNotFound', 'The specified object was not found in the store.')
        const list: TodoList = { id: `AAMk${randomBytes(36).toString('base64url')}=`, person: c.owner.person!, name: c.body.displayName, known: 'none', tasks: [] }
        lists.push(list)
        return { status: 201, body: listShown(list) }
      } },
      { on: 'GET ~/todo/lists/{list}/tasks', ...TODO, run: c => base.list(c, listOf(c).tasks.map(entryShown), { context: 'todo/tasks', usual: 100 }) },
      { on: 'POST ~/todo/lists/{list}/tasks', person: ['Tasks.ReadWrite'], app: null, run: c => ({ status: 201, body: entryShown(makeTodo(listOf(c), c.body)) }) },
      { on: 'GET ~/todo/lists/{list}/tasks/{task}', ...TODO, run: c => base.one(c, entryShown(entryOf(c).entry)) },
      { on: 'GET ~/todo/lists/{list}/tasks/{task}/linkedResources', ...TODO, run: c => base.list(c, (entryOf(c).entry.linked), { context: 'linkedResources' }) },
      { on: 'PATCH ~/todo/lists/{list}/tasks/{task}', person: ['Tasks.ReadWrite'], app: null, run(c) {
        const { entry } = entryOf(c)
        entry.fields = todoFields(c.body, entry.fields)
        entry.version++
        return { status: 200, body: entryShown(entry) }
      } },
      { on: 'DELETE ~/todo/lists/{list}/tasks/{task}', person: ['Tasks.ReadWrite'], app: null, run(c) {
        const { list, entry } = entryOf(c)
        list.tasks.splice(list.tasks.indexOf(entry), 1)
        return { status: 204 }
      } },
    ],
    commands: {
      task: {
        takes: '`{ title?, id?, done?: true, assign?: "mia", by?: "adam", full?: true }` a person writes a task into the plan "Month end" of Finance, or changes the one with this id. `full`: the plan takes no more tasks (403)',
        run(input) {
          onlyFields(input, 'title', 'id', 'done', 'assign', 'by', 'full')
          const plan = plans[0]!
          if (typeof input.full === 'boolean') plan.full = input.full
          if (input.title === undefined && input.id === undefined) return { plan: plan.id, full: plan.full }
          const person = personOf(input.by ?? 'olivia')
          const task = input.id === undefined ? addTask(plan, { title: textIn(input, 'title'), bucketId: plan.buckets[0]!.id }, person) : plan.tasks.find(t => t.id === input.id)
          if (!task) throw new BadCommand(`there is no task ${String(input.id).slice(0, 40)}`)
          const change = { ...(input.title === undefined ? {} : { title: textIn(input, 'title') }), ...(input.done === undefined ? {} : { percentComplete: input.done === true ? 100 : 0 }), ...(input.assign === undefined ? {} : { assignments: { [entraId(personOf(input.assign))]: { '@odata.type': '#microsoft.graph.plannerAssignment', orderHint: ' !' } } }) }
          changeTask(plan, task, change, person)
          if (input.id !== undefined) task.changes.set(++task.version, Object.keys(change))
          return { id: task.id, plan: plan.id }
        },
      },
    },
    state: () => ({
      plans: plans.map(p => ({ id: p.id, title: p.title, group: p.group, buckets: p.buckets.map(b => ({ id: b.id, name: b.name })), tasks: p.tasks.map(t => ({ id: t.id, title: t.fields.title, bucket: p.buckets.find(b => b.id === t.fields.bucketId)?.name ?? null, done: t.fields.percentComplete, due: t.fields.dueDateTime, assigned: PEOPLE.filter(one => t.assignments.has(entraId(one))).map(one => one.key), description: t.details.description, by: t.createdBy?.key ?? 'app' })) })),
      todo: Object.fromEntries(PEOPLE.flatMap((p) => {
        const own = lists.filter(l => l.person.key === p.key)
        return own.some(l => l.tasks.length > 0 || l.known === 'none') ? [[p.key, own.map(l => ({ name: l.name, tasks: l.tasks.map(t => ({ id: t.id, title: t.fields.title, status: t.fields.status })) }))]] : []
      })),
    }),
    reset,
  }
}

export const TASKS_FOLLOWS: readonly string[] = ['resources/planner-overview', 'planner-post-tasks', 'plannertask-update', 'plannertaskdetails-update', 'resources/todo-overview', 'todotasklist-post-tasks', 'todotask-update', 'todotask-list-linkedresources'].map(page => `${DOCS}/api/${page}`)
export const TASKS_REFUSALS: readonly Refusal[] = [
  { what: 'Planner: a change or a deletion without `If-Match`, or with one that no version ever had', answer: '412', document: `${DOCS}/api/resources/planner-overview#412-precondition-failed` },
  { what: 'Planner: a change of a field that another person changed since. Other fields are no trouble', answer: '409', document: `${DOCS}/api/resources/planner-overview#planner-resource-versioning` },
  { what: 'Planner: a task without a plan or a title, a bucket of another plan, an assignment without its type, a start after the end, the place of a point that is no order hint', answer: '400', document: `${DOCS}/api/resources/planner-overview#common-planner-error-conditions` },
  { what: 'Planner: a plan of a group in which the person is not; a full plan; more than 20 people, 20 points or 10 links on a task', answer: '403, for a limit with its name such as MaximumTasksInProject', document: `${DOCS}/api/resources/planner-overview#403-forbidden` },
  { what: 'To Do: a task written by the app in its own name, or the list of another person', answer: '403', document: `${DOCS}/api/todotasklist-post-tasks` },
]
