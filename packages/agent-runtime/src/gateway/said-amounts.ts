/**
 * Where an amount of money comes from (SBX-3). A program that an agent has written may work out any number, so money that an action moves has to be
 * said by somebody else too: by a system that was read, by a rule, by a file of the case, or by a person. Where nobody has said it, a person is
 * asked every time, whatever the package says.
 */
import type { DatedText } from '@nexgile/agent-spec/claims'
import { addressesInText, togetherIn } from '@nexgile/agent-spec/mail-addresses'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { CaseFiles } from '../agent-step/index.ts'
import type { Json, Observations, RunScope, SeenThrough, Time } from '../contracts/index.ts'
import { TalkTexts } from '../conversations/texts.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { getRun, getTurnOfRun, listEventsOfFamily, listFilesBehind, publicIdOf, startOfRun, type Store } from '../store/index.ts'
import { plain } from './amounts.ts'
import { datedIn, datedText, dayOf, isOfProgram, momentsSaidIn } from './written-when.ts'

/** An amount of money in an input. `size`: in its shortest form, by which it is compared. */
export interface AmountGiven {
  /** The field of the input in which it stands, or in whose record. */
  field: string
  size: string
  value: string
  /** Null: the input does not say it. */
  currency: string | null
}

/** The amounts of money in an input, as their schema says it. */
export function amountsIn(schema: DataSchema, value: Json | undefined, field = '', beside: Readonly<Record<string, Json>> = {}): AmountGiven[] {
  if (value === undefined || value === null) return []
  if (schema.type === 'string') {
    if ((schema.currency === undefined && schema.currency_field === undefined) || typeof value !== 'string') return []
    const currency = schema.currency ?? beside[schema.currency_field!]
    return [{ field, size: sizeOf(value), value, currency: typeof currency === 'string' ? currency : null }]
  }
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one) => amountsIn(schema.items, one, field, beside)) : []
  if (schema.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(schema.properties).flatMap(([name, one]) => (Object.hasOwn(value, name) ? amountsIn(one, value[name], field === '' ? name : field, value) : []))
}
export const moneyIn = (schema: DataSchema, value: Json | undefined): string[] => amountsIn(schema, value).map(({ size }) => size)

/** Whoever refunds 5 says so with 5 or with -5. */
const sizeOf = (amount: string): string => plain(withoutZeros(amount.replace(/^[-+]/, '')))

