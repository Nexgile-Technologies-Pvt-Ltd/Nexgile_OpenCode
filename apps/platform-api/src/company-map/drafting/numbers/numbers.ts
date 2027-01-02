/**
 * DRF-2 (#2447): the numbers that a draft proposes, each with the place where the company counts it today, and a try beside that place (docs/cloud/company-map-drafts.md).
 *
 * 1. **Look.** Views, kept answers and questions that came again and again are read as text, and each number in them is put into the words of the map.
 * 2. **Read.** With a model, what the papers say and what the tables can give beside that (said.ts).
 * 3. **Compare.** Counted the same way is one number with several places. Of the same name and counted in another way is a question for a person: both stand beside each other, and nothing here
 *    chooses. What the map has already, under whatever name, is said and not proposed again.
 * 4. **Try.** Each number is worked out for the newest time that is over, and held against its place when there is one.
 * 5. **Write.** A draft for the map, in one step with what the tables have to say for it: that an amount may be added up, and which column has its currency.
 *
 * It begins anew after each answer of a person. What a source was asked is kept until the end of the run, so nothing is asked twice.
 */
import {
  againstPapers, calledIn, type CountingPlace, type Days, daysBetween, groupNumbers, idOfPlace, isOfModel, isSame, lengthsIn, LONGEST_LENGTH, type Measure, measureIn, measuresOf, namesMoney, type NumberGroup, NUMBERS_PROMPT_VERSION, numberToFind, type OpenRows, openRows, type PlaceLeft, placeOfModel, type PlaceNumber,
  readPlaces, type ReadPlaces, rowsToFind, sayPlace, sayRows, shareOfAll, thingToFind, whereToday, withAllRows, withEnd, withLimit, withNeeds, withoutRows, type WithRows, withThings,
} from '@nexgile/agent-ontology/drafting/numbers'
import { objectsIn, refOf } from '@nexgile/agent-ontology/drafting'
import { entryKey, type EntryContent, originOf } from '@nexgile/agent-ontology/entry'
import { fieldForColumn, placeOf, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { isCurrency, type Tables, thingOfRows, thingsIn } from '@nexgile/agent-ontology/from-queries'
import { idOfName, type MapForNumbers, nameOfId, namesInText } from '@nexgile/agent-spec/meanings'
import type { BusinessObject, MapThing, WrittenDay } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { type CompanyMapDraftNumber, MAP_DRAFT_LIMITS as L, MAP_DRAFT_UNKNOWN } from '@nexgile/platform-client'
import { type CompanyFind, mapSeenBy, putFinds, takeBack } from '../../drafts.ts'
import { lockMap } from '../../store.ts'
import type { DraftWork } from '../run.ts'
import * as store from '../store.ts'
import { draftedMap, type NewNumber } from './map.ts'
import { answersOf, questionsOf, readProcedures, readQuery, readViews, type SourceOfNumbers, type TableInMap } from './places.ts'
import type { SaidByModel, SaidNumbers } from './said.ts'
import { askNumberOf, askPlace, howManyIn, isTheSame, percentMore, shorter, type Told, valuesIn } from './tries.ts'

/** Asked so often, a number is one that people need. */
const OFTEN = 3
/** A place whose last line is so much older than the newest one of its source is not used any more, in days. */
const NOT_USED = 400
/** Of one name, so many can be chosen from: the last choice is that each of them counts. */
const MOST_CHOICES = L.options - 1
/** So many limits a person is asked about: a list of them is work that nobody does. */
const MOST_LIMITS = 6
/** And about so many kinds of rows, such as cancelled orders: each answer holds for all numbers over the same table of which it is open, and for a mark for all of one system. */
const MOST_ROWS = 6
/** A column with more different values holds names or texts, and no states. */
const MOST_VALUES = 60
const KEPT = 'numbers'
/** The answers about rows of which nobody has written down whether they count. */
const LEFT_OUT = 'out'
const COUNTED = 'in'
const LEAVE_OUT = 'No, leave it out'
const COUNTS = 'Yes, it counts'
const EACH = 'each'
/** What a run writes of them belongs together, and is decided after the tables on which it rests. */
const PART = { part: 'numbers all', title: 'numbers', place: 900_000 }
/** A thing stands above the numbers over it: whoever decides decides on it first. */
const PART_OF_THING = { ...PART, place: PART.place - 1 }

type NumberRow = store.DraftNumberRow
/** What was asked already, until the run ends. */
interface Kept {
  /** What each place gave, by `idOfPlace`. */
  there: Record<string, Told>
  /** What each number gave, by its id and its days. */
  own: Record<string, Told>
  /** How many currencies a column has, by `connection table column`. */
  currencies: Record<string, number | null>
  /** Whether a length that a number adds up goes on without an end in some of its rows. */
  endless?: Record<string, boolean>
  /** Sources whose procedures count nothing that is open here. Of every other source their text is asked for once more when the run goes on, because nothing of it is kept. */
  noProcedures?: string[]
  /** The entry of the map that this run wrote for it, and how it was counted then. */
  made: Record<string, { id: string; as: string }>
}
interface OfSource { source: SourceOfNumbers; places: CountingPlace[]; statements: Map<string, string>; tables: Tables; objects: Map<string, EntryContent> }
/** `things`: those of which the map does not know yet that several rows are one. `own`: those of which nobody has spoken yet, and over which some of the numbers go. */
interface Looked { numbers: ReadPlaces['numbers']; left: PlaceLeft[]; map: MapForNumbers; changed: Set<string>; things: WithRows['things']; own: MapThing[] }
/** A number of the map, and how it is counted. Null: it cannot be worked out now. */
interface InMapAlready { title: string; names: Set<string>; measure: Measure | null }
/** `chosen`: it counts. `each`: it and the others count. */
type Choice = 'chosen' | 'each' | 'not_chosen' | 'nobody_knows' | 'asks'
interface Said { question: string; answer: string }
/** What a model said, and what people said about it. `limit`: null when nobody has said it yet, and the answer `unknown` when nobody could. `rows`: of which it is still open whether they count. */
interface OfModel extends SaidByModel { limit: Said | null; answers: Said[]; unsaid: string[]; rows: OpenRows[] }
/** Of a number that is made of others: each of them by the name that its formula has for it, and the one that is not there. */
interface Made { beside: ReadonlyMap<string, NumberGroup>; lacks: string | null }
interface ToWrite { group: NumberGroup; row: NumberRow; made: Made; ofModel: OfModel | null }

export class DraftNumbers {
  private kept: Kept = { there: {}, own: {}, currencies: {}, made: {} }
  /** Somebody has to say first which one counts, so a sentence about one of them has no place yet. */
  isAsking = false
  /** What the papers say of a number that a view counts, and the view does not do. */
  private against: OpenRows[] = []
  private againstAs: (groups: readonly NumberGroup[]) => OpenRows[] = () => []
  /** The entry to which a sentence of a document belongs, because a number was read out of it. */
  readonly belongs = new Map<string, string>()
  constructor(private readonly work: DraftWork, private readonly said: SaidNumbers) {}

  async propose(): Promise<void> {
    const { work } = this
    this.kept = (work.kept(KEPT) as Kept | undefined) ?? this.kept
    const before = work.steps.find((step) => step.do === 'numbers')
    if (!before) work.step('numbers', { isDone: false, views: 0, others: 0, found: 0, proposed: 0 })
    const all: OfSource[] = []
    for (const source of work.sources) all.push(await this.look(source))
    const { looked, known } = await this.inTheMap(all)
    const isNeeded = ({ places }: NumberGroup): boolean => places.some(({ place }) => place.kind !== 'question') || timesOf(places) >= OFTEN
    if (!before) this.says(all, [], [], false)
    const ofModel = await this.ofModel(all, looked, known, groupNumbers(looked.numbers).groups.filter(isNeeded))
    const { groups, conflicts } = groupNumbers(looked.numbers)
    this.against = this.againstAs(groups)
    // one that is made of others comes after them
    const depthOf = (one: NumberGroup): number => Math.max(0, ...needsOf(one).map((id) => 1 + Math.max(0, ...groups.flatMap((other) => (other !== one && other.places.some(({ model }) => model?.id === id) ? [depthOf(other)] : [])))))
    const needed = groups.filter(isNeeded).toSorted((a, b) => depthOf(a) - depthOf(b))
    const choices = await this.choices(conflicts.map((ids) => ids.filter((id) => needed.some((one) => one.id === id))).filter((ids) => ids.length > 1))
    const rows: NumberRow[] = []
    const toWrite: ToWrite[] = []
    for (const group of needed) {
      const made = this.madeOf(group, needed, rows, conflicts)
      const own = isOfModel(group) ? ofModel.find(({ number }) => number.id === group.places[0]!.model!.id) ?? null : null
      const row = await this.judged(group, { looked, known, all, choice: choices.get(group.id) ?? null, made, ofModel: own })
      rows.push(row)
      if (row.state === 'proposed') toWrite.push({ group, row, made, ofModel: own })
    }
    this.notUsed(rows, toWrite)
    this.apart(rows, conflicts)
    rows.push(...this.leftOf(looked.left))
    const news = [...this.questions(conflicts, rows, choices), ...this.rowsToAsk(rows, ofModel, looked.map), ...this.limitsToAsk(rows, ofModel)].slice(0, Math.max(0, L.questions - work.questions.length))
    // nobody is asked about it any more, so nobody will say it
    const asked = new Set([...work.questions.map(({ question }) => question), ...news.map(({ question }) => question)].flatMap(({ numbers }) => numbers ?? []))
    for (const row of rows) if (row.state === 'asks' && !asked.has(row.id)) Object.assign(row, { state: 'left', why: { code: 'nobody_knows', name: null } })
    this.isAsking = rows.some(({ state }) => state === 'asks')
    await work.save('numbers', async (tx) => {
      await this.write(tx, toWrite, looked, all)
      await this.takeDoublesBack(tx, groups, rows, known)
      for (const one of news) await store.putQuestion(tx, work.run.id, one)
      await store.putNumbers(tx, work.run.id, rows.toSorted((a, b) => ORDER[a.state] - ORDER[b.state]).slice(0, L.numbers))
      await store.putWork(tx, work.run.id, KEPT, this.kept)
      this.says(all, needed, rows, true)
    })
    for (const { number: { id }, meanings } of ofModel) {
      const entry = rows.find((row) => row.entry !== null && needed.some((group) => group.id === row.id && group.places.some(({ model }) => model?.id === id)))?.entry
      if (entry != null) for (const meaning of meanings) if (!this.belongs.has(meaning)) this.belongs.set(meaning, entryKey('number', entry))
    }
  }
  private says(all: readonly OfSource[], needed: readonly NumberGroup[], rows: readonly NumberRow[], isDone: boolean): void {
    const places = all.flatMap((one) => one.places)
    this.work.step('numbers', { isDone, views: places.filter(({ kind }) => kind === 'view').length, others: places.filter(({ kind }) => kind !== 'view').length, found: needed.length, proposed: rows.filter(({ state }) => state === 'proposed').length })
  }

  // ── where they are counted ─────────────────────────────────────────────────

  private async look(source: SourceOfNumbers): Promise<OfSource> {
    const { work } = this
    const { connection } = source
    const { answers, questions, objects } = await work.read('numbers', async (tx) => {
      const viewer = await work.rights(tx)
      return { answers: await answersOf(tx, viewer, source), questions: await questionsOf(tx, viewer, source), objects: objectsIn(await mapSeenBy(tx, viewer), connection, source.tables) }
    })
    const statements = new Map<string, string>()
    const read = await readViews(source)
    const places = read.views.map(({ place }) => place)
    for (const { id, statement } of answers) {
      statements.set(`answer ${id}`, statement)
      places.push({ id: `answer ${id}`, kind: 'answer', connection, name: null, query: await readQuery(source.counts.system, statement), why: { code: 'not_readable' }, answer: id })
    }
    for (const { statement, times } of questions) {
      const id = `question ${Bun.hash(statement).toString(36)}`
      const query = await readQuery(source.counts.system, statement)
      if (query === null) continue
      statements.set(id, statement)
      places.push({ id, kind: 'question', connection, name: null, query, times })
    }
    const inMap = (place: string): TableInMap | null => {
      const object = objects.get(place)
      if (!object) return null
      const fields = (object.fields ?? {}) as Record<string, { column?: string; written?: WrittenDay }>
      const keys = Array.isArray(object.key) ? (object.key as string[]).map((name) => fields[name]?.column ?? name) : null
      return { keys, days: new Map(Object.entries(fields).flatMap(([name, { column, written }]) => (written ? [[column ?? name, written] as const] : []))) }
    }
    const tables = read.tables(inMap)
    if (!this.kept.noProcedures?.includes(connection)) {
      const counting = await readProcedures(source, tables)
      if (counting?.length === 0) (this.kept.noProcedures ??= []).push(connection)
      places.push(...(counting ?? []))
    }
    return { source, places, statements, objects, tables }
  }

  /** Everything that was found in the words of the map, and how the numbers are counted that it has. */
  private async inTheMap(all: readonly OfSource[]): Promise<{ looked: Looked; known: Map<string, InMapAlready> }> {
    const { work } = this
    const { overThings } = (await work.read('numbers_map', async (tx) => draftedMap(tx, await work.rights(tx), { objects: new Map(), numbers: [], standing: work.run.about.standing }))).askable
    const { map, things, objects: joining } = await this.said.rows(overThings?.map ?? { objects: {}, links: {}, numbers: {}, things: {} } as MapForNumbers)
    this.drafted = map
    this.ownThings.clear()
    const looked: Looked = { numbers: [], left: [], map, changed: joining, things, own: [] }
    const measures = overThings ? measuresOf(overThings.map, overThings.reach) : new Map<string, never>()
    const known = new Map(Object.values(looked.map.numbers).map((number) => [number.id, { title: number.title, names: new Set([number.title, ...(number.also ?? [])].map((word) => calledIn(word, null).name)), measure: measures.get(number.id) ?? null }]))
    for (const { source, places, tables, objects } of all) {
      const read = readPlaces(places, { tables, engine: source.counts.system === 'snowflake' || source.counts.system === 'databricks' ? source.counts.system : null, objectOf: (table) => objects.get(table)?.id ?? null, ownThing: this.ownThing }, looked.map)
      looked.numbers.push(...read.numbers)
      looked.left.push(...read.left)
      looked.map = read.map
      looked.own.push(...read.things)
      for (const id of read.changed) looked.changed.add(id)
    }
    return { looked, known }
  }
  /** What one row of a table is, for a number that needs more than this table. A thing of several systems waits while nobody has said which one of two tables counts, and no second one is made beside it. */
  private readonly ownThing = (object: BusinessObject): MapThing | null => {
    const { id, table, questions } = object
    const before = this.ownThings.get(id)
    if (before !== undefined) return before
    const ref = table === undefined || questions === undefined ? null : refOf(questions.connection, table)
    const thing = ref !== null && this.work.pool.thingWith(ref) ? null : thingOfRows(object, withThings({ map: this.drafted }, [...this.ownThings.values()].flatMap((one) => one ?? [])).map)
    this.ownThings.set(id, thing)
    return thing
  }
  private readonly ownThings = new Map<string, MapThing | null>()
  private drafted: MapForNumbers = { objects: {}, links: {}, numbers: {}, things: {} }

  /** What a model read out of papers and tables, put beside what was found. */
  private async ofModel(all: readonly OfSource[], looked: Looked, known: ReadonlyMap<string, InMapAlready>, groups: readonly NumberGroup[]): Promise<OfModel[]> {
    const own = new Set(Object.values(this.kept.made).map(({ id }) => id))
    const without = { ...looked.map, numbers: Object.fromEntries(Object.entries(looked.map.numbers).filter(([id]) => !own.has(id))) }
    const { said, things } = await this.said.read({ ownThing: this.ownThing, map: without, groups, measures: new Map([...known].flatMap(([id, { measure }]) => (measure && !own.has(id) ? [[id, measure] as const] : []))), currencies: await this.currenciesOf(all), valuesOf: (object, field) => this.valuesOf(all, object, field) })
    looked.own.push(...things)
    looked.map = withThings(looked, things).map
    const before = said.length === 0 ? [] : [...this.work.questions, ...(await this.work.read('numbers_limits', (tx) => store.numbersChosen(tx, this.work.run.id)))].filter(({ asks }) => asks === 'limit')
    const withObjects = (objects: readonly BusinessObject[]): MapForNumbers => ({ ...looked.map, objects: { ...looked.map.objects, ...Object.fromEntries(objects.map((object) => [object.id, object])) } })
    const now = said.flatMap((one): OfModel[] => {
      const limit = limitSaid(one.number, before)
      const number = limit === null || limit.answer === MAP_DRAFT_UNKNOWN ? one.number : withLimit(one.number, limit.answer, withObjects(one.number.objects))
      return number ? [{ ...one, number, limit, answers: limit && number !== one.number ? [limit] : [], unsaid: [], rows: [] }] : []
    })
    for (const one of now) await this.untilItsEnd(one, looked, withObjects(one.number.objects))
    // one that a view counts in the same way is settled by that view
    const isOpen = ({ number }: OfModel): boolean => !groups.some(({ places }) => places.some(({ measure }) => isSame(measure, number.measure)))
    // what one of them needs of a table is there for all
    const map = withObjects(now.flatMap(({ number }) => number.objects))
    const [counted, sentences] = [groups.map(({ id, title, places: [first] }) => ({ id, title, said: first!.said })), await this.said.sentences()]
    for (const [at, open] of openRows(now.filter(isOpen).map(({ number }) => number), counted, map, sentences).entries()) this.withRows(now, open, { before, map, isAsked: at < MOST_ROWS })
    const marking = now.filter(isOpen).map(({ number }) => number)
    // a view's number has another name as soon as the papers have one for it
    this.againstAs = (named) => againstPapers(marking, counted.map((one) => ({ ...one, title: named.find(({ id }) => id === one.id)?.title ?? one.title })), map, sentences)
    const placeIn = new Map(all.flatMap(({ objects, source }) => [...objects].map(([place, { id }]) => [id, { place, connection: source.connection }] as const)))
    const parts = now.map(({ number }) => number)
    return now.flatMap((one) => { const number = shareOfAll(one.number, parts, map); return number ? [{ ...one, number }] : [] }).filter(({ number, paper, means }) => {
      const first = placeIn.get(number.tables[0]!)
      if (!first) return false
      for (const object of number.objects) { looked.map = withObjects([object]); looked.changed.add(object.id) }
      looked.numbers.push(placeOfModel(number, { connection: first.connection, table: first.place, paper, means, tables: number.tables.flatMap((id) => { const at = placeIn.get(id); return at?.connection === first.connection ? [at.place] : [] }) }))
      return true
    })
  }

  /** 31 December 9999 is no end of anything, so a length up to that day is left out of a sum and of an average. What is asked of the source is only how long the longest one is. */
  private async untilItsEnd(one: OfModel, { changed, things, own }: Looked, map: MapForNumbers): Promise<void> {
    const kept = (this.kept.endless ??= {})
    for (const { longest, end } of lengthsIn(one.number.said)) {
      const key = Bun.hash(JSON.stringify(longest)).toString(36)
      if (!(key in kept)) {
        const objects = new Map([...changed, ...one.number.objects.map(({ id }) => id)].flatMap((id) => (map.objects[id] ? [[id, map.objects[id]] as const] : [])))
        const told = await askNumberOf(this.work, { title: one.number.title, said: longest, objects, things: onlyThings(things, own), beside: [] }, null)
        kept[key] = !('why' in told) && Number(told.value) > LONGEST_LENGTH
        await this.keep()
      }
      if (!kept[key]) continue
      const said = withEnd(one.number.said, end)
      const measure = measureIn(said, map)
      if (measure) one.number = { ...one.number, said, measure }
    }
  }

  /** What one number leaves out and others do not say: as a person decided it, or as a question. */
  private withRows(all: OfModel[], open: OpenRows, { before, map, isAsked }: { before: readonly store.QuestionRow[]; map: MapForNumbers; isAsked: boolean }): void {
    const own = all.filter(({ number }) => open.numbers.includes(number.id))
    for (const one of own) {
      const asked = before.find(({ question: { rows } }) => rows?.key === open.key && rows.numbers.includes(one.number.id))
      const answer = asked ? asked.answer ?? (asked.isUsed ? MAP_DRAFT_UNKNOWN : null) : isAsked ? null : MAP_DRAFT_UNKNOWN
      if (answer === null) { one.rows.push(open); continue }
      const counted = withAllRows(one.number, open, map)
      const said = answer === LEFT_OUT && counted === null ? withoutRows(one.number, open, map) : answer === COUNTED ? counted : null
      const measure = said && measureIn(said, map)
      if (said && measure) one.number = { ...one.number, said, measure }
      const question = sayRows(open, [one.number.title], map)
      // a sentence of the company stands for as long as nobody was asked whether it holds here
      if (answer === MAP_DRAFT_UNKNOWN) { if (asked || counted === null) one.unsaid.push(question) }
      else one.answers.push({ question, answer: answer === LEFT_OUT ? LEAVE_OUT : COUNTS })
    }
  }
  /** Whether a person said of one of these rows that it counts in this number, which a model had read and a view counts as well. */
  private isCounted(key: string, { places }: NumberGroup): boolean {
    return this.work.questions.some(({ answer, question: { rows } }) => answer === COUNTED && rows?.key === key && places.some(({ model }) => model !== undefined && rows.numbers.includes(model.id)))
  }
  private rowsToAsk(rows: readonly NumberRow[], ofModel: readonly OfModel[], map: MapForNumbers): Parameters<typeof store.putQuestion>[2][] {
    const all = new Map(ofModel.flatMap((one) => one.rows.map((open) => [open.key, open] as const)))
    return [...all.values()].flatMap((open) => {
      const before = new Set(this.work.questions.flatMap(({ question: { rows: asked } }) => (asked?.key === open.key ? asked.numbers : [])))
      const numbers = open.numbers.filter((number) => !before.has(number) && ofModel.some((one) => one.number.id === number && one.rows.includes(open)))
      const own = rows.filter(({ id, state }) => state === 'asks' && numbers.some((number) => isRowOf(id, number)))
      if (own.length === 0) return []
      const object = map.objects[open.object]!
      const question: store.AskedQuestion = {
        text: sayRows(open, own.map(({ title }) => title), map), because: '', ...(own[0]!.source !== null && { source: own[0]!.source }), numbers: own.map(({ id }) => id), options: [{ id: LEFT_OUT, text: LEAVE_OUT }, { id: COUNTED, text: COUNTS }],
        rows: { key: open.key, numbers, like: open.like, table: object.title, column: object.fields[open.field]?.title ?? open.field, values: open.values },
      }
      return [{ id: Bun.randomUUIDv7(), asks: 'limit' as const, question, at: new Date(this.work.env.now()) }]
    })
  }

  private limitsToAsk(rows: readonly NumberRow[], ofModel: readonly OfModel[]): Parameters<typeof store.putQuestion>[2][] {
    const { work } = this
    let asked = work.questions.filter(({ asks }) => asks === 'limit').length
    return rows.flatMap((row) => {
      const number = row.state === 'asks' ? ofModel.find((one) => one.number.limit !== null && isRowOf(row.id, one.number.id))?.number : undefined
      if (!number || work.questions.some(({ question }) => question.numbers?.includes(row.id))) return []
      if (asked++ >= MOST_LIMITS) { Object.assign(row, { state: 'left', why: { code: 'nobody_knows', name: null } }); return [] }
      const { question: own, choices, formula, where } = number.limit!
      const text = `Nobody has written down where the limit of "${number.title}" is. Which one counts?`
      // the words of the model stand below it. Whoever sees the draft may not open the document out of which it has them
      const question: store.AskedQuestion = { text, because: number.sentences.length === 0 ? own : '', ...(row.source !== null && { source: row.source }), numbers: [row.id], options: choices.map((choice, at) => ({ id: String(at + 1), text: String(choice) })), limit: { number: number.id, formula, where } }
      return [{ id: Bun.randomUUIDv7(), asks: 'limit' as const, question, at: new Date(work.env.now()) }]
    })
  }

  /** The numbers of which this one is made, as they stand now: where people chose another one of that name, it is that one. */
  private madeOf(group: NumberGroup, needed: readonly NumberGroup[], rows: readonly NumberRow[], conflicts: readonly string[][]): Made {
    const beside = new Map<string, NumberGroup>()
    const isThere = (id: string): boolean => rows.some((row) => row.id === id && (row.state === 'proposed' || row.state === 'there'))
    const lacks = (one: NumberGroup): string | null => {
      for (const id of needsOf(one)) {
        if (beside.has(id)) continue
        const own = needed.find(({ places }) => places.some(({ model }) => model?.id === id))
        const ids = own ? [own.id, ...(conflicts.find((all) => all.includes(own.id)) ?? [])] : []
        const now = needed.find((other) => ids.includes(other.id) && isThere(other.id))
        if (!now) return own?.title ?? nameOfId(id).replaceAll('_', ' ')
        beside.set(id, now)
        const more = lacks(now)
        if (more !== null) return more
      }
      return null
    }
    return { lacks: lacks(group), beside }
  }

  // ── what becomes of each ───────────────────────────────────────────────────

  private async judged(group: NumberGroup, { looked, known, all, choice, made: madeOf, ofModel }: { looked: Looked; known: ReadonlyMap<string, InMapAlready>; all: readonly OfSource[]; choice: Choice | null; made: Made; ofModel: OfModel | null }): Promise<NumberRow> {
    const [first] = group.places
    const { connection } = first!.place
    const { said } = first!
    const of = all.find(({ source }) => source.connection === connection)!
    const others = [...new Set(group.places.flatMap(({ model }) => model?.tables ?? []))].flatMap((id) => all.flatMap(({ source, objects }) => (source.connection === connection ? [] : [...objects].flatMap(([table, entry]) => (entry.id === id ? [{ source: source.connection, table }] : [])))))
    const base: NumberRow = {
      id: group.id, title: group.title, unit: group.unit, state: 'proposed', entry: null, formula: said.formula, where: whereToday(said) ?? null, day: said.day ?? null, source: connection, tables: [...new Set(group.places.flatMap(({ tables }) => tables))], ...(others.length > 0 && { others }),
      places: group.places.slice(0, L.numberPlaces).map(({ place, column, model }) => ({ kind: place.kind, source: connection, name: place.kind === 'paper' ? null : place.name, column: model ? null : column, answer: place.answer ?? null, times: place.times ?? null, file: place.file ?? null })), tried: null, differs: null, notTried: null, why: null,
    }
    const left = (code: string, name: string | null = null, more: Partial<NumberRow> = {}): NumberRow => ({ ...base, state: 'left', why: { code, name }, ...more })
    const open = isOfModel(group) ? first!.model!.limit : null
    if (open) {
      const row = { formula: open.formula, where: open.where }
      return ofModel?.limit?.answer === MAP_DRAFT_UNKNOWN ? left('nobody_knows', null, row) : { ...base, ...row, state: 'asks' }
    }
    if (ofModel && ofModel.rows.length > 0) {
      // who is asked which of two ways counts sees what each of them gives, also while something else about one of them is open
      const tried = choice === 'asks' && madeOf.lacks === null ? { tried: await this.triedOf(group, of, looked, madeOf), notTried: this.why } : {}
      return { ...base, ...tried, state: 'asks', entry: this.kept.made[group.id]?.id ?? null }
    }
    if (madeOf.lacks !== null) return left('lacks_number', madeOf.lacks)
    const same = [...known].find(([, { measure }]) => measure && group.places.some((one) => isSame(one.measure, measure)))
    // an answer of a person can make two numbers one, and then the one that this run wrote already stands for both
    if (same && this.kept.made[group.id] === undefined && Object.values(this.kept.made).some(({ id }) => id === same[0])) this.kept.made[group.id] = { id: same[0], as: asOf(group) }
    const made = this.kept.made[group.id]?.id
    if (made === undefined) {
      if (same) this.there.set(group.id, same[0])
      if (same) return { ...base, state: 'there', entry: same[0], tried: await this.triedOf(group, of, looked, madeOf), notTried: this.why }
      const called = new Set([group.name, calledIn(group.title, null).name, ...group.places.flatMap(({ name, model }) => (model ? [name] : []))])
      const other = [...known].find(([id, { names }]) => [...called].some((name) => names.has(name)) && !Object.values(this.kept.made).some((one) => one.id === id))
      if (other) return left('other_there', other[1].title, { entry: other[0], tried: await this.triedOf(group, of, looked, madeOf), notTried: this.why })
    }
    if ((await this.currenciesIn(first!.anyCurrency, of)) > 1) return left('two_currencies')
    const tried = await this.triedOf(group, of, looked, madeOf)
    const row: NumberRow = { ...base, tried, notTried: this.why, ...(made !== undefined && { entry: made }) }
    if (this.isEmpty) return { ...row, state: 'left', why: { code: 'counts_nothing', name: null } }
    if (this.isSilent) return { ...row, state: 'left', why: { code: 'no_own_value', name: null } }
    if (tried?.isSame === false) return { ...row, state: 'left', why: { code: 'differs', name: null } }
    if (choice === 'asks') return { ...row, state: 'asks' }
    if (choice === 'not_chosen' || choice === 'nobody_knows') return { ...row, state: 'left', why: { code: choice, name: null } }
    // both count, so the place tells them apart
    const view = first!.place.name
    return choice === 'each' ? { ...row, title: `${group.title} (${view === null ? sayPlace(first!) : view.slice(view.lastIndexOf('.') + 1)})` } : row
  }

  /** How far those of the same name are from each other. Who tried them may see only some rows, and then a percentage says nothing about the others. */
  private apart(rows: readonly NumberRow[], conflicts: readonly string[][]): void {
    const of = (one: NumberRow | undefined) => (one ? this.values.get(one.id) : undefined)
    for (const row of rows) {
      const ids = conflicts.find((all) => all.includes(row.id))
      const first = rows.find((one) => one !== row && (row.why?.code === 'other_there' ? one.entry === row.entry && one.state !== 'left' : ids?.[0] === one.id))
      const [there, own] = [of(first), of(row)]
      if (there && own && there.days === own.days) row.differs = percentMore(there.value, own.value)
    }
  }
  /** What each of them gave in the end, by its id. */
  private readonly values = new Map<string, { days: string; value: string }>()

  /** Why the last one could not be held against its place, and whether it gave nothing at all. */
  private why: NumberRow['notTried'] = null
  private isSilent = false
  /** Over all rows there are it counts none: a condition of a model that no row fulfils. */
  private isEmpty = false
  private async triedOf(group: NumberGroup, { source, statements, objects }: OfSource, { map, changed, things, own: ownThings }: Looked, { beside }: Made): Promise<NumberRow['tried']> {
    const { kept } = this
    this.why = null
    this.isSilent = false
    this.isEmpty = false
    const own = source.counts.ownTables
    const isOwn = group.places.some(({ place, tables, model }) => (place.name !== null && own.has(place.name)) || tables.some((table) => own.has(table)) || (model?.tables ?? []).some((id) => this.ownObjects.has(id)))
      || [...beside.values()].some(({ places }) => places.some(({ tables, model }) => tables.some((table) => own.has(table)) || (model?.tables ?? []).some((id) => this.ownObjects.has(id))))
    // a procedure can change something, so nobody runs it to see what it gives
    const counted = group.places.filter(({ model, place }) => model === undefined && place.kind !== 'procedure')
    if (counted.length === 0) return this.triedAlone(group, { map, changed, things, own: ownThings }, { beside, isOwn })
    const first = counted.find((one) => one.isSum || one.by.length === 0) ?? counted[0]!
    const id = idOfPlace(first)
    const today = this.work.today
    const askThere = async (): Promise<Told> => (await askPlace(source, [first], { today, statement: statements.get(first.place.id) ?? null })).get(first.column)!
    const there: Told = isOwn ? { why: 'own_rows' } : (kept.there[id] ??= await askThere())
    const days = 'why' in there ? null : there.days
    const changedHere = new Map([...changed].flatMap((one): [string, BusinessObject][] => { const object = map.objects[one]; return object && [...objects.values()].some((entry) => entry.id === one) ? [[one, object]] : [] }))
    const toTry = { title: group.title, said: group.places[0]!.said, objects: changedHere, things: onlyThings(things, ownThings), beside: [] }
    // what somebody's own rows give together is a secret of theirs, also in what this work keeps for itself: only that it gave something counts
    const ask = async (): Promise<Told> => { const told = await askNumberOf(this.work, toTry, days); return isOwn && !('why' in told) && told.value !== null ? { ...told, value: '*' } : told }
    const key = `${group.id} ${days?.from ?? ''} ${days?.to ?? ''}`
    const value = (kept.own[key] ??= await ask())
    await this.keep()
    if (!isOwn && !('why' in value) && value.value !== null) this.values.set(group.id, { days: `${days?.from ?? ''} ${days?.to ?? ''}`, value: value.value })
    if ('why' in value) {
      this.why = 'why' in there ? there.why : value.why
      this.isSilent = value.why === 'no_answer'
      // the place has a value for a time in which the number has none
      return 'why' in there || value.why !== 'no_rows' ? null : { from: days?.from ?? null, to: days?.to ?? null, value: null, there: there.value, isSame: false, percent: null }
    }
    const shown = (text: string | null): string | null => (text === null || isOwn ? null : shorter(text))
    if ('why' in there) { this.why = there.why; return { from: null, to: null, value: shown(value.value), there: null, isSame: null, percent: null } }
    if (value.value !== null && there.value !== null && !isTheSame(value.value, there.value, there.of)) {
      // a source that is written to all day has moved on between the two questions
      const [again, second] = [await askThere(), await ask()]
      if (!('why' in again) && !('why' in second) && again.value !== null && second.value !== null && again.days?.from === days?.from) {
        if (isTheSame(second.value, again.value, again.of)) { kept.there[id] = again; kept.own[key] = second; return { from: days?.from ?? null, to: days?.to ?? null, value: shown(second.value), there: shown(again.value), isSame: true, percent: 0 } }
        // no further apart than each of them moves by itself: nobody can say whether they are the same
        const moved = Math.max(...[[again.value, there.value], [second.value, value.value]].map(([now, before]) => Math.abs(Number(now) - Number(before))))
        if (!isTheSame(again.value, there.value) && (isTheSame(second.value, value.value) || Math.abs(Number(value.value) - Number(there.value)) <= moved)) { this.why = 'changes'; kept.there[id] = { why: 'changes' }; return { from: null, to: null, value: shown(value.value), there: null, isSame: null, percent: null } }
      }
      return { from: days?.from ?? null, to: days?.to ?? null, value: shown(value.value), there: shown(there.value), isSame: false, percent: percentMore(there.value, value.value) }
    }
    return { from: days?.from ?? null, to: days?.to ?? null, value: shown(value.value), there: shown(there.value), isSame: true, percent: 0 }
  }

  /** One that nobody counts today: for the newest month that is over, and for all there is when that month has nothing. */
  private async triedAlone(group: NumberGroup, { map, changed, things, own }: Pick<Looked, 'map' | 'changed' | 'things' | 'own'>, { beside, isOwn }: { beside: Made['beside']; isOwn: boolean }): Promise<NumberRow['tried']> {
    const [first] = group.places
    const numbers = [...beside].map(([id, one]): NewNumber => ({ id, title: one.title, said: one.places[0]!.said }))
    const toTry = { title: group.title, said: first!.said, objects: new Map([...changed].flatMap((id) => (map.objects[id] ? [[id, map.objects[id]] as const] : []))), things: onlyThings(things, own), beside: numbers }
    const ask = async (days: Days | null): Promise<Told> => {
      const key = `${group.id} ${days?.from ?? ''} ${days?.to ?? ''} ${Bun.hash(JSON.stringify([first!.said, numbers.map(({ said }) => said)])).toString(36)}`
      const told = (kept.own[key] ??= await (async () => { const now = await askNumberOf(this.work, toTry, days); return isOwn && !('why' in now) && now.value !== null ? { ...now, value: isNothing(now.value) ? '0' : '*' } : now })())
      await this.keep()
      return told
    }
    const { kept } = this
    const isNone = (told: Told): boolean => ('why' in told ? told.why === 'no_rows' : told.value === null || isNothing(told.value))
    let told = first!.said.day === undefined ? null : await ask(monthBefore(this.work.today))
    if (told === null || isNone(told) || 'why' in told) {
      const whole = await ask(null)
      if (isNone(whole)) { this.isEmpty = true; this.why = 'no_rows'; return null }
      // nothing in the last month is an answer too, when there was something before
      if (told === null || 'why' in told) told = whole
    }
    if ('why' in told) { this.why = told.why; this.isSilent = true; return null }
    this.why = isOwn ? 'own_rows' : group.places.some(({ place }) => place.kind === 'procedure') ? 'never_run' : 'no_place'
    return { from: told.days?.from ?? null, to: told.days?.to ?? null, value: isOwn || told.value === null ? null : shorter(told.value), there: null, isSame: null, percent: null }
  }

  /** Whatever a source said is not asked again after a stop. */
  private async keep(): Promise<void> {
    const text = Bun.hash(JSON.stringify(this.kept))
    if (text === this.keptText) return
    this.keptText = text
    await this.work.save('numbers_kept', (tx) => store.putWork(tx, this.work.run.id, KEPT, this.kept))
  }
  private keptText: number | bigint | null = null

  /** Objects of which whoever started the run sees only some rows. */
  private readonly ownObjects = new Set<string>()
  /** Objects whose amounts are in several currencies, each with the field that names it. */
  private async currenciesOf(all: readonly OfSource[]): Promise<Map<string, string>> {
    const found = new Map<string, string>()
    for (const of of all) {
      for (const table of of.source.tables) {
        const content = of.objects.get(placeOf(table))
        if (!content) continue
        if (of.source.counts.ownTables.has(placeOf(table))) this.ownObjects.add(content.id)
        const column = table.columns.find(({ name, kind }) => kind === 'text' && isCurrency(name))
        // whole cents are amounts too, where their name says so
        const field = column && table.columns.some(({ name, kind }) => kind === 'decimal' || (kind === 'integer' && namesMoney(name))) ? fieldForColumn(content, column.name) : null
        if (field !== null && (await this.currenciesIn([placeOf(table)], of)) > 1) found.set(content.id, field)
      }
    }
    await this.keep()
    return found
  }
  /**
   * The different values of a column, to find out how the source writes a state (said.ts). Nothing of them is kept here. Whoever sees only some rows of a table cannot say what stands nowhere in it, and
   * of a column with more values none is a state.
   */
  private async valuesOf(all: readonly OfSource[], object: string, field: string): Promise<readonly string[] | null> {
    const key = `${object} ${field}`
    if (!this.seenIn.has(key)) this.seenIn.set(key, await this.lookedUp(all, object, field))
    return this.seenIn.get(key)!
  }
  private readonly seenIn = new Map<string, readonly string[] | null>()
  private async lookedUp(all: readonly OfSource[], id: string, field: string): Promise<readonly string[] | null> {
    for (const { objects, source: { tables, counts } } of all) for (const table of tables) {
      const content = objects.get(placeOf(table))
      const column = content?.id === id ? table.columns.find(({ name, kind }) => kind === 'text' && fieldForColumn(content, name) === field) : undefined
      if (!column || counts.ownTables.has(placeOf(table))) continue
      try {
        const rows = await counts.query(valuesIn(counts, [table.schema, table.name].filter(Boolean), column.name, MOST_VALUES + 1))
        return rows.length > MOST_VALUES ? null : rows.flatMap(({ v }) => (v === null || v === undefined ? [] : [String(v)]))
      } catch (error) { if (!(error instanceof SqlFailed)) throw error; return null }
    }
    return null
  }
  /** In how many currencies the amounts of these tables are. 0: nothing says it. */
  private async currenciesIn(tables: readonly string[], { source: { tables: all, connection, counts } }: OfSource): Promise<number> {
    let most = 0
    for (const table of all.filter((one) => tables.includes(placeOf(one)))) {
      for (const { name } of table.columns.filter((column) => column.kind === 'text' && isCurrency(column.name))) {
        const key = `${connection} ${placeOf(table)} ${name}`
        if (!(key in this.kept.currencies)) {
          try {
            const [row] = await counts.query(howManyIn(counts, [table.schema, table.name].filter(Boolean), name))
            this.kept.currencies[key] = Number(row?.n ?? 0)
          } catch (error) { if (!(error instanceof SqlFailed)) throw error; this.kept.currencies[key] = null }
        }
        most = Math.max(most, this.kept.currencies[key] ?? 0)
      }
    }
    return most
  }

  /** A view for the numbers of 2024 that has stayed there is no number of today. What is old is measured by the newest line of its source: a source that stopped as a whole still has its numbers. */
  private notUsed(rows: NumberRow[], toWrite: ToWrite[]): void {
    const newest = new Map<string, string>()
    for (const { source, tried } of rows) if (source !== null && tried?.to && tried.to > (newest.get(source) ?? '')) newest.set(source, tried.to)
    for (const row of rows) {
      // a document still speaks of it, so only the view is old
      if (row.places.some(({ kind }) => kind === 'paper') || !row.tried?.to || daysBetween(row.tried.to, newest.get(row.source!)!) <= NOT_USED || !['proposed', 'asks'].includes(row.state)) continue
      Object.assign(row, { state: 'left', why: { code: 'not_used', name: row.tried.to } })
      const at = toWrite.findIndex((one) => one.row === row)
      if (at >= 0) toWrite.splice(at, 1)
    }
  }

  // ── which one counts ───────────────────────────────────────────────────────

  /** What people said about numbers of the same name, now or in an earlier run. */
  private async choices(conflicts: readonly string[][]): Promise<Map<string, Choice>> {
    const found = new Map<string, Choice>()
    if (conflicts.length === 0) return found
    const before = await this.work.read('numbers_chosen', async (tx) => [...(await store.questionsOf(tx, this.work.run.id)), ...(await store.numbersChosen(tx, this.work.run.id))])
    for (const ids of conflicts) {
      const asked = before.find(({ asks, question }) => asks === 'which_number' && question.numbers?.length === Math.min(ids.length, MOST_CHOICES) && question.numbers.every((id) => ids.includes(id)))
      if (!asked) { for (const id of ids) found.set(id, 'asks'); continue }
      const said = asked.answer ?? (asked.isUsed ? MAP_DRAFT_UNKNOWN : null)
      for (const id of ids) found.set(id, said === null ? 'asks' : said === EACH ? 'each' : said === MAP_DRAFT_UNKNOWN ? 'nobody_knows' : asked.question.numbers![Number(said) - 1] === id ? 'chosen' : 'not_chosen')
    }
    return found
  }
  private questions(conflicts: readonly string[][], rows: NumberRow[], choices: ReadonlyMap<string, Choice>): Parameters<typeof store.putQuestion>[2][] {
    const { work } = this
    const room = L.questions - work.questions.length
    return conflicts.flatMap((ids) => {
      const own = ids.flatMap((id) => rows.find((row) => row.id === id && row.state === 'asks') ?? []).slice(0, MOST_CHOICES)
      if (own.length < 2) {
        // the other one fell away, so there is nothing to choose
        for (const row of own) if (!work.questions.some(({ question }) => question.numbers?.includes(row.id))) Object.assign(row, { state: 'left', why: { code: 'nobody_knows', name: null } })
        return []
      }
      if (work.questions.some(({ question }) => question.numbers && own.every(({ id }) => question.numbers!.includes(id)))) return []
      const title = own[0]!.title
      const nameOf = ({ places: [place] }: NumberRow) => (place!.kind === 'paper' ? 'A document' : place!.name === null ? (place!.kind === 'answer' ? 'A kept answer' : 'A question that is asked often') : place!.column === null ? `The table ${place!.name}` : `${place!.name}.${place!.column}`)
      const question: store.AskedQuestion = {
        text: `${own.length === 2 ? 'Two' : String(own.length)} places count "${title}" in different ways. Which one counts?`, because: '', source: own[0]!.source!, numbers: own.map(({ id }) => id),
        options: [...own.map((row, at) => ({ id: String(at + 1), text: nameOf(row) })), { id: EACH, text: 'Each of them: they are different numbers' }],
      }
      return [{ id: Bun.randomUUIDv7(), asks: 'which_number' as const, question, at: new Date(work.env.now()) }]
    }).slice(0, Math.max(0, room)).filter(() => choices.size > 0)
  }

  // ── what it writes ─────────────────────────────────────────────────────────

  private async write(tx: OrgTx, all: readonly ToWrite[], { map, changed, things: ofRows, own: ownThings }: Looked, sources: readonly OfSource[]): Promise<void> {
    const { work } = this
    // what was written before somebody answered is written once more, when the answer changes it
    const news = all.filter(({ group }) => this.kept.made[group.id]?.as !== asOf(group))
    if (news.length === 0 && ofRows.size === 0) return
    const { env, run } = work
    const viewer = await work.rights(tx)
    await lockMap(tx)
    const before = await mapSeenBy(tx, viewer)
    const at = new Date(env.now())
    const idsIn = (group: NumberGroup, row: NumberRow): string[] => {
      const { objects } = sources.find(({ source }) => source.connection === row.source)!
      return group.places.flatMap(({ tables, model }) => [...tables.flatMap((table) => objects.get(table)?.id ?? []), ...(model?.tables ?? []), ...(model?.said.rates ? [model.said.rates.object] : [])])
    }
    const objectIds = new Set([...news.flatMap(({ group, row }) => idsIn(group, row)), ...[...ofRows.values()].map(({ rows }) => rows.object)])
    const objects = before.entries.flatMap(({ kind, content, state, open = [] }) => {
      const object = kind === 'object' && objectIds.has(content.id) && changed.has(content.id) ? map.objects[content.id] : undefined
      const after = object && withNeeds(content, object)
      return after && !Bun.deepEquals(after, content) ? [{ content: after, open, waits: state === 'approved' ? content.title ?? content.id : null }] : []
    })
    const things = [...ofRows.values()].flatMap((one) => {
      const entry = one.isNew ? undefined : before.entries.find(({ kind, content }) => kind === 'thing' && content.id === one.thing.id)
      if (!one.isNew && !entry) return []
      const find = rowsToFind(one, entry?.content ?? null, map.objects[one.rows.object]!, { model: this.said.model, at: at.toISOString() })
      return [{ id: one.thing.id, isNew: one.isNew, find: { ...find, open: [...(entry?.open ?? []), ...(find.open ?? [])] } as CompanyFind }]
    })
    const findOf = ({ group, row, made, ofModel }: ToWrite): CompanyFind => {
      const [first] = group.places
      const own = new Set(idsIn(group, row))
      const said = { ...first!.said, formula: this.withEntries(first!.said.formula, made), ...(row.unit !== null && { unit: row.unit }) }
      const { description, leftOut, nowhere, sentences } = group.places.find(({ model }) => model !== undefined)?.model ?? { description: null, leftOut: [], nowhere: [], sentences: [] }
      // what a document says stands at the number as its own sentence, for those who may open it
      const words = sentences.length === 0 ? description : null
      return numberToFind({
        title: row.title, ...(words !== null && { description: words }), also: group.also, said, instead: first!.instead, notes: first!.notes, places: group.places, tried: triedInWords(row), waitsFor: objects.flatMap(({ content, waits }) => (waits !== null && own.has(content.id) ? [waits] : [])), at: at.toISOString(), asks: this.against.filter(({ key, numbers }) => numbers.includes(group.id) && !this.isCounted(key, group)).map((open) => sayRows(open, [row.title], map)),
        ...(ofModel && { by: { model: this.said.model, prompt: NUMBERS_PROMPT_VERSION, leftOut, nowhere, answers: ofModel.answers, unsaid: ofModel.unsaid } }),
      }) as CompanyFind
    }
    const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
    const removed = new Set(before.removed.flatMap(({ origin }) => origin ?? []))
    const wasRemoved = ({ kind, content }: CompanyFind): boolean => removed.has(originOf(kind, content) ?? '')
    for (const thing of ownThings) {
      if (ofRows.has(thing.id) || things.some(({ id }) => id === thing.id)) continue
      // a number that somebody took out does not come back, and needs no thing either
      const needs = news.filter((one) => thingsIn(one.group.places[0]!.said, [thing]).length > 0 && !wasRemoved(findOf(one)))
      if (needs.length > 0) things.push({ id: thing.id, isNew: true, find: thingToFind(thing, map.objects[Object.values(thing.in)[0]!.object]!, { numbers: needs.map(({ row }) => row.title), at: at.toISOString() }) as CompanyFind })
    }
    // a formula calls other numbers by what the map calls them, so those come first
    const turns = [news.filter(({ made }) => made.beside.size === 0), ...news.filter(({ made }) => made.beside.size > 0).map((one) => [one])].filter((turn, index) => turn.length > 0 || (index === 0 && things.length > 0))
    for (const [at_, turn] of turns.entries()) {
      const needs: CompanyFind[] = at_ === 0 ? [...objects.map(({ content, open }): CompanyFind => ({ kind: 'object', content, open })), ...things.map(({ find }) => find)] : []
      const ready = turn.filter(({ row, made }) => { const lacks = [...made.beside.values()].find((one) => this.entryOf(one) === null); if (lacks) Object.assign(row, { state: 'left', why: { code: 'lacks_number', name: lacks.title } }); return !lacks })
      const { placed, news: written } = await putFinds(env, tx, act, viewer, { from: 'agent', finds: [...needs, ...ready.map(findOf)], standing: await work.standing(tx), writer: null })
      const now = new Set((await mapSeenBy(tx, viewer)).entries.map(({ kind, content }) => entryKey(kind, content.id)))
      for (const [index, { group, row }] of ready.entries()) {
        const key = placed[needs.length + index]
        // somebody took it out of the map, and what was turned down does not come back
        if (!key || !now.has(key) || (group.places[0]!.said.thing !== undefined && !now.has(entryKey('thing', group.places[0]!.said.thing)))) { Object.assign(row, { state: 'left', why: { code: 'removed', name: null } }); continue }
        const id = key.slice(key.indexOf('/') + 1)
        row.entry = id
        this.kept.made[group.id] = { id, as: asOf(group) }
      }
      await store.putEntries(tx, run.id, placed.flatMap((key) => (key && written.has(key) && now.has(key) && (key.startsWith('number/') || things.some(({ id, isNew }) => isNew && key === entryKey('thing', id))) ? [key.startsWith('number/') ? { kind: 'number' as const, id: key.slice('number/'.length), ...PART } : { kind: 'thing' as const, id: key.slice('thing/'.length), ...PART_OF_THING }] : [])), at)
    }
  }
  /**
   * The answer of a person can make two numbers one, and it can make the model read one of them anew. What this run wrote before the answer then stands in the map beside the same number under another
   * name, or beside another one of the same name, and a person would have to decide on both. The older draft goes, as long as nobody has looked after it.
   */
  private async takeDoublesBack(tx: OrgTx, groups: readonly NumberGroup[], rows: readonly NumberRow[], known: ReadonlyMap<string, InMapAlready>): Promise<void> {
    const made = Object.entries(this.kept.made)
    const now = new Set(groups.map(({ id }) => id))
    const written = new Map(rows.flatMap((row) => (row.state === 'proposed' && row.entry !== null ? [[row.id, { entry: row.entry, name: calledIn(row.title, null).name }] as const] : [])))
    const stay = new Set([...written.values()].map(({ entry }) => entry))
    const isDouble = (of: string, entry: string): boolean => {
      const own = groups.find((group) => group.places.some((place) => idOfPlace(place) === of))
      if (own) return written.has(own.id)
      const names = known.get(entry)?.names
      return names !== undefined && [...written.values()].some(({ name }) => name !== '' && names.has(name))
    }
    const old = made.filter(([of, { id }]) => !now.has(of) && !stay.has(id) && isDouble(of, id))
    if (old.length === 0) return
    const { env } = this.work
    const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
    await takeBack(env, tx, act, await this.work.rights(tx), { from: 'agent', keys: old.map(([, { id }]) => ({ kind: 'number', id })), note: '' })
    for (const [of] of old) delete this.kept.made[of]
  }
  /** The number of the map that stands for this one. */
  private entryOf({ id }: NumberGroup): string | null { return this.kept.made[id]?.id ?? this.there.get(id) ?? null }
  private readonly there = new Map<string, string>()
  /** `1000 * claims / orders` with the names that the map has for the two. */
  private withEntries(formula: string, { beside }: Made): string {
    return (namesInText(formula, { over: 'thing', isFormula: true }) ?? []).toReversed().reduce((now, { name, from, isNumber }) => {
      const other = isNumber ? beside.get(idOfName(name)) : undefined
      const entry = other && this.entryOf(other)
      return entry == null ? now : `${now.slice(0, from)}${nameOfId(entry)}${now.slice(from + name.length)}`
    }, formula)
  }

  private leftOf(all: readonly PlaceLeft[]): NumberRow[] {
    // what somebody asked now and then, and cannot be a number of the map, is no news for anybody
    return all.filter(({ place }) => place.kind !== 'question').map(({ place, column, why }): NumberRow => ({
      id: `${place.connection} ${place.id} ${column ?? ''}`.trim(), title: column === null ? '' : calledIn(column, place.name).title, unit: column === null ? null : calledIn(column, place.name).unit, state: 'left', entry: null, formula: null, where: null, day: null, source: place.connection, tables: [],
      places: [{ kind: place.kind, source: place.connection, name: place.name, column, answer: place.answer ?? null, times: place.times ?? null, file: null }], tried: null, differs: null, notTried: null, why: { code: why.code, name: why.name ?? null },
    }))
  }
}

/** How it was counted when it was written. */
/** What of it was written: an answer can give it another formula, and also another name. */
const asOf = ({ title, places: [first] }: NumberGroup): string => JSON.stringify([title, first!.said])
const onlyThings = (things: WithRows['things'], own: readonly MapThing[]): ReadonlyMap<string, MapThing> => new Map([...own.map((thing) => [thing.id, thing] as const), ...[...things].map(([id, { thing }]) => [id, thing] as const)])
const ORDER: Record<CompanyMapDraftNumber['state'], number> = { proposed: 0, there: 1, asks: 2, left: 3 }
/** The other numbers in its formula, when nobody counts it in one piece. */
const needsOf = ({ places: [first] }: NumberGroup): readonly string[] => first!.model?.needs ?? []
const isNothing = (value: string): boolean => /^[-+]?0*(?:\.0*)?$/.test(value)
/** The newest month that is over. */
function monthBefore(today: string): Days {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
  const day = (date: number): string => new Date(date).toISOString().slice(0, 10)
  return { from: day(Date.UTC(year, month - 2, 1)), to: day(Date.UTC(year, month - 1, 0)) }
}
/** A row that is the number of a model with this name, and nobody else's. */
const isRowOf = (row: string, number: string): boolean => row.endsWith(` model ${number} ${number}`)
/** What a person said about its limit, now or in an earlier run. */
function limitSaid({ id, limit }: SaidByModel['number'], before: readonly store.QuestionRow[]): Said | null {
  const asked = limit && before.find(({ question: { limit: own } }) => own?.number === id && own.formula === limit.formula && own.where === limit.where)
  const answer = asked && (asked.answer ?? (asked.isUsed ? MAP_DRAFT_UNKNOWN : null))
  return asked && answer != null ? { question: asked.question.text, answer: asked.question.options.find((option) => option.id === answer)?.text ?? MAP_DRAFT_UNKNOWN } : null
}
const timesOf = (places: NumberGroup['places']): number => places.reduce((sum, { place }) => sum + (place.times ?? 0), 0)

/** Without a value: an entry is read by people who may see fewer rows. */
function triedInWords({ tried, notTried }: NumberRow): string {
  if (tried && tried.isSame !== null) return `${tried.from === null || tried.to === null ? 'Over all rows' : `From ${tried.from} to ${tried.to}`} it gives the same as there.`
  const why: Record<NonNullable<NumberRow['notTried']>, string> = {
    by_group: 'that place only says it for each of several groups', no_time: 'that place counts by no time that could be read', still_open: 'every time that it shows is still going on', no_rows: 'there was nothing to count', no_answer: 'that place gave no answer',
    limit: 'the limits of this source did not allow the question',
    changes: 'that place gives something else each time', no_place: 'nobody counts it anywhere yet', never_run: 'a procedure is read here and never run', own_rows: 'whoever started the draft sees only some rows of its tables',
  }
  return `It was worked out, and not compared: ${why[notTried ?? 'no_answer']}.`
}
