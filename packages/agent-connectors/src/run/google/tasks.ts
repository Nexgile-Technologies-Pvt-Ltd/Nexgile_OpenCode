/**
 * Google Tasks: https://developers.google.com/workspace/tasks/reference/rest
 *
 * The lists are a person's own. Tasks takes no key against repeats, and says of no task when it was made. So the tasks with the same title that were there
 * before are written down first, and after a lost answer only a new one is ours. The day of a task is a day alone: Google forgets a time.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, each, instant, sent, timeIn } from '../asking.ts'
import { DAY, dateOf, dayAt, dayOf, MINUTE, minuteIn, momentAt, zoneIn } from '../clock.ts'
import { asAsked, inAnswer, isText, withId } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import type { Show, ShownBefore } from '../shown.ts'
import { listed } from './common.ts'

interface List { id: string; title: string; updated?: string }
interface Task {
  id: string
  title?: string
  notes?: string
  status?: string
  due?: string
  completed?: string
  updated?: string
  parent?: string
  position?: string
  deleted?: boolean
  hidden?: boolean
  webViewLink?: string
  assignmentInfo?: { surfaceType?: string; linkToTask?: string }
}

const AT = 'tasks'
const LISTS = '/users/@me/lists'
const TASKS = '/lists/{list}/tasks'
const TASK = `${TASKS}/{task}`
/** Google takes at most 2,000 lists of a person. */
const listsOf = async (parts: Asks): Promise<List[]> => (await listed<List>(parts, LISTS, 'items', 2000, { at: AT, page: 1000 })).all

async function listIn(parts: Asks, value: Json | undefined): Promise<List> {
  const lists = await listsOf(parts)
  if (!isText(value)) {
    // the first one is the one that everybody has
    if (!lists[0]) throw new BadInput('This account has no list of tasks.')
    return withId(lists[0], 'the number of a list of tasks')
  }
  const wanted = value.trim()
  const found = lists.find(({ id }) => id === wanted)
  const named = lists.filter(({ title }) => title.trim().toLowerCase() === wanted.toLowerCase())
  if (found ?? (named.length === 1)) return found ?? withId(named[0]!, 'the number of a list of tasks')
  throw new BadInput(named.length > 1 ? `There is more than one list "${wanted}". Say its number.` : `There is no list "${startOf(wanted, 100)}". There is ${lists.filter(({ title }) => isText(title)).slice(0, 20).map(({ title }) => `"${title}"`).join(', ') || 'none'}.`)
}
/** The number of a list, and that of a task in it. */
function placeOf(value: Json | undefined): { list: string; task: string } {
  const [, list, task] = /^([\w=-]+)\/([\w=-]+)$/.exec(isText(value) ? value.trim() : '') ?? []
  if (list === undefined || task === undefined) throw new BadInput('This is no number of a task. "find-tasks" gives the numbers.')
  return { list, task }
}
const SURFACES: Readonly<Record<string, string>> = { DOCUMENT: 'document', SPACE: 'chat' }
function shown(one: Task, list: Pick<List, 'id' | 'title'>): JsonObject {
  if (!isText(one.id)) throw new TypeError('This is no task.')
  return {
    task: `${list.id}/${one.id}`, title: one.title ?? '', note: one.notes ?? '', due: one.due?.slice(0, 10) ?? null, isDone: one.status === 'completed', doneAt: one.completed ?? null,
    list: list.title, below: one.parent ? `${list.id}/${one.parent}` : null, from: SURFACES[one.assignmentInfo?.surfaceType ?? ''] ?? null, changedAt: one.updated ?? null, link: one.webViewLink ?? null,
  }
}
/** With those that somebody has done, and those that came out of a document or a chat. */
const EVERY = { showCompleted: true, showHidden: true, showAssigned: true }
const taskAt = async (parts: Asks, at: { list: string; task: string }): Promise<Task> => (await sent(parts, 'GET', TASK, { at: AT, values: at })).value as unknown as Task
const titleOf = async (parts: Asks, list: string): Promise<List> => asAsked((await sent(parts, 'GET', `${LISTS}/{list}`, { at: AT, values: { list } })).value as unknown as List, list)

