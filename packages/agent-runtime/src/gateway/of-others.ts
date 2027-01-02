/**
 * The letter goes to Anna, and the account number in it is Ben's (#2215). Every number in it was read, and the address is right, so only the records say that it
 * is a mistake: an agent that looks through five orders takes a line of the wrong one. It hears that before its letter goes out, and can take the right one.
 * What it sends again all the same, and what a step of the workflow sends with the words of a model in it, a person reads first, with whose it is.
 * (docs/agents/of-somebody-else.md)
 */
import { canHoldOthers, ofSomebodyElse, type OfSomebodyElse } from '@nexgile/agent-spec/claims'
import { MOST_UNFINISHED, textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject, Observations, RunScope, SeenThrough, UnfinishedText } from '../contracts/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { getsIt, isLetter } from '../said-no/index.ts'
import { listEventsOfFamily, type Store, whoIsOurs } from '../store/index.ts'
import { saidOf } from './heard-first.ts'
import type { PreparedAction } from './release.ts'
import type { SaidAmounts } from './said-amounts.ts'

export const OF_SOMEBODY_ELSE = 'of_somebody_else'
/** So many answers are looked at, the last ones. */
const MOST_ANSWERS = 1_000

export interface OfOthersParts {
  store: Store
  keys: RuntimeKeys
  observations: Pick<Observations, 'answers'>
  said: Pick<SaidAmounts, 'byOthers'>
}
export interface OfOthersAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  /** With the signs of what is hidden, as the answers and the texts have them too. */
  input: JsonObject
  /** Every address in the input as it is. */
  addresses: readonly string[]
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** On what the action rests. */
  observationIds: readonly string[]
  /** What a read is called and what it reads. */
  nameOf: (read: SeenThrough) => string
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
  /** Addresses that the package names itself: there somebody has decided who reads what. */
  isNamed: (address: string) => boolean
  isAnswered: boolean
}
export interface OfOthers {
  all: OfSomebodyElse[]
  /** The agent has been told of each of them in this run, and sends them all the same. */
  isHeard: boolean
}

const GOES_OUT = /(?<!\p{L})(?:send\p{L}*|writes? to|repl(?:y|ies)|answer\p{L}*|respond\p{L}*|e?-?mails?|messages?|sms|letters?|notify|inform|tell|whatsapp|chat|antwort\p{L}*|schick\p{L}*|schreib\p{L}*|anschreiben|briefe?|nachricht(?:en)?|benachrichtig\p{L}*|mitteil\p{L}*|répon\p{L}*|envoy\p{L}*|courriels?|enviar|responder|mensajes?|correos?|rispond\p{L}*|invia\p{L}*|stuur\p{L}*|antwoord\p{L}*|berichten?)(?!\p{L})/iu
/** Nobody outside reads it, or a person does before it goes out. */
const STAYS = /(?<!\p{L})(?:internal\p{L}*|intern\p{L}{0,2}|notes?|notiz(?:en)?|vermerke?|drafts?|entw[uü]rfe?|brouillons?|borrador(?:es)?|bozz[ae]|concept)(?!\p{L})/iu
const wordsOf = ({ id, title }: Pick<PreparedAction, 'id' | 'title'>): string => `${id.replaceAll(/[-_]/gu, ' ')} ${title}`
/** Whether somebody reads what this action says: it goes to an address with a text, or it is called so. */
export function goesOut(tool: Pick<PreparedAction, 'id' | 'title'>, input: JsonObject): boolean {
  const called = wordsOf(tool)
  return !STAYS.test(called) && (GOES_OUT.test(called) || (isLetter(input) && hasReceiver(input, [])))
}
const hasReceiver = (value: Json, path: readonly string[]): boolean =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).some(([name, one]) => hasReceiver(one, Array.isArray(value) ? path : [...path, name]))
    : typeof value === 'string' && value.includes('@') && getsIt({ path, inList: false })

export class LettersOfOthers {
  constructor(private readonly parts: OfOthersParts) {}

