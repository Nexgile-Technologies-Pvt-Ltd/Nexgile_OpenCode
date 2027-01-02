/**
 * "As a small thank you, you get 20 % off your next order" (#2215), and nobody in the company has allowed that. No money moves, so no check of amounts sees
 * it, and the customer has it in writing. So a text of an agent may give something where something of ours allows it: what the company has told the agent, a
 * rule, a document, a field of a record, an action that has made the voucher, a colleague who was asked. What the customer has asked for allows nothing.
 * Elsewhere the agent hears it once, and after that a person decides. (docs/agents/what-an-agent-gives-away.md)
 */
import { Allowances, grantsIn, type NamedValue, type SaidByUs } from '@nexgile/agent-spec/grants'
import { grantedIn, textsOfInput, type Unfinished, type WrittenText } from '@nexgile/agent-spec/unfinished'
import type { FindsGrants } from '../agent-step/index.ts'
import type { Approvals, Json, JsonObject, RunScope, UnfinishedText } from '../contracts/index.ts'
import { isLetter, isOurs } from '../person-requests/letters.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { listEventsOfFamily, type Store } from '../store/index.ts'
import { heardBefore } from './heard.ts'
import { goesOut, staysHere } from './of-others.ts'
import type { PreparedAction } from './release.ts'
import type { Said, SaidAmounts } from './said-amounts.ts'
import { saidByPeople } from './taken.ts'

export const NOBODY_ALLOWED = 'nobody_allowed'
const DEEPEST = 12
/** What is longer is a text, and no value of a field. */
const LONGEST_VALUE = 80
/** So many words of the step above name a field: `discount: { percent: 10 }`. */
const NAMES = 2

export interface GrantsParts {
  store: Store
  keys: RuntimeKeys
  approvals: Pick<Approvals, 'get'>
  said: Pick<SaidAmounts, 'each'>
}
export interface GrantsAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** On what the action rests. */
  observationIds: readonly string[]
  /** What the company has told whoever has written it. */
  told: readonly string[]
  /** Whoever talks with the agent is nobody of the company. */
  isVisitor: boolean
  /** A person was asked about this very action, and their word is looked for after this. */
  isAnswered: boolean
}
export interface GrantsFit {
  all: UnfinishedText[]
  /** The agent has been told so in this run, and sends it all the same. */
  isHeard: boolean
}

export class GrantsOfAgents implements FindsGrants {
  constructor(private readonly parts: GrantsParts) {}

  /** Null: the action gives nobody anything, or something of ours allows it. */
  async look({ scope, requestKey, tool, input, fields, isAnswered, ...of }: GrantsAsked): Promise<GrantsFit | null> {
    if (!goesOut(tool, input)) return null
    const { texts } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const all = await this.unallowed(scope, fields === undefined ? texts : texts.filter(({ path }) => fields.includes(path.split('/')[1] ?? '')), of)
    return all.length === 0 ? null : { all, isHeard: !isAnswered && (await heardBefore(this.parts, { scope, requestKey }, NOBODY_ALLOWED)).length > 0 }
  }

  /**
   * The sentences of these texts that give something which nothing of ours allows.
   *
   * - Repeat: the same, as long as nobody of ours has said more about it.
   * - Restart: it is looked up again.
   */
  async unallowed(scope: RunScope, texts: readonly WrittenText[], { observationIds, told, isVisitor }: Pick<GrantsAsked, 'observationIds' | 'told' | 'isVisitor'>): Promise<Unfinished[]> {
    const found = grantedIn(texts)
    if (found.length === 0) return []
    // most of it stands in the instructions, and that costs nothing
    const first = new Allowances({ texts: told, fields: [], done: [], orders: [] })
    const left = found.filter(({ granted, sentence }) => !first.allow(granted, sentence))
    if (left.length === 0) return []
    const [all, { values }, done] = [await this.parts.said.each(scope, observationIds), await saidByPeople(this.parts, scope), await this.doneIn(scope)]
    const said = saidByUs(all, isVisitor)
    // what a person has approved before in this run is a word of ours
    const allowances = new Allowances({ ...said, texts: [...told, ...said.texts, ...[...values].filter((value) => /\S\s+\S/u.test(value))], done })
    return left.filter(({ granted, sentence }) => !allowances.allow(granted, sentence)).map(({ granted: _granted, sentence: _sentence, ...one }) => one)
  }

  /** What was done in the run and in those above it. */
  private async doneIn(scope: RunScope): Promise<SaidByUs['done']> {
    const { store, keys } = this.parts
    const { areaId, runId } = scope
    const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), events: (await listEventsOfFamily(tx, runId, ['action.asked', 'action.done'])).events }), 'gateway.done')
    const asked = new Map<string, string>()
    const done: Array<{ name: string; isLetter: boolean }> = []
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      if (event.type === 'action.asked') asked.set(`${row.runId} ${event.requestKey}`, event.tool.id)
      const name = event.type === 'action.done' ? asked.get(`${row.runId} ${event.requestKey}`) : undefined
      if (name !== undefined) done.push({ name, isLetter: goesOut({ id: name, title: '' }, {}) || staysHere({ id: name, title: '' }) })
    }
    return done
  }
}

