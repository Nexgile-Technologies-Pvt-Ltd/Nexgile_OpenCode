/**
 * Texts of a case in the language of the person who has to decide (END-5, #2215). An agent answers a customer in Polish, and whoever approves the answer reads
 * German. A model of the area puts it into German, paragraph by paragraph, and both stand beside each other. docs/agents/approvals.md, "In another language".
 *
 * - What is decided on is the text and never its translation. What a program can compare is compared (`compare.ts`), so a text that talks the model into
 *   something makes no harmless page out of a payment.
 * - Nothing goes to a model that the rules of the area or the package keep from one. What they hide stands there as a sign, and the true words come back behind it.
 * - Money: what a call can cost at most is counted for the day before it is made, so all programs together keep to the amount of the settings.
 * - Nothing is kept here. Whoever asks writes it into the record of the run.
 */
import { asksPerson, heldHarms, type HiddenValues, MemoryHiddenValues } from '../content-checks/index.ts'
import type { Clock, ContentChecks, Decimal, Json, ModelClient, ModelFailure, Stops } from '../contracts/index.ts'
import { dayOf } from '../ledger/index.ts'
import { sum } from '../models/decimal.ts'
import { NoMoneyLeft, PriceUnknown, Purse } from '../quality/purse.ts'
import { deleteOldTranslationCosts, getArea, holdTranslationMoney, settleTranslationMoney, type Store } from '../store/index.ts'
import { whatDiffers } from './compare.ts'
import { askedFor, instructionsFor, readTranslated, type SaidPiece, TRANSLATED, translatedTool } from './instructions.ts'
import { inGroups, MOST_LETTERS, piecesOf } from './pieces.ts'
import type { TranslationsSetting } from './setting.ts'
import type { Differs } from './types.ts'

/** Parts of one request that are asked at the same time. */
const MOST_CALLS_AT_ONCE = 3
/** For one part: what was missing in the first answer is asked for once more. */
const MOST_CALLS = 3
const MOST_TOKENS = 4_000
const CALL_MS = 40_000
/** A program between a browser and the Runtime often waits a minute for an answer, and no longer. */
const ALL_MS = 55_000

/** What a day has cost stays so long. */
const KEPT_DAYS = 400

/** Why there is no translation. */
export const NO_TRANSLATION = [
  /** No model has the role or its key does not work, its price is not known, or it may not get the texts of this case. */
  'no_model', 'no_price', 'model_not_allowed',
  'no_money',
  /** A person has stopped the area, or the model. */
  'area_stopped', 'model_stopped',
  'model_away', 'too_slow',
  /** The model wrote nothing that can be read. */
  'no_answer',
  /** By the rules of the area for what goes to a model, or for what a person reads of one. */
  'held_back',
] as const
export type NoTranslation = (typeof NO_TRANSLATION)[number]
export class NotTranslated extends Error {
  override readonly name = 'NotTranslated'
  constructor(readonly reason: NoTranslation) {
    super(reason)
  }
}

const FAILURES: Partial<Record<ModelFailure, NoTranslation>> = {
  not_set_up: 'no_model', not_allowed: 'no_model', model_gone: 'no_model', stopped: 'model_stopped', not_for_agent: 'model_not_allowed', price_unknown: 'no_price', filtered: 'held_back', too_long: 'no_answer',
}

export interface TranslationAsked {
  areaId: string
  caseId: string
  /** The digest of the release whose run it is: the rules of its package hold too. */
  release: string
  /** In which the person reads: `de`. */
  language: string
  texts: readonly string[]
}
export interface TranslatedText {
  text: string
  /** The language in which it is written, as the model says: `pl`. */
  from: string
  /** Its paragraphs in their order. `said` is null where nothing had to be translated: it is in this language, or holds only names and numbers. */
  pieces: Array<{ text: string; said: string | null }>
  differs: Differs
}
export interface Translated {
  /** Those in another language. What is in the language of the person already is not among them. */
  texts: TranslatedText[]
  /** So many texts are left out, because all of them together are longer than a person reads. */
  leftOut: number
  /** `house/large`. */
  model: string | null
  costUsd: Decimal
}

