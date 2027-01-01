/**
 * The to-dos of a person: https://learn.microsoft.com/en-us/graph/api/resources/todo-overview. They are the person's own, so a program without a
 * person has none, and Graph lets it write none.
 *
 * Nothing takes a key against repeats. But a to-do can say where it comes from, and there our key stands: the next try finds it by that.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, instant, sent, timeIn } from '../asking.ts'
import { inAnswer, isText, withId } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { textOfPage } from '../texts/page.ts'
import { listed, quoted, timeOf } from './common.ts'
import { dayIn, middayOf } from './days.ts'

interface List { id: string; displayName: string; wellknownListName?: string }
interface Moment { dateTime: string; timeZone: string }
interface Todo {
  id: string
  title?: string
  body?: { content?: string; contentType?: string }
  status?: string
  importance?: string
  dueDateTime?: Moment | null
  reminderDateTime?: Moment | null
  isReminderOn?: boolean
  createdDateTime?: string
  lastModifiedDateTime?: string
}
interface Linked { applicationName?: string; externalId?: string }

const LISTS = '/me/todo/lists'
const TASKS = `${LISTS}/{list}/tasks`
const listsOf = async (parts: Asks): Promise<List[]> => (await listed<List>(parts, LISTS, Infinity, { page: null })).all
function listIn(lists: readonly List[], value: Json | undefined): List {
  if (!isText(value)) {
    const own = lists.find(({ wellknownListName: name }) => name === 'defaultList')
    if (own === undefined) throw new BadInput('Say in "list" which list: this account has no usual one.')
    return withId(own, 'the number of the list')
  }
  const wanted = value.trim()
  const found = lists.filter(({ id, displayName: name }) => id === wanted || name?.trim().toLowerCase() === wanted.toLowerCase())
  if (found.length === 1) return withId(found[0]!, 'the number of the list')
  throw new BadInput(found.length > 1 ? `There is more than one list "${wanted}".` : `There is no list "${wanted}". There is ${lists.flatMap(({ displayName: name }) => (isText(name) ? [`"${name}"`] : [])).slice(0, 20).join(', ') || 'none'}.`)
}
/** The number of a list and that of a to-do in it. */
const TODO = /^([\w+=-]+)\/([\w+=-]+)$/
function placeOf(value: Json | undefined): { list: string; task: string } {
  const [, list, task] = TODO.exec(isText(value) ? value.trim() : '') ?? []
  if (list === undefined || task === undefined) throw new BadInput('This is no number of a to-do. "find-to-dos" gives the numbers.')
  return { list, task }
}

/** Graph gives these in UTC, as long as nobody asks for another zone. */
function momentOf(value: Moment | null | undefined): string | null {
  if (value === null || value === undefined) return null
  if (value.timeZone !== 'UTC') throw new TypeError('This time is not in UTC.')
  return timeOf(`${value.dateTime.replace(/\.\d+$/, '')}Z`)
}
const momentAt = (text: string): JsonObject => ({ dateTime: text.replace(/Z$/, ''), timeZone: 'UTC' })
const MOST_TEXT = 20_000
function textIn({ body }: Todo): string {
  const text = body?.contentType?.toLowerCase() === 'html' ? textOfPage(body.content ?? '') : (body?.content ?? '')
  return startOf(text.trim(), MOST_TEXT)
}
function shown(one: Todo, list: Pick<List, 'id' | 'displayName'>): JsonObject {
  if (!isText(one.id)) throw new TypeError('This is no to-do.')
  const due = momentOf(one.dueDateTime)
  return {
    todo: `${list.id}/${one.id}`, title: one.title ?? '', list: list.displayName, text: textIn(one), isDone: one.status === 'completed', isImportant: one.importance === 'high', dueOn: due === null ? null : dayIn(due),
    remindAt: one.isReminderOn === true ? momentOf(one.reminderDateTime) : null, madeAt: timeOf(one.createdDateTime), changedAt: timeOf(one.lastModifiedDateTime),
  }
}

