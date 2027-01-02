/**
 * DRF-2 (#2447): the numbers that a model reads out of the papers and the tables of a company, beside those that views and answers count (docs/cloud/company-map-drafts.md).
 *
 * It is asked once for all tables, and once more when it names none. It looks at its own numbers a second time, may repair once what could not be taken, and is asked once what it forgot. Each answer is
 * kept until all of them are there, so that a stop costs nothing twice. After that only what was taken is kept, and it is read anew each time the run goes on: against the map as it is then, and with the
 * sentences that this person may still open. A number whose sentence is closed by now is not there any more.
 *
 * The model gets what the agent gets: names, words and sentences, and no row. Without a model, or when its money is spent, the numbers of views and answers are there all the same.
 */
import {
  againAbout, canHaveAnotherName, checkQuestion, type Measure, type ModelNumber, moreBeside, noneYet, type NumberGroup, type NumbersGiven, type NumbersQuestion, numbersQuestions, type ReadingWith, type ReadNumbers, readCheck, readNumbers, readRows, type RowsGiven, rowsBeside, rowsQuestion, sayPlace, shownSaid, type StateAsked, stateAmong, stateByWays, type StateSeen, waysQuestion, withRows, type WithRows, withThings,
} from '@nexgile/agent-ontology/drafting/numbers'
import { type DraftModelRequest, listOf } from '@nexgile/agent-ontology/from-sql'
import { refOf } from '@nexgile/agent-ontology/drafting'
import { nameKey } from '@nexgile/agent-ontology/papers'
import type { SaidNumber } from '@nexgile/agent-ontology/from-queries'
import type { MapForNumbers } from '@nexgile/agent-spec/meanings'
import type { BusinessObject, MapThing } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapDraftWhy } from '@nexgile/platform-client'
import { askForJson, asReader, ENDS_ASKING, type Ready, type Words, wordsOf } from '../model.ts'
import type { DraftPapers, PaperLine } from '../papers.ts'
import { type DraftWork, NoDraft } from '../run.ts'
import * as store from '../store.ts'
import { draftedMap } from './map.ts'

/** Numbers that it is told because somebody counts them already. */
const MOST_FOUND = 150
/** Asked anew when tables came into the map, and not more often than this. */
const MOST_ROUNDS = 3
/** A sentence of which more numbers rest is a rule for all of them, and not about one. */
const ABOUT = 3
const KEPT = 'numbers said'
const KEPT_ROWS = 'numbers rows'
const ANSWER = 'numbers answer '
const KEPT_STATES = 'numbers states'
/** Tables of which it may say in one answer that several rows are one. */
const MOST_TABLES = 20

/** As the model wrote it, with the names of its sentences and of its number that hold for the whole run. */
type Raw = Record<string, unknown> & { sentences: string[]; is: string }
interface Kept { about: string; rounds: number; numbers: { raw: Raw; rates: unknown }[] }

/** What it said of tables in which several rows are one, with its sentences as above. */
interface KeptRows { about: string; rounds: number; moved: Raw[]; first: Raw[] }

export interface SaidByModel {
  number: ModelNumber
  /** The group of a place that it says it is. */
  means: string | null
  /** The document that says how it is counted. */
  paper: { file: string; name: string } | null
  /** What belongs to it in that document, as `DraftPapers.place` knows it. */
  meanings: string[]
}
export interface ToRead {
  /** Without the numbers that this run wrote itself. */
  map: MapForNumbers
  /** Where somebody counts already. */
  groups: readonly NumberGroup[]
  /** How each number of the map is counted, by its id. */
  measures: ReadonlyMap<string, Measure>
  /** Objects whose amounts are in several currencies, each with the field that names it. */
  currencies: ReadonlyMap<string, string>
  /** A thing of which nobody has spoken yet, for a number that no thing of the map can hold. */
  ownThing(object: BusinessObject): MapThing | null
  /** The different values of a column with few of them. Null: nobody can tell, or it has many. */
  valuesOf(object: string, field: string): Promise<readonly string[] | null>
}
/** `things`: those of `ownThing` that these numbers need. */
export interface ReadByModel { said: SaidByModel[]; things: MapThing[] }

