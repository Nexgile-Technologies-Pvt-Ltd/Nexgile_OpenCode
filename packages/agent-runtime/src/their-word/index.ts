/**
 * "I have sent the lamp back yesterday, please refund me" (#2215, docs/agents/their-word.md), and no lamp has come back. For a model the sentence of a customer and
 * the field of a system are both something that it has read, so it pays. Here the two are held against each other: an action that follows from such a sentence,
 * and a text that says that it is so, go by themselves only where a record, or somebody of the company, says so too. The agent hears the rest first, and after
 * that a person decides, with both before their eyes.
 */
import { actsOn, colleagueSays, knownTogether, namesIn, namesOf, type ReadRecords, recordsIn, saysItIsSo, type SaysOfRecord, takesTheirWord, THEIR_WORD_KINDS, type TheirWordKind, togetherSay } from '@nexgile/agent-spec/their-word'
import { textsOfInput, type WrittenText } from '@nexgile/agent-spec/unfinished'
import type { CaseFiles } from '../agent-step/index.ts'
import type { Approvals, Json, JsonObject, OnlyClaimed, RunScope, SeenThrough } from '../contracts/index.ts'
import { heardBefore } from '../gateway/heard.ts'
import { goesOut, staysHere } from '../gateway/of-others.ts'
import type { PreparedAction } from '../gateway/release.ts'
import type { Said, SaidAmounts } from '../gateway/said-amounts.ts'
import { colleaguesIn } from '../people/ours.ts'
import { isLetter, isOurs } from '../person-requests/letters.ts'
import { lettersOfFile } from '../letter-files/letters-of-file.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { listDecisionsOfRun, listFilesBehind, type Store } from '../store/index.ts'
import { type ClaimInLetter, claimsIn, claimsInWords, notesAbove } from './letters.ts'
import type { ConfirmsClaim, StillOpen } from './told.ts'

export { type ClaimInLetter, claimsIn, claimsInWords } from './letters.ts'
export { answerConfirmsClaim, type ConfirmsClaim, type StillOpen, tellClaims, tellConfirmsClaim, tellOnlyClaimed } from './told.ts'

export const ONLY_CLAIMED = 'only_claimed'
/** Whoever decides reads so many sentences of one kind, and so many of the text. */
const MOST_SHOWN = 3
/** So many files of a case are looked at, the last ones. */
const MOST_FILES = 20
const LONGEST = 300

export interface OnlyTheirWordParts {
  store: Store
  keys: RuntimeKeys
  approvals: Pick<Approvals, 'get'>
  said: Pick<SaidAmounts, 'each'>
  files: Pick<CaseFiles, 'read'>
}
export interface InCase {
  scope: RunScope
  /** What was read, and on what the work rests. */
  observationIds: readonly string[]
  /** What the company has told the agent: it can take the word of somebody for it. */
  told: readonly string[]
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
}
export interface OnlyClaimedAsked extends InCase {
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** A step of a workflow asks, and no agent: a colleague who has answered a question of the run has seen what it does. */
  isStep: boolean
  /** A person was asked about this very action. */
  isAnswered: boolean
}
export interface OnlyClaimedFit {
  shown: OnlyClaimed
  open: StillOpen[]
  writes: ConfirmsClaim[]
  /** The agent has been told so in this run, and wants it all the same. */
  isHeard: boolean
}

interface Found extends SaysOfRecord {
  /** Read with the access of a person. */
  isTheirs: boolean
}
interface InTheCase {
  claims: Map<TheirWordKind, Array<ClaimInLetter & { isTheirs: boolean }>>
  records: { says: Found[]; together: string[][] }
  /** What colleagues have written at a record, and what has gone out in our name. */
  notes: SaysOfRecord[]
  /** Somebody of ours has said here that it is so. */
  known: Set<TheirWordKind>
}
type Open = StillOpen & { sentences: Array<{ text: string; isTheirs: boolean }> }

