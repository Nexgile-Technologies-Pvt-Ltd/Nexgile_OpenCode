/**
 * Where an amount of money comes from (SBX-3). A program that an agent has written may work out any number, so money that an action moves has to be
 * said by somebody else too: by a system that was read, by a rule, by a file of the case, or by a person. Where nobody has said it, a person is
 * asked every time, whatever the package says.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { CaseFiles } from '../agent-step/index.ts'
import type { Json, Observations, RunScope } from '../contracts/index.ts'
import { TalkTexts } from '../conversations/texts.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { getRun, getTurnOfRun, listEventsOfFamily, listFilesBehind, type Store } from '../store/index.ts'
import { plain } from './amounts.ts'

/** The amounts of money in an input, as their schema says it, each in its shortest form. */
export function moneyIn(schema: DataSchema, value: Json | undefined): string[] {
  if (value === undefined || value === null) return []
  if (schema.type === 'string') return (schema.currency !== undefined || schema.currency_field !== undefined) && typeof value === 'string' ? [sizeOf(value)] : []
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one) => moneyIn(schema.items, one)) : []
  if (schema.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(schema.properties).flatMap(([name, field]) => (Object.hasOwn(value, name) ? moneyIn(field, value[name]) : []))
}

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

export class SaidAmounts {
  private readonly texts: TalkTexts

  constructor(private readonly parts: SaidAmountsParts) {
    this.texts = new TalkTexts(parts.store.objects)
  }

  /** Those of `amounts` that nobody has said but a program of an agent. `observationIds`: on what the action rests. */
  async unsaid(scope: RunScope, observationIds: readonly string[], amounts: readonly string[]): Promise<string[]> {
    let left = [...new Set(amounts)]
    for await (const text of this.said(scope, observationIds)) {
      if (left.length === 0) break
      const said = numbersIn(text)
      left = left.filter((amount) => !said.has(amount))
    }
    return left
  }

  /** What is quickly read comes first. */
  private async *said(scope: RunScope, observationIds: readonly string[]): AsyncGenerator<string> {
    const { store, keys, observations, files } = this.parts
    const { areaId, runId, caseId } = scope
    for (const answer of await observations.answers(scope, observationIds)) if (answer && answer.tool.kind !== 'code') yield wordsOf(answer.output)

    const { key, events, first, turns, given } = await store.inArea(areaId, async (tx) => {
      const { events, firstRunIds } = await listEventsOfFamily(tx, runId, ['rule.decided', 'question.answered'])
      const first = []
      const turns = []
      for (const id of firstRunIds) {
        const [run, turn] = [await getRun(tx, id), await getTurnOfRun(tx, id)]
        if (run) first.push(run.input)
        if (turn) turns.push({ runId: id, said: turn.said })
      }
      return { key: await readCaseKey(keys, tx, scope), events, first, turns, given: (await listFilesBehind(tx, runId)).filter(({ step }) => step === null) }
    }, 'gateway.said')
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      if (event.type === 'rule.decided') yield wordsOf(event.output)
      if (event.type === 'question.answered' && event.person !== null) yield wordsOf(event.answer)
    }
    for (const input of first) yield wordsOf(await store.load(areaId, input))
    for (const { runId: of, said } of turns) yield (await this.texts.openSaid({ areaId, runId: of }, key, said))?.text ?? ''
    for (const { id } of given) {
      const file = await files.read({ areaId, caseId }, id)
      if (file?.kind === 'text') yield file.parts.map(({ text }) => text).join('\n')
    }
  }
}

/** The texts of a value. An amount is a text in a package, so a number that stands there as a number counts something else. */
const wordsOf = (value: Json | undefined): string =>
  typeof value === 'string' ? value : typeof value !== 'object' || value === null ? '' : Object.values(value).map(wordsOf).filter((words) => words !== '').join('\n')