/** What one question is about. `groups`: the places where somebody counts already, as `n1` and so on, and `lines` the sentences, as `s1`. */
interface Asked { given: NumbersGiven; lines: readonly PaperLine[]; groups: readonly NumberGroup[]; found: ReadonlyMap<string, { said: SaidNumber; measure: Measure }>; valuesOf: ToRead['valuesOf'] }
interface Taken { number: ModelNumber; rates: unknown }
type Ask = (one: DraftModelRequest) => Promise<Record<string, unknown> | null>

export class SaidNumbers {
  constructor(private readonly work: DraftWork, private readonly ready: Ready | null, private readonly papers: DraftPapers | null) {}
  get model(): string { return this.ready?.selected.model ?? '' }
  /** Everything that the papers say. */
  async sentences(): Promise<string[]> { return (await this.papers?.sentences() ?? []).map(({ text, word }) => `${word}. ${text}`) }

  /**
   * The map in which a claim with three letters is one claim, and a customer with an old and a new number one customer. It is asked before the numbers, so that each of them counts a thing once.
   * What a person or a run before this one wrote stands, and then nothing of it comes back.
   */
  async rows(map: MapForNumbers): Promise<WithRows> {
    const { work, ready } = this
    const none: WithRows = { map, things: new Map(), objects: new Set() }
    if (!ready || Object.keys(map.objects).length === 0) return none
    const { given, lines } = await this.givenOf(map, ready)
    const question = rowsQuestion(given)
    if (question === null) return none
    const about = tablesIn(given)
    let kept = (await work.read('numbers_rows', (tx) => store.workOf<KeptRows>(tx, work.run.id, KEPT_ROWS))) ?? { about: '', rounds: 0, moved: [], first: [] }
    if (kept.about !== about && kept.rounds < MOST_ROUNDS && !(await this.isNothingNew(kept))) {
      const said = await this.orNothing(async () => this.answer(question.request, ready, await wordsOf(work)))
      const withKeys = (all: unknown): Raw[] => listOf(all).slice(0, MOST_TABLES).map((one) => ({ ...one, is: '', sentences: (Array.isArray(one.sentences) ? one.sentences : []).flatMap((id) => lines[Number(String(id).slice(1)) - 1]?.key ?? []) }))
      const more = said && await this.orNothing(async () => this.answer(rowsBeside(question, said), ready, await wordsOf(work)))
      const of = (kind: 'moved' | 'first'): Raw[] => [...kept[kind], ...withKeys(said?.[kind]), ...withKeys(more?.[kind])]
      const now: KeptRows = { about, rounds: kept.rounds + 1, moved: of('moved'), first: of('first') }
      await work.save('numbers_rows', async (tx) => { await store.putWork(tx, work.run.id, KEPT_ROWS, now); await this.saysWhy(tx) })
      kept = now
    }
    const ids = new Map(lines.map(({ key }, at) => [key, `s${at + 1}`]))
    const withIds = (all: readonly Raw[]) => all.map((one) => ({ ...one, sentences: one.sentences.flatMap((key) => ids.get(key) ?? []) }))
    // a thing of several systems waits while nobody has said which one of two tables counts. What is written of it now has its name already, because a name that the map has stays
    const called = ({ table, questions }: BusinessObject): string | null => { const ref = table !== undefined && questions ? refOf(questions.connection, table) : null; return ref !== null && work.pool.thingWith(ref) ? work.pool.partOf(ref).title : null }
    return withRows(map, readRows({ moved: withIds(kept.moved), first: withIds(kept.first) }, given, question.data), called)
  }