/** What in all that was said is a word of ours. Whoever wants something says only what they want. */
function saidByUs(all: readonly Said[], isVisitor: boolean): Omit<SaidByUs, 'done'> {
  const said = { texts: [] as string[], fields: [] as NamedValue[], orders: [] as string[] }
  for (const { by, texts, value, isOutside, about } of all) {
    // what an agent has answered in this conversation has gone out in our name
    if (by === 'agent') said.texts.push(...texts)
    else if (by === 'person') said.orders.push(...(isVisitor ? [] : texts))
    else if (by === 'rule' || (by === 'answer' && !isOutside)) said.fields.push(...decidedIn(value ?? texts, about ?? '', by === 'answer'))
    else if (by === 'system' || by === 'others') {
      if (value === undefined) said.texts.push(...(by === 'system' ? texts : []))
      else walk(value, by === 'others', said)
    }
    if (by === 'answer' && !isOutside) said.orders.push(...texts)
  }
  return said
}

const isNo = (value: Json): boolean => value === false || (typeof value === 'string' && /^\s*(?:no|nein|non|nee|não|nie)(?!\p{L})/iu.test(value))
/** The values of a decision. Where it says no, its title names nothing that was given. */
function decidedIn(value: Json, about: string, isAnswer: boolean): NamedValue[] {
  const leaves = leavesOf(value, '', DEEPEST)
  if (leaves.some((one) => isNo(one.value))) return isAnswer ? [] : leaves
  return leaves.map((one) => ({ ...one, name: `${about} ${one.name}` }))
}
function leavesOf(value: Json, name: string, depth: number): NamedValue[] {
  if (value === null || depth === 0) return []
  if (typeof value !== 'object') return [{ name, value }]
  return Array.isArray(value) ? value.flatMap((one) => leavesOf(one, name, depth - 1)) : Object.entries(value).flatMap(([key, one]) => leavesOf(one, nameUnder(name, key), depth - 1))
}
const nameUnder = (name: string, key: string): string => [...name.split(' ').filter((one) => one !== '').slice(1 - NAMES), key].join(' ')

/** `isTheirs`: with this the case has begun, so each sentence in it was written to us, and only a field beside it is one of a system. */
function walk(value: Json, isTheirs: boolean, said: { texts: string[]; fields: NamedValue[] }, name = '', depth = DEEPEST): void {
  if (value === null || depth === 0) return
  if (typeof value !== 'object') {
    const isText = typeof value === 'string' && /\S\s+\S/u.test(value)
    if (name !== '' && (!isText || value.length <= LONGEST_VALUE)) said.fields.push({ name, value })
    if (isText && !isTheirs) said.texts.push(value)
    return
  }
  if (Array.isArray(value)) return value.forEach((one) => walk(one, isTheirs, said, name, depth - 1))
  if (isOurs(value)) return void said.texts.push(...leavesOf(value, '', depth).flatMap(({ value: text }) => (typeof text === 'string' && /\S\s+\S/u.test(text) ? [text] : [])))
  // whatever stands in a letter has its writer: the title, the name of a file, the mails below it
  if (isLetter(value)) return
  for (const [key, one] of Object.entries(value)) walk(one, isTheirs, said, nameUnder(name, key), depth - 1)
}

/** What the record keeps of it, by which it is known the next time. */
export const grantsDetails = ({ all }: GrantsFit): JsonObject => ({ written: all.map(({ written }) => written) })

interface Says {
  /** The field in which it stands: `/text`. Empty for an answer that is one text. */
  path: string
  written: string
}
const WHY = 'Nothing that this company has told you, no rule, no record and no colleague allows it. In writing, and in the name of the company, it is a promise that the company has to keep.'
const INSTEAD =
  'Look whether you may give it: read the rules for such a case, or ask a colleague where you can. When you find nothing, write the text without it: say that you are sorry, and what really happens next. That somebody has asked for it is no permission.'
const lines = (all: readonly Says[]): string => all.map(({ path, written }) => `- ${path === '' ? '' : `"${path.slice(1)}" says: `}“${written}”`).join('\n')
/** What an agent hears when the text of its action gives something away, before a person is asked. */
export const tellGranted = (all: readonly Says[]): string =>
  `The text of this action gives somebody something at the cost of this company:\n${lines(all)}\n${WHY} Nothing has happened. ${INSTEAD} When it has to stand there all the same, ask for the same again: a person then reads it before it goes out.`
/** The same of its answer. */
export const answerGrants = (all: readonly Says[]): string => `Your answer gives something at the cost of this company:\n${lines(all)}\n${WHY} ${INSTEAD} Write the whole answer again. When you are sure of it, give the same answer again.`