export interface TranslatorParts {
  store: Pick<Store, 'inArea'>
  clock: Clock
  models: Pick<ModelClient, 'call' | 'highestCost'>
  stops: Pick<Stops, 'covering'>
  /** What agents of this area ask of a model: one that lacks it gets nothing. */
  labelsOf(areaId: string): Promise<readonly string[]>
  /** Null: the area does not have it switched on. */
  settingOf(areaId: string): TranslationsSetting | null
  /** The rules of the area and of the package. What they hide is kept in `values`, and only there. */
  checksWith(values: HiddenValues): Pick<ContentChecks, 'check'>
}

interface Piece {
  number: number
  text: string
}

export class Translator {
  constructor(private readonly parts: TranslatorParts) {}

  /** It rejects with `NotTranslated`, and gives no half of it: a page with some sentences in German would look like the whole. */
  async translate({ texts: given, ...asked }: TranslationAsked, signal?: AbortSignal): Promise<Translated> {
    const { stops, settingOf } = this.parts
    const setting = settingOf(asked.areaId)
    if (!setting) throw new NotTranslated('no_model')
    if ((await stops.covering({ areaId: asked.areaId })) !== null) throw new NotTranslated('area_stopped')
    let letters = 0
    // one for which there is no room stays as it is, and a shorter one behind it can still have some: half of a text would look like the whole
    const taken = given.filter((text) => letters + text.length <= MOST_LETTERS && (letters += text.length) > 0)
    const leftOut = given.length - taken.length
    if (taken.length === 0) return { texts: [], leftOut, model: null, costUsd: '0' }

    const { texts, back } = await this.letOut(asked, taken)
    let number = 0
    const ofTexts = texts.map((text) => piecesOf(text).map((piece): Piece => ({ number: ++number, text: piece })))
    const time = AbortSignal.timeout(ALL_MS)
    const failed = new AbortController()
    const all = AbortSignal.any([time, failed.signal, ...(signal ? [signal] : [])])
    const said = new Map<number, SaidPiece>()
    const spent: Decimal[] = []
    let model: string | null = null
    const groups = inGroups(ofTexts.flat())
    const work = async (): Promise<void> => {
      for (let group = groups.shift(); group; group = groups.shift()) {
        const answer = await this.ask(asked, setting, group, all, spent)
        for (const [at, piece] of answer.said) said.set(at, piece)
        model ??= answer.model
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(MOST_CALLS_AT_ONCE, groups.length) }, () => work().catch((error: unknown) => {
        failed.abort(error)
        throw error
      })))
    } catch (error) {
      if (time.aborted && !(error instanceof NotTranslated)) throw new NotTranslated('too_slow')
      throw error
    }

    const found = texts.map((text, at): TranslatedText => {
      const pieces = ofTexts[at]!.map((piece) => ({ text: piece.text, said: sameAs(piece.text, said.get(piece.number)!.text) }))
      const whole = pieces.map((piece) => piece.said ?? piece.text).join('\n\n')
      const { missing, added, isShort } = whatDiffers(text, whole)
      return { text: back(text), from: mostOf(ofTexts[at]!.map((piece) => ({ from: said.get(piece.number)!.from, letters: piece.text.length }))), pieces: pieces.map((piece) => ({ text: back(piece.text), said: piece.said === null ? null : back(piece.said) })), differs: { missing: missing.map(back), added: added.map(back), isShort } }
    }).filter(({ pieces }) => pieces.some((piece) => piece.said !== null))
    await this.letIn(asked, found.flatMap(({ pieces }) => pieces.flatMap((piece) => (piece.said === null ? [] : [piece.said]))))
    return { texts: found, leftOut, model, costUsd: sum(spent) }
  }

  /** What the days of long ago have cost, also in an area that does not have the part any more. */
  async clean(areaId: string): Promise<number> {
    const before = new Date(this.parts.clock.now().getTime() - KEPT_DAYS * 86_400_000).toISOString().slice(0, 10)
    return this.parts.store.inArea(areaId, (tx) => deleteOldTranslationCosts(tx, before), 'translations.clean')
  }

  /** One part of it, until each of its pieces is there. */
  private async ask({ areaId, caseId, release, language }: Omit<TranslationAsked, 'texts'>, setting: TranslationsSetting, group: readonly Piece[], signal: AbortSignal, spent: Decimal[]): Promise<{ said: Map<number, SaidPiece>; model: string | null }> {
    const said = new Map<number, SaidPiece>()
    const labels = await this.parts.labelsOf(areaId)
    let model: string | null = null
    for (let calls = 0; calls < MOST_CALLS && said.size < group.length; calls++) {
      const left = group.filter(({ number }) => !said.has(number))
      const answer = await this.callModel(areaId, setting, {
        areaId, textsOf: [caseId], releaseDigest: release, role: setting.model, labels, instructions: instructionsFor(language), tools: [translatedTool], maxOutputTokens: MOST_TOKENS, thinks: false, isWatched: true,
        messages: [{ role: 'user', text: askedFor(left) }],
      }, signal)
      spent.push(answer.costUsd ?? '0')
      if (answer.kind === 'failed') throw new NotTranslated(FAILURES[answer.code] ?? 'model_away')
      model ??= `${answer.model.connection}/${answer.model.model}`
      const numbers = new Set(left.map(({ number }) => number))
      for (const { name, input, inputProblem } of answer.message.toolCalls) {
        if (name === TRANSLATED && inputProblem === undefined) for (const [number, piece] of readTranslated(input, numbers, language)) if (!said.has(number)) said.set(number, piece)
      }
    }
    if (said.size < group.length) throw new NotTranslated('no_answer')
    return { said, model }
  }

  /** One call, with its money. */
  private async callModel(areaId: string, { money }: TranslationsSetting, request: Parameters<ModelClient['call']>[0], signal: AbortSignal) {
    const { store, clock, models } = this.parts
    const day = await store.inArea(areaId, async (tx) => dayOf(clock.now(), (await getArea(tx))!.timeZone), 'translations.day')
    const purse = new Purse({ models, atOnce: 1, hold: (usd) => store.inArea(areaId, (tx) => holdTranslationMoney(tx, day, usd, money), 'translations.hold_money') })
    const time = AbortSignal.timeout(CALL_MS)
    try {
      return await purse.call(request, AbortSignal.any([signal, time]))
    } catch (error) {
      if (error instanceof NoMoneyLeft) throw new NotTranslated('no_money')
      if (error instanceof PriceUnknown) throw new NotTranslated('no_price')
      if (time.aborted && !signal.aborted) throw new NotTranslated('too_slow')
      throw error
    } finally {
      const { held, spent } = await purse.count()
      // when this cannot be noted, the most that it could cost stays noted
      if (Number(held) > 0) await store.inArea(areaId, (tx) => settleTranslationMoney(tx, day, held, spent), 'translations.settle').catch(() => {})
    }
  }

  /** The texts as the rules let a model read them. `back`: puts the true words in the place of the signs that this has made. */
  private async letOut({ areaId, caseId, release }: Omit<TranslationAsked, 'texts'>, given: readonly string[]): Promise<{ texts: string[]; back(text: string): string }> {
    const values = new MemoryHiddenValues()
    const { verdict, value, ...note } = await this.parts.checksWith(values).check<Json[]>({ areaId, caseId, release, place: 'to_model', value: [...given] })
    // nobody is asked for a yes here: the person wants to read something, and a whole sentence cannot be hidden in it
    if (verdict === 'refuse' || heldHarms(note).length > 0 || asksPerson(note) || note.checks?.some(({ isAway }) => isAway)) throw new NotTranslated('held_back')
    const texts = value as unknown as string[]
    const signs = [...(await values.valuesOf({ areaId, caseId }, texts.flatMap((text) => text.match(/\[[^[\]\n]{1,80}\]/g) ?? [])))]
    return { texts, back: (text) => signs.reduce((so, [sign, real]) => so.replaceAll(sign, () => real), text) }
  }

  /** What a model has written goes to a person by the rules for that. */
  private async letIn({ areaId, caseId, release }: Omit<TranslationAsked, 'texts'>, said: string[]): Promise<void> {
    if (said.length === 0) return
    const { verdict, value: _value, ...note } = await this.parts.checksWith(new MemoryHiddenValues()).check<Json[]>({ areaId, caseId, release, place: 'to_system', value: said, forPerson: true })
    if (verdict !== 'pass' || heldHarms(note).length > 0) throw new NotTranslated('held_back')
  }
}

/** A name, a number or an address comes back as it was: nothing stands beside it then. */
const sameAs = (text: string, said: string | null): string | null => (said === null || said === text ? null : said)

/** The language in which most of it is written. */
function mostOf(pieces: ReadonlyArray<{ from: string; letters: number }>): string {
  const letters = new Map<string, number>()
  for (const { from, letters: more } of pieces) letters.set(from, (letters.get(from) ?? 0) + more)
  return [...letters].toSorted(([, a], [, b]) => b - a)[0]?.[0] ?? 'und'
}
