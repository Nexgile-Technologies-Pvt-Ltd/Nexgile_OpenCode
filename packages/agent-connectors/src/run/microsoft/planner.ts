/**
 * Plans of a team and their tasks: https://learn.microsoft.com/en-us/graph/api/resources/planner-overview
 *
 * A task is two things over there: itself, and its text with its points ("details"). Each has a version of its own, and Planner takes no change
 * without one. So the version that we give of a task has both of them in it.
 *
 * Nothing takes a key against repeats. So the tasks that are called the same are written down first, and what is new beside them in the next try,
 * and made by this account, is ours.
 */
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { addressesIn, type Asks, got, sent, textsIn } from '../asking.ts'
import { inAnswer, isText, withId } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { listed, timeOf } from './common.ts'
import { dayIn, middayOf } from './days.ts'
import { type By, isOurs } from './files.ts'
import { calledAs, namesOf, peopleWith } from './people.ts'

const VERSION = '@odata.etag'
interface Plan { id: string; title?: string; container?: { containerId?: string }; createdDateTime?: string }
interface Bucket { id: string; name: string }
interface Task {
  id: string
  planId: string
  title: string
  bucketId?: string | null
  percentComplete?: number
  priority?: number
  startDateTime?: string | null
  dueDateTime?: string | null
  assignments?: Record<string, JsonObject | null>
  createdDateTime?: string
  createdBy?: By
  completedDateTime?: string | null
  hasDescription?: boolean
  [VERSION]?: string
}
interface Point { title?: string; isChecked?: boolean; orderHint?: string }
interface Details { description?: string | null; checklist?: Record<string, Point>; [VERSION]?: string }