  async read({ map, groups, measures, currencies, ownThing, valuesOf }: ToRead): Promise<ReadByModel> {
    const { work, ready } = this
    if (!ready || Object.keys(map.objects).length === 0) return { said: [], things: [] }
    const { given: own, lines } = await this.givenOf(map, ready)
    const about = `${tablesIn(own)} ${Object.values(map.things).filter((thing) => !isOneTable(thing)).map(({ id }) => id).join(' ')}`
    const counted = groups.slice(0, MOST_FOUND)
    // what the map has is no news, and a number of it can be a part of another one
    const inMap = Object.values(map.numbers).flatMap((number) => { const own = measures.get(number.id); return own ? [{ title: number.title, also: number.also ?? [], said: number as SaidNumber, measure: own, place: 'the map' }] : [] })
    const all = [...counted.map(({ title, also, places: [first] }) => ({ title, also, said: first!.said, measure: first!.measure, place: sayPlace(first!) })), ...inMap].slice(0, MOST_FOUND)
    const given: NumbersGiven = {
      ...own, currencies, ownThing, language: work.run.about.language,
      found: all.map(({ title, also, said, place }, at) => ({ id: `n${at + 1}`, title, also, place, ...shownSaid(map, said) })),
    }
    const of: Asked = { given, lines, groups: counted, found: new Map(all.map(({ said, measure }, at) => [`n${at + 1}`, { said, measure }])), valuesOf }
    this.states = (await work.read('numbers_states', (tx) => store.workOf<Record<string, StateSeen>>(tx, work.run.id, KEPT_STATES))) ?? this.states
    let kept = (await work.read('numbers_said', (tx) => store.workOf<Kept>(tx, work.run.id, KEPT))) ?? { about: '', rounds: 0, numbers: [] }
    if (kept.about !== about && kept.rounds < MOST_ROUNDS && !(await this.isNothingNew(kept))) {
      const now: Kept = { about, rounds: kept.rounds + 1, numbers: [...kept.numbers, ...await this.ask(of, ready, (await this.again(kept, of)).said.map(({ number }) => number))] }
      await work.save('numbers_said', async (tx) => { await store.putWork(tx, work.run.id, KEPT, now); await store.dropWork(tx, work.run.id, ANSWER); await this.saysWhy(tx) })
      kept = now
    }
    return this.again(kept, of)
  }

  /** The tables and the sentences that it may read. */
  private async givenOf(map: MapForNumbers, ready: Ready): Promise<{ given: Required<RowsGiven>; lines: readonly PaperLine[] }> {
    const { work } = this
    const connections = new Set(work.sources.map(({ connection }) => connection))
    const lines = await this.papers?.sentences() ?? []
    return {
      lines,
      given: {
        language: work.run.about.language, map: await this.forModel(map, ready), sentences: lines.map(({ text, word, paper, dated }, at) => ({ id: `s${at + 1}`, text, word, paper, dated })),
        sourceOf: ({ questions }) => work.sources.find(({ connection }) => connection === questions?.connection)?.name ?? '', isOpen: ({ questions }) => questions !== undefined && connections.has(questions.connection),
      },
    }
  }

  /** Words of an entry that stand in a document which this model may not read are not in it. */
  private async forModel(map: MapForNumbers, ready: Ready): Promise<MapForNumbers> {
    const { work } = this
    const shown = await work.read('numbers_for_model', async (tx) => asReader(tx, ready, work.userId, async () => draftedMap(tx, await work.rights(tx), { objects: new Map(), numbers: [], standing: work.run.about.standing })))
    const its = shown.askable.overThings?.map
    const withWords = <Of extends { id: string }>(all: Readonly<Record<string, Of>>, other: Readonly<Record<string, object>> | undefined): Record<string, Of> => Object.fromEntries(Object.entries(all).map(([id, one]) => {
      const { description: _own, ...rest } = one as Of & { description?: string }
      const words = (other?.[id] as { description?: string } | undefined)?.description
      return [id, { ...rest, ...(words !== undefined && { description: words }) } as unknown as Of]
    }))
    return { ...map, objects: withWords(map.objects, its?.objects), things: withWords(map.things, its?.things) }
  }

  // ── asking ─────────────────────────────────────────────────────────────────

  /** When the model is away or its money is spent, what is there already stands. An agent that ended for that has waited for it already. */
  private async orNothing<Of>(ask: () => Promise<Of>): Promise<Of | null> {
    const { why } = this.work.agent
    if (why !== undefined && ENDS_ASKING.has(why)) return null
    try { return await ask() } catch (error) { if (!(error instanceof NoDraft) || !ENDS_ASKING.has(error.why)) throw error; this.ended = error.why; return null }
  }
  private ended: CompanyMapDraftWhy | null = null
  /** As for the tables: where a run meets nothing new, no model is asked and nothing is paid. */
  private async isNothingNew({ rounds }: { rounds: number }): Promise<boolean> { return rounds === 0 && await this.work.read('numbers_asked', (tx) => store.askedEarlier(tx, this.work.run.id)) }
  /** The page says why numbers of the model are missing, as it does for its agent. */
  private async saysWhy(tx: OrgTx): Promise<void> { if (this.ended !== null) await store.change(tx, this.work.run.id, { why: this.ended }) }

