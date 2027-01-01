/**
 * Which agents may ask which tables, without React. An agent asks through a read that names its tables, and a policy allows it: to the agent, and to the people it
 * works for in a conversation. Used for tables from files (`take-in.ts`) and for those of a database (`../ontology/questions/AskersPage.tsx`).
 */
import type { TFunction } from 'i18next'
import { edit, idFrom, rightOf, type Command, type EditProblem } from '@nexgile/agent-spec/edit'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { connectionsOfRead, filePath, PACKAGE_LIMITS, QUESTION_INPUT, QUESTION_OUTPUT, type Agent, type BusinessObject, type Json, type Read } from '@nexgile/agent-spec/schema'
import { toolsOf } from '../documents/shelf'
import { ownerOf } from '../edit/new-things'

type Fields = { [name: string]: Json }
type AskingRead = Read & { call: { question: string[] } }

const refOf = (read: string): string => `read:${read}`
const isAsking = (read: Read): read is AskingRead => 'question' in read.call
/** The reads that ask the tables of one connection, also together with those of others. */
export const readsOn = (model: PackageModel, connection: string | undefined): AskingRead[] => Object.values(model.reads).filter(isAsking).filter((read) => connection !== undefined && connectionsOfRead(read).includes(connection))
export const has = (agent: Agent, { id }: Pick<Read, 'id'>): boolean => toolsOf(agent).includes(refOf(id))

/** Lines of one answer. */
const MOST_LINES = 1000

/** The read that asks these tables. Its title and its description are what a model decides by. `said`: from where and since when it holds. */
export const askingRead = (connection: string, tables: readonly string[], { title, description }: { title: string; description: string }, said: Fields): Fields => ({
  title, description, connection, call: { question: [...tables], limit: MOST_LINES },
  input: structuredClone(QUESTION_INPUT) as unknown as Json, output: structuredClone(QUESTION_OUTPUT) as unknown as Json, ...said,
})
export const freeRead = (model: PackageModel, wanted: string, taken: Iterable<string> = []): string =>
  idFrom(wanted, wanted, new Set([...Object.keys(model.reads), ...Object.keys(model.actions), ...taken]))

export type Changed = { ok: true; files: PackageFiles } | { ok: false; problem: EditProblem }
/** All of them, or none. */
export function runAll(before: PackageFiles, commands: Iterable<Command>): Changed {
  let files = before
  for (const command of commands) {
    const done = edit(files, command)
    if (!done.ok) return { ok: false, problem: done.problem }
    files = done.files
  }
  return { ok: true, files }
}

/**
 * The policies are asked about the agent and about the person who asks it, so both get what nothing allows yet. What one of them forbids stays forbidden, and the
 * page of the agent says so.
 */
export function allowAsking(files: PackageFiles, asking: ReadonlyArray<{ agent: string; read: string }>, roles: readonly string[]): Changed {
  const people = roles.filter((role) => role.startsWith('role:')).map((role) => role.slice('role:'.length))
  let now = files
  for (const { agent, read } of asking) {
    for (const who of [{ part: 'agents' as const, id: agent }, ...people.map((id) => ({ part: 'roles' as const, id }))]) {
      if (rightOf(now, who, read) !== 'nobody') continue
      const done = runAll(now, [{ do: 'allow', who, id: read }])
      if (!done.ok) return done
      now = done.files
    }
  }
  return { ok: true, files: now }
}

// --- One agent and all tables ---------------------------------------------------------------------------------------------------------------