const listLists: AppFunction = async (parts) => ({ lists: (await listsOf(parts)).slice(0, parts.limit + 1).map(({ id, title, updated }) => ({ list: id, title, changedAt: updated ?? null })) })

const MOST_LOOKED = 5000
const findTasks: AppFunction = async (parts) => {
  const { input, limit } = parts
  const lists = isText(input.list) ? [await listIn(parts, input.list)] : await listsOf(parts)
  const words = isText(input.words) ? input.words.trim().toLowerCase().split(/\s+/) : []
  const [from, until] = [isText(input.dueFrom) ? input.dueFrom : null, isText(input.dueUntil) ? input.dueUntil : null]
  const query = {
    showAssigned: true, ...(input.isDone === false ? { showCompleted: false } : EVERY),
    ...(from !== null && { dueMin: `${from}T00:00:00Z` }), ...(until !== null && { dueMax: `${dateOf(dayOf(until) + 1)}T00:00:00Z` }),
  }
  const found: JsonObject[] = []
  let isCut = false
  for (const list of lists) {
    if (found.length > limit) break
    const { all, more } = await listed<Task>(parts, TASKS, 'items', MOST_LOOKED, { at: AT, values: { list: inAnswer(list.id, 'the number of a list of tasks') }, query })
    isCut ||= more
    const some = all.map((one) => shown(one, list)).filter(({ title, note, due, isDone }) =>
      words.every((word) => `${String(title)}\n${String(note)}`.toLowerCase().includes(word)) && (typeof input.isDone !== 'boolean' || isDone === input.isDone) &&
      (from === null || (isText(due) && due >= from)) && (until === null || (isText(due) && due <= until)))
    // those of the same task stand below it, as people see them
    const place = new Map(all.map((one) => [one.id, one.position ?? '']))
    const order = (one: JsonObject): string => { const [own, above] = [String(one.task).split('/')[1]!, one.below === null ? null : String(one.below).split('/')[1]!]; return above === null ? `${place.get(own)}` : `${place.get(above) ?? ''}/${place.get(own)}` }
    found.push(...some.toSorted((a, b) => (order(a) < order(b) ? -1 : 1)))
  }
  if (isCut) parts.note(`One of the lists has more than ${MOST_LOOKED} tasks, and only so many were looked through.`)
  return { tasks: found }
}

const dueIn = (value: Json | undefined): string | null => (isText(value) ? `${value}T00:00:00.000Z` : null)
const titleIn = (value: Json | undefined): string => {
  const title = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (title === '') throw new BadInput('It needs a title.')
  return title
}
/** Clocks of two houses are never quite the same. */
const SLACK = 10 * MINUTE

