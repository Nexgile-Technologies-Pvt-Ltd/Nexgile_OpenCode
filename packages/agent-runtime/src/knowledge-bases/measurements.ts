/**
 * How well a base finds what its known questions want, for people and for programs with a key (KBS-5): measure it now, see the numbers of several
 * settings side by side, and what each question found. The work itself is done in the background (`measurer.ts`).
 */
import { createHash } from 'node:crypto'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { EARLIER_SETTINGS, type OutsideOfBases } from '../search/index.ts'
import {
  addMeasurement, type AreaTx, type BaseRow, endMeasurement, getCompared, getKnownQuestions, getMeasurement, getVersion, hiddenThere, hurryMeasurement, listMeasuredOf, listMeasuredShort, listMeasurements, listWorse, type MadeBy, modelThatAnswers, type MeasuredShort, type MeasuredWay, type MeasurementRow, namesOfDocuments, type OtherSettings,
  questionCounts, questionsChangedSince, type SearchSettings, setCompared, type Store, type Worse,
} from '../store/index.ts'
import { baseFor, BaseRefused, standsOutside } from './allowed.ts'
import { AMONG, comparedWith, type Numbers, numbersOf } from './known.ts'
import { actorOf, madeByOf } from './of-version.ts'
import { type Asker, readerOf } from './rights.ts'
import { ONLY_HERE, readAsThere, type RightsThere } from './there.ts'

/** Beside those of the base. Each one asks every question once more. */
export const MOST_COMPARED = 6
/** What is measured when nobody has chosen anything: whether one of the two ways alone would do. */
export const USUALLY_COMPARED: readonly OtherSettings[] = [{ by: 'words' }, { by: 'meaning' }]

export interface ComparedWay {
  /** Names it, to take it away. */
  key: string
  tries: OtherSettings
}
export interface WayView extends MeasuredWay {
  numbers: Numbers
}
export interface MeasurementView extends Omit<MeasurementRow, 'ways' | 'id' | 'tries' | 'model'> {
  ways: WayView[]
  /** Searches that are done, of all that there are. */
  done: number
  total: number
}
export interface MeasurementsNow {
  /** The version that answers. 0: there is none yet. */
  inUse: number
  /** What the next one compares with the settings of the base. */
  compared: ComparedWay[]
  /** The newest one, which can be open or not complete. Null: nobody has measured anything. */
  newest: MeasurementView | null
  /** The newest one that is complete, when that is another one. */
  complete: MeasurementView | null
  /** The last change has made it worse: another version, or another model for the meaning. */
  worse: Worse | null
}

/** Which questions of a measurement somebody wants to see. `missed`: with the settings of the base, no right part is among the first five. `lost`: it was before. `gone`: they do not count any more. `wrong`: a wrong part was given. */
export type MeasuredFilter = 'all' | 'missed' | 'lost' | 'won' | 'gone' | 'wrong'

export interface MeasuredQuestion {
  id: string
  question: string
  /** Titles and names of the documents with a right part. */
  right: Array<{ /** Null: it is a document of another system, and this one may not read it there. */ name: string | null; title: string | null }>
  /** In the order of the ways of the measurement. Null: not asked yet. */
  ways: Array<(Omit<MeasuredShort, 'question' | 'way'> & { found: Array<{ /** Null: the document was deleted. */ name: string | null; title: string | null; part: number; score: number; is: 'right' | 'wrong' | null }> }) | null>
}

export interface MeasurementsParts {
  store: Store
  clock: Pick<Clock, 'now'>
  /** Which bases are searched in an index of the company. */
  outside?: Pick<OutsideOfBases, 'of'>
  /** Who may read the documents that come from another system with their rights. Left out: there are none. */
  there?: RightsThere
  /** The model that makes the vectors of an area. Null: there is none. */
  modelOf(areaId: string): string | null
  ring(): void
}

export class Measurements {
  private readonly there: RightsThere

  constructor(private readonly parts: MeasurementsParts) {
    this.there = parts.there ?? ONLY_HERE
  }

