/**
 * DRF-5 (#2450): why an answer that somebody calls wrong is as it is, and which change of the map makes it right (docs/cloud/company-map-wrong-answers.md, "How the agent looks").
 *
 * 1. The answer is counted once more. Is it the number that the person wrote, nothing is wrong any more.
 * 2. A program turns around what the answer rests on, one small mistake at a time (`@nexgile/agent-ontology/repairs`), and each of them is counted with the same question until one gives the number that
 *    the person wrote. No model is asked for it.
 *    A number can be hit by chance. So where the person wrote a reason and no known answer speaks for the change, a model is asked once whether it is what they wrote.
 * 3. Only when that finds nothing, or nobody wrote a number, a model looks (agent.ts). What it proposes is counted like everything else, and nothing is taken on its word.
 * 4. A change is held against the questions whose answer somebody knows (known.ts). One that makes more of them wrong than right is not offered.
 *
 * Nothing here writes in the map. Who reported an answer gets no more than they may see, because everything is counted with their rights, and the change is only proposed when a person presses for it.
 */
import { type Change, changed, type Idea, ideasFor, inventedNumber, isLessOfLess, isOfWords, type MapText } from '@nexgile/agent-ontology/repairs'
import type { CompanyMapKey, DataAnswerCard, MapRightNumber, MapWrongCause } from '@nexgile/platform-client'
import { type OpenSources, openSources } from '../access.ts'
import { mapOf, type OpenMap } from '../across/map.ts'
import { nameOf } from '../needs.ts'
import type { Asker } from '../quality/known.ts'
import { type TriedMap, triedMap } from '../tried.ts'
import { type Found, lookWithModel, meantOf } from './agent.ts'
import { askAnew, type Counted, countNow, countWith, Ends, isRight, type MapHere, mapHere, numberIn, plainLook, restsOf, viewerNow } from './count.ts'
import type { WrongEnv } from './env.ts'
import { type OnKnown, onKnown } from './known.ts'
import type { KeptChange, Outcome, SaidRow, WrongRow } from './store.ts'

/** So many changes are counted for one wrong answer, and so many of those that fit are held against the known answers. */
export const MOST_TRIED = 40
/** And so many when nobody knows the right number: a model reads what the answer would be with each. */
const MOST_SHOWN = 24
const MOST_FIT = 3
const AT_ONCE = 3

export interface LookWork {
  env: WrongEnv
  wrong: WrongRow
  asker: Asker
  /** Of whoever it is looked for: the newest one that says a number, or else the newest. */
  voice: SaidRow
  signal: AbortSignal
  /** Whether this worker still has it, and its person may still ask. */
  mayGoOn: () => Promise<boolean>
  /** Writes down what a question to a model cost. */
  cost: (of: { model: string; usd: number | null }) => Promise<void>
}
/** What a try gave. */
export interface Tried {
  changes: Change[]
  cause: MapWrongCause
  tried: TriedMap
  after: OpenMap
  card: DataAnswerCard | null
  query: string | null
  isOfWords: boolean
}

export class Look {
  here!: MapHere
  open!: OpenSources
  /** The answer as it is counted now. */
  now: DataAnswerCard | null = null
  rests: CompanyMapKey[] = []
  readonly right: MapRightNumber | null
  readonly isMap: boolean

  constructor(readonly work: LookWork) {
    this.right = work.voice.right
    this.isMap = work.wrong.connectionId === null
  }

  /** What is right, as they said it: null when nobody knows. */
  fits = (card: DataAnswerCard | null): boolean | null => (this.right === null ? null : card !== null && isRight(card, this.right))
  value = (card: DataAnswerCard | null): string | null => card && numberIn(card, this.right?.row ?? null)

  /** The map with these changes, or why it cannot be tried: in sentences for whoever proposed it. */
  async with(changes: readonly Change[]): Promise<{ ok: true; tried: TriedMap; after: OpenMap } | { ok: false; why: string }> {
    const { env, wrong, asker } = this.work
    const made = changed(this.here.texts, changes)
    if (!made.ok) return made
    const invented = inventedNumber(this.here.texts, changes, wrong.question)
    if (invented !== null) return { ok: false, why: `Nobody knows where ${invented} comes from. A formula or a condition is right when it says what is counted, and not because it gives today's number.` }
    const personal = personalIn(this.here.texts, changes, made.entries)
    if (personal !== null) return { ok: false, why: `"${personal}" says something about a person. Which rows count never hangs on that.` }
    const tried = await triedMap(made.entries.map(({ kind, id, content }) => ({ kind: kind as CompanyMapKey['kind'], id, content })))
    const after = await env.db.withOrg(asker.orgId, async (tx) => {
      const viewer = await viewerNow(tx, asker.userId)
      if (!viewer) throw new Ends('right')
      const texts = new Map(tried.with.map((one) => [nameOf(one), one]))
      return mapOf(viewer, { version: null, entries: [...this.here.entries.values()].filter(({ kind }) => ['object', 'link', 'number', 'example', 'thing'].includes(kind)).map((one) => ({ ...one, ...texts.get(nameOf(one)) })) })
    }, { name: 'map_wrong.with' })
    // an entry with a mistake in it is left out of what can be asked, and the answer would be another one for that reason alone
    for (const { kind, id } of changes) if (['number', 'link', 'object', 'thing'].includes(kind) && this.canBeAsked(this.here.open, kind, id) && !this.canBeAsked(after, kind, id)) return { ok: false, why: `With this change ${kind}/${id} cannot be asked any more. Look at the names of its fields, and at what may be added up.` }
    return { ok: true, tried, after }
  }
  private canBeAsked = ({ askable: { tables, numbers, links, overThings } }: OpenMap, kind: string, id: string): boolean =>
    kind === 'number' ? numbers.some((one) => one.id === id) || overThings?.numbers.some((one) => one.id === id && one.number !== null) === true : (kind === 'link' ? links : tables).some((one) => one.id === id)