/** A note without what a program may write in another way: the ends of its lines, and room around it. */
const plain = (note: Json | undefined): string => (isText(note) ? note.replace(/\r\n?/g, '\n').trim() : '')
/** The tasks of this list with this title that were changed just now. */
async function justNow(parts: FunctionParts, list: string, title: string, since: number): Promise<Task[]> {
  const { all } = await listed<Task>(parts, TASKS, 'items', MOST_LOOKED, { at: AT, values: { list }, query: { ...EVERY, showDeleted: true, updatedMin: instant(since) } })
  return all.filter((one) => (one.title ?? '').replace(/\s+/g, ' ').trim() === title)
}
const makeTask: AppFunction = async (parts) => {
  const { input, known, now, turn, writeDown } = parts
  const title = titleIn(input.title)
  const [below, behind] = [isText(input.below) ? placeOf(input.below) : null, isText(input.behind) ? placeOf(input.behind) : null]
  const list = isText(input.list) || (below ?? behind) === null ? await listIn(parts, input.list) : await titleOf(parts, (below ?? behind)!.list)
  if ([below, behind].some((one) => one !== null && one.list !== list.id)) throw new BadInput('The task beside which it goes stands in another list.')
  await turn(`tasks/${list.id}`)
  if (known === null) {
    const begun = now().getTime() - SLACK
    await writeDown({ since: begun, had: (await justNow(parts, list.id, title, begun)).map(({ id }) => id) })
  } else {
    const had = known.had as string[]
    // another run may have made one with the same title since then: ours says the same in every field
    const same = (one: Task): boolean => plain(one.notes) === plain(input.note) && (one.due ?? '').slice(0, 10) === (isText(input.due) ? input.due : '')
    const made = (await justNow(parts, list.id, title, Number(known.since))).find((one) => !had.includes(one.id) && same(one))
    if (made) return shown(made, list)
  }
  const due = dueIn(input.due)
  const { value } = await sent(parts, 'POST', TASKS, { at: AT, values: { list: list.id }, query: { parent: below?.task, previous: behind?.task }, body: { title, ...(isText(input.note) && { notes: input.note }), ...(due !== null && { due }) } })
  return shown(value as unknown as Task, list)
}

/** What is different, and what stood there. Doing it twice is as doing it once. */
async function changed(parts: FunctionParts, change: (now: Task) => JsonObject): Promise<JsonObject> {
  const at = placeOf(parts.input.task)
  const list = await titleOf(parts, at.list)
  const one = await taskAt(parts, at)
  if (one.deleted) throw new BadInput('This task is deleted. "bring-task-back" brings it back.')
  const known = parts.known?.before as JsonObject | undefined
  const before: JsonObject = known ?? { title: one.title ?? '', note: one.notes ?? '', due: one.due?.slice(0, 10) ?? null }
  const body = change(one)
  if (parts.known === null) await parts.writeDown({ before }, 'before')
  const { value } = await sent(parts, 'PATCH', TASK, { at: AT, values: at, body, how: { mayRepeat: true } })
  return { ...shown(value as unknown as Task, list), before }
}
const fieldsFrom = (input: JsonObject): JsonObject => ({
  ...(isText(input.title) && { title: titleIn(input.title) }), ...(typeof input.note === 'string' && { notes: input.note }), ...((input.due === null || isText(input.due)) && { due: dueIn(input.due) }),
})
const changeTask: AppFunction = (parts) => changed(parts, (now) => {
  const body = { ...fieldsFrom(parts.input), ...(parts.input.withoutDay === true && { due: null }) }
  if (Object.keys(body).length === 0) throw new BadInput('Say what is to be different: "title", "note" or "due".')
  if (now.assignmentInfo?.surfaceType === 'DOCUMENT' && 'notes' in body) throw new BadInput('This task comes from a document, and Google takes no note for such a one.')
  return body
})
const putTaskBack: AppFunction = (parts) => changed(parts, () => fieldsFrom({ due: null, ...(parts.input.before as JsonObject) }))

const finished = (isDone: boolean): AppFunction => async (parts) => {
  const at = placeOf(parts.input.task)
  const list = await titleOf(parts, at.list)
  const { value } = await sent(parts, 'PATCH', TASK, { at: AT, values: at, body: isDone ? { status: 'completed' } : { status: 'needsAction', completed: null }, how: { mayRepeat: true } })
  return shown(value as unknown as Task, list)
}

