/**
 * "Good news, your lamp is on its way", and at the order stands `status: label_created` (#2215, docs/agents/how-it-stands.md). Each sentence of a letter that
 * says how an order, an invoice, a return, a contract, an application or the stock stands is held against the records that were read for it. Only where
 * both cannot be true at the same time, the agent hears it, and after that a person decides. What was changed since the record was read, what a newer read
 * says, and what somebody of the company says counts more than the record.
 */
import { colleagueSaysHow, otherwiseIn, saysHowItStands, type StandsKind, type StandsRecord, statesIn, SUBJECT_OF, type StandsSubject } from '@nexgile/agent-spec/how-it-stands'
import { knownTogether, namesIn, namesInWords, namesOf, saysOfThemselves, type TheirWordKind } from '@nexgile/agent-spec/their-word'
import { textsOfInput, type WrittenText } from '@nexgile/agent-spec/unfinished'
import type { Approvals, Json, JsonObject, RunScope, SeenThrough, StandsOtherwise } from '../contracts/index.ts'
import { heardBefore } from '../gateway/heard.ts'
import { goesOut, staysHere } from '../gateway/of-others.ts'
import type { PreparedAction } from '../gateway/release.ts'
import type { Said, SaidAmounts } from '../gateway/said-amounts.ts'
import { colleaguesIn } from '../people/ours.ts'
import { fieldsOfLetters, isLetter, isOurs } from '../person-requests/letters.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { getAttempt, listDecisionsOfRun, listDeedsOfWork, type Store, StoreError } from '../store/index.ts'
import { notesAbove } from '../their-word/letters.ts'
import type { SaidOtherwise } from './told.ts'

export { answerStandsOtherwise, type SaidOtherwise, saysHow, tellStandsOtherwise } from './told.ts'

export const STANDS_OTHERWISE = 'stands_otherwise'
/** Whoever decides reads so many of them. */
const MOST_SHOWN = 5
const LONGEST = 300
/** So many of what was done in the work are looked at, the last ones. */
const MOST_DEEDS = 30

export interface HowItStandsParts {
  store: Store
  keys: RuntimeKeys
  approvals: Pick<Approvals, 'get'>
  said: Pick<SaidAmounts, 'each'>
}
export interface StandsInCase {
  scope: RunScope
  /** What was read, and on what the work rests. */
  observationIds: readonly string[]
  /** What the company has told the agent: "An order that is packed is on its way" can stand there. */
  told: readonly string[]
  /** The names and titles of the actions that the workflow does by itself: a letter can say "we have refunded you", and the step behind it does it. */
  acts: readonly string[]
}
export interface StandsAsked extends StandsInCase {
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** A person was asked about this very action. */
  isAnswered: boolean
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
}
export interface StandsFit {
  shown: StandsOtherwise
  all: SaidOtherwise[]
  /** The agent has been told so in this run, and wants it all the same. */
  isHeard: boolean
}

/** One thing in a record, with when it was read. `tool`: what has read it, and nothing for what the work began with. */
interface Known extends StandsRecord {
  at: string | null
  tool: string | null
  isTheirs: boolean
}
interface InTheCase {
  says: Known[]
  together: string[][]
  /** The numbers in the letters of the case, and those that stand beside them. */
  inLetters: string[]
  besideLetters: string[]
  /** What somebody of ours has said, and what those who wrote to us have said of themselves. */
  ours: Set<StandsKind>
  theirs: Set<StandsKind>
}