  /** Null: nothing in it belongs to somebody else, as far as the records say it. */
  async look(asked: OfOthersAsked): Promise<OfOthers | null> {
    const { scope, tool, input, addresses, fields, observationIds, isAnswered } = asked
    if (!goesOut(tool, input)) return null
    const { texts: all } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const texts = fields === undefined ? all : all.filter(({ path }) => fields.includes(path.split('/')[1] ?? ''))
    if (!canHoldOthers(texts, input) || (addresses.length > 0 && addresses.some(asked.isNamed))) return null

    const last = observationIds.slice(-MOST_ANSWERS)
    const answers = (last.length === 0 ? [] : await this.parts.observations.answers(scope, last)).flatMap((answer) =>
      answer && answer.tool.kind !== 'code' ? [{ tool: asked.nameOf(answer.tool), input: answer.input, output: answer.output, isTheirs: asked.isTheirs(answer.tool, answer.forPerson) }] : [])
    const { began, said } = await this.parts.said.byOthers(scope)
    if (answers.length === 0 && began.length === 0) return null
    const ours = await this.parts.store.inArea(scope.areaId, (tx) => whoIsOurs(tx, addresses), 'gateway.ours')
    if (addresses.some((address) => ours.includes(address.toLowerCase()) || ours.includes(address.slice(address.lastIndexOf('@')).toLowerCase()))) return null
    // a field that holds nothing else is a form and no letter
    const found = ofSomebodyElse({ texts, input, answers, began, said, ours }).filter(({ path, written }) => texts.some((text) => text.path === path && text.text.trim() !== written))
    return found.length === 0 ? null : { all: found, isHeard: !isAnswered && (await this.isHeard(asked, found)) }
  }

  /** Whether this run, or one above it, was told of each of these before. */
  private async isHeard({ scope, requestKey }: OfOthersAsked, all: readonly OfSomebodyElse[]): Promise<boolean> {
    const { store, keys } = this.parts
    const { areaId, runId } = scope
    const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), events: (await listEventsOfFamily(tx, runId, ['action.refused'])).events }), 'gateway.heard')
    const heard = new Set<string>()
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      // the same request comes again after a restart, and hears the same again
      if (event.type !== 'action.refused' || (row.runId === runId && event.requestKey === requestKey)) continue
      for (const details of saidOf(event.problem, OF_SOMEBODY_ELSE)) for (const written of writtenIn(details)) heard.add(written)
    }
    return all.every(({ written }) => heard.has(written))
  }
}

/** What the record keeps of it, by which it is known the next time. */
export const othersDetails = (all: readonly OfSomebodyElse[]): JsonObject => ({ written: [...new Set(all.map(({ written }) => written))] })
function writtenIn(details: Json | undefined): string[] {
  const written = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.written : null
  return Array.isArray(written) ? written.filter((one) => typeof one === 'string') : []
}

/** What a person reads of it, beside what nobody has finished. `isForOthers`: whoever decides may read whose it is. */
export const asUnfinished = ({ all }: OfOthers): UnfinishedText[] => all.slice(0, MOST_UNFINISHED).map(({ path, written, whose }) => ({ kind: 'of_another', path, written, ...(whose !== null && whose !== '' && { read: whose }) }))

const KINDS: Readonly<Record<OfSomebodyElse['kind'], string>> = { name: 'the name', address: 'the address', mail: 'the email address', phone: 'the telephone number', account: 'the account', number: 'the number', amount: 'the amount' }
/** What an agent hears before a person is asked. It has read all of it itself. */
export function tellOfOthers(all: readonly OfSomebodyElse[]): string {
  const lines = all.map(({ path, written, kind, whose }) => `- "${path.slice(1)}" has ${KINDS[kind]} “${written}”, and you have read it at ${whose === null || whose === '' ? 'somebody else' : whose} alone`)
  return `This goes to somebody, and something in it belongs to somebody else:\n${lines.join('\n')}\nNothing has happened. Look whose record you have taken it from, and take it from the record of whoever gets this. What is not about them, leave out, and do not say whose it was. When it is right that they read it, ask for the same again: then a person decides.`
}