/** Where a system keeps what colleagues write at a record. */
const NOTE = /(?<!\p{L})(?:notes?|comments?|remarks?|history|logs?|activit\p{L}*|memos?|journal|bemerkung\p{L}*|notiz\p{L}*|kommentar\p{L}*|verlauf|remarques?|commentaires?|notas?|comentarios?|comment[oi]|annotazion[ei]|opmerking\p{L}*|notitie\p{L}*|observa\p{L}*|uwag\p{L}*|notatk\p{L}*)(?!\p{L})/iu
/** What colleagues have written at a record, and what has gone out in our name: with the numbers of the record, as it says something of no other one. */
function* wordsOfOurs(value: Json, names: readonly string[] = [], isNote = false, depth = 10): Generator<{ text: string; kinds: Iterable<TheirWordKind>; names: string[] }> {
  if (value === null || typeof value !== 'object' || depth === 0) return
  if (Array.isArray(value)) {
    for (const one of value) yield* typeof one === 'string' ? wordsOfOurs({ text: one }, names, isNote, depth - 1) : wordsOfOurs(one, names, isNote, depth - 1)
    return
  }
  const sent = isOurs(value) && value.isAutomatic !== true
  if (isLetter(value) || (isOurs(value) && !sent)) return
  const own = [...namesIn(value), ...names]
  for (const [key, one] of Object.entries(value)) {
    const isOne = isNote || NOTE.test(key.replaceAll(/[_-]/gu, ' '))
    if (typeof one !== 'string') yield* wordsOfOurs(one, own, isOne, depth - 1)
    else if (/\S\s+\S/u.test(one) && (isOne || sent)) yield { text: one, kinds: sent ? saysItIsSo(one).map(({ kind }) => kind) : colleagueSays(one), names: own }
  }
}
/** What a colleague has answered to a question about it: `true`, `yes`. */
const isYes = (value: Json | undefined): boolean => value === true || (typeof value === 'string' && /^\s*(?:yes|ja|oui|sí|si|sì|sim|tak|true)(?!\p{L})/iu.test(value)) || (typeof value === 'object' && value !== null && Object.values(value).some(isYes))

export class OnlyTheirWord {
  constructor(private readonly parts: OnlyTheirWordParts) {}

  /** Null: nothing in it follows from such a sentence, or a record or a colleague says so too. */
  async look(asked: OnlyClaimedAsked): Promise<OnlyClaimedFit | null> {
    const { scope, requestKey, tool, input, fields, isStep, isAnswered } = asked
    const isText = goesOut(tool, input)
    if (!isText && staysHere(tool)) return null
    const { texts: all } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const texts = isText ? (fields === undefined ? all : all.filter(({ path }) => fields.includes(path.split('/')[1] ?? ''))) : []
    const kinds = isText ? confirmedBy(texts) : actsOn(tool, input, THEIR_WORD_KINDS)
    if (kinds.length === 0) return null
    const said = await this.parts.said.each(scope, asked.observationIds)
    const open = this.open(await this.inCase(said, asked), kinds, namesOf(input))
    if (open.length === 0 || (!isAnswered && (await this.isSettled(scope, said, { isText, isStep, open })))) return null
    const writes = isText ? confirmsIn(texts, open) : []
    return {
      open: open.map(({ sentences: _, ...one }) => one), writes, isHeard: !isAnswered && (await heardBefore(this.parts, { scope, requestKey }, ONLY_CLAIMED)).length > 0,
      shown: {
        all: open.map(({ kind, says, sentences }) => {
          const readable = sentences.filter(({ isTheirs }) => !isTheirs)
          return { kind, says, sentences: readable.slice(0, MOST_SHOWN).map(({ text }) => cut(text)), more: Math.max(0, readable.length - MOST_SHOWN), isTheirs: readable.length < sentences.length }
        }),
        writes: writes.slice(0, MOST_SHOWN).map(({ written }) => written),
      },
    }
  }

