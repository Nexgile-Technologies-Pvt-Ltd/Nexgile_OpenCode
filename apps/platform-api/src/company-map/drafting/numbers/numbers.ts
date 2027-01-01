/**
 * DRF-2 (#2447): the numbers that a draft proposes, each with the place where the company counts it today, and a try beside that place (docs/cloud/company-map-drafts.md).
 *
 * 1. **Look.** Views, kept answers and questions that came again and again are read as text, and each number in them is put into the words of the map.
 * 2. **Compare.** Counted the same way is one number with several places. Of the same name and counted in another way is a question for a person: both stand beside each other, and nothing here
 *    chooses. What the map has already, under whatever name, is said and not proposed again.
 * 3. **Try.** Each number is worked out for the newest time that is over, and held against its place.
 * 4. **Write.** A draft for the map, in one step with what the tables have to say for it: that an amount may be added up, and which column has its currency.
 *
 * It begins anew after each answer of a person. What a source was asked is kept until the end of the run, so nothing is asked twice.
 */
import {
  calledIn, type CountingPlace, daysBetween, groupNumbers, idOfPlace, isSame, type Measure, measuresOf, type NumberGroup, numberToFind, type PlaceLeft, readPlaces, type ReadPlaces, sayPlace, withNeeds,
} from '@nexgile/agent-ontology/drafting/numbers'
import { objectsIn } from '@nexgile/agent-ontology/drafting'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { placeOf, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import { isCurrency, type Tables } from '@nexgile/agent-ontology/from-queries'
import type { MapForNumbers } from '@nexgile/agent-spec/meanings'
import type { BusinessObject } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { type CompanyMapDraftNumber, MAP_DRAFT_LIMITS as L, MAP_DRAFT_UNKNOWN } from '@nexgile/platform-client'
import { WRITING } from '../../../data-connections/statement/systems.ts'
import { type CompanyFind, mapSeenBy, putFinds } from '../../drafts.ts'
import { lockMap } from '../../store.ts'
import type { DraftWork } from '../run.ts'
import * as store from '../store.ts'
import { draftedMap } from './map.ts'
import { answersOf, questionsOf, readQuery, readViews, type SourceOfNumbers } from './places.ts'
import { askNumberOf, askPlace, isTheSame, percentMore, shorter, type Told } from './tries.ts'

/** Asked so often, a number is one that people need. */
const OFTEN = 3
/** A place whose last line is so much older than the newest one of its source is not used any more, in days. */
const NOT_USED = 400
/** Of one name, so many can be chosen from: the last choice is that each of them counts. */
const MOST_CHOICES = L.options - 1
const KEPT = 'numbers'
const EACH = 'each'
/** What a run writes of them belongs together, and is decided after the tables on which it rests. */
const PART = { part: 'numbers all', title: 'numbers', place: 900_000 }

type NumberRow = store.DraftNumberRow
/** What was asked already, until the run ends. */
interface Kept {
  /** What each place gave, by `idOfPlace`. */
  there: Record<string, Told>
  /** What each number gave, by its id and its days. */
  own: Record<string, Told>
  /** How many currencies a column has, by `connection table column`. */
  currencies: Record<string, number | null>
  /** The entry of the map that this run wrote for it. */
  made: Record<string, string>
}
interface OfSource { source: SourceOfNumbers; places: CountingPlace[]; statements: Map<string, string>; tables: Tables; objects: Map<string, EntryContent> }
interface Looked { numbers: ReadPlaces['numbers']; left: PlaceLeft[]; map: MapForNumbers; changed: Set<string> }
/** A number of the map, and how it is counted. Null: it cannot be worked out now. */
interface InMapAlready { title: string; names: Set<string>; measure: Measure | null }
/** `chosen`: it counts. `each`: it and the others count. */
type Choice = 'chosen' | 'each' | 'not_chosen' | 'nobody_knows' | 'asks'

export class DraftNumbers {
  private kept: Kept = { there: {}, own: {}, currencies: {}, made: {} }
  /** Somebody has to say first which one counts, so a sentence about one of them has no place yet. */
  isAsking = false
  constructor(private readonly work: DraftWork) {}

  async propose(): Promise<void> {
    const { work } = this
    this.kept = (work.kept(KEPT) as Kept | undefined) ?? this.kept
    const before = work.steps.find((step) => step.do === 'numbers')
    if (!before) work.step('numbers', { isDone: false, views: 0, others: 0, found: 0, proposed: 0 })
    const all: OfSource[] = []
    for (const source of work.sources) all.push(await this.look(source))
    const { looked, known } = await this.inTheMap(all)
    const { groups, conflicts } = groupNumbers(looked.numbers)
    const needed = groups.filter(({ places }) => places.some(({ place }) => place.kind !== 'question') || timesOf(places) >= OFTEN)
    const count = (rows: readonly NumberRow[], isDone: boolean) => work.step('numbers', {
      isDone, views: all.reduce((sum, { places }) => sum + places.filter(({ kind }) => kind === 'view').length, 0), others: all.reduce((sum, { places }) => sum + places.filter(({ kind }) => kind !== 'view').length, 0),
      found: needed.length, proposed: rows.filter(({ state }) => state === 'proposed').length,
    })
    if (!before) count([], false)
    const choices = await this.choices(conflicts.map((ids) => ids.filter((id) => needed.some((one) => one.id === id))).filter((ids) => ids.length > 1))
    const rows: NumberRow[] = []
    const toWrite: { group: NumberGroup; row: NumberRow }[] = []
    for (const group of needed) {
      const row = await this.judged(group, { looked, known, all, choice: choices.get(group.id) ?? null })
      rows.push(row)
      if (row.state === 'proposed') toWrite.push({ group, row })
    }
    this.notUsed(rows, toWrite)
    this.apart(rows, conflicts)
    this.isAsking = rows.some(({ state }) => state === 'asks')
    rows.push(...this.leftOf(looked.left))
    const news = this.questions(conflicts, rows, choices)
    await work.save('numbers', async (tx) => {
      await this.write(tx, toWrite, looked, all)
      for (const one of news) await store.putQuestion(tx, work.run.id, one)
      await store.putNumbers(tx, work.run.id, rows.toSorted((a, b) => ORDER[a.state] - ORDER[b.state]).slice(0, L.numbers))
      await store.putWork(tx, work.run.id, KEPT, this.kept)
      count(rows, true)
    })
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
    const keysOf = (place: string): string[] | null => {
      const object = objects.get(place)
      const fields = object?.fields as Record<string, { column?: string }> | undefined
      return Array.isArray(object?.key) ? (object.key as string[]).map((name) => fields?.[name]?.column ?? name) : null
    }
    return { source, places, statements, objects, tables: read.tables(keysOf) }
  }

  /** Everything that was found in the words of the map, and how the numbers are counted that it has. */
  private async inTheMap(all: readonly OfSource[]): Promise<{ looked: Looked; known: Map<string, InMapAlready> }> {
    const { work } = this
    const { overThings } = (await work.read('numbers_map', async (tx) => draftedMap(tx, await work.rights(tx), { objects: new Map(), numbers: [], standing: work.run.about.standing }))).askable
    const looked: Looked = { numbers: [], left: [], map: overThings?.map ?? { objects: {}, links: {}, numbers: {}, things: {} } as MapForNumbers, changed: new Set() }
    const measures = overThings ? measuresOf(overThings.map, overThings.reach) : new Map<string, never>()
    const known = new Map(Object.values(looked.map.numbers).map((number) => [number.id, { title: number.title, names: new Set([number.title, ...(number.also ?? [])].map((word) => calledIn(word, null).name)), measure: measures.get(number.id) ?? null }]))
    for (const { source, places, tables, objects } of all) {
      const read = readPlaces(places, { tables, engine: source.counts.system === 'snowflake' || source.counts.system === 'databricks' ? source.counts.system : null, objectOf: (table) => objects.get(table)?.id ?? null }, looked.map)
      looked.numbers.push(...read.numbers)
      looked.left.push(...read.left)
      looked.map = read.map
      for (const id of read.changed) looked.changed.add(id)
    }
    return { looked, known }
  }

  // ── what becomes of each ───────────────────────────────────────────────────

  private async judged(group: NumberGroup, { looked, known, all, choice }: { looked: Looked; known: ReadonlyMap<string, InMapAlready>; all: readonly OfSource[]; choice: Choice | null }): Promise<NumberRow> {
    const [first] = group.places
    const { connection } = first!.place
    const { said } = first!
    const of = all.find(({ source }) => source.connection === connection)!
    const base: NumberRow = {
      id: group.id, title: group.title, unit: group.unit, state: 'proposed', entry: null, formula: said.formula, where: said.where ?? null, day: said.day ?? null, source: connection, tables: [...new Set(group.places.flatMap(({ tables }) => tables))],
      places: group.places.slice(0, L.numberPlaces).map(({ place, column }) => ({ kind: place.kind, source: connection, name: place.name, column, answer: place.answer ?? null, times: place.times ?? null })), tried: null, differs: null, notTried: null, why: null,
    }
    const left = (code: string, name: string | null = null, more: Partial<NumberRow> = {}): NumberRow => ({ ...base, state: 'left', why: { code, name }, ...more })
    const made = this.kept.made[group.id]
    if (made === undefined) {
      const same = [...known].find(([, { measure }]) => measure && group.places.some((one) => isSame(one.measure, measure)))
      if (same) return { ...base, state: 'there', entry: same[0], tried: await this.triedOf(group, of, looked), notTried: this.why }
      const other = [...known].find(([id, { names }]) => names.has(group.name) && !Object.values(this.kept.made).includes(id))
      if (other) return left('other_there', other[1].title, { entry: other[0], tried: await this.triedOf(group, of, looked), notTried: this.why })
    }
    if ((await this.currenciesIn(first!.anyCurrency, of)) > 1) return left('two_currencies')
    const tried = await this.triedOf(group, of, looked)
    const row: NumberRow = { ...base, tried, notTried: this.why, ...(made !== undefined && { entry: made }) }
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
  private async triedOf(group: NumberGroup, { source, statements, objects }: OfSource, { map, changed }: Looked): Promise<NumberRow['tried']> {
    const { kept } = this
    this.why = null
    this.isSilent = false
    const own = source.counts.ownTables
    const isOwn = group.places.some(({ place, tables }) => (place.name !== null && own.has(place.name)) || tables.some((table) => own.has(table)))
    const first = group.places.find((one) => one.isSum || one.by.length === 0) ?? group.places[0]!
    const id = idOfPlace(first)
    const today = this.work.today
    const askThere = async (): Promise<Told> => (await askPlace(source, [first], { today, statement: statements.get(first.place.id) ?? null })).get(first.column)!
    const there: Told = isOwn ? { why: 'own_rows' } : (kept.there[id] ??= await askThere())
    const days = 'why' in there ? null : there.days
    const changedHere = new Map([...changed].flatMap((one): [string, BusinessObject][] => { const object = map.objects[one]; return object && [...objects.values()].some((entry) => entry.id === one) ? [[one, object]] : [] }))
    const toTry = { title: group.title, said: first.said, objects: changedHere }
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
    if (value.value !== null && there.value !== null && !isTheSame(value.value, there.value)) {
      // a source that is written to all day has moved on between the two questions
      const [again, second] = [await askThere(), await ask()]
      if (!('why' in again) && !('why' in second) && again.value !== null && second.value !== null && again.days?.from === days?.from) {
        if (isTheSame(second.value, again.value)) { kept.there[id] = again; kept.own[key] = second; return { from: days?.from ?? null, to: days?.to ?? null, value: shown(second.value), there: shown(again.value), isSame: true, percent: 0 } }
        if (!isTheSame(again.value, there.value) && isTheSame(second.value, value.value)) { this.why = 'changes'; kept.there[id] = { why: 'changes' }; return { from: null, to: null, value: shown(value.value), there: null, isSame: null, percent: null } }
      }
      return { from: days?.from ?? null, to: days?.to ?? null, value: shown(value.value), there: shown(there.value), isSame: false, percent: percentMore(there.value, value.value) }
    }
    return { from: days?.from ?? null, to: days?.to ?? null, value: shown(value.value), there: shown(there.value), isSame: true, percent: 0 }
  }

  /** Whatever a source said is not asked again after a stop. */
  private async keep(): Promise<void> {
    const text = Bun.hash(JSON.stringify(this.kept))
    if (text === this.keptText) return
    this.keptText = text
    await this.work.save('numbers_kept', (tx) => store.putWork(tx, this.work.run.id, KEPT, this.kept))
  }
  private keptText: number | bigint | null = null

  /** In how many currencies the amounts of these tables are. 0: nothing says it. */
  private async currenciesIn(tables: readonly string[], { source: { tables: all, connection, counts } }: OfSource): Promise<number> {
    let most = 0
    for (const table of all.filter((one) => tables.includes(placeOf(one)))) {
      for (const { name } of table.columns.filter((column) => column.kind === 'text' && isCurrency(column.name))) {
        const key = `${connection} ${placeOf(table)} ${name}`
        if (!(key in this.kept.currencies)) {
          const { quoted } = WRITING[counts.system]
          try {
            const [row] = await counts.query(`select count(distinct ${quoted(name)}) as ${quoted('n')} from ${[table.schema, table.name].filter(Boolean).map(quoted).join('.')}`)
            this.kept.currencies[key] = Number(row?.n ?? 0)
          } catch (error) { if (!(error instanceof SqlFailed)) throw error; this.kept.currencies[key] = null }
        }
        most = Math.max(most, this.kept.currencies[key] ?? 0)
      }
    }
    return most
  }

  /** A view for the numbers of 2024 that has stayed there is no number of today. What is old is measured by the newest line of its source: a source that stopped as a whole still has its numbers. */
  private notUsed(rows: NumberRow[], toWrite: { group: NumberGroup; row: NumberRow }[]): void {
    const newest = new Map<string, string>()
    for (const { source, tried } of rows) if (source !== null && tried?.to && tried.to > (newest.get(source) ?? '')) newest.set(source, tried.to)
    for (const row of rows) {
      if (!row.tried?.to || daysBetween(row.tried.to, newest.get(row.source!)!) <= NOT_USED || !['proposed', 'asks'].includes(row.state)) continue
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
      const nameOf = ({ places: [place] }: NumberRow) => (place!.name === null ? (place!.kind === 'answer' ? 'A kept answer' : 'A question that is asked often') : `${place!.name}.${place!.column}`)
      const question: store.AskedQuestion = {
        text: `${own.length === 2 ? 'Two' : String(own.length)} places count "${title}" in different ways. Which one counts?`, because: '', source: own[0]!.source!, numbers: own.map(({ id }) => id),
        options: [...own.map((row, at) => ({ id: String(at + 1), text: nameOf(row) })), { id: EACH, text: 'Each of them: they are different numbers' }],
      }
      return [{ id: Bun.randomUUIDv7(), asks: 'which_number' as const, question, at: new Date(work.env.now()) }]
    }).slice(0, Math.max(0, room)).filter(() => choices.size > 0)
  }

  // ── what it writes ─────────────────────────────────────────────────────────

  private async write(tx: OrgTx, all: readonly { group: NumberGroup; row: NumberRow }[], { map, changed }: Looked, sources: readonly OfSource[]): Promise<void> {
    const { work } = this
    const news = all.filter(({ group }) => this.kept.made[group.id] === undefined)
    if (news.length === 0) return
    const { env, run } = work
    const viewer = await work.rights(tx)
    await lockMap(tx)
    const before = await mapSeenBy(tx, viewer)
    const at = new Date(env.now())
    const objectIds = new Set(news.flatMap(({ group, row }) => { const { objects } = sources.find(({ source }) => source.connection === row.source)!; return group.places[0]!.tables.flatMap((table) => objects.get(table)?.id ?? []) }))
    const objects = before.entries.flatMap(({ kind, content, state }) => {
      const object = kind === 'object' && objectIds.has(content.id) && changed.has(content.id) ? map.objects[content.id] : undefined
      const after = object && withNeeds(content, object)
      return after && !Bun.deepEquals(after, content) ? [{ content: after, waits: state === 'approved' ? content.title ?? content.id : null }] : []
    })
    const finds: CompanyFind[] = [
      ...objects.map(({ content }): CompanyFind => ({ kind: 'object', content })),
      ...news.map(({ group, row }): CompanyFind => {
        const [first] = group.places
        const own = new Set(first!.tables.flatMap((table) => sources.find(({ source }) => source.connection === row.source)!.objects.get(table)?.id ?? []))
        return numberToFind({
          title: row.title, also: group.also, said: { ...first!.said, ...(row.unit !== null && { unit: row.unit }) }, instead: first!.instead, notes: first!.notes, places: group.places, tried: triedInWords(row), waitsFor: objects.flatMap(({ content, waits }) => (waits !== null && own.has(content.id) ? [waits] : [])), at: at.toISOString(),
        }) as CompanyFind
      }),
    ]
    const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
    const { placed, news: written } = await putFinds(env, tx, act, viewer, { from: 'agent', finds, standing: await work.standing(tx), writer: null })
    const now = new Set((await mapSeenBy(tx, viewer)).entries.map(({ kind, content }) => `${kind}/${content.id}`))
    for (const [index, { group, row }] of news.entries()) {
      const key = placed[objects.length + index]
      // somebody took it out of the map, and what was turned down does not come back
      if (!key || !now.has(key)) { Object.assign(row, { state: 'left', why: { code: 'removed', name: null } }); continue }
      const id = key.slice(key.indexOf('/') + 1)
      row.entry = id
      this.kept.made[group.id] = id
    }
    await store.putEntries(tx, run.id, placed.flatMap((key) => (key && written.has(key) && now.has(key) && key.startsWith('number/') ? [{ kind: 'number' as const, id: key.slice(key.indexOf('/') + 1), ...PART }] : [])), at)
  }

  private leftOf(all: readonly PlaceLeft[]): NumberRow[] {
    // what somebody asked now and then, and cannot be a number of the map, is no news for anybody
    return all.filter(({ place }) => place.kind !== 'question').map(({ place, column, why }): NumberRow => ({
      id: `${place.connection} ${place.id} ${column ?? ''}`.trim(), title: column === null ? '' : calledIn(column, place.name).title, unit: column === null ? null : calledIn(column, place.name).unit, state: 'left', entry: null, formula: null, where: null, day: null, source: place.connection, tables: [],
      places: [{ kind: place.kind, source: place.connection, name: place.name, column, answer: place.answer ?? null, times: place.times ?? null }], tried: null, differs: null, notTried: null, why: { code: why.code, name: why.name ?? null },
    }))
  }
}

const ORDER: Record<CompanyMapDraftNumber['state'], number> = { proposed: 0, there: 1, asks: 2, left: 3 }
const timesOf = (places: NumberGroup['places']): number => places.reduce((sum, { place }) => sum + (place.times ?? 0), 0)

/** Without a value: an entry is read by people who may see fewer rows. */
function triedInWords({ tried, notTried }: NumberRow): string {
  if (tried && tried.isSame !== null) return `${tried.from === null || tried.to === null ? 'Over all rows' : `From ${tried.from} to ${tried.to}`} it gives the same as there.`
  const why: Record<NonNullable<NumberRow['notTried']>, string> = {
    by_group: 'that place only says it for each of several groups', no_time: 'that place counts by no time that could be read', still_open: 'every time that it shows is still going on', no_rows: 'there was nothing to count', no_answer: 'that place gave no answer',
    changes: 'that place gives something else each time', no_place: 'nobody counts it anywhere yet', never_run: 'a procedure is read here and never run', own_rows: 'whoever started the draft sees only some rows of its tables',
  }
  return `It was worked out, and not compared: ${why[notTried ?? 'no_answer']}.`
}