  private async ask(of: Asked, ready: Ready, before: readonly ModelNumber[]): Promise<Kept['numbers']> {
    const taken: Taken[] = []
    await this.orNothing(async () => {
      const words = await wordsOf(this.work)
      for (const question of numbersQuestions(of.given)) await this.askOne(question, of, { taken, before, ask: (one) => this.answer(one, ready, words) })
    })
    return taken.map(({ number: { raw, sentences, is }, rates }) => ({
      rates, raw: { ...raw, sentences: sentences.flatMap((id) => of.lines[Number(id.slice(1)) - 1]?.key ?? []), is: is === null ? '' : of.groups[Number(is.slice(1)) - 1]?.id ?? '' },
    }))
  }

  private async askOne({ request, data }: NumbersQuestion, { given, found, valuesOf }: Asked, { taken, before, ask }: { taken: Taken[]; before: readonly ModelNumber[]; ask: Ask }): Promise<void> {
    const takes = async (json: Record<string, unknown>, rates: unknown): Promise<{ one: ReturnType<typeof readNumbers>; wrong: ReturnType<typeof readCheck> }> => {
      const one = await this.reads({ ...json, rates }, { given, data, found, before: [...before, ...taken.map(({ number }) => number)] }, valuesOf)
      const wrong = await this.look(one.numbers, data, ask)
      taken.push(...one.numbers.filter(({ id }) => !wrong.has(id)).map((number) => ({ number, rates })))
      return { one, wrong }
    }
    const said = await ask(request)
    // nothing to count in the tables of a company: that is a slip more often than it is true
    const first = said && listOf(said.numbers).length === 0 ? await ask({ ...request, text: `${request.text}\n\n${noneYet}` }) : said
    if (!first) return
    const { one, wrong } = await takes(first, first.rates)
    const problems = [...one.problems, ...wrong.values()]
    const again = problems.length === 0 ? null : await ask({ ...request, text: `${request.text}\n\n${againAbout([...one.again, ...one.numbers.filter(({ id }) => wrong.has(id)).map(({ raw }) => raw)], problems)}` })
    if (again) await takes(again, again.rates ?? first.rates)
    // one that has nothing to say is not asked what else there is
    const more = taken.length === 0 ? null : await ask({ ...request, text: `${request.text}\n\n${moreBeside(taken.map(({ number }) => number))}` })
    if (more) await takes(more, more.rates ?? taken.find(({ rates }) => rates != null)?.rates)
  }
  private async look(numbers: readonly ModelNumber[], data: string, ask: Ask): Promise<ReturnType<typeof readCheck>> {
    const said = numbers.length === 0 ? null : await ask(checkQuestion(numbers, data))
    return said ? readCheck(said, numbers) : new Map()
  }

  /**
   * "Storniert" of a handbook can be "Storno", "cancelled" or "ملغى" in the source, and then nothing would be left out. So the source is asked which values such a column has, and of them only the one of
   * which the sentences speak is kept. Where none does, the model is asked what programs write for that state. It sees none of the values: what it wrote is refused, when it is, in its own words.
   */
  private async reads(json: Record<string, unknown>, given: ReadingWith, valuesOf: ToRead['valuesOf']): Promise<ReadNumbers> {
    for (;;) {
      const open = new Map<string, StateAsked>()
      const stateOf = (asked: StateAsked): StateSeen | undefined => {
        const key = Bun.hash(JSON.stringify(asked)).toString(36)
        if (key in this.states) return this.states[key]
        open.set(key, asked)
        return undefined
      }
      const read = readNumbers(json, { ...given, given: { ...given.given, stateOf } })
      if (open.size === 0) return read
      const nowhere = new Map<string, { asked: StateAsked; values: readonly string[]; keys: string[] }>()
      for (const [key, asked] of open) {
        const values = await valuesOf(asked.object, asked.field)
        const seen = values && stateAmong(values, asked)
        this.states[key] = seen
        if (seen?.length !== 0 || !canHaveAnotherName(asked, values!)) continue
        // one question for all numbers that speak of this state
        const state = `${asked.object} ${asked.field} ${asked.value}`
        if (state in this.states) this.states[key] = this.states[state]!
        else if (nowhere.has(state)) nowhere.get(state)!.keys.push(key)
        else nowhere.set(state, { asked, values: values!, keys: [state, key] })
      }
      if (nowhere.size > 0) {
        const all = [...nowhere.values()]
        const { objects } = given.given.map
        const named = await this.orNothing(async () => this.answer(waysQuestion(all.map(({ asked }) => ({ ...asked, column: objects[asked.object]!.fields[asked.field]!.title ?? asked.field }))), this.ready!, await wordsOf(this.work)))
        if (named) for (const [at, { values, keys }] of all.entries()) for (const key of keys) this.states[key] = stateByWays(named, at, values)
      }
      await this.work.save('numbers_states', (tx) => store.putWork(tx, this.work.run.id, KEPT_STATES, this.states))
    }
  }
  private states: Record<string, StateSeen> = {}