  /**
   * The sentences of these texts that say that it is so, when only somebody outside says that.
   *
   * - Repeat: the same, until a record or a colleague says more.
   * - Restart: it is looked up again.
   */
  async inTexts(texts: readonly WrittenText[], asked: Omit<InCase, 'isTheirs'>): Promise<ConfirmsClaim[]> {
    const kinds = confirmedBy(texts)
    if (kinds.length === 0) return []
    const said = await this.parts.said.each(asked.scope, asked.observationIds)
    const open = this.open(await this.inCase(said, { ...asked, isTheirs: () => false }), kinds, [])
    return open.length === 0 || (await this.isSettled(asked.scope, said, { isText: true, isStep: false, open })) ? [] : confirmsIn(texts, open)
  }

  private async inCase(said: readonly Said[], asked: InCase): Promise<InTheCase> {
    const isColleague = await colleaguesIn(this.parts.store, asked.scope.areaId, said.map(({ value }) => value))
    return inTheCase(said, await this.inFiles(asked.scope), { ...asked, isColleague })
  }

  /** Letters that came as files: a scan, or the paper that somebody has attached to three words. */
  private async inFiles({ areaId, caseId, runId }: RunScope): Promise<ClaimInLetter[]> {
    const files = (await this.parts.store.inArea(areaId, (tx) => listFilesBehind(tx, runId), 'their_word.files')).filter(({ givenBy }) => givenBy.kind !== 'agent' && givenBy.kind !== 'workflow').slice(-MOST_FILES)
    const found: ClaimInLetter[] = []
    for (const { id } of files) {
      const file = await this.parts.files.read({ areaId, caseId }, id)
      if (file) found.push(...lettersOfFile(file).flatMap(({ text }) => claimsInWords(text)))
    }
    return found
  }

  private open({ claims, records, notes, known }: InTheCase, kinds: readonly TheirWordKind[], names: readonly string[]): Open[] {
    return kinds.flatMap((kind): Open[] => {
      const all = known.has(kind) ? [] : (claims.get(kind) ?? []).filter(({ named }) => !isOfAnother(named, names, records))
      if (all.length === 0) return []
      const meant = [names, all.flatMap(({ named }) => named), all.flatMap(({ beside }) => beside)]
      const says = togetherSay(records, kind, meant) as Found | null
      // who has written "the lamp is back" at the order has seen it before the system did
      if (says?.says === 'yes' || togetherSay({ ...records, says: notes }, kind, meant) !== null) return []
      const sentences = [...new Map(all.map(({ sentence, isTheirs }) => [sentence, { text: sentence, isTheirs }])).values()]
      return [{ kind, sentences, says: says === null ? null : { says: says.says as 'no' | 'underway', field: says.isTheirs ? null : says.field, value: says.isTheirs ? null : says.value } }]
    })
  }

  /** Whether somebody of the company has said yes to the same in this run. Whoever let it be done has not said that it is so, and the other way round. */
  private async isSettled({ areaId, runId }: RunScope, said: readonly Said[], { isText, isStep, open }: { isText: boolean; isStep: boolean; open: readonly Open[] }): Promise<boolean> {
    if (isStep && said.some(({ by, isOutside }) => by === 'answer' && !isOutside)) return true
    const decisions = await this.parts.store.inArea(areaId, (tx) => listDecisionsOfRun(tx, runId), 'their_word.decided')
    const left = new Set(open.map(({ kind }) => kind))
    for (const { about, answer } of decisions) {
      if (answer !== 'yes') continue
      const agreed = (await this.parts.approvals.get(areaId, about))?.request.onlyClaimed
      if (agreed && agreed.writes.length > 0 === isText) for (const { kind } of agreed.all) left.delete(kind)
      if (left.size === 0) return true
    }
    return false
  }
}

const confirmedBy = (texts: readonly WrittenText[]): TheirWordKind[] => THEIR_WORD_KINDS.filter((kind) => texts.some(({ text, isTemplate }) => !isTemplate && saysItIsSo(text, [kind]).length > 0))
const confirmsIn = (texts: readonly WrittenText[], open: readonly StillOpen[]): ConfirmsClaim[] =>
  texts.flatMap(({ path, text, isTemplate }) => (isTemplate ? [] : saysItIsSo(text, open.map(({ kind }) => kind)).map(({ start, end, kind }): ConfirmsClaim => ({ path, written: cut(text.slice(start, end).trim()), kind, says: open.find((one) => one.kind === kind)!.says }))))