  now(areaId: string, asker: Asker, id: string): Promise<MeasurementsNow> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change')
      const [newest] = await listMeasurements(tx, id, { limit: 1 })
      const [complete] = newest?.state === 'done' ? [] : await listMeasurements(tx, id, { limit: 1, state: 'done' })
      const compared = (await getCompared(tx, id)) ?? USUALLY_COMPARED
      return {
        inUse: base.inUse === base.startsAfter ? 0 : base.inUse,
        compared: compared.map((tries) => ({ key: keyOf(tries), tries })),
        newest: newest ? await viewOf(tx, id, newest) : null,
        complete: complete ? await viewOf(tx, id, complete) : null,
        worse: (await listWorse(tx, [id])).get(id) ?? null,
      }
    }, 'measurements.now')
  }

  /** Asks all known questions in the version that answers. While a measurement is open, that one goes on, and nothing new begins. */
  async start(areaId: string, asker: Asker, id: string): Promise<MeasurementView> {
    const { store, clock } = this.parts
    const view = await store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
      const index = this.parts.outside?.of(areaId, id)
      if (index) throw standsOutside(index, 'Known questions are measured in bases whose documents lie in the Runtime.')
      const [newest] = await listMeasurements(tx, id, { limit: 1 })
      if (newest?.state === 'open') {
        await hurryMeasurement(tx, id, newest.number)
        return viewOf(tx, id, newest)
      }
      const number = await beginMeasurement(tx, base, { why: 'asked', madeBy: madeByOf(asker), model: this.parts.modelOf(areaId) }, clock.now())
      if (number === null) throw new BaseRefused('nothing_to_measure', base.inUse === base.startsAfter ? 'No version of this knowledge base answers yet.' : 'There is no question here of which somebody has said what the right part is.')
      return viewOf(tx, id, (await getMeasurement(tx, id, number))!)
    }, 'measurements.start')
    this.parts.ring()
    return view
  }

  /** What is measured by now stays, and says that it is not complete. */
  async stop(areaId: string, asker: Asker, id: string, number: number): Promise<MeasurementView> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
      const at = clock.now()
      if (await endMeasurement(tx, id, number, { state: 'stopped' }, at)) await addAreaEvent(tx, clock, { type: 'base.measuring_stopped', v: 1, actor: actorOf(madeByOf(asker)), details: { base: base.id, measurement: number } })
      return viewOf(tx, id, await measurementAt(tx, id, number))
    }, 'measurements.stop')
  }

  get(areaId: string, asker: Asker, id: string, number: number): Promise<MeasurementView> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, id, 'change')
      return viewOf(tx, id, await measurementAt(tx, id, number))
    }, 'measurements.get')
  }

  /** The newest first, each with the numbers of the settings of the base alone. */
  list(areaId: string, asker: Asker, id: string, { before = null, limit = 20 }: { before?: number | null; limit?: number } = {}): Promise<MeasurementView[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, id, 'change')
      const rows = await listMeasurements(tx, id, { before, limit })
      const measured = Map.groupBy(await listMeasuredShort(tx, id, rows.map(({ number }) => number), 0), ({ number }) => number)
      return rows.map((row) => shown({ ...row, ways: row.ways.slice(0, 1) }, measured.get(row.number) ?? []))
    }, 'measurements.list')
  }

  /** What each question found, the newest question first. */
  async questions(areaId: string, asker: Asker, id: string, number: number, { only = 'all', after = null, limit = 50 }: { only?: MeasuredFilter; after?: string | null; limit?: number } = {}): Promise<{ measurement: MeasurementView; questions: MeasuredQuestion[]; count: number }> {
    const read = () => this.parts.store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change')
      const row = await measurementAt(tx, id, number)
      const all = await listMeasuredShort(tx, id, [number])
      const wanted = [...(await this.wanted(tx, id, row, all, only))].sort((a, b) => (a < b ? 1 : -1))
      const page = wanted.filter((question) => after === null || question < after).slice(0, limit)
      const measured = Map.groupBy(await listMeasuredOf(tx, id, number, page), ({ question }) => question)
      const names = await namesOfDocuments(tx, [...measured.values()].flatMap((rows) => rows.flatMap(({ found }) => found.map(({ d }) => d))))
      const known = new Map((await getKnownQuestions(tx, id, page)).map((one) => [one.id, one]))
      const named = [...names.values(), ...[...known.values()].flatMap(({ marks }) => marks)].map(({ name }) => name)
      return {
        named, hidden: await hiddenThere(tx, base, named, await this.there.namesOf(tx, base, readerOf(asker))),
        measurement: shown(row, all), count: wanted.length,
        questions: page.flatMap((question) => {
          const of = known.get(question)
          if (!of) return []
          const rows = new Map(measured.get(question)!.map((one) => [one.way, one]))
          const right = [...new Map(of.marks.filter(({ isRight }) => isRight).map(({ name, title }) => [name, { name, title }])).values()]
          return {
            id: question, question: of.question, right,
            ways: row.ways.map((_, way) => {
              const one = rows.get(way)
              if (!one) return null
              const { question: _of, way: _way, found, ...rest } = one
              return { ...rest, found: found.map(({ d, n, s, is }) => ({ name: names.get(d)?.name ?? null, title: names.get(d)?.title ?? null, part: n, score: s, is })) }
            }),
          }
        }),
      }
    }, 'measurements.questions')
    const { found: { named: _, hidden, questions, ...found }, closed } = await readAsThere(this.there, areaId, id, read, ({ named }) => named)
    // a document of another system that this one may not read there says only that there is one
    const seen = <T extends { name: string | null; title: string | null }>(one: T): T => (one.name !== null && (hidden.has(one.name) || closed.has(one.name)) ? { ...one, name: null, title: null } : one)
    return { ...found, questions: questions.map((one) => ({ ...one, right: one.right.map(seen), ways: one.ways.map((way) => way && { ...way, found: way.found.map(seen) }) })) }
  }

  private async wanted(tx: AreaTx, base: string, row: MeasurementRow, all: ReadonlyArray<MeasuredShort>, only: MeasuredFilter): Promise<Set<string>> {
    const own = all.filter(({ way }) => way === 0)
    const ids = (rows: ReadonlyArray<MeasuredShort>) => new Set(rows.map(({ question }) => question))
    const isAmong = (place: number | null) => place !== null && place <= AMONG
    if (only === 'missed') return ids(own.filter(({ why, place }) => why === null && !isAmong(place)))
    if (only === 'gone') return ids(own.filter(({ why }) => why !== null))
    if (only === 'wrong') return ids(own.filter(({ wrongPlace }) => isAmong(wrongPlace)))
    if (only === 'lost' || only === 'won') return new Set((await differenceTo(tx, base, row, own))[only])
    return ids(all as MeasuredShort[])
  }

  /** From the next measurement on, these settings are measured beside those of the base, too. */
  async compare(areaId: string, asker: Asker, id: string, tries: OtherSettings): Promise<ComparedWay[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const { base } = await baseFor(tx, asker, id, 'change', { holds: true })
      const compared = [...((await getCompared(tx, id)) ?? USUALLY_COMPARED)]
      const now = base.settings ?? EARLIER_SETTINGS
      if (Bun.deepEquals({ ...now, ...tries }, now)) throw new BaseRefused('bad_settings', 'These are the settings of the knowledge base, and they are always measured.')
      if (!compared.some((one) => keyOf(one) === keyOf(tries))) {
        if (compared.length >= MOST_COMPARED) throw new BaseRefused('bad_settings', `At most ${MOST_COMPARED} other settings are compared at once. Take one away first.`)
        compared.push(tries)
        await setCompared(tx, id, compared)
      }
      return compared.map((one) => ({ key: keyOf(one), tries: one }))
    }, 'measurements.compare')
  }

  /** What was measured with them stays. */
  async compareNoMore(areaId: string, asker: Asker, id: string, key: string): Promise<ComparedWay[]> {
    return this.parts.store.inArea(areaId, async (tx) => {
      await baseFor(tx, asker, id, 'change', { holds: true })
      const compared = [...((await getCompared(tx, id)) ?? USUALLY_COMPARED)]
      const left = compared.filter((one) => keyOf(one) !== key)
      if (left.length < compared.length) await setCompared(tx, id, left)
      return left.map((one) => ({ key: keyOf(one), tries: one }))
    }, 'measurements.compare_no_more')
  }
}