const NUMBERS = /\d+(?:[.,'’]\d+)*(?:[ \u00a0\u202f]\d{3}(?!\d)(?:[.,]\d+)?)*/g
/** What stands right before a number of a record, a version, a date or a time: `INV-12`, `v2`, `2027-01-04`, `09:30`. */
const PART_OF_A_NAME = /(?:[\p{L}_#]|[\p{L}\d][-/:_])$/u
/** `EUR12.50` */
const CURRENCY = /(?<!\p{L})[A-Z]{3}$/u
/** The same behind it, and a share, which is no money. */
const NO_AMOUNT_BEHIND = /^(?:[-/:_]?\p{L}{0,3}\d|\s?%|_)/u

/** Every number of a text that can be an amount, in each way in which people write one: `1,234.50`, `1.234,50`, `1 234,50`, `1'234.50`. */
export function numbersIn(text: string): Set<string> {
  const found = new Set<string>()
  for (const { 0: token, index } of text.matchAll(NUMBERS)) {
    const before = text.slice(Math.max(0, index - 4), index)
    if ((PART_OF_A_NAME.test(before) && !CURRENCY.test(before)) || NO_AMOUNT_BEHIND.test(text.slice(index + token.length, index + token.length + 5))) continue
    // "3 400" can be two numbers as well
    for (const one of new Set([token, ...token.split(/[ \u00a0\u202f]/)])) for (const way of waysToRead(one)) found.add(plain(way))
  }
  return found
}

function waysToRead(token: string): string[] {
  const short = token.replace(/[ \u00a0\u202f'’]/g, '')
  const signs = [...short.replace(/\d/g, '')]
  const last = signs.at(-1)
  if (last === undefined) return [withoutZeros(short)]
  const [whole, part] = [short.slice(0, short.lastIndexOf(last)), short.slice(short.lastIndexOf(last) + 1)]
  const asPart = `${withoutZeros(whole.replace(/[.,]/g, ''))}.${part}`
  const asGroups = withoutZeros(short.replace(/[.,]/g, ''))
  // one and the same sign several times only stands between groups, and two signs mean that the last one stands before the cents
  if (signs.length > 1) return signs.every((sign) => sign === last) ? [asGroups] : [asPart]
  return part.length === 3 ? [asPart, asGroups] : [asPart]
}
const withoutZeros = (digits: string): string => digits.replace(/^0+(?=\d)/, '')

export interface SaidAmountsParts {
  store: Store
  keys: RuntimeKeys
  observations: Pick<Observations, 'answers'>
  files: Pick<CaseFiles, 'read'>
}

/**
 * What somebody has said in a case. `value` is there when it came as one, and `at` when somebody knows when it was written. `read`: the answer of a system,
 * and with whose access. `isOutside`: nobody of the company has given this answer, or a visitor of an agent of ours has written this.
 */
export interface Said {
  by: 'system' | 'rule' | 'person' | 'agent' | 'answer' | 'others'
  texts: string[]
  value?: Json
  at?: Date
  read?: { tool: SeenThrough; forPerson: string | null; /** When. */ at?: Time }
  isOutside?: true
  /** The rule that has decided, or the title of the question that somebody has answered. */
  about?: string
}
/**
 * `texts`: each by itself, since each has a writer of its own. `dated`: with the day on which it was written. `times`: where a time of day can stand, and the
 * moments that a system, a rule or a person has said in full.
 */
export interface SaidInCase {
  texts: string[]
  dated: (timeZone: string) => DatedText[]
  times: () => { texts: string[]; known: ReadonlySet<number> }
}

export class SaidAmounts {
  private readonly talk: TalkTexts

  constructor(private readonly parts: SaidAmountsParts) {
    this.talk = new TalkTexts(parts.store.objects)
  }

  /** Those of `amounts` that nobody has said but a program of an agent. `observationIds`: on what the action rests. */
  async unsaid(scope: RunScope, observationIds: readonly string[], amounts: readonly string[]): Promise<string[]> {
    let left = [...new Set(amounts)]
    for await (const { by, texts } of this.said(scope, observationIds)) {
      if (left.length === 0) break
      if (by === 'agent') continue
      for (const text of texts) {
        const said = numbersIn(text)
        left = left.filter((amount) => !said.has(amount))
      }
    }
    return left
  }

  /**
   * All that was said in the case, each text by itself, since each has a writer of its own. What one person wrote in a conversation is one text, and what
   * the agent answered there is another one: the person has read it before they wrote again. What a rule has worked out is no text of anybody.
   */
  async inCase(scope: RunScope, observationIds: readonly string[]): Promise<SaidInCase> {
    const all = await this.each(scope, observationIds)
    const said = all.filter(({ by }) => by !== 'rule')
    const of = (wanted: (by: Said['by']) => boolean) => said.flatMap(({ by, texts }) => (wanted(by) ? texts.filter((text) => text !== '') : []))
    const ofPerson = of((by) => by === 'person')
    return {
      texts: [...of((by) => by !== 'person'), ...(ofPerson.length === 0 ? [] : [ofPerson.join('\n\n')])],
      dated: (timeZone) => said.flatMap(({ by, texts, value, at }) => {
        const written = at === undefined ? { writtenOn: null } : dayOf(at, timeZone)
        // the word of the agent itself is no word of a writer, but the person who reads it can have agreed to the day in it
        if (by === 'agent') return texts.map((text) => ({ text, writtenOn: null }))
        return value === undefined ? texts.map((text) => datedText(text, written)) : datedIn(value, written, timeZone)
      }),
      times: () => ({
        texts: said.flatMap(({ texts, value }) => (value === undefined ? texts : leavesOf(value).filter((text) => !isOfProgram(text)))),
        known: new Set(all.flatMap(({ value }) => momentsSaidIn(value))),
      }),
    }
  }

  /**
   * Everybody who reads the address of the others already: who stands in one mail or in one event that was read, and whom a person has named in one
   * breath. Each group by itself, in small letters.
   */
  async together(scope: RunScope, observationIds: readonly string[]): Promise<string[][]> {
    const groups: string[][] = []
    for await (const { by, texts, value } of this.said(scope, observationIds)) {
      if (by === 'person' || by === 'answer') groups.push(...texts.map(addressesInText).filter((group) => group.length > 1))
      else if (by === 'system' || by === 'others') groups.push(...togetherIn(value ?? texts.join('\n')))
    }
    return groups
  }

  /** Each thing that was said, with who has said it. */
  async each(scope: RunScope, observationIds: readonly string[]): Promise<Said[]> {
    const all: Said[] = []
    for await (const one of this.said(scope, observationIds)) all.push(one)
    return all
  }

  /** The same without what systems have answered. */
  async besidesSystems(scope: RunScope): Promise<string[]> {
    return (await this.inCase(scope, [])).texts
  }

  /**
   * What the case began with, as it came, and what people have said since, without what systems have answered or an agent has said. For who may know what: a
   * person who names somebody else's address has it.
   */
  async byOthers(scope: RunScope): Promise<{ began: Json[]; said: string[] }> {
    const began: Json[] = []
    const said: string[] = []
    for await (const { by, texts, value } of this.said(scope, [])) {
      if (by === 'others' && value !== undefined) began.push(value)
      else if (by === 'person' || by === 'answer' || by === 'others') said.push(...texts.filter((text) => text !== ''))
    }
    return { began, said }
  }

  /** What was said, as it came: for whoever asks who wrote what. The words of a person in a conversation are a text. */
  async values(scope: RunScope, observationIds: readonly string[]): Promise<Array<{ by: 'system' | 'person' | 'others'; value: Json }>> {
    const all: Array<{ by: 'system' | 'person' | 'others'; value: Json }> = []
    for await (const { by, texts, value } of this.said(scope, observationIds)) {
      if (by === 'person') all.push(...texts.map((text) => ({ by, value: text })))
      else if ((by === 'system' || by === 'others') && value !== undefined) all.push({ by, value })
    }
    return all
  }

  /** What is quickly read comes first. */
  private async *said(scope: RunScope, observationIds: readonly string[]): AsyncGenerator<Said> {
    const { store, keys, observations, files } = this.parts
    const { areaId, runId, caseId } = scope
    for (const answer of observationIds.length === 0 ? [] : await observations.answers(scope, observationIds)) if (answer && answer.tool.kind !== 'code') yield { by: 'system', texts: textsOf(answer.output), read: { tool: answer.tool, forPerson: answer.forPerson, at: answer.at }, ...(answer.output !== undefined && { value: answer.output }) }

    const { key, events, first, turns, given } = await store.inArea(areaId, async (tx) => {
      const { events, firstRunIds } = await listEventsOfFamily(tx, runId, ['rule.decided', 'question.asked', 'question.answered'])
      const first = []
      const turns = []
      for (const id of firstRunIds) {
        const [run, turn, start] = [await getRun(tx, id), await getTurnOfRun(tx, id), await startOfRun(tx, id)]
        if (run) first.push({ input: run.input, at: start?.happenedAt ?? run.createdAt })
        if (turn) turns.push({ runId: id, said: turn.said, saidAt: turn.saidAt, answered: turn.answered, isOutside: publicIdOf(turn.personId) !== null })
      }
      return { key: await readCaseKey(keys, tx, scope), events, first, turns, given: (await listFilesBehind(tx, runId)).filter(({ step }) => step === null) }
    }, 'gateway.said')
    const titles = new Map<string, string>()
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      if (event.type === 'question.asked') titles.set(event.questionId, event.title)
      if (event.type === 'rule.decided') yield { by: 'rule', texts: textsOf(event.output), value: event.output, about: event.rule }
      if (event.type === 'question.answered') {
        const about = titles.get(event.questionId)
        yield { by: 'answer', texts: textsOf(event.answer), value: event.answer, at: row.at, ...(event.person === null && { isOutside: true as const }), ...(about !== undefined && { about }) }
      }
    }
    for (const { input, at } of first) {
      const value = await store.load(areaId, input)
      yield { by: 'others', texts: textsOf(value), value, at }
    }
    for (const { runId: of, said, saidAt, answered, isOutside } of turns) {
      yield { by: 'person', texts: [(await this.talk.openSaid({ areaId, runId: of }, key, said))?.text ?? ''], at: saidAt, ...(isOutside && { isOutside: true as const }) }
      if (answered) yield { by: 'agent', texts: [(await this.talk.openAnswer({ areaId, runId: of }, key, answered))?.text ?? ''] }
    }
    for (const { id } of given) {
      const file = await files.read({ areaId, caseId }, id)
      if (file?.kind === 'text') yield { by: 'others', texts: [file.parts.map(({ text }) => text).join('\n')] }
    }
  }
}

/**
 * The texts of a value. An amount is a text in a package, so a number that stands there as a number counts something else. What somebody has written in
 * sentences is a text of its own: the system that gives "12.50" beside it writes its numbers in its own way, and the letter in its field in another one.
 */
export function textsOf(value: Json | undefined): string[] {
  const all = leavesOf(value)
  const values = all.filter((text) => !/\s/u.test(text))
  return [...all.filter((text) => /\s/u.test(text)), ...(values.length === 0 ? [] : [values.join('\n')])]
}
const leavesOf = (value: Json | undefined): string[] => (typeof value === 'string' ? (value.trim() === '' ? [] : [value.trim()]) : typeof value !== 'object' || value === null ? [] : Object.values(value).flatMap(leavesOf))
