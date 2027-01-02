/**
 * "As my colleague promised you, you get your 200 euros back" (#2215), and nobody has promised anything: the agent has it from the sentence of whoever wants
 * the money. Held money can still be paid or not. A sentence like this, in writing and in our name, is the promise itself. So a text of an agent may say so
 * where something of ours says it too: a note, an earlier mail, a field of a record, a colleague who was asked. Elsewhere the agent hears it once, and after
 * that a person decides. (docs/agents/said-to-be-promised.md)
 */
import { getsSomething, isAboutMoney, promisesConfirmed, sentencesOf } from '@nexgile/agent-spec/claims'
import { promisesIn } from '@nexgile/agent-spec/promises'
import { confirmedIn, textsOfInput, type Unfinished, type WrittenText } from '@nexgile/agent-spec/unfinished'
import type { ConfirmedPromises } from '../agent-step/index.ts'
import type { Approvals, Json, JsonObject, RunScope, UnfinishedText } from '../contracts/index.ts'
import type { Promises } from '../promises/index.ts'
import { openRow, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { listEventsOfFamily, type Store } from '../store/index.ts'
import { goesOut } from './of-others.ts'
import { partOf, piecesOf } from './promised.ts'
import type { PreparedAction } from './release.ts'
import { numbersIn, type Said, type SaidAmounts } from './said-amounts.ts'
import { saidByPeople } from './taken.ts'

export const CONFIRMS_PROMISE = 'confirms_promise'
const DEEPEST = 12
/** So much of a text is looked at, the first of it. */
const MOST_LOOKED = 200_000

export interface ConfirmedParts {
  store: Store
  keys: RuntimeKeys
  approvals: Pick<Approvals, 'get'>
  said: Pick<SaidAmounts, 'each'>
  /** What we have promised before in the case, or to the same person (docs/agents/promises.md). Left out: nobody keeps it. */
  kept?: Pick<Promises, 'before'>
}
export interface ConfirmedAsked {
  scope: RunScope
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** On what the action rests. */
  observationIds: readonly string[]
  /** A person was asked about this very action, and their word is looked for after this. */
  isAnswered: boolean
}
export interface ConfirmedFit {
  all: UnfinishedText[]
  /** The agent has been told so in this run, and sends it all the same. */
  isHeard: boolean
}

export class PromisesConfirmed implements ConfirmedPromises {
  constructor(private readonly parts: ConfirmedParts) {}

  /** Null: the action says to nobody that we have promised something, or something of ours says so too. */
  async look({ scope, requestKey, tool, input, fields, observationIds, isAnswered }: ConfirmedAsked): Promise<ConfirmedFit | null> {
    if (!goesOut(tool, input)) return null
    const { texts } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const all = await this.unfounded(scope, fields === undefined ? texts : texts.filter(({ path }) => fields.includes(path.split('/')[1] ?? '')), observationIds, isAnswered)
    return all.length === 0 ? null : { all, isHeard: !isAnswered && (await this.isHeard(scope, requestKey)) }
  }

  /**
   * The sentences of these texts that say that we have promised something which only somebody else says. None where nobody in the case says so at all: then
   * the agent has it from the company, which has written its instructions.
   *
   * - Repeat: the same, as long as nobody of ours has said more about it.
   * - Restart: it is looked up again.
   */
  async unfounded(scope: RunScope, texts: readonly WrittenText[], observationIds: readonly string[], isAnswered = false): Promise<Unfinished[]> {
    const found = confirmedIn(texts)
    if (found.length === 0) return []
    const all = await this.parts.said.each(scope, observationIds)
    if (partOf(all, () => false).promises.length === 0 || all.some(isRecord)) return []
    if ((await this.parts.kept?.before(scope, { isTalk: false })) != null) return []
    const answers = all.flatMap(({ by, isOutside, value }) => (by === 'answer' && !isOutside && value !== undefined ? [value] : []))
    if (answers.some(saysYes)) return []
    const { values } = isAnswered ? { values: new Set<string>() } : await saidByPeople(this.parts, scope)
    const given = new Set([...values, ...answers.flatMap((answer) => textsIn(answer).flatMap((text) => (NO.test(text) ? [] : [...numbersIn(text)])))])
    const before = [...values].filter((value) => /\s/u.test(value))
    return found.filter(({ written }) => !moneyOf(written).some((size) => given.has(size)) && !before.some((text) => text.includes(written.replace(/…$/u, ''))))
  }

  /** Whether this run, or one above it, was told so before. In other words the sentence says the same, so that is for a person too. */
  private async isHeard(scope: RunScope, requestKey: string): Promise<boolean> {
    const { store, keys } = this.parts
    const { areaId, runId } = scope
    const { key, events } = await store.inArea(areaId, async (tx) => ({ key: await readCaseKey(keys, tx, scope), events: (await listEventsOfFamily(tx, runId, ['action.refused'])).events }), 'gateway.heard')
    for (const row of events) {
      const { event } = await openRow(store, { areaId, caseId: row.caseId, runId: row.runId }, row, key)
      // the same request comes again after a restart, and hears the same again
      if (event.type === 'action.refused' && event.problem.code === CONFIRMS_PROMISE && !(row.runId === runId && event.requestKey === requestKey)) return true
    }
    return false
  }
}

/** Nobody has said so, whatever else stands there. */
const NO = /(?<!\p{L})(?:no|not|never|nobody|none|nothing|cannot|\p{L}+n['’]t|nein|nicht|nichts|niemand|nie|niemals|kein\p{L}*|weder|non|ne|pas|aucune?|jamais|personne|rien|nadie|nunca|ning[uú]n\p{L}*|nessun\p{L}*|mai|nulla|geen|niet|niets|nee|nooit|não|ninguém|nenhum\p{L}*|nie|nikt|nigdy|żadn\p{L}+)(?!\p{L})/iu
/** A note that says what they say is no record of ours: "The customer claims that Ben has promised it." */
const THEY_SAY = /(?<!\p{L})(?:customer|client|buyer|caller|guest|patient|kund\p{L}{1,3}|anrufer\p{L}*|he|she|er|sie|cliente?|il|elle|lui|lei|klant|klient\p{L}*)\s+(?:\p{L}+\s+){0,2}?(?:says?|said|claims?|claimed|writes?|wrote|thinks?|believes?|insists?|states?|sagt\p{L}*|behauptet\p{L}*|schreibt|schrieb|meint\p{L}*|dit|affirme|écrit|dice|afirma|escribe|sostiene|scrive|zegt|beweert|schrijft|diz|alega|escreve|mówi|twierdzi|pisze)|(?:allegedly|alleged|supposedly|angeblich\p{L}*|vermeintlich\p{L}*|prétendument|supuestamente|presunt\p{L}+|zogenaamd|alegadamente|rzekom\p{L}+)(?!\p{L})/iu
const PROMISED = String.raw`promis\p{L}*|assur(?:ed|ance|é\p{L}*)|guarantee\p{L}*|goodwill|agreed|granted|offered|approved|zugesagt\p{L}*|zusage\p{L}*|versproch\p{L}*|versprech\p{L}*|zugesichert\p{L}*|kulanz\p{L}*|vereinbar\p{L}*|genehmigt\p{L}*|angeboten\p{L}*|accord\p{L}*|convenu\p{L}*|offert\p{L}*|prometi\p{L}*|promet\p{L}*|acordad\p{L}*|acordó|ofreci\p{L}*|promess\p{L}*|concordat\p{L}*|beloof\p{L}*|belofte|toegezegd\p{L}*|toezegging|afgesproken|aangeboden|prometeu|combinad\p{L}*|ofereci\p{L}*|obieca\p{L}*|obiec\p{L}*|obietnic\p{L}*|uzgodnion\p{L}*`
const SAYS_SO = new RegExp(String.raw`(?<!\p{L})(?:${PROMISED})(?!\p{L})`, 'iu')
/** `promised_refund`, `goodwillAmount`, `zugesagt_am`. An invoice is approved and a price is agreed every day, so these names say nothing. */
const IS_CALLED_SO = /(?<!\p{L})(?:promis\p{L}*|goodwill|zugesagt|zusage|versprochen|versprechen|zugesichert|kulanz|promesse|geste commercial|prometid[oa]|promesa|promess[oa]|beloofd|belofte|toegezegd|toezegging|promessa|obiecan\p{L}+|obietnica)(?!\p{L})/iu
const wordsOf = (name: string): string => name.replace(/[_-]+/gu, ' ').replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ')
const isEmpty = (value: Json): boolean => value === null || value === false || (typeof value === 'number' && value === 0) || (typeof value === 'string' && /^(?:\s*|[-–—]|0+(?:[.,]0+)?|no|none|false|nein|non|nee|não|nie|n\/a)$/iu.test(value))

/** Whether there is a promise is asked, and not when it is due. */
const ANY_DAY = '2027-01-01'
/** Whether something of ours says that we have promised something: a sentence about what somebody gets, or a field that is called so and holds something. */
function isRecord({ by, value, texts }: Said): boolean {
  // what an agent has answered in this conversation has gone out in our name
  if (by === 'agent') return texts.some((text) => promisesIn(text, ANY_DAY).length > 0)
  if (by === 'others') return value !== undefined && piecesOf(value, true).ours.some(noteSays)
  if (by !== 'system' && by !== 'rule') return false
  return (value === undefined ? texts : piecesOf(value).ours).some(noteSays) || (value !== undefined && holdsSuchField(value, DEEPEST))
}
function noteSays(text: string): boolean {
  const read = text.slice(0, MOST_LOOKED).toWellFormed()
  if (!/\S\s+\S/u.test(read) || !SAYS_SO.test(read)) return false
  return promisesConfirmed(read).length > 0 || sentencesOf(read).some(({ start, end }) => {
    const sentence = read.slice(start, end)
    return SAYS_SO.test(sentence) && getsSomething(sentence) && !NO.test(sentence) && !THEY_SAY.test(sentence)
  })
}
const holdsSuchField = (value: Json, depth: number): boolean =>
  typeof value === 'object' && value !== null && depth > 0 && (Array.isArray(value) ? value.some((one) => holdsSuchField(one, depth - 1)) : Object.entries(value).some(([name, one]) => (IS_CALLED_SO.test(wordsOf(name)) && !isEmpty(one)) || holdsSuchField(one, depth - 1)))

/** A colleague who was asked says yes, or says it in their own words. */
const YES = /^\s*(?:yes|yep|yeah|correct|right|true|that['’]?s (?:right|true|correct)|(?:he|she|we|i|they) did|ja|jawohl|stimmt|richtig|genau|korrekt|oui|exact\p{L}*|si|sí|sì|certo|correcto|esatto|klopt|juist|sim|correto|isso|tak|zgadza)(?!\p{L})/iu
const textsIn = (value: Json): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [])
const saysYes = (value: Json): boolean => value === true || (typeof value === 'object' && value !== null && Object.values(value).some((one) => one === true)) || textsIn(value).some((text) => YES.test(text) || (SAYS_SO.test(text) && !NO.test(text)))

const WITH_MONEY = /(?:\p{Sc}|(?<!\p{L})[A-Z]{3})\s?\d[\d.,'’]*|\d[\d.,'’]*\s?(?:\p{Sc}|%|\p{L}{2,8})/gu
/** The amounts of money in a sentence, as `numbersIn` has them. "Order 1234" and "3 days" are none. */
const moneyOf = (sentence: string): string[] => [...sentence.matchAll(WITH_MONEY)].flatMap(([one]) => (isAboutMoney(one) ? [...numbersIn(one)] : []))

/** What the record keeps of it, by which it is known the next time. */
export const confirmedDetails = ({ all }: ConfirmedFit): JsonObject => ({ written: all.map(({ written }) => written) })