/** Not the order in which somebody has written them. */
const keyOf = (tries: OtherSettings): string => createHash('sha256').update(JSON.stringify(Object.entries(tries).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex').slice(0, 12)

async function measurementAt(tx: AreaTx, base: string, number: number): Promise<MeasurementRow> {
  const row = await getMeasurement(tx, base, number)
  if (!row) throw new BaseRefused('not_there', 'There is no measurement with this number.')
  return row
}

const viewOf = async (tx: AreaTx, base: string, row: MeasurementRow): Promise<MeasurementView> => shown(row, await listMeasuredShort(tx, base, [row.number]))
function shown({ id: _, tries: _tries, model: _model, ways, ...row }: MeasurementRow, measured: ReadonlyArray<MeasuredShort>): MeasurementView {
  const byWay = Map.groupBy(measured, ({ way }) => way)
  return {
    // questions that were deleted since then are gone from the list of a complete one
    ...row, done: measured.length, total: row.state === 'done' ? measured.length : Math.max(measured.length, row.questions * ways.length),
    ways: ways.map((way, at) => ({ ...way, numbers: numbersOf(byWay.get(at) ?? []) })),
  }
}

/** The settings of the base first, and then those that somebody compares with them, each once. */
export function waysOf(settings: SearchSettings | null, compared: readonly OtherSettings[]): MeasuredWay[] {
  const ways: MeasuredWay[] = [{ tries: null, settings }]
  for (const tries of compared) {
    const all = { ...(settings ?? EARLIER_SETTINGS), ...tries }
    if (!ways.some((way) => Bun.deepEquals(way.settings ?? EARLIER_SETTINGS, all))) ways.push({ tries, settings: all })
  }
  return ways
}

/** Null: there is nothing to measure, or one is open already. The base has to be held. `model`: that of the settings. */
export async function beginMeasurement(tx: AreaTx, base: BaseRow, { why, madeBy, model }: { why: MeasurementRow['why']; madeBy: MadeBy; model: string | null }, at: Date): Promise<number | null> {
  if (base.inUse === base.startsAfter) return null
  const { known, marked } = await questionCounts(tx, base.id)
  if (marked === 0) return null
  const { settings } = (await getVersion(tx, base.id, base.inUse))!
  return addMeasurement(tx, base.id, { version: base.inUse, model: await modelThatAnswers(tx, base.shelf, model), ways: waysOf(settings, (await getCompared(tx, base.id)) ?? USUALLY_COMPARED), why, questions: known, madeBy }, at)
}

/** What is different to the last complete measurement of another version, or of this one with another model for the meaning: `own` are the rows with the settings of the base. */
export async function differenceTo(tx: AreaTx, base: string, row: Pick<MeasurementRow, 'number' | 'version' | 'model' | 'before'>, own: ReadonlyArray<MeasuredShort>): Promise<{ before: number | null; lost: string[]; won: string[] }> {
  const earlier = row.before !== null ? await getMeasurement(tx, base, row.before) : ((await listMeasurements(tx, base, { before: row.number, state: 'done', limit: 100 })).find(({ version, model }) => version !== row.version || model !== row.model) ?? null)
  if (!earlier) return { before: null, lost: [], won: [] }
  const changed = await questionsChangedSince(tx, base, earlier.madeAt)
  return { before: earlier.number, ...comparedWith(await listMeasuredShort(tx, base, [earlier.number], 0), own, (question) => !changed.has(question)) }
}
