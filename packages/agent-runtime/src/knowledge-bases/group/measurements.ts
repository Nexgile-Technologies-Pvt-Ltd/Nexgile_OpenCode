/**
 * How well several knowledge bases that are searched as one find what their known questions want (KNW-8), for people and for programs with a key. The questions
 * are those of the bases; the work is done in the background (`measurer.ts`).
 *
 * It tells what stands in the questions of every base of the group, so it is for whoever changes the documents of all of them.
 */
import type { AgeSetting } from '@nexgile/agent-spec/documents'
import type { BasesAsOne } from '@nexgile/agent-spec/schema'
import type { Clock } from '../../contracts/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import {
  addGroupMeasurement, type AreaTx, type BaseRow, basesOfGroup, endGroupMeasurement, getChoosing, getGroupMeasurement, type GroupMeasuredRow, type GroupMeasurementRow, listGroupMeasured, listGroupMeasurements, questionsOfBases, type Store,
} from '../../store/index.ts'
import { BaseRefused } from '../allowed.ts'
import { AMONG, timeOf } from '../known.ts'
import { actorOf, madeByOf } from '../of-version.ts'
import { type Asker, rightsOf } from '../rights.ts'
import { placeFrom, placeText } from './place.ts'

/** Of all bases together, taken in turns. */
export const MOST_OF_GROUP = 500
/** Each one more asks all questions once more. */
export const MOST_AGES = 2

export interface GroupNumbers {
  /** Questions that are answered by now. All shares are of these. */
  asked: number
  /** Those for which the right base was among the chosen ones, and those for which it was the first one. */
  right: number
  first: number
  /** Those with a right part among the first five, and how many that are when the right base alone is asked. */
  among: number
  alone: number
  /** Those whose first part is a right one. */
  firstPart: number
  /** The same two numbers with each of the other weights of the age, in the order of `ages`. */
  byAge: Array<{ firstPart: number; among: number }>
  /** Those for which something was missing, such as a base that gave no answer. They count. */
  lacking: number
  /** Milliseconds: 95 of 100 searches took no longer. Null: nothing was asked yet. */
  p95: number | null
  aloneP95: number | null
}
export interface GroupMeasurementView extends Omit<GroupMeasurementRow, 'place' | 'tries'> {
  total: number
  numbers: GroupNumbers
}
export interface GroupMeasured {
  /** This one may measure it: they change the documents of all bases of the group. */
  may: boolean
  /** Known questions of all bases of the group of which somebody has said what the right part is. At most 500 are asked. */
  questions: number
  /** The newest one, which can be open or not complete, and the newest one that is complete, when that is another one. */
  newest: GroupMeasurementView | null
  complete: GroupMeasurementView | null
}
export type GroupMeasuredFilter = 'all' | 'not_asked' | 'missed'
export interface GroupMeasuredQuestion {
  id: string
  question: string
  base: string
  /** Null: its turn has not come yet. */
  found: Omit<GroupMeasuredRow, 'question' | 'base'> | null
}

export interface GroupMeasurementsParts {
  store: Store
  clock: Pick<Clock, 'now'>
  ring(): void
}

export class GroupMeasurements {
  constructor(private readonly parts: GroupMeasurementsParts) {}