/** They write of another order than the one of the action, and a record knows both as two. */
function isOfAnother(named: readonly string[], names: readonly string[], { together }: Pick<ReadRecords, 'together'>): boolean {
  if (named.length === 0 || names.length === 0 || named.some((one) => names.includes(one))) return false
  const has = (all: readonly string[]) => together.filter((group) => group.some((one) => all.includes(one)))
  const [theirs, ours] = [has(named), has(names)]
  if (theirs.length === 0 || ours.length === 0) return false
  const beside = new Set(ours.flat())
  return !theirs.some((group) => group.some((one) => beside.has(one)))
}

function inTheCase(all: readonly Said[], inFiles: readonly ClaimInLetter[], { told, isTheirs, isColleague }: Pick<InCase, 'told' | 'isTheirs'> & { isColleague(address: string): boolean }): InTheCase {
  const found: InTheCase = { claims: new Map(), records: { says: [], together: [] }, notes: [], known: takesTheirWord(told) }
  const besideLetters: string[][] = []
  const claim = (these: readonly ClaimInLetter[], hidden = false): void => {
    for (const one of these) found.claims.set(one.kind, [...(found.claims.get(one.kind) ?? []), { ...one, isTheirs: hidden }])
  }
  const know = (kinds: Iterable<TheirWordKind>): void => {
    for (const kind of kinds) found.known.add(kind)
  }
  const records = (value: Json, hidden: boolean, isGiven = false): void => {
    const { says, together, letters } = recordsIn(value, THEIR_WORD_KINDS, (fields) => isLetter(fields as JsonObject) || isOurs(fields as JsonObject))
    // what a form or a mail has brought along can say that it is not so. That it is so, whoever has filled it in says themselves
    found.records.says.push(...says.filter((one) => !isGiven || one.says !== 'yes').map((one) => ({ ...one, isTheirs: hidden })))
    // what came in has a number of its own, such as the one of its ticket. It names an order only where a system knows it too
    besideLetters.push(...letters, ...(isGiven ? together : []))
    if (!isGiven) found.records.together.push(...together)
  }
  claim(inFiles)
  for (const { by, texts, value, read, isOutside, about } of all) {
    const hidden = read !== undefined && isTheirs(read.tool, read.forPerson)
    if (by === 'system' || by === 'others') know([...notesAbove(value, isColleague)].flatMap((text) => [...colleagueSays(text)]))
    if (by === 'person') {
      if (isOutside) claim(texts.flatMap((text) => claimsInWords(text)))
      else know(texts.flatMap((text) => [...colleagueSays(text)]))
    } else if (by === 'answer') {
      if (isOutside) claim(texts.flatMap((text) => claimsInWords(text)))
      else {
        know(texts.flatMap((text) => [...colleagueSays(text)]))
        if (isYes(value)) know(colleagueSays(asSentence(about ?? '')))
        if (value !== undefined) records(value, false)
      }
    } else if (by === 'system' && value !== undefined) {
      claim(claimsIn(value, false), hidden)
      records(value, hidden)
      for (const { text, kinds, names } of wordsOfOurs(value)) for (const kind of kinds) found.notes.push({ kind, says: 'yes', field: '', value: text, names })
    } else if (by === 'others') {
      claim(value === undefined ? texts.flatMap((text) => claimsInWords(text)) : claimsIn(value, true))
      if (value !== undefined) records(value, false, true)
    }
  }
  found.records.together = knownTogether(found.records.together, besideLetters)
  return found
}
/** "Is the lamp back?" and yes. */
const asSentence = (question: string): string => question.replace(/[?？]+\s*$/u, '')

const cut = (text: string): string => (text.length <= LONGEST ? text : `${text.slice(0, LONGEST - 1).toWellFormed()}…`)

/** What the record keeps of it, by which it is known the next time. */
export const onlyClaimedDetails = ({ open, writes }: OnlyClaimedFit): JsonObject => ({ kinds: open.map(({ kind }) => kind), written: writes.map(({ written }) => written) })