  /** An answer that could not be read is asked for once more. */
  private async answer(request: DraftModelRequest, ready: Ready, words: Words): Promise<Record<string, unknown> | null> {
    const { work } = this
    const name = `${ANSWER}${Bun.hash(JSON.stringify([request.instructions, request.text])).toString(36)}`
    const before = await work.read('numbers_answer', (tx) => store.workOf<{ json: Record<string, unknown> | null }>(tx, work.run.id, name))
    if (before) return before.json
    for (const isLast of [false, true]) {
      await work.read('numbers_right', (tx) => work.rights(tx))
      const { json, counted } = await askForJson(work, ready, words, request)
      await work.save('numbers_answer', async (tx) => { if (json !== null || isLast) await store.putWork(tx, work.run.id, name, { json }) }, counted)
      if (json !== null) return json
    }
    return null
  }

  // ── what holds now ─────────────────────────────────────────────────────────

  /** A number that needs a thing of its own table changes how the others over that table are counted, so then all are read once more: as they will be when that thing stands in the map. */
  private async again(kept: Kept, of: Asked): Promise<ReadByModel> {
    const things: MapThing[] = []
    for (;;) {
      const said = await this.readAll(kept, { ...of, given: withThings(of.given, things) })
      const news = said.flatMap(({ number: { thing } }) => thing ?? [])
      if (news.length === 0) return { said, things }
      things.push(...new Map(news.map((one) => [one.id, one])).values())
    }
  }
  private async readAll({ numbers }: Kept, { given, lines, groups, found, valuesOf }: Asked): Promise<SaidByModel[]> {
    const data = [...numbersQuestions(given).map((one) => one.data), ...numbers.flatMap(({ raw }) => Object.values(raw).filter((one) => typeof one === 'string'))].join('\n')
    const ids = new Map(lines.map(({ key }, at) => [key, `s${at + 1}`]))
    const taken: ModelNumber[] = []
    for (const { raw, rates } of numbers) {
      if (raw.sentences.some((key) => !ids.has(key))) continue
      const is = groups.findIndex(({ id }) => id === raw.is)
      taken.push(...(await this.reads({ numbers: [{ ...raw, sentences: raw.sentences.map((key) => ids.get(key)!), is: is < 0 ? '' : `n${is + 1}` }], rates }, { given, data, found, before: taken }, valuesOf)).numbers)
    }
    const times = new Map<string, number>()
    for (const { sentences } of taken) for (const id of sentences) times.set(id, (times.get(id) ?? 0) + 1)
    const isCalled = ({ title, also }: ModelNumber, word: string): boolean => [title, ...also].some((one) => nameKey(one) === nameKey(word))
    return taken.map((number): SaidByModel => {
      // the sentence that is about this number, and not one that is a rule for every number
      const own = number.sentences.filter((id) => times.get(id)! <= ABOUT).toSorted((a, b) => times.get(a)! - times.get(b)!).map((id) => lines[Number(id.slice(1)) - 1]!)
      const [first] = own
      return {
        number, means: number.is === null ? null : groups[Number(number.is.slice(1)) - 1]?.id ?? null, paper: first ? { file: first.fileId, name: first.paper } : null,
        // what the handbook says of "turnover" stands at the turnover, and not at the number of orders, which leaves out the same ones
        meanings: [...new Set(own.filter(({ word }) => isCalled(number, word) || !taken.some((other) => isCalled(other, word))).map(({ meaning }) => meaning))],
      }
    })
  }
}

/** It has nothing that its table does not have, such as one that a draft made for a number, so nobody has to be asked anew for it. */
const isOneTable = ({ in: parts }: MapThing): boolean => { const [part, more] = Object.values(parts); return more === undefined && part?.moved_to === undefined && part?.first_by === undefined }
/** Changes when a table or a column comes into the map. */
const tablesIn = ({ map, isOpen }: Required<RowsGiven>): string => Bun.hash(JSON.stringify(Object.values(map.objects).filter(isOpen).map(({ id, fields }) => [id, Object.keys(fields)]))).toString(36)