/** Above which one it stands and behind which: Google names a place by these two. */
async function placeNow(parts: Asks, at: { list: string; task: string }): Promise<{ below: string | null; behind: string | null }> {
  const { all } = await listed<Task>(parts, TASKS, 'items', MOST_LOOKED, { at: AT, values: { list: at.list }, query: EVERY })
  const one = all.find(({ id }) => id === at.task)
  if (!one) throw new BadInput('This task is not there any more.')
  const before = all.filter(({ parent, position }) => (parent ?? null) === (one.parent ?? null) && (position ?? '') < (one.position ?? '')).sort((a, b) => ((a.position ?? '') < (b.position ?? '') ? 1 : -1))[0]
  return { below: one.parent ? `${at.list}/${one.parent}` : null, behind: before ? `${at.list}/${before.id}` : null }
}
const moveTo = (isBack: boolean): AppFunction => async (parts) => {
  const { input, known, turn, writeDown } = parts
  const at = placeOf(input.task)
  const wants = isBack ? (input.before as JsonObject) : input
  const [below, behind] = [isText(wants.below) ? placeOf(wants.below) : null, isText(wants.behind) ? placeOf(wants.behind) : null]
  const to = isBack ? { id: String(wants.list ?? '') } : isText(wants.list) ? await listIn(parts, wants.list) : { id: (below ?? behind)?.list ?? at.list }
  if ([below, behind].some((one) => one !== null && one.list !== to.id)) throw new BadInput('The task beside which it goes stands in another list.')
  if ([below, behind].some((one) => one !== null && one.task === at.task)) throw new BadInput('A task cannot stand beside itself.')
  for (const list of [...new Set([at.list, to.id])].sort()) await turn(`tasks/${list}`)
  const isAway = to.id !== at.list
  if (known !== null && isAway) {
    // the try before was heard when the task has left its list
    const { status, value } = await sent(parts, 'GET', TASK, { at: AT, values: { list: to.id, task: at.task }, how: { takes: [404] } })
    if (status === 200 && (value as unknown as Task).deleted !== true) return { ...shown(value as unknown as Task, await titleOf(parts, to.id)), before: known.before! }
  }
  const before = (known?.before as JsonObject | undefined) ?? { list: at.list, ...(await placeNow(parts, at)) }
  if (known === null) await writeDown({ before }, 'before')
  const { value } = await sent(parts, 'POST', `${TASK}/move`, { at: AT, values: at, query: { parent: below?.task, previous: behind?.task, destinationTasklist: isAway ? to.id : undefined }, how: { ...(!isAway && { mayRepeat: true }) } })
  return { ...shown(value as unknown as Task, await titleOf(parts, to.id)), before }
}

/** The task and everything below it, because all of that goes with it. */
const tasksThatGo: Show = async (parts): Promise<ShownBefore> => {
  const at = placeOf(parts.input.task)
  const { status, value } = await sent(parts, 'GET', TASK, { at: AT, values: at, how: { takes: [404] } })
  const task = value as unknown as Task
  if (parts.known !== null || status === 404 || task.deleted === true) return { parts: [] }
  const [{ title }, { all }] = [await titleOf(parts, at.list), await listed<Task>(parts, TASKS, 'items', MOST_LOOKED, { at: AT, values: { list: at.list }, query: EVERY })]
  const below = (id: string): Task[] => all.filter(({ parent }) => parent === id).flatMap((one) => [one, ...below(one.id)])
  const goes = [task, ...below(at.task)]
  const linked = task.assignmentInfo?.linkToTask
  return {
    parts: goes.map((one) => ({ title: one.title ?? '', text: [one.due?.slice(0, 10), one.notes].filter(isText).join('\n') })),
    records: goes.length,
    facts: [{ kind: 'stands_in', value: title }, ...(isText(linked) ? [{ kind: 'belongs_to' as const, value: linked }] : [])],
  }
}
const deleteTask: AppFunction = async (parts) => {
  const at = placeOf(parts.input.task)
  const { status } = await sent(parts, 'DELETE', TASK, { at: AT, values: at, how: { mayRepeat: true, takes: [404] } })
  if (status === 404 && parts.known === null) parts.note('This task was not there any more.')
  return { task: `${at.list}/${at.task}` }
}
const bringBack: AppFunction = async (parts) => {
  const at = placeOf(parts.input.task)
  const list = await titleOf(parts, at.list)
  const { value } = await sent(parts, 'PATCH', TASK, { at: AT, values: at, body: { deleted: false }, how: { mayRepeat: true } })
  return shown(value as unknown as Task, list)
}