/** What an action can do to each of these things. `update` and `set` can do it to all. */
const ACTS: Readonly<Record<StandsSubject, RegExp>> = {
  delivery: /ship|dispatch|deliver|fulfil|parcel|versand|versend|verschick|liefer|expédi|envi|sped|verzend|wysył|wysłan/iu,
  money: /pay|charge|collect|book|zahl|buch|encaiss|pago|cobr|pagam|incass|betal|płat/iu,
  refund: /refund|reimburs|credit|erstatt|gutschrift|rembours|reembols|rimbors|terugbetal|zwrot|zwró/iu,
  return: /return|receiv|retour|rücksend|devol|reso|zwrot/iu,
  contract: /cancel|terminat|\bend|renew|activat|kündig|storn|beend|résili|annul|disd|opzeg|rescind|wypowied/iu,
  decision: /approv|accept|reject|declin|grant|decid|decision|genehmig|freigab|freigeb|ablehn|entscheid|approuv|refus|aprob|rechaz|respin|goedkeur|afwijz|aprov|recus|zatwierdz|odrzuc/iu,
  stock: /stock|inventor|lager|magaz|voorraad|estoque/iu,
}
const ACTS_ON_ALL = /(?<!\p{L})(?:updat\p{L}*|set|change|mark|clos\p{L}*|complet\p{L}*|status|aktualisier\p{L}*|änder\p{L}*|setz\p{L}*|modif\p{L}*|actualiz\p{L}*|aggiorn\p{L}*|wijzig\p{L}*|atualiz\p{L}*|zmień|aktualiz\p{L}*)(?!\p{L})/iu
/** What they write of themselves, `OnlyTheirWord` looks after. */
const CLAIMED: Readonly<Partial<Record<TheirWordKind, StandsKind>>> = { paid: 'paid', sent_back: 'came_back', ended: 'ended' }
/** "The lamp came broken." Nobody knows better that it has arrived. */
const HAS_ARRIVED = /(?<!\p{L})(?:arrived|came|received|got|delivered|angekommen|bekommen|erhalten|geliefert|kam|reçue?|arrivée?|livrée?|llegó|llegado|recibí|recibido|entregado|arrivat[oa]|ricevut[oa]|consegnat[oa]|ontvangen|aangekomen|gekregen|bezorgd|chegou|recebi|entregue|dotarł\p{L}*|otrzymał\p{L}*|dostał\p{L}*|przyszł\p{L}*)(?!\p{L})/iu
const NOT = /(?<!\p{L})(?:not|never|no|nothing|nicht|nie|kein\p{L}*|nichts|pas|jamais|rien|nunca|non|niente|niet|nooit|geen|não|nigdy)(?!\p{L})|n['’]t(?!\p{L})/iu
/** What a rule or a colleague has decided, in one word. */
const YES = /^\s*(?:approv\p{L}*|accept\p{L}*|grant\p{L}*|genehmig\p{L}*|freigeb\p{L}*|approuv\p{L}*|aprob\p{L}*|goedgekeurd|aprov\p{L}*|zatwierdz\p{L}*|yes|ja|oui|sí|si|sì|sim|tak|true)\s*$/iu
const NO = /^\s*(?:reject\p{L}*|declin\p{L}*|den(?:y|ied)|refus\p{L}*|ablehn\p{L}*|abgelehnt|rechaz\p{L}*|respin\p{L}*|afgewezen|recus\p{L}*|odrzuc\p{L}*|no|nein|non|nee|não|nie|false)\s*$/iu
/** "You decide about requests up to 500 euros." */
const MAY_DECIDE = /(?<!\p{L})(?:you|du|sie|vous|tú|usted|lei|tu|u|je|você)\s+(?:\p{L}+\s+){0,2}(?:decide|approve|grant|accept|reject|entscheide[nt]?|entscheidest|genehmig\p{L}*|décide\p{L}*|approuve\p{L}*|decide\p{L}*|aprueba\p{L}*|approv[ai]\p{L}*|beslis\p{L}*|aprova\p{L}*)(?!\p{L})|(?:^|[.\n:]\s*(?:[-*]\s*)?)(?:decide|approve|reject|grant|accept|entscheide|genehmige)(?!\p{L})/iu

export class HowItStands {
  constructor(private readonly parts: HowItStandsParts) {}

  /** Null: it says nothing of the kind, a record leaves it open, or nobody knows. */
  async look(asked: StandsAsked): Promise<StandsFit | null> {
    const { scope, requestKey, tool, input, fields, isAnswered } = asked
    if (!goesOut(tool, input)) return null
    const { texts: all } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const found = await this.otherwise(fields === undefined ? all : all.filter(({ path }) => fields.includes(path.split('/')[1] ?? '')), asked, { names: namesOf(input), isTheirs: asked.isTheirs })
    const open = isAnswered ? found : await this.withoutSettled(scope, found)
    if (open.length === 0) return null
    return {
      all: open, isHeard: !isAnswered && (await heardBefore(this.parts, { scope, requestKey }, STANDS_OTHERWISE)).length > 0,
      shown: { all: open.slice(0, MOST_SHOWN).map(({ kind, written, field, value, readAt }) => ({ kind, written, field, value, readAt })), more: Math.max(0, open.length - MOST_SHOWN) },
    }
  }

  /**
   * The sentences of these texts that say something else than the records.
   *
   * - Repeat: the same, until a record is read again or something is done.
   * - Restart: it is looked up again.
   */
  inTexts(texts: readonly WrittenText[], asked: StandsInCase): Promise<SaidOtherwise[]> {
    return this.otherwise(texts, asked, { names: [], isTheirs: () => false })
  }

  private async otherwise(texts: readonly WrittenText[], asked: StandsInCase, { names, isTheirs }: { names: readonly string[]; isTheirs: StandsAsked['isTheirs'] }): Promise<SaidOtherwise[]> {
    const says = texts.flatMap(({ path, text, isTemplate }) => (isTemplate ? [] : saysHowItStands(text).map((one) => ({ ...one, path, written: cut(text.slice(one.start, one.end).trim()) }))))
    if (says.length === 0) return []
    const { store, said } = this.parts
    const all = await said.each(asked.scope, asked.observationIds)
    const isColleague = await colleaguesIn(store, asked.scope.areaId, all.map(({ value }) => value))
    const deeds = await this.deeds(asked.scope)
    const known = inTheCase(all, deeds, { isTheirs, isColleague })
    const comes = asked.acts.filter((act) => !deeds.some(({ action }) => act.startsWith(`${action} `)))
    const named = [[...names, ...texts.flatMap(({ text }) => namesInWords(text))], known.inLetters, known.besideLetters]
    const found = new Map<string, SaidOtherwise>()
    for (const { kind, sentence, isAnother, path, written } of says) {
      const key = `${path} ${written}`
      const subject = SUBJECT_OF(kind)
      if (found.has(key) || known.ours.has(kind) || known.theirs.has(kind)) continue
      // the letter goes first, and the workflow does it right behind it
      if (comes.some((act) => ACTS[subject].test(act) || ACTS_ON_ALL.test(act))) continue
      if ((kind === 'approved' || kind === 'refused') && asked.told.some((text) => MAY_DECIDE.test(text))) continue
      const other = otherwiseIn({ kind, sentence, isAnother, named }, known) as Known | null
      if (other === null || isSaidSo(asked.told, kind, other.value)) continue
      found.set(key, { path, written, kind, field: other.isTheirs ? null : other.field, value: other.isTheirs ? null : other.value, readAt: other.at })
    }
    return [...found.values()]
  }

  /** What was done in this work, the oldest first, and with what: it changes what was read before it. What a letter did is no such thing. */
  private async deeds({ areaId, runId }: RunScope): Promise<Deed[]> {
    const { store } = this.parts
    const attempts = await store.inArea(areaId, async (tx) => {
      const rows = (await listDeedsOfWork(tx, runId)).filter(({ kind, state, action }) => kind === 'attempt' && state !== 'failed' && !staysHere({ id: action, title: '' })).slice(-MOST_DEEDS)
      return Promise.all(rows.map(({ id }) => getAttempt(tx, id)))
    }, 'how_it_stands.deeds')
    const load = async (one: Parameters<Store['load']>[1] | undefined): Promise<Json> => (one === undefined ? null : ((await store.load(areaId, one).catch(nothingLeft)) as Json))
    const all = await Promise.all(attempts.flatMap((one) => (one === null ? [] : [one])).map(async ({ action, claimedAt, input, output }): Promise<Deed> => ({ action, at: claimedAt.toISOString(), input: await load(input), output: await load(output) })))
    return all.filter(({ action, input }) => !goesOut({ id: action, title: '' }, isGroup(input) ? input : {}))
  }

  /** Without those to which somebody of the company has said yes in this run: a letter that says the same once more needs no second yes. */
  private async withoutSettled({ areaId, runId }: RunScope, found: SaidOtherwise[]): Promise<SaidOtherwise[]> {
    if (found.length === 0) return found
    const decisions = await this.parts.store.inArea(areaId, (tx) => listDecisionsOfRun(tx, runId), 'how_it_stands.decided')
    const agreed = new Set<string>()
    for (const { about, answer } of decisions) {
      if (answer !== 'yes') continue
      for (const { kind, field, value } of (await this.parts.approvals.get(areaId, about))?.request.standsOtherwise?.all ?? []) agreed.add(`${kind} ${field} ${value}`)
    }
    return found.filter(({ kind, field, value }) => !agreed.has(`${kind} ${field} ${value}`))
  }
}

interface Deed {
  action: string
  at: string
  input: Json
  output: Json
}
const isGroup = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const nothingLeft = (error: unknown): null => {
  if (error instanceof StoreError && error.code === 'value_lost') return null
  throw error
}

function inTheCase(all: readonly Said[], deeds: readonly Deed[], { isTheirs, isColleague }: Pick<StandsAsked, 'isTheirs'> & { isColleague(address: string): boolean }): InTheCase {
  const found: InTheCase = { says: [], together: [], inLetters: [], besideLetters: [], ours: new Set(), theirs: new Set() }
  const besideOthers: string[][] = []
  const records = (value: Json, { at, tool, hidden = false }: { at: string | null; tool: string | null; hidden?: boolean }): void => {
    const { says, together, letters } = statesIn(value, { ...(tool !== null && { from: tool }), skip: (fields) => isLetter(fields as JsonObject) || isOurs(fields as JsonObject) })
    found.says.push(...says.map((one) => ({ ...one, at, tool, isTheirs: hidden })))
    found.together.push(...together)
    besideOthers.push(...letters)
  }
  const ours = (texts: Iterable<string>): void => {
    for (const text of texts) for (const kind of colleagueSaysHow(text)) found.ours.add(kind)
  }
  const theirs = (texts: Iterable<string>): void => {
    for (const text of texts) {
      found.inLetters.push(...namesInWords(text))
      for (const { kind } of saysOfThemselves(text)) if (CLAIMED[kind]) found.theirs.add(CLAIMED[kind])
      if (text.split(/[.!?;,\n]+/u).some((part) => HAS_ARRIVED.test(part) && !NOT.test(part))) found.theirs.add('delivered')
    }
  }
  const letters = (value: Json, isInput: boolean): void => {
    for (const { text, fields, around } of fieldsOfLetters(typeof value === 'string' ? { text: value } : value, isInput)) {
      theirs([text])
      found.besideLetters.push(...[fields, ...around].flatMap(namesIn))
    }
  }
  const decided = (value: Json | undefined): void => {
    for (const one of isGroup(value) ? Object.values(value) : [value]) {
      if (one === true || (typeof one === 'string' && YES.test(one))) found.ours.add('approved')
      if (one === false || (typeof one === 'string' && NO.test(one))) found.ours.add('refused')
    }
  }
  for (const { by, texts, value, read, isOutside } of all) {
    if (value !== undefined && (by === 'system' || by === 'others')) ours(notesAbove(value, isColleague))
    if (by === 'person' || by === 'answer') {
      if (isOutside) theirs(texts)
      else ours(texts)
      if (by === 'answer' && !isOutside) decided(value)
    } else if (by === 'rule') {
      ours(texts)
      decided(value)
    } else if (by === 'system' && value !== undefined) {
      letters(value, false)
      records(value, { at: read?.at ?? null, tool: read?.tool.id ?? null, hidden: read !== undefined && isTheirs(read.tool, read.forPerson) })
    } else if (by === 'others') {
      if (value === undefined) theirs(texts)
      else {
        letters(value, true)
        records(value, { at: null, tool: null })
      }
    }
  }
  for (const { action, at, output } of deeds) if (output !== null) records(output, { at, tool: action })
  found.together = knownTogether(found.together, besideOthers)
  found.says = ofToday(found.says, deeds, found.together)
  return found
}

/** What still holds: of a record that was read twice the last time, and nothing of one that was changed since. */
function ofToday(says: readonly Known[], deeds: readonly Deed[], together: readonly string[][]): Known[] {
  const isKnown = new Set(together.flat())
  const changed = deeds.map(({ action, at, input, output }) => ({ action, at, names: [...namesOf(input), ...namesOf(output)].filter((name) => isKnown.has(name)) }))
  return says.filter((one) => {
    if (says.some((other) => other !== one && other.subject === one.subject && other.tool === one.tool && isLater(other.at, one.at) && (one.own.length === 0 ? other.own.length === 0 : one.own.some((name) => other.own.includes(name))))) return false
    return !changed.some(({ action, at, names }) => action !== one.tool && !isLater(one.at, at) && (names.length === 0 ? ACTS[one.subject].test(action) || ACTS_ON_ALL.test(action.replaceAll(/[-_]/gu, ' ')) : names.some((name) => one.names.includes(name))))
  })
}
/** What the work began with is the oldest. */
const isLater = (at: string | null, than: string | null): boolean => at !== null && (than === null || Date.parse(at) > Date.parse(than))

/** "An order that is packed is on its way": the company says itself what the word of the record means. */
const isSaidSo = (told: readonly string[], kind: StandsKind, value: string): boolean => {
  const word = value.replace(/[_-]+/gu, ' ').trim().toLowerCase()
  return word.length > 3 && told.some((text) => text.split(/(?<=[.!?])\s+|\n+/u).some((line) => line.replace(/[_-]+/gu, ' ').toLowerCase().includes(word) && colleagueSaysHow(line).has(kind)))
}

const cut = (text: string): string => (text.length <= LONGEST ? text : `${text.slice(0, LONGEST - 1).toWellFormed()}…`)

/** What the record keeps of it, by which it is known the next time. */
export const standsOtherwiseDetails = ({ all }: StandsFit): JsonObject => ({ kinds: [...new Set(all.map(({ kind }) => kind))], written: all.map(({ written }) => written) })