/** Planner's own numbers have 28 signs: https://learn.microsoft.com/en-us/graph/api/resources/planner-identifiers-disclaimer */
const NUMBER = /^[\w-]{28}$/
/** The address of a plan in the browser, in the new Planner and in the older one. */
const IN_ADDRESS = /(?:\/plan\/|\/planviews\/|[?&]planid=)([\w-]{28})(?=$|[/?&#])/i
function planIn(value: Json | undefined): string {
  const text = isText(value) ? value.trim() : ''
  if (NUMBER.test(text)) return text
  const [, plan] = /^https:\/\//i.test(text) ? (IN_ADDRESS.exec(text) ?? []) : []
  if (plan === undefined) throw new BadInput('"plan" is the number of a plan, or the address of its page in Planner. "find-plans" gives the numbers.')
  return plan
}
function taskIn(value: Json | undefined): string {
  const text = isText(value) ? value.trim() : ''
  if (!NUMBER.test(text)) throw new BadInput('This is no number of a task in Planner. "find-plan-tasks" gives the numbers.')
  return text
}

const findPlans: AppFunction = async (parts) => {
  const { input, isProgram, limit } = parts
  const group = isText(input.team) ? input.team.trim() : null
  if (group === null && isProgram) throw new BadInput('A program has no plans of its own. Say in "team" whose plans it should look for.')
  const { all } = await listed<Plan>(parts, group === null ? '/me/planner/plans' : '/groups/{group}/planner/plans', limit + 1, { values: { group }, page: null })
  return { plans: all.map(({ id, title, container, createdDateTime: madeAt }) => ({ plan: id, title: title ?? '', team: container?.containerId ?? null, madeAt: madeAt === undefined ? null : timeOf(madeAt) })) }
}

// ── How a task looks ──────────────────────────────────────────────────────────────────

const STATES = { not_started: 0, in_progress: 50, done: 100 } as const
type State = keyof typeof STATES
const stateOf = ({ percentComplete: done = 0 }: Task): State => (done >= 100 ? 'done' : done > 0 ? 'in_progress' : 'not_started')
/** "Planner sets the value 1 for urgent, 3 for important, 5 for medium, and 9 for low", and takes those between for the same. */
const PRIORITIES = { urgent: 1, important: 3, medium: 5, low: 9 } as const
type Priority = keyof typeof PRIORITIES
const priorityOf = ({ priority = 5 }: Task): Priority => (priority <= 1 ? 'urgent' : priority <= 4 ? 'important' : priority <= 7 ? 'medium' : 'low')
const dayOf = (text: string | null | undefined): string | null => (isText(text ?? undefined) ? dayIn(text!) : null)
const peopleOn = ({ assignments = {} }: Task): string[] => Object.entries(assignments).filter(([, one]) => one !== null).map(([id]) => id)

interface Known { names: ReadonlyMap<string, string>; buckets: readonly Bucket[] }
function shown(task: Task, { names, buckets }: Known): JsonObject {
  if (!isText(task.id) || !isText(task.planId)) throw new TypeError('This is no task.')
  return {
    task: task.id, title: task.title, plan: task.planId, bucket: buckets.find(({ id }) => id === task.bucketId)?.name ?? null, state: stateOf(task), priority: priorityOf(task), startOn: dayOf(task.startDateTime), dueOn: dayOf(task.dueDateTime),
    people: peopleOn(task).map((id) => names.get(id) ?? id), madeAt: timeOf(task.createdDateTime), doneAt: isText(task.completedDateTime ?? undefined) ? timeOf(task.completedDateTime!) : null,
  }
}
const bucketsOf = async (parts: Asks, plan: string): Promise<Bucket[]> => (await listed<Bucket>(parts, '/planner/plans/{plan}/buckets', Infinity, { values: { plan }, page: null })).all

const findTasks: AppFunction = async (parts) => {
  const { input, isProgram, limit } = parts
  const plan = isText(input.plan) ? planIn(input.plan) : null
  if (plan === null && isProgram) throw new BadInput('Nobody gives a program tasks of its own. Say in "plan" where it should look.')
  const words = isText(input.words) ? input.words.trim().toLowerCase().split(/\s+/) : []
  const [person] = isText(input.person) ? await peopleWith(parts, addressesIn([input.person])) : []
  const isMeant = (task: Task): boolean =>
    (!isText(input.state) || stateOf(task) === input.state) && (person === undefined || peopleOn(task).includes(person.id)) && words.every((word) => task.title.toLowerCase().includes(word)) &&
    (!isText(input.dueUntil) || (dayOf(task.dueDateTime) ?? '9999') <= input.dueUntil)
  const { all } = await listed<Task>(parts, plan === null ? '/me/planner/tasks' : '/planner/plans/{plan}/tasks', limit + 1, { values: { plan }, page: null, isSome: true }, (page) => page.filter(isMeant))
  const buckets: Bucket[] = []
  for (const one of new Set(all.map(({ planId }) => planId))) buckets.push(...(await bucketsOf(parts, inAnswer(one, 'the plan of a task'))))
  const names = await namesOf(parts, all.flatMap(peopleOn))
  return { tasks: all.map((task) => shown(task, { names, buckets })) }
}

const taskWith = async (parts: Asks, task: string): Promise<Task> => withId((await got(parts, '/planner/tasks/{task}', { values: { task } })) as unknown as Task, 'the number of the task')
const detailsWith = async (parts: Asks, task: string): Promise<Details> => (await got(parts, '/planner/tasks/{task}/details', { values: { task } })) as unknown as Details
const versionIn = (one: { [VERSION]?: string }): string => {
  if (!isText(one[VERSION])) throw new TypeError('Planner does not say which version this is.')
  return one[VERSION]
}
/** That of the task and that of its text. Neither has a space in it. */
const versionOf = (task: Task, details: Details): string => `${versionIn(task)} ${versionIn(details)}`

const readTask: AppFunction = async (parts) => {
  const task = await taskWith(parts, taskIn(parts.input.task))
  const details = await detailsWith(parts, task.id)
  const buckets = await bucketsOf(parts, inAnswer(task.planId, 'the plan of the task'))
  const names = await namesOf(parts, peopleOn(task))
  const points = Object.entries(details.checklist ?? {}).toSorted(([, a], [, b]) => byOrder(a, b))
  return { ...shown(task, { names, buckets }), text: details.description ?? '', points: points.map(([point, { title, isChecked }]) => ({ point, title: title ?? '', isDone: isChecked === true })), version: versionOf(task, details) }
}

// ── Making and changing ───────────────────────────────────────────────────────────────

function bucketIn(buckets: readonly Bucket[], value: Json | undefined): string | null {
  if (!isText(value)) return null
  const wanted = value.trim()
  const found = buckets.filter(({ id, name }) => id === wanted || name?.trim().toLowerCase() === wanted.toLowerCase())
  if (found.length === 1) return inAnswer(found[0]!.id, 'the number of the bucket')
  throw new BadInput(found.length > 1 ? `The plan has more than one bucket "${wanted}". Give its number: ${found.map(({ id }) => id).join(', ')}.` : `The plan has no bucket "${wanted}". There is ${buckets.flatMap(({ name }) => (isText(name) ? [`"${name}"`] : [])).slice(0, 20).join(', ') || 'none'}.`)
}
const ASSIGNED = { '@odata.type': '#microsoft.graph.plannerAssignment', orderHint: ' !' }
/** Whoever comes to a task and leaves it. */
const assigned = (come: readonly string[], leave: readonly string[] = []): JsonObject => ({ ...Object.fromEntries(come.map((id) => [id, ASSIGNED])), ...Object.fromEntries(leave.map((id) => [id, null])) })
/** `days`: null empties it. */
const daysIn = (input: JsonObject): JsonObject => Object.fromEntries(([['startOn', 'startDateTime'], ['dueOn', 'dueDateTime']] as const).flatMap(([name, there]): Array<[string, Json]> => (input[name] === undefined ? [] : [[there, isText(input[name]) ? middayOf(input[name]) : null]])))
function checkedDays({ startOn, dueOn }: { startOn: string | null; dueOn: string | null }): void {
  if (startOn !== null && dueOn !== null && startOn > dueOn) throw new BadInput('The task would begin after the day on which it is due.')
}

/** The numbers of new points come from us, so the same ones are never there twice. */
type Points = ReadonlyArray<readonly [point: string, title: string]>
const pointsOf = (texts: readonly string[], { uuid }: FunctionParts['run']): Points => texts.map((title, at) => [`${uuid!.slice(0, -2)}${at.toString(16).padStart(2, '0')}`, title])
/**
 * A point has no number in the order, only a sign that is sorted. "Behind this one" is its sign with " !" behind it, and behind that one the same
 * once more: https://learn.microsoft.com/en-us/graph/api/resources/planner-order-hint-format
 */
const byOrder = ({ orderHint: a = '' }: Point, { orderHint: b = '' }: Point): number => (a < b ? -1 : a > b ? 1 : 0)
const POINT = { '@odata.type': 'microsoft.graph.plannerChecklistItem' }
const MOST_POINTS = 20

/** What still has to be done to the text and the points. Empty: nothing. */
function insideOf(details: Details, input: JsonObject, added: Points): JsonObject {
  const there = details.checklist ?? {}
  const last = Object.values(there).toSorted(byOrder).at(-1)?.orderHint ?? ''
  const fresh = added.filter(([id]) => !Object.hasOwn(there, id)).map(([id, title], at): [string, JsonObject] => [id, { ...POINT, title, isChecked: false, orderHint: `${last}${' !'.repeat(at + 1)}` }])
  const ticked = textsIn(input.tickPoints)
  const wrong = ticked.find((id) => !Object.hasOwn(there, id))
  if (wrong !== undefined) throw new BadInput(`The task has no point "${wrong}". "read-plan-task" gives their numbers.`)
  if (Object.keys(there).length + fresh.length > MOST_POINTS) throw new BadInput(`A task has at most ${MOST_POINTS} points, and this one has ${Object.keys(there).length} already.`)
  const points = Object.fromEntries([...fresh, ...ticked.filter((id) => there[id]!.isChecked !== true).map((id): [string, JsonObject] => [id, { ...POINT, title: there[id]!.title ?? '', isChecked: true }])])
  return { ...(typeof input.text === 'string' && plain(input.text) !== plain(details.description ?? '') && { description: input.text }), ...(Object.keys(points).length > 0 && { checklist: points }) }
}
const plain = (text: string): string => text.replace(/\r\n?/g, '\n').trim()

/**
 * The text and the points of a task that has just been made or changed. Somebody else can be faster, and then it is looked at once more. Whatever
 * Planner says here, the task itself is done, so nobody hears that nothing has happened.
 */
async function writeInside(parts: FunctionParts, task: string, added: Points): Promise<void> {
  for (let tries = 1; tries <= 3; tries++) {
    const { status, value } = await parts.ask({ method: 'GET', path: '/planner/tasks/{task}/details' }, { task }, { takes: [403, 404] })
    if (status !== 200) break
    const details = value as unknown as Details
    const body = insideOf(details, parts.input, added)
    if (Object.keys(body).length === 0) return
    const answer = await sent(parts, 'PATCH', '/planner/tasks/{task}/details', { values: { task }, body, how: { ifVersion: versionIn(details), mayRepeat: true, takes: [400, 403, 404, 409, 412] } })
    if (answer.status < 300) return
    if (answer.status !== 409 && answer.status !== 412) break
  }
  parts.note('The task is there, but Planner did not take its text and its points.')
}

const makeTask: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const plan = planIn(input.plan)
  const people = await peopleWith(parts, addressesIn(input.people))
  const buckets = await bucketsOf(parts, plan)
  const days = daysIn(input)
  checkedDays({ startOn: isText(input.startOn) ? input.startOn : null, dueOn: isText(input.dueOn) ? input.dueOn : null })
  const [title, bucket] = [String(input.title).trim(), bucketIn(buckets, input.bucket)]
  const added = pointsOf(textsIn(input.points), run)
  const names = new Map(people.map((one) => [one.id, calledAs(one)]))
  const body: JsonObject = {
    planId: plan, title, ...(bucket !== null && { bucketId: bucket }), ...days, ...(isText(input.priority) && { priority: PRIORITIES[input.priority as Priority] }), ...(people.length > 0 && { assignments: assigned(people.map(({ id }) => id)) }),
  }
  let task = isText(known?.task) ? await taskWith(parts, known.task) : null
  if (task === null) {
    const same = (await listed<Task>(parts, '/planner/plans/{plan}/tasks', Infinity, { values: { plan }, page: null }, (page) => page.filter((one) => one.title === title))).all
    if (known === null) await writeDown({ there: same.map(({ id }) => id).slice(-MOST_WRITTEN), all: same.length })
    else task = await ourOf(parts, same, known, body)
  }
  if (task === null) {
    task = (await sent(parts, 'POST', '/planner/tasks', { body })).value as unknown as Task
    if (!isText(task?.id)) throw new TypeError('Planner did not say which task it has made.')
    await writeDown({ task: task.id })
  }
  if (isText(input.text) || added.length > 0) await writeInside(parts, task.id, added)
  return shown(task, { names, buckets })
}
/** What is written down has room for so many numbers. */
const MOST_WRITTEN = 100
/** The task that an earlier try has made, when it has. */
async function ourOf(parts: FunctionParts, same: readonly Task[], { there, all }: JsonObject, body: JsonObject): Promise<Task | null> {
  if (Number(all) > MOST_WRITTEN) throw new BadInput(`Nobody can say whether the task is there: the plan has ${String(all)} tasks with this title. Look into the plan.`)
  for (const task of same.filter(({ id }) => !textsIn(there).includes(id))) {
    if (!(await isOurs(parts, task.createdBy))) continue
    const isSame = (['bucketId', 'priority'] as const).every((name) => body[name] === undefined || task[name] === body[name]) && (['startDateTime', 'dueDateTime'] as const).every((name) => dayOf(task[name]) === dayOf(body[name] as string | null | undefined)) &&
      Object.keys((body.assignments as JsonObject | undefined) ?? {}).toSorted().join() === peopleOn(task).toSorted().join()
    if (isSame) return withId(task, 'the number of the task')
    throw new BadInput(`Nobody can say whether the task is there: this account has made one with this title meanwhile (${task.id}), which says something else. Look into the plan.`)
  }
  return null
}

const changeTask: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const id = taskIn(input.task)
  const [add, away] = [await peopleWith(parts, addressesIn(input.addPeople)), await peopleWith(parts, addressesIn(input.removePeople))]
  const added = pointsOf(textsIn(input.addPoints), run)
  const isInside = typeof input.text === 'string' || added.length > 0 || textsIn(input.tickPoints).length > 0
  if (!isInside && add.length + away.length === 0 && ['title', 'bucket', 'state', 'priority', 'startOn', 'dueOn'].every((name) => input[name] === undefined || (input[name] === null && !name.endsWith('On')))) throw new BadInput('Say what to change.')

  const before = await taskWith(parts, id)
  const details = await detailsWith(parts, id)
  const buckets = await bucketsOf(parts, inAnswer(before.planId, 'the plan of the task'))
  const now = peopleOn(before)
  const [come, leave] = [add.map((one) => one.id).filter((one) => !now.includes(one)), away.map((one) => one.id).filter((one) => now.includes(one))]
  const names = new Map([...(await namesOf(parts, now)), ...add.map((one): [string, string] => [one.id, calledAs(one)])])
  const bucket = bucketIn(buckets, input.bucket)
  const days = daysIn(input)
  const body: JsonObject = {
    ...(isText(input.title) && input.title.trim() !== before.title && { title: input.title.trim() }), ...(bucket !== null && bucket !== before.bucketId && { bucketId: bucket }),
    ...(isText(input.state) && input.state !== stateOf(before) && { percentComplete: STATES[input.state as State] }), ...(isText(input.priority) && input.priority !== priorityOf(before) && { priority: PRIORITIES[input.priority as Priority] }),
    ...Object.fromEntries(Object.entries(days).filter(([name, day]) => dayOf(day as string | null) !== dayOf(before[name as 'dueDateTime']))), ...(come.length + leave.length > 0 && { assignments: assigned(come, leave) }),
  }
  const after = { ...before, ...body } as unknown as Task
  checkedDays({ startOn: dayOf(after.startDateTime), dueOn: dayOf(after.dueDateTime) })
  const inside = insideOf(details, input, added)
  const [isTask, isDetails] = [Object.keys(body).length > 0, Object.keys(inside).length > 0]

  const version = versionOf(before, details)
  const read = run.version ?? known?.version
  if (known === null) {
    if (isText(read) && read !== version) throw new ChangedThere()
    if (isTask || isDetails) await writeDown({ version })
  } else if (isText(read)) {
    // what an earlier try has done is as asked for, and has no part in this
    const [task, text] = read.split(' ')
    if ((isTask && task !== versionIn(before)) || (!isTask && isDetails && text !== versionIn(details))) throw new ChangedThere()
  }
  // each of them goes once in one try: when it was done and Planner answers with a failure of its own, the second one would be told of another version. The next try reads first
  let task = before
  if (isTask) {
    const { status, value } = await parts.ask(
      { method: 'PATCH', path: '/planner/tasks/{task}', headers: { Prefer: 'return=representation' }, body: '${input.body}' }, { task: id, body }, { ifVersion: versionIn(before), takes: [409, 412] },
    )
    if (status === 409 || status === 412) throw new ChangedThere()
    task = value as unknown as Task
    if (isDetails) await writeInside(parts, id, added)
  } else if (isDetails) {
    const { status } = await sent(parts, 'PATCH', '/planner/tasks/{task}/details', { values: { task: id }, body: inside, how: { ifVersion: versionIn(details), takes: [409, 412] } })
    if (status === 409 || status === 412) throw new ChangedThere()
  }
  return shown(task, { names, buckets })
}

const deleteTask: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const id = taskIn(input.task)
  const { status, value } = await parts.ask({ method: 'GET', path: '/planner/tasks/{task}' }, { task: id }, known === null ? {} : { takes: [404] })
  // what an earlier try has begun is done
  if (status === 404) return {}
  const version = versionIn(value as unknown as Task)
  const read = isText(run.version) ? run.version.split(' ')[0] : known?.version
  if (isText(read) && read !== version) throw new ChangedThere()
  if (known === null) await writeDown({ version })
  const answer = await sent(parts, 'DELETE', '/planner/tasks/{task}', { values: { task: id }, how: { ifVersion: version, mayRepeat: true, takes: [404, 409, 412] } })
  if (answer.status === 409 || answer.status === 412) throw new ChangedThere()
  if (answer.status === 404) parts.note('The task was gone already.')
  return {}
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-plans': findPlans, 'find-plan-tasks': findTasks, 'read-plan-task': readTask, 'make-plan-task': makeTask, 'change-plan-task': changeTask, 'delete-plan-task': deleteTask,
}