  /** The question, counted with a map that is only tried. */
  counted(query: string, tried: TriedMap | undefined): Promise<Counted> {
    const { env, wrong, asker, signal } = this.work
    return countWith(env, asker, { query, plan: this.isMap ? wrong.plan : { look: { ...plainLook(wrong.question), row: this.right?.row == null ? 'last' : 'all' } }, mapAt: tried }, signal)
  }
  /** The question in its words, with the model and a map that is only tried. */
  async anew(tried: TriedMap): Promise<DataAnswerCard | null> {
    const { env, wrong, asker, signal, mayGoOn } = this.work
    const { answer } = await askAnew(env, asker, { question: wrong.question, timeZone: wrong.timeZone, mapAt: tried }, { mayGoOn, signal })
    return answer?.card ?? null
  }

  async begin(): Promise<void> {
    const { env, asker, wrong } = this.work
    await env.db.withOrg(asker.orgId, async (tx) => {
      const viewer = await viewerNow(tx, asker.userId)
      if (!viewer) throw new Ends('right')
      this.open = await openSources(tx, viewer)
      this.here = await mapHere(env, tx, viewer)
    }, { name: 'map_wrong.map' })
    this.rests = (this.isMap ? restsOf(wrong.plan.statement, this.here.open, env.now())?.rests : undefined) ?? []
  }

  /** What the questions with known answers say of it. */
  known = ({ changes, tried, after, isOfWords: ofWords }: Tried): Promise<OnKnown> => {
    const { env, asker, wrong, mayGoOn, signal } = this.work
    return onKnown({ env, asker, here: this.here, tried, after, changes, isOfWords: ofWords, timeZone: wrong.timeZone, mayGoOn, signal }, this.open)
  }
}

/** A condition on a column about a person, or one that agents never use. */
function personalIn(map: readonly MapText[], changes: readonly Change[], after: readonly MapText[]): string | null {
  const closed = new Set(map.flatMap(({ kind, content }) => (kind === 'object' ? Object.entries((content.fields as Record<string, { personal?: boolean; agents_may?: unknown }> | undefined) ?? {}).flatMap(([name, field]) => (field.personal === true || field.agents_may === 'never' ? [name] : [])) : [])))
  for (const { kind, id, set } of changes) {
    if (kind !== 'number') continue
    const before = map.find((one) => one.kind === kind && one.id === id)!.content
    const now = after.find((one) => one.kind === kind && one.id === id)!.content
    for (const path of ['where', 'formula']) {
      if (set[path] === undefined) continue
      const had = new Set(String(before[path] ?? '').match(/[A-Za-z_]\w*/g))
      const found = (String(now[path] ?? '').match(/[A-Za-z_]\w*/g) ?? []).find((name) => closed.has(name) && !had.has(name))
      if (found !== undefined) return found
    }
  }
  return null
}

const outcome = (state: Outcome['state'], of: Partial<Outcome> = {}): Outcome => ({ state, cause: null, reason: null, sentence: null, entry: null, change: null, ...of })

/**
 * The changes that fit the number, as the program finds them, the best one first, with what the known answers say. `refused`: there was one, and it makes more wrong than right. Nobody knows the number: then none fits, and
 * `tried` says what the answer would be with the likeliest ones, for whoever reads what the entries mean.
 */