const findTodos: AppFunction = async (parts) => {
  const { input, limit } = parts
  const lists = await listsOf(parts)
  const words = isText(input.words) ? input.words.trim().toLowerCase().split(/\s+/) : []
  const found: JsonObject[] = []
  for (const list of isText(input.list) ? [listIn(lists, input.list)] : lists) {
    if (found.length > limit) break
    const { all } = await listed<Todo>(parts, TASKS, limit + 1 - found.length, {
      values: { list: inAnswer(list.id, 'the number of a list') }, isSome: true, query: { $filter: typeof input.isDone === 'boolean' ? `status ${input.isDone ? 'eq' : 'ne'} 'completed'` : null },
    }, (page) => page.filter((one) => {
      const { title, text, isImportant, dueOn } = shown(one, list)
      return words.every((word) => `${String(title)}\n${String(text)}`.toLowerCase().includes(word)) && (typeof input.isImportant !== 'boolean' || isImportant === input.isImportant) && (!isText(input.dueUntil) || (isText(dueOn) && dueOn <= input.dueUntil))
    }))
    found.push(...all.map((one) => shown(one, list)))
  }
  return { todos: found }
}

function fieldsOf(input: JsonObject): JsonObject {
  const day = input.dueOn
  const at = input.remindAt
  return {
    ...(isText(input.title) && { title: input.title.trim() }), ...(typeof input.text === 'string' && { body: { content: input.text, contentType: 'text' } }), ...(typeof input.isImportant === 'boolean' && { importance: input.isImportant ? 'high' : 'normal' }),
    ...(day !== undefined && { dueDateTime: isText(day) ? momentAt(middayOf(day)) : null }), ...(at !== undefined && { reminderDateTime: isText(at) ? momentAt(instant(timeIn(at, 'remindAt'))) : null, isReminderOn: isText(at) }),
    ...(typeof input.isDone === 'boolean' && { status: input.isDone ? 'completed' : 'notStarted' }),
  }
}

/** What people see beside such a to-do, as where it comes from. */
const FROM = 'Agents'
/** The to-do that an earlier try has made, when it has. */
async function made(parts: FunctionParts, list: string, title: string): Promise<Todo | null> {
  const { all } = await listed<Todo>(parts, TASKS, Infinity, { values: { list }, query: { $filter: `title eq ${quoted(title)}` } })
  for (const one of all) {
    const from = await listed<Linked>(parts, `${TASKS}/{task}/linkedResources`, Infinity, { values: { list, task: inAnswer(one.id, 'the number of a to-do') }, page: null })
    if (from.all.some(({ externalId }) => externalId === parts.run.uuid)) return one
  }
  return null
}
const makeTodo: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const title = String(input.title).trim()
  const list = listIn(await listsOf(parts), known?.list ?? input.list)
  const there = known === null ? null : await made(parts, list.id, title)
  if (there !== null) return shown(there, list)
  // a list can get another name before the next try
  if (known === null) await writeDown({ list: list.id })
  const { value } = await sent(parts, 'POST', TASKS, { values: { list: list.id }, body: { ...fieldsOf(input), linkedResources: [{ applicationName: FROM, displayName: title, externalId: run.uuid! }] } })
  return shown(value as unknown as Todo, list)
}

const changeTodo: AppFunction = async (parts) => {
  const place = placeOf(parts.input.todo)
  const body = fieldsOf(parts.input)
  if (Object.keys(body).length === 0) throw new BadInput('Say what to change.')
  const list = (await listsOf(parts)).find(({ id }) => id === place.list)
  // to say the same of it twice is as saying it once
  const { value } = await sent(parts, 'PATCH', `${TASKS}/{task}`, { values: place, body, how: { mayRepeat: true } })
  return shown(value as unknown as Todo, list ?? { id: place.list, displayName: '' })
}

/** A second time it is gone already, by the first one. So a request whose answer got lost goes again only as the next try, which knows of the first. */
const deleteTodo: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const place = placeOf(input.todo)
  if (known === null) await writeDown({ begun: true })
  await sent(parts, 'DELETE', `${TASKS}/{task}`, { values: place, how: known === null ? {} : { mayRepeat: true, takes: [404] } })
  return {}
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'find-to-dos': findTodos, 'make-to-do': makeTodo, 'change-to-do': changeTodo, 'delete-to-do': deleteTodo }