  now(areaId: string, asker: Asker, group: BasesAsOne): Promise<GroupMeasured> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const bases = await allFor(tx, asker, group)
      if (!bases) return { may: false, questions: 0, newest: null, complete: null }
      const all = await listGroupMeasurements(tx, placeText(group), KEPT_SEEN)
      const [newest, complete] = [all[0] ?? null, all[0]?.state === 'done' ? null : (all.find(({ state }) => state === 'done') ?? null)]
      return { may: true, questions: (await questionsOfBases(tx, bases.map(({ id }) => id), MOST_OF_GROUP)).length, newest: newest && (await viewOf(tx, newest)), complete: complete && (await viewOf(tx, complete)) }
    }, 'group_measurements.now')
  }

  /** While one of this group is open, that one goes on, and nothing new begins. `ages`: every question is asked with these in all bases, too. */
  async start(areaId: string, asker: Asker, group: BasesAsOne, ages: ReadonlyArray<AgeSetting | null> = []): Promise<GroupMeasurementView> {
    const { store, clock } = this.parts
    const place = placeText(group)
    const view = await store.inArea(areaId, async (tx) => {
      const bases = (await measurable(tx, asker, group)).map(({ id }) => id)
      const questions = await questionsOfBases(tx, bases, MOST_OF_GROUP)
      if (questions.length === 0) throw new BaseRefused('nothing_to_measure', 'None of these knowledge bases has a question of which somebody has said what the right part is.')
      const id = await addGroupMeasurement(tx, { place, bases, ages: ages.slice(0, MOST_AGES), by: (await getChoosing(tx)).by, madeBy: madeByOf(asker) }, questions, clock.now())
      return viewOf(tx, id === null ? (await listGroupMeasurements(tx, place, 1))[0]! : (await getGroupMeasurement(tx, id))!)
    }, 'group_measurements.start')
    this.parts.ring()
    return view
  }

  /** What is measured by now stays, and says that it is not complete. */
  async stop(areaId: string, asker: Asker, id: string): Promise<GroupMeasurementView> {
    const { store, clock } = this.parts
    return store.inArea(areaId, async (tx) => {
      const { place } = await this.oneFor(tx, asker, id)
      if (await endGroupMeasurement(tx, id, 'stopped', clock.now())) await addAreaEvent(tx, clock, { type: 'bases.measuring_stopped', v: 1, actor: actorOf(madeByOf(asker)), details: { group: place, measurement: id } })
      return viewOf(tx, (await getGroupMeasurement(tx, id))!)
    }, 'group_measurements.stop')
  }

  /** What became of each question. `not_asked`: the right base was not among the chosen ones. `missed`: no right part among the first five. */
  questions(areaId: string, asker: Asker, id: string, { only = 'all', from = 0, limit = 50 }: { only?: GroupMeasuredFilter; from?: number; limit?: number } = {}): Promise<{ measurement: GroupMeasurementView; questions: GroupMeasuredQuestion[]; count: number }> {
    return this.parts.store.inArea(areaId, async (tx) => {
      const row = await this.oneFor(tx, asker, id)
      const rows = await listGroupMeasured(tx, [id])
      const wanted = rows.filter((one) => only === 'all' || (one.asked !== null && (only === 'not_asked' ? !one.asked.includes(one.base) : !isAmong(one.place))))
      return {
        measurement: shown(row, rows), count: wanted.length,
        questions: wanted.slice(from, from + limit).map((one) => ({ id: one.question, question: one.text, base: one.base, found: one.asked === null ? null : { asked: one.asked, place: one.place, alone: one.alone, byAge: one.byAge, lacks: one.lacks, ms: one.ms, aloneMs: one.aloneMs } })),
      }
    }, 'group_measurements.questions')
  }

  /** Whoever may not measure the group hears that there is no such measurement. */
  private async oneFor(tx: AreaTx, asker: Asker, id: string): Promise<GroupMeasurementRow> {
    const row = await getGroupMeasurement(tx, id)
    const group = row && placeFrom(row.place)
    // the label can stand at another base since then, and the questions are those of the bases of then
    if (!row || !group || !(await allFor(tx, asker, { bases: row.bases })) || !(await allFor(tx, asker, group))) throw new BaseRefused('not_there', 'There is no such measurement, or it is not for you.')
    return row
  }
}

/** So many are looked through for one that is complete. */
const KEPT_SEEN = 30
const isAmong = (place: number | null): boolean => place !== null && place <= AMONG

/** All bases of the group, when this one changes the documents of each. */
async function allFor(tx: AreaTx, asker: Asker, group: BasesAsOne): Promise<BaseRow[] | null> {
  const bases = await basesOfGroup(tx, group)
  return bases.length > 0 && bases.every((base) => rightsOf(base, asker).change) ? bases : null
}
async function measurable(tx: AreaTx, asker: Asker, group: BasesAsOne): Promise<BaseRow[]> {
  const bases = await allFor(tx, asker, group)
  if (bases) return bases
  const isSeen = (await basesOfGroup(tx, group)).some((base) => rightsOf(base, asker).see)
  throw isSeen ? new BaseRefused('not_allowed', 'This is for whoever changes the documents of all of these knowledge bases: their owners, their editors, or an administrator.') : new BaseRefused('not_there', 'There is no such group of knowledge bases, or it is not for you.')
}

type Rows = Awaited<ReturnType<typeof listGroupMeasured>>
const viewOf = async (tx: AreaTx, row: GroupMeasurementRow): Promise<GroupMeasurementView> => shown(row, await listGroupMeasured(tx, [row.id]))
function shown({ place: _place, tries: _tries, ...row }: GroupMeasurementRow, rows: Rows): GroupMeasurementView {
  const done = rows.flatMap((one) => (one.asked === null ? [] : [one]))
  return {
    ...row, total: rows.length,
    numbers: {
      asked: done.length, right: done.filter(({ asked, base }) => asked.includes(base)).length, first: done.filter(({ asked, base }) => asked[0] === base).length,
      among: done.filter(({ place }) => isAmong(place)).length, firstPart: done.filter(({ place }) => place === 1).length,
      byAge: row.ages.map((_, at) => ({ firstPart: done.filter(({ byAge }) => byAge[at] === 1).length, among: done.filter(({ byAge }) => isAmong(byAge[at] ?? null)).length })), alone: done.filter(({ alone }) => isAmong(alone)).length, lacking: done.filter(({ lacks }) => lacks !== null).length,
      p95: timeOf(done.map(({ ms }) => ms), 0.95), aloneP95: timeOf(done.map(({ aloneMs }) => aloneMs), 0.95),
    },
  }
}