export interface Askable {
  /** Null: nobody has said in which database it is, or it is not in this project. */
  connection: string
  title: string
  tables: BusinessObject[]
}
/** The tables that can be asked, by the database in which they are. A question goes to one of these. */
export function askableIn({ objects, connections }: PackageModel): Askable[] {
  const by = new Map<string, BusinessObject[]>()
  for (const object of Object.values(objects)) {
    const connection = object.questions?.connection
    if (connection !== undefined && object.table !== undefined) by.set(connection, [...(by.get(connection) ?? []), object])
  }
  const sorted = <Item extends { title: string }>(items: Item[]) => items.sort((one, other) => one.title.localeCompare(other.title, undefined, { numeric: true }))
  return sorted([...by].map(([connection, tables]) => ({ connection, title: connections?.connections[connection]?.title ?? connection, tables: sorted(tables) })))
}
/** What this agent asks today. */
export const askedBy = (model: PackageModel, agent: Agent): string[] => [...new Set(Object.values(model.reads).filter(isAsking).filter((read) => has(agent, read)).flatMap(({ call }) => call.question))]

export type LetAsk = Changed | { ok: false; tooMany: number }

/**
 * This agent asks exactly these tables from now on, and no other agent asks more or less than before: a read that several agents have stays as it is, and this one
 * gets one of its own.
 */
export function letAsk(t: TFunction, { files, model }: { files: PackageFiles; model: PackageModel }, agent: Agent, tables: readonly string[], day: string): LetAsk {
  const commands: Command[] = []
  const asking: Array<{ agent: string; read: string }> = []
  const made: string[] = []
  let tools = [...toolsOf(agent)]
  const owner = ownerOf(files)
  const said: Fields = { state: 'draft', source: { kind: 'person', ref: 'Studio' }, ...(owner !== undefined && { owner }), valid: { from: day, until: null } }
  const add = (value: Fields, wanted: string): string => {
    const id = freeRead(model, wanted, made)
    made.push(id)
    commands.push({ do: 'addThing', part: 'reads', id, value })
    return id
  }
  for (const { connection, title, tables: all } of askableIn(model)) {
    const wanted = all.map(({ id }) => id).filter((id) => tables.includes(id))
    if (wanted.length > PACKAGE_LIMITS.askedTables) return { ok: false, tooMany: PACKAGE_LIMITS.askedTables }
    const known = new Set(all.map(({ id }) => id))
    const own = readsOn(model, connection).filter((read) => has(agent, read))
    let news = wanted.filter((id) => !own.some(({ call }) => call.question.includes(id)))
    for (const read of own) {
      // what is no table of the map any more stands there until somebody repairs it
      const left = [...read.call.question.filter((id) => wanted.includes(id) || !known.has(id)), ...news]
      news = []
      if (left.length === 0) {
        tools = tools.filter((tool) => tool !== refOf(read.id))
        continue
      }
      asking.push({ agent: agent.id, read: read.id })
      if (left.length === read.call.question.length && left.every((id) => read.call.question.includes(id))) continue
      if (!Object.values(model.agents).some((other) => other.id !== agent.id && has(other, read))) {
        commands.push({ do: 'setField', file: filePath('reads', read.id), path: ['call', 'question'], value: left })
        continue
      }
      // its limit and whatever else somebody has said about it stay
      const { id: _, ...whole } = read
      const copy = add({ ...whole, call: { ...read.call, question: left }, ...said } as unknown as Fields, `ask-${agent.id}`)
      tools = tools.map((tool) => (tool === refOf(read.id) ? refOf(copy) : tool))
      asking[asking.length - 1]!.read = copy
    }
    if (news.length > 0) {
      const id = add(askingRead(connection, news, { title: t('studio.map.questions.asking.made.title', { connection: title }), description: t('studio.map.questions.asking.made.about') }, said), 'ask-tables')
      tools.push(refOf(id))
      asking.push({ agent: agent.id, read: id })
    }
  }
  if (tools.join('\n') !== toolsOf(agent).join('\n')) commands.push({ do: 'setField', file: filePath('agents', agent.id), path: ['tools'], value: tools })
  const done = runAll(files, commands)
  if (!done.ok) return done
  const seeing = new Set(Object.values(model.objects).filter(({ id }) => tables.includes(id)).flatMap(({ questions }) => questions!.rows.map(({ who }) => who)))
  return allowAsking(done.files, asking, [...seeing])
}