async function byProgram(look: Look): Promise<{ found: Array<{ one: Tried; known: OnKnown }>; refused: Tried | null; tried: Array<{ idea: Idea; value: string | null }> }> {
  const { work: { wrong, voice, mayGoOn, signal }, right } = look
  const nothing = { found: [], refused: null, tried: [] }
  const now = look.value(look.now)
  if (!look.isMap || look.rests.length === 0 || (right === null && now === null)) return nothing
  const most = right === null ? MOST_SHOWN : MOST_TRIED
  const ideas = ideasFor(look.here.texts, { query: wrong.plan.statement, rests: look.rests, words: [wrong.question, voice.said ?? ''].join('\n'), now, right: right?.is ?? null })
  const fitting: Array<{ at: number; one: Tried }> = []
  const tried: Array<{ idea: Idea; value: string | null }> = []
  const left = ideas.entries()
  let n = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = left.next(); !next.done && n < most && fitting.length < MOST_FIT; next = left.next()) {
      const [at, idea] = next.value
      const query = idea.query ?? wrong.plan.statement
      const made = await look.with(idea.changes)
      // a question that cannot be asked with it needs no source to say so
      if (!made.ok || restsOf(query, made.after, look.work.env.now()) === null) continue
      n += 1
      if (n % 10 === 0 && !(await mayGoOn())) throw new Ends('right')
      signal.throwIfAborted()
      const { card } = await look.counted(query, made.tried)
      tried.push({ idea, value: look.value(card) })
      if (look.fits(card)) fitting.push({ at, one: { changes: idea.changes, cause: idea.cause, tried: made.tried, after: made.after, card, query, isOfWords: isOfWords(idea.changes) } })
    }
  }))
  let refused: Tried | null = null
  const good: Array<{ one: Tried; known: OnKnown }> = []
  for (const { one } of fitting.toSorted((a, b) => a.at - b.at).slice(0, MOST_FIT)) {
    // the map told the wrong word: whether the model asks the right question now, only the model can show
    if (one.isOfWords && !(await saysSoAnew(look, one))) continue
    const known = await look.known(one)
    if (known.worse.length > 0 && known.worse.length >= known.better.length) { refused ??= one; continue }
    good.push({ one, known })
    if (known.better.length > 0 && known.worse.length === 0) break
  }
  return { found: good.toSorted((a, b) => (b.known.better.length - b.known.worse.length) - (a.known.better.length - a.known.worse.length)), refused, tried }
}
/** Without a model nobody can look, and a person decides with what the program counted. */
async function saysSoAnew(look: Look, { tried }: Tried): Promise<boolean> {
  try {
    return look.fits(await look.anew(tried)) === true
  } catch (error) {
    if (error instanceof Ends && error.why === 'model') return true
    throw error
  }
}

const proposes = (look: Look, one: Pick<Tried, 'changes' | 'cause' | 'card' | 'isOfWords'>, { better, worse }: OnKnown, sentence: string | null): Outcome => {
  const change: KeptChange = { entries: one.changes, of: one.changes.map((at) => look.here.entries.get(nameOf(at as CompanyMapKey))!.digest), fits: look.fits(one.card), isOfWords: one.isOfWords, better, worse }
  const [{ kind, id }] = one.changes as [Change]
  return outcome('found', { cause: one.cause, sentence, entry: { kind, id }, change })
}

/** What an answer rests on first: its number, and else its thing or its table. */
const mainOf = (rests: readonly CompanyMapKey[]): CompanyMapKey | null => rests.find(({ kind }) => kind === 'number') ?? rests.find(({ kind }) => kind === 'thing') ?? rests[0] ?? null

/** Somebody knows other answers to be right, and with this number they would not be. Where they were counted, the answer was right. Where a model read other words, it can be the model: people look. */
const refusedBy = (isOfWords: boolean, entry: CompanyMapKey | null): Outcome => outcome(isOfWords ? 'unsure' : 'right', { reason: 'known', entry })

export async function lookWhy(work: LookWork): Promise<Outcome> {
  const look = new Look(work)
  const { env, asker, wrong, signal } = work
  await look.begin()
  const entry = mainOf(look.rests)
  const counted = await countNow(env, asker, wrong, signal)
  if (!counted.card) return outcome('unsure', { reason: 'gone', entry })
  look.now = counted.card
  if (look.fits(counted.card)) return outcome('right', { reason: 'same_now', entry })

  const program = await byProgram(look)
  const [best] = program.found
  // what makes other known answers right is no chance
  const meant = best && best.known.better.length === 0 ? await meantOf(look, program.found.map(({ one }) => one)) : null
  const found = meant === null ? best : program.found[meant]
  if (found) return proposes(look, found.one, found.known, null)
  if (!best && program.refused) return refusedBy(program.refused.isOfWords, entry)

  let model: Found | null = null
  let isWithout = false
  try {
    model = await lookWithModel(look, program.tried, program.found.map(({ one }) => one))
  } catch (error) {
    if (!(error instanceof Ends) || error.why !== 'model') throw error
    isWithout = true
  }
  if (model?.is === 'change') return proposes(look, model.one, model.known, model.sentence)
  if (model?.is === 'right') return outcome('right', { reason: 'meant', sentence: model.sentence, entry })
  if (model?.is === 'known') return refusedBy(model.isOfWords, entry)
  // of rows that somebody may not see nobody tells them more than that
  const [now, right] = [look.value(look.now), look.right?.is ?? null]
  const formula = entry?.kind === 'number' ? look.here.entries.get(nameOf(entry))?.content.formula : undefined
  const isLess = typeof formula !== 'string' || isLessOfLess(formula)
  if (look.now.ownRows && isLess && now !== null && right !== null && Number(right) > Number(now)) return outcome('right', { reason: 'own_rows', entry })
  return outcome('unsure', { reason: isWithout ? 'no_model' : 'nothing', sentence: model?.sentence ?? null, entry })
}
