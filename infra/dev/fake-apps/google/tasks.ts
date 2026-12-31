/**
 * Google Tasks v1 of the made-up Google Workspace (ACT-9, #2143): the lists of each person with their tasks.
 *
 * - https://developers.google.com/workspace/tasks/reference/rest
 * - https://tasks.googleapis.com/$discovery/rest?version=v1 (read on 2026-12-31)
 */
import { randomBytes } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, textIn, type Command, type Refusal } from '../core.ts'
import { accountIn, type Account } from './accounts.ts'
import { GOOGLE_DOCS, GoogleError, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { scopesOf } from './scopes.ts'

export const TASKS_HOST = 'tasks.googleapis.com'
const DOCS = `${GOOGLE_DOCS}/tasks/reference/rest`
const [READ, WRITE] = [scopesOf('tasks', 'tasks.readonly'), scopesOf('tasks')]
/** The longest a title and a note may be, how many lists somebody has, and how many tasks stand below one. */
const MOST = { title: 1024, notes: 8192, lists: 2000, below: 2000 }

interface Task {
  id: string
  title: string
  notes: string
  /** A day, without a time: "only date information is recorded". */
  due: string | null
  deadline: { year?: number; month?: number; day?: number } | null
  done: number | null
  /** Done in the app of Google, or cleared: shown only with `showHidden`. */
  hidden: boolean
  deleted: boolean
  parent: string | null
  changed: number
  version: number
  /** Assigned in a document or in a space. */
  from: { document: string } | { space: string } | null
}
interface List { id: string; title: string; changed: number; version: number; tasks: Task[] }

export function createTasks(base: Base): Api {
  const { around } = base
  let books = new Map<string, List[]>()
  const now = () => around.now().getTime()
  const freshId = () => randomBytes(16).toString('base64url')
  const listsOf = (account: Account): List[] => {
    const known = books.get(account.mail)
    if (known) return known
    const made = [{ id: freshId(), title: 'My Tasks', changed: now(), version: 1, tasks: [] }]
    books.set(account.mail, made)
    return made
  }
  const refused = (reason: string, message: string, status = 400) => new GoogleError(status, reason, message)
  const missing = (what: string) => refused('notFound', `${what} not found.`, 404)
  function listIn(c: GoogleCall, id = c.at.list!): List {
    const lists = listsOf(c.account)
    const found = id === '@default' ? lists[0] : lists.find(list => list.id === id)
    if (!found) throw missing('Task list')
    return found
  }
  function taskIn(list: List, id: string, withDeleted = false): Task {
    const found = list.tasks.find(task => task.id === id && (withDeleted || !task.deleted))
    if (!found) throw missing('Task')
    return found
  }
  const self = (path: string) => `${around.at(TASKS_HOST)}/tasks/v1${path}`
  const listShown = (list: List) => ({ kind: 'tasks#taskList', id: list.id, etag: `"${list.id}/${list.version}"`, title: list.title, updated: new Date(list.changed).toISOString(), selfLink: self(`/users/@me/lists/${list.id}`) })
  /** "If this string is greater than another task's position, the task is positioned after the other task" */
  const positionOf = (list: List, task: Task) => String(list.tasks.filter(one => one.parent === task.parent).indexOf(task)).padStart(20, '0')
  const shown = (list: List, task: Task) => ({
    kind: 'tasks#task', id: task.id, etag: `"${task.id}/${task.version}"`, title: task.title, updated: new Date(task.changed).toISOString(), selfLink: self(`/lists/${list.id}/tasks/${task.id}`),
    ...(task.parent ? { parent: task.parent } : {}), position: positionOf(list, task), ...(task.notes ? { notes: task.notes } : {}), status: task.done === null ? 'needsAction' : 'completed',
    ...(task.due ? { due: `${task.due}T00:00:00.000Z` } : {}), ...(task.deadline ? { deadline: { date: task.deadline } } : {}), ...(task.done === null ? {} : { completed: new Date(task.done).toISOString() }),
    ...(task.deleted ? { deleted: true } : {}), ...(task.hidden ? { hidden: true } : {}), links: [], webViewLink: `https://tasks.google.com/task/${task.id}?sa=6`,
    ...(task.from ? { assignmentInfo: { linkToTask: 'document' in task.from ? `https://docs.google.com/document/d/${task.from.document}/edit?disco=${task.id}` : `https://chat.google.com/room/${task.from.space}`, surfaceType: 'document' in task.from ? 'DOCUMENT' : 'SPACE', ...('document' in task.from ? { driveResourceInfo: { driveFileId: task.from.document } } : { spaceInfo: { space: `spaces/${task.from.space}` } }) } } : {}),
  })
  const words = (value: unknown, name: 'title' | 'notes'): string => {
    if (value === undefined || value === null) return ''
    if (typeof value !== 'string') throw refused('invalid', `Invalid value at '${name}' (TYPE_STRING)`)
    if (value.length > MOST[name]) throw refused('invalid', `Invalid value for: ${name} is too long: at most ${MOST[name]} characters.`)
    return value
  }
  /** "The time portion of the timestamp is discarded when setting this field" */
  const dayIn = (value: unknown): string | null => {
    if (value === undefined || value === null || value === '') return null
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) || Number.isNaN(Date.parse(value))) throw refused('invalid', `Invalid value for: Invalid format: "${String(value).slice(0, 40)}"`)
    return value.slice(0, 10)
  }
  const READ_ONLY = ['assignmentInfo', 'etag', 'hidden', 'id', 'kind', 'links', 'parent', 'position', 'selfLink', 'updated', 'webViewLink']
  const TASK = ['completed', 'deadline', 'deleted', 'due', 'notes', 'status', 'title', ...READ_ONLY]
  /** `whole`: what is not named is emptied. What only Google writes is passed over without a word. */
  function write(task: Task, body: Record<string, unknown>, whole: boolean): void {
    const has = (name: string) => whole || body[name] !== undefined
    if (body.deleted !== undefined && task.from) throw refused('invalid', 'The deleted field of an assigned task is read-only.')
    if (task.from && 'document' in task.from && body.notes !== undefined && body.notes !== '') throw refused('invalid', 'Tasks assigned from Google Docs cannot have notes.')
    if (body.status !== undefined && body.status !== 'needsAction' && body.status !== 'completed') throw refused('invalid', `Invalid value for: status: ${String(body.status).slice(0, 40)}`)
    const next = {
      title: has('title') ? words(body.title, 'title') : task.title,
      notes: has('notes') ? words(body.notes, 'notes') : task.notes,
      due: has('due') ? dayIn(body.due) : task.due,
      deadline: body.deadline === undefined ? task.deadline : isRecord(body.deadline) && isRecord(body.deadline.date) ? body.deadline.date as Task['deadline'] : null,
    }
    if (has('status')) {
      const isDone = body.status === 'completed'
      if (isDone !== (task.done !== null)) Object.assign(task, { done: isDone ? now() : null, hidden: false })
    }
    if (typeof body.deleted === 'boolean') task.deleted = body.deleted
    Object.assign(task, next, { changed: now(), version: task.version + 1 })
  }
  const touch = (list: List) => Object.assign(list, { changed: now(), version: list.version + 1 })
  const below = (list: List, id: string): Task[] => list.tasks.filter(one => one.parent === id).flatMap(one => [one, ...below(list, one.id)])
  /** Puts it behind `previous`, or first among its siblings. */
  function place(list: List, task: Task, parent: string | null, previous: string | null): void {
    const check = (id: string, what: string): Task => {
      const found = list.tasks.find(one => one.id === id && !one.deleted && !one.hidden)
      if (!found) throw refused('invalid', `Invalid value for: ${what}`)
      return found
    }
    if (parent !== null) {
      const above = check(parent, 'parent')
      if (above.from || task.from) throw refused('invalid', 'An assigned task cannot be a parent task, nor can it have a parent.')
      if (above.parent !== null || above === task || list.tasks.some(one => one.parent === task.id && !one.deleted)) throw refused('invalid', 'Tasks can be nested one level deep.')
      if (list.tasks.filter(one => one.parent === parent).length >= MOST.below) throw refused('invalid', `A task has at most ${MOST.below} subtasks.`)
    }
    const before = previous === null ? null : check(previous, 'previous')
    if (before && before.parent !== parent) throw refused('invalid', 'Invalid value for: previous is not a sibling.')
    list.tasks = list.tasks.filter(one => one !== task)
    const first = list.tasks.findIndex(one => one.parent === parent)
    list.tasks.splice(before ? list.tasks.indexOf(before) + 1 : first >= 0 ? first : parent === null ? 0 : list.tasks.length, 0, task)
    task.parent = parent
  }
  const ok = (body: unknown) => ({ status: 200, body })
  const flag = (c: GoogleCall, name: string, usual: boolean): boolean => {
    const given = c.query.get(name)
    if (given === null) return usual
    if (given !== 'true' && given !== 'false') throw refused('invalid', `Invalid value at '${name}' (TYPE_BOOL), "${given.slice(0, 40)}"`)
    return given === 'true'
  }
  const timeIn = (c: GoogleCall, name: string): number | null => {
    const given = c.query.get(name)
    if (given === null) return null
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(given) || Number.isNaN(Date.parse(given))) throw refused('invalid', `Invalid value for: Invalid format: "${given.slice(0, 40)}"`)
    return Date.parse(given)
  }
  const LISTS = '/tasks/v1/users/@me/lists'
  const TASKS = '/tasks/v1/lists/{list}/tasks'
  const LIST = ['etag', 'id', 'kind', 'selfLink', 'title', 'updated']
  const titled = (value: unknown): string => {
    const title = words(value, 'title')
    if (title.trim() === '') throw refused('required', 'Missing title')
    return title
  }
  const changeList = (c: GoogleCall) => {
    const list = listIn(c)
    list.title = titled(c.body.title ?? list.title)
    return ok(listShown(touch(list)))
  }
  const change = (whole: boolean) => (c: GoogleCall) => {
    const list = listIn(c)
    // A task that was deleted can be written again: `deleted` is a field that is not read-only
    const task = taskIn(list, c.at.task!, true)
    if (whole && c.body.id !== task.id) throw refused('required', 'Missing task ID')
    write(task, c.body, whole)
    touch(list)
    return ok(shown(list, task))
  }
  const routes: Route[] = [
    { on: `GET ${LISTS}`, scopes: READ, query: ['maxResults', 'pageToken'], run(c) {
      const { items, next } = base.page(c, listsOf(c.account), { usual: 1000, most: 1000, name: 'maxResults' })
      return ok({ kind: 'tasks#taskLists', etag: '"lists"', ...next, items: items.map(listShown) })
    } },
    { on: `POST ${LISTS}`, scopes: WRITE, body: LIST, run(c) {
      const lists = listsOf(c.account)
      if (lists.length >= MOST.lists) throw refused('quotaExceeded', `A user can have up to ${MOST.lists} lists.`, 403)
      const made: List = { id: freshId(), title: titled(c.body.title), changed: now(), version: 1, tasks: [] }
      lists.push(made)
      return ok(listShown(made))
    } },
    { on: `GET ${LISTS}/{list}`, scopes: READ, run: c => ok(listShown(listIn(c))) },
    { on: `PUT ${LISTS}/{list}`, scopes: WRITE, body: LIST, run: changeList },
    { on: `PATCH ${LISTS}/{list}`, scopes: WRITE, body: LIST, run: changeList },
    { on: `DELETE ${LISTS}/{list}`, scopes: WRITE, run(c) {
      const lists = listsOf(c.account)
      const list = listIn(c)
      if (list === lists[0]) throw refused('invalid', "The user's default task list cannot be deleted.")
      lists.splice(lists.indexOf(list), 1)
      return { status: 204 }
    } },
    { on: 'POST /tasks/v1/lists/{list}/clear', scopes: WRITE, run(c) {
      const list = listIn(c)
      for (const task of list.tasks) if (task.done !== null) Object.assign(task, { hidden: true, changed: now(), version: task.version + 1 })
      touch(list)
      return { status: 204 }
    } },
    { on: `GET ${TASKS}`, scopes: READ, query: ['completedMax', 'completedMin', 'dueMax', 'dueMin', 'maxResults', 'pageToken', 'showAssigned', 'showCompleted', 'showDeleted', 'showHidden', 'updatedMin'], run(c) {
      const list = listIn(c)
      const [done, deleted, hidden, assigned] = [flag(c, 'showCompleted', true), flag(c, 'showDeleted', false), flag(c, 'showHidden', false), flag(c, 'showAssigned', false)]
      const [dueMin, dueMax, doneMin, doneMax, since] = ['dueMin', 'dueMax', 'completedMin', 'completedMax', 'updatedMin'].map(name => timeIn(c, name)) as [number | null, number | null, number | null, number | null, number | null]
      const within = (at: number | null, min: number | null, max: number | null) => (min === null && max === null) || (at !== null && (min === null || at >= min) && (max === null || at < max))
      const found = list.tasks.filter(task => (done || task.done === null) && (deleted || !task.deleted) && (hidden || !task.hidden) && (assigned || !task.from)
        && within(task.due === null ? null : Date.parse(`${task.due}T00:00:00Z`), dueMin, dueMax) && within(task.done, doneMin, doneMax) && (since === null || task.changed >= since))
      const { items, next } = base.page(c, found, { usual: 20, most: 100, name: 'maxResults' })
      return ok({ kind: 'tasks#tasks', etag: `"${list.id}/${list.version}"`, ...next, ...(items.length > 0 ? { items: items.map(task => shown(list, task)) } : {}) })
    } },
    { on: `POST ${TASKS}`, scopes: WRITE, query: ['parent', 'previous'], body: TASK, run(c) {
      const list = listIn(c)
      const task: Task = { id: freshId(), title: '', notes: '', due: null, deadline: null, done: null, hidden: false, deleted: false, parent: null, changed: now(), version: 0, from: null }
      write(task, c.body, true)
      place(list, task, c.query.get('parent'), c.query.get('previous'))
      touch(list)
      return ok(shown(list, task))
    } },
    { on: `GET ${TASKS}/{task}`, scopes: READ, run(c) {
      const list = listIn(c)
      return ok(shown(list, taskIn(list, c.at.task!, true)))
    } },
    { on: `PUT ${TASKS}/{task}`, scopes: WRITE, body: TASK, run: change(true) },
    { on: `PATCH ${TASKS}/{task}`, scopes: WRITE, body: TASK, run: change(false) },
    { on: `DELETE ${TASKS}/{task}`, scopes: WRITE, run(c) {
      const list = listIn(c)
      const task = taskIn(list, c.at.task!)
      for (const one of [task, ...below(list, task.id)]) Object.assign(one, { deleted: true, changed: now(), version: one.version + 1 })
      touch(list)
      return { status: 204 }
    } },
    { on: `POST ${TASKS}/{task}/move`, scopes: WRITE, query: ['parent', 'previous', 'destinationTasklist'], run(c) {
      const [list, wanted] = [listIn(c), c.query.get('destinationTasklist')]
      const task = taskIn(list, c.at.task!)
      const target = wanted === null ? list : listIn(c, wanted)
      if (target !== list && task.from) throw refused('invalid', 'Assigned tasks cannot be moved between lists.')
      const children = target === list ? [] : below(list, task.id)
      const before = [...target.tasks]
      const parent = task.parent
      try {
        if (target !== list) target.tasks = [...target.tasks, task, ...children]
        place(target, task, c.query.get('parent'), c.query.get('previous'))
      } catch (error) {
        target.tasks = before
        task.parent = parent
        throw error
      }
      if (target !== list) list.tasks = list.tasks.filter(one => one !== task && !children.includes(one))
      Object.assign(task, { changed: now(), version: task.version + 1 })
      touch(list)
      touch(target)
      return ok(shown(target, task))
    } },
  ]

  const listNamed = (account: Account, title: unknown): List => {
    const lists = listsOf(account)
    const found = title === undefined ? lists[0] : lists.find(list => list.title === title)
    if (!found) throw new BadCommand(`${account.name} has no list ${JSON.stringify(title)}`)
    return found
  }
  const commands: Record<string, Command> = {
    task: {
      takes: '{ "person"?: "mia", "list"?: "<title; one that is not there is made>", "title": "Call Fabrikam", "notes"?, "due"?: "2027-01-31", "below"?: "<title of a task>", "done"?: true, "from"?: "document" | "space" }: a task that a person made in the app of Google, or that somebody assigned to them in a document or a space',
      run(input) {
        onlyFields(input, 'person', 'list', 'title', 'notes', 'due', 'below', 'done', 'from')
        const account = accountIn(input.person ?? 'mia')
        const lists = listsOf(account)
        if (input.list !== undefined && !lists.some(list => list.title === input.list)) lists.push({ id: freshId(), title: textIn(input, 'list'), changed: now(), version: 1, tasks: [] })
        const list = listNamed(account, input.list)
        const above = input.below === undefined ? null : list.tasks.find(task => task.title === input.below)
        if (above === undefined) throw new BadCommand('there is no such task to stand below')
        const due = textIn(input, 'due', '')
        if (due !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new BadCommand('due is a day such as 2027-01-31')
        const task: Task = {
          id: freshId(), title: textIn(input, 'title'), notes: textIn(input, 'notes', ''), due: due || null, deadline: null, done: input.done === true ? now() : null, hidden: input.done === true, deleted: false, parent: above?.id ?? null, changed: now(), version: 1,
          from: input.from === 'document' ? { document: 'made-up-document' } : input.from === 'space' ? { space: 'AAAAmadeup' } : null,
        }
        list.tasks.push(task)
        touch(list)
        return { id: task.id, list: list.id }
      },
    },
    change_task: {
      takes: '{ "person"?: "mia", "task": "<id or title>", "title"?, "notes"?, "due"?: "2027-01-31" | "", "done"?: true, "delete"?: true }: a person changes, finishes or deletes a task in the app of Google',
      run(input) {
        onlyFields(input, 'person', 'task', 'title', 'notes', 'due', 'done', 'delete')
        const wanted = textIn(input, 'task')
        for (const list of listsOf(accountIn(input.person ?? 'mia'))) {
          const task = list.tasks.find(one => (one.id === wanted || one.title === wanted) && !one.deleted)
          if (!task) continue
          for (const name of ['title', 'notes'] as const) if (input[name] !== undefined) task[name] = textIn(input, name, '')
          if (input.due !== undefined) task.due = textIn(input, 'due', '') || null
          // "showHidden must also be True to show tasks completed in first party clients"
          if (input.done !== undefined) Object.assign(task, input.done === true ? { done: now(), hidden: true } : { done: null, hidden: false })
          if (input.delete === true) task.deleted = true
          Object.assign(task, { changed: now(), version: task.version + 1 })
          touch(list)
          return { id: task.id, list: list.id }
        }
        throw new BadCommand(`there is no task ${JSON.stringify(wanted.slice(0, 60))}`)
      },
    },
  }

  return {
    name: 'tasks',
    hosts: [TASKS_HOST],
    errors: 'reasons',
    routes,
    commands,
    state: () => ({ task_lists: [...books].flatMap(([mail, lists]) => lists.map(list => ({ person: mail, id: list.id, title: list.title, tasks: list.tasks.filter(task => !task.deleted).map(task => ({ id: task.id, title: task.title, notes: task.notes, due: task.due, done: task.done !== null, below: list.tasks.find(one => one.id === task.parent)?.title ?? null })) }))) }),
    gone(account) {
      books.delete(account.mail)
    },
    reset() {
      books = new Map()
    },
  }
}

export const TASKS_FOLLOWS = ['v1/tasklists', 'v1/tasks', 'v1/tasks/move'].map(page => `${DOCS}/${page}`)
export const TASKS_REFUSALS: readonly Refusal[] = [
  { what: 'A list or a task that is not there, or that belongs to somebody else', answer: '404 notFound', document: `${DOCS}/v1/tasks/get` },
  { what: 'Deleting the first list of somebody', answer: '400 invalid', document: `${DOCS}/v1/tasklists/delete` },
  { what: 'A title with more than 1,024 characters, a note with more than 8,192', answer: '400 invalid', document: `${DOCS}/v1/tasks#Task` },
  { what: 'A day with a time', answer: '200, and the time is left out', document: `${DOCS}/v1/tasks#Task.FIELDS.due` },
  { what: 'A task below an assigned one, or below one that stands below another', answer: '400 invalid', document: `${DOCS}/v1/tasks/move` },
  { what: 'Tasks that were finished in the app of Google, or assigned in a document: only with `showHidden` and `showAssigned`', answer: '200, and they are left out', document: `${DOCS}/v1/tasks/list` },
]