const makeList: AppFunction = async (parts) => {
  const { input, known, turn, writeDown } = parts
  const title = titleIn(input.title)
  await turn('tasks/lists')
  const same = (await listsOf(parts)).filter((one) => one.title.trim() === title)
  if (known === null) {
    if (same.length > 0 && input.sameName !== 'keep_both') throw new BadInput(`There is a list "${title}" already.`)
    await writeDown({ had: same.map(({ id }) => id) })
  } else {
    const made = same.find(({ id }) => !(known.had as string[]).includes(id))
    if (made) return { list: made.id, title: made.title }
  }
  const { value } = await sent(parts, 'POST', LISTS, { at: AT, body: { title } })
  const list = value as unknown as List
  return { list: list.id, title: list.title }
}
/** Only an empty one: nothing brings a list back, and its tasks would go with it. */
const deleteList: AppFunction = async (parts) => {
  const list = String(parts.input.list ?? '').trim()
  const { status, value } = await sent(parts, 'GET', TASKS, { at: AT, values: { list }, query: { ...EVERY, maxResults: 1 }, how: { takes: [404] } })
  if (status === 404) return { list }
  if (((value as JsonObject).items as Json[] | undefined)?.length) throw new BadInput('There are tasks in this list, and nothing would bring them back. Delete them or move them first.')
  await sent(parts, 'DELETE', `${LISTS}/{list}`, { at: AT, values: { list }, how: { mayRepeat: true, takes: [404] } })
  return { list }
}

// ── A task is due today ──────────────────────────────────────────────────────

/** A task is told when its day begins, or when somebody gives it this day later. Its name holds the day, so nobody hears of it twice. */
const taskDue: AppFunction = async (parts) => {
  const { input, run, now, limit } = parts
  const zone = zoneIn(input.zone) ?? 'UTC'
  const morning = minuteIn(input.from, 'from', 0)
  const [since, until] = [timeIn(run.since, 'since'), Math.min(timeIn(run.until, 'until'), now().getTime() + 1)]
  // after a long pause, those of the days in between are told too
  const [first, last] = [dayAt(Math.max(since, until - 31 * DAY), zone), dayAt(until - 1, zone)]
  const lists = isText(input.list) ? [await listIn(parts, input.list)] : await listsOf(parts)
  const found = (await each(lists, async (list) => {
    const { all } = await listed<Task>(parts, TASKS, 'items', MOST_LOOKED, { at: AT, values: { list: inAnswer(list.id, 'the number of a list of tasks') }, query: { showCompleted: false, showAssigned: true, dueMin: `${dateOf(first)}T00:00:00Z`, dueMax: `${dateOf(last + 1)}T00:00:00Z` } })
    return all.flatMap((one): JsonObject[] => {
      if (!isText(one.due) || one.status === 'completed') return []
      const day = dayOf(one.due.slice(0, 10))
      const begins = momentAt(day, morning, zone)
      const changedAt = Date.parse(one.updated ?? '') || 0
      const at = begins >= since ? begins : day === last ? changedAt : 0
      return at >= since && at < until ? [{ ...shown(one, list), at: instant(at) }] : []
    })
  })).flat()
  return { tasks: found.sort((a, b) => (String(a.at) < String(b.at) ? -1 : 1)).slice(0, limit + 1) }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'list-task-lists': listLists, 'find-tasks': findTasks, 'make-task': makeTask, 'change-task': changeTask, 'put-task-back': putTaskBack, 'finish-task': finished(true), 'open-task-again': finished(false),
  'move-task': moveTo(false), 'move-task-back': moveTo(true), 'delete-task': deleteTask, 'bring-task-back': bringBack, 'make-task-list': makeList, 'delete-task-list': deleteList, 'task-due': taskDue,
}
export const SHOW: Readonly<Record<string, Show>> = { 'tasks-that-go': tasksThatGo }
