/**
 * Asks the known questions of several knowledge bases that are searched as one (KNW-8): whether the base is asked whose question it is, and whether its right
 * part is among the first ones as often as when that base alone is asked. Whoever wants it compares how much the age of a document counts (KNW-9). In the
 * background, one question after the other.
 *
 * Each question has one row from the beginning on, so whoever goes on after a program has ended asks the rest, and none is asked twice for one measurement.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { askedAs } from '@nexgile/agent-spec/documents'
import { basesAsOne } from '@nexgile/agent-spec/schema'
import type { Clock } from '../../contracts/index.ts'
import { dayOf } from '../../ledger/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import type { OutsideOfBases } from '../../search/index.ts'
import {
  type AreaTx, basesOfGroup, type BaseRow, dropGroupMeasured, endGroupMeasurement, forgetGroupMeasurements, getArea, getChoosing, getKnownQuestion, getVersion, type GroupMeasuredRow, type GroupMeasurementRow, holdGroupMeasurement, letGoGroupMeasurements,
  listGroupMeasured, listGroupUnmeasured, type Mark, setGroupMeasured, type Store, takeGroupMeasurement,
} from '../../store/index.ts'
import { HeldIn } from '../../waiting/index.ts'
import { askBase } from '../ask.ts'
import { saidOfPart } from '../known.ts'
import { PASSES, placesIn } from '../measurer.ts'
import { NO_READER } from '../rights.ts'
import { askGroup, type BaseToAsk, type GroupAnswer, type GroupParts } from './ask.ts'
import type { JoinedPart } from './join.ts'

const HELD_MS = 60_000
/** So many programs have ended while they worked on the same question. The next one would, too. */
const MOST_TRIES = 5
const AFTER_TROUBLE_MS = 5_000
/** Of each group. */
export const KEPT_OF_GROUP = 30

export interface GroupMeasurerParts {
  store: Store
  clock: Clock
  group: Omit<GroupParts, 'clock'>
  outside?: Pick<OutsideOfBases, 'of'>
  isStopped(areaId: string): Promise<boolean>
  log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void }
  /** Tests: another time. */
  heldMs?: number
}

export class GroupMeasurer {
  /** Names this program among those that share the database. */
  private readonly holder = Bun.randomUUIDv7()
  /** Where it has to give something back at its end. */
  private readonly had = new HeldIn()
  private readonly heldMs: number

  constructor(private readonly parts: GroupMeasurerParts) {
    this.heldMs = parts.heldMs ?? HELD_MS
  }

  private readonly until = (): Date => new Date(this.parts.clock.now().getTime() + this.heldMs)

  letGo(areaId: string, until: Date | null = null): Promise<void> {
    return this.parts.store.inArea(areaId, (tx) => letGoGroupMeasurements(tx, this.holder, until), 'group_measurer.let_go')
  }

  /** At the end of the program. */
  letGoAll(): Promise<void> {
    return this.had.letGo((areaId) => this.letGo(areaId))
  }

  /** Does all that is open in the area. */
  async measureAll(areaId: string, signal: AbortSignal): Promise<void> {
    const { store, clock, isStopped } = this.parts
    while (!signal.aborted && !(await isStopped(areaId))) {
      const one = await this.had.take(areaId, store.inArea(areaId, (tx) => takeGroupMeasurement(tx, this.holder, clock.now(), this.until()), 'group_measurer.take'))
      if (!one) return
      try {
        await this.measure(areaId, one, signal)
      } catch (err) {
        await this.letGo(areaId, signal.aborted ? null : new Date(clock.now().getTime() + AFTER_TROUBLE_MS)).catch(() => {})
        throw err
      }
    }
  }

  private async measure(areaId: string, one: GroupMeasurementRow, signal: AbortSignal): Promise<void> {
    const { store, clock, log, isStopped } = this.parts
    const { id, bases, place } = one
    if (one.tries > MOST_TRIES) {
      if (await store.inArea(areaId, (tx) => endGroupMeasurement(tx, id, 'failed', clock.now()), 'group_measurer.failed')) log.warn('bases_measured', { area: areaId, group: place, state: 'failed' })
      return
    }
    for (;;) {
      const next = await store.inArea(areaId, (tx) => listGroupUnmeasured(tx, id, 20), 'group_measurer.next')
      if (next.length === 0) break
      for (const { question, base } of next) {
        signal.throwIfAborted()
        if (await isStopped(areaId)) return this.letGo(areaId)
        const row = await this.ask(areaId, one, question, base, signal)
        const isOurs = await store.inArea(areaId, async (tx) => {
          if (!(await holdGroupMeasurement(tx, id, this.holder, this.until()))) return false
          if (row) await setGroupMeasured(tx, id, row)
          else await dropGroupMeasured(tx, id, question)
          return true
        }, 'group_measurer.measured')
        if (!isOurs) return
      }
    }
    const ended = await store.inArea(areaId, async (tx) => {
      if (!(await endGroupMeasurement(tx, id, 'done', clock.now()))) return null
      const rows = await listGroupMeasured(tx, [id])
      await forgetGroupMeasurements(tx, place, KEPT_OF_GROUP)
      const numbers = { questions: rows.length, right: rows.filter(({ base, asked }) => asked?.includes(base)).length }
      await addAreaEvent(tx, clock, { type: 'bases.measured', v: 1, actor: { kind: 'system' }, details: { group: place, measurement: id, bases: [...bases], ...numbers } })
      return numbers
    }, 'group_measurer.finish')
    if (ended) log.info('bases_measured', { area: areaId, group: place, state: 'done', bases: bases.length, ...ended })
  }

  /** Null: nobody can ask it any more, or nothing in the base answers it now. Then it does not count. */
  private async ask(areaId: string, { bases, by, ages }: GroupMeasurementRow, question: string, right: string, signal: AbortSignal): Promise<GroupMeasuredRow | null> {
    const known = await this.parts.store.inArea(areaId, async (tx) => {
      const all = await basesOfGroup(tx, basesAsOne({ kind: 'knowledge', bases: [...bases] })!)
      const [own, of] = [all.find((base) => base.id === right), await getKnownQuestion(tx, right, question)]
      if (!own || !of) return null
      const { why, reader } = await placesIn(tx, own, own.inUse, of)
      if (why !== null) return null
      const toAsk: BaseToAsk[] = []
      for (const base of all) {
        const settings = await this.settingsOf(tx, areaId, base)
        if (settings !== undefined) toAsk.push({ id: base.id, title: base.title, about: base.about, examples: base.examples, version: settings.version, settings: settings.settings, reader: base === own ? reader : NO_READER })
      }
      const { timeZone } = (await getArea(tx))!
      return { of, toAsk, timeZone, day: dayOf(this.parts.clock.now(), timeZone), choosing: { by, mostUsd: (await getChoosing(tx)).mostUsd } }
    }, 'group_measurer.question')
    const own = known?.toAsk.find(({ id }) => id === right)
    if (!known || !own) return null
    const { of, toAsk, day, timeZone, choosing } = known
    const asked = { areaId, bases: toAsk, choosing, question: of.question, day, timeZone, signal }
    const asIs = () => askGroup({ ...this.parts.group, clock: this.parts.clock }, asked)
    const first = await asIs()
    // the first question waits in vain for what the bases say about themselves. It is there for the second one, and this measurement is not about that
    const got = first.chosen.why === 'late' ? await asIs() : first
    const alone = await askBase(this.parts.group, { areaId, base: right, version: own.version, settings: own.settings, reader: own.reader, question: of.question, day, timeZone, signal })
    const placeIn = <T>(parts: readonly T[], isRight: (part: T) => boolean): number | null => ((at) => (at === -1 ? null : at + 1))(parts.findIndex(isRight))
    const placeOf = ({ parts }: GroupAnswer): number | null => placeIn(parts, (part) => isRightIn(part, right, of.marks))
    // which bases fit has nothing to do with an age, and a model that says it costs money
    const chooser = { choose: () => Promise.resolve(got.chosen) }
    const byAge: GroupMeasuredRow['byAge'] = []
    for (const age of ages) byAge.push(placeOf(await askGroup({ ...this.parts.group, clock: this.parts.clock, chooser }, { ...asked, age: askedAs(age) })))
    return {
      question, base: right, asked: got.chosen.asked.map(({ base }) => base),
      place: placeOf(got), byAge,
      alone: placeIn(alone.answer?.parts ?? [], ({ of: document, alsoIn, text }) => saidOfPart(of.marks, { names: [document.name, ...alsoIn.map(({ name }) => name)], text }) === 'right'),
      lacks: lacksOf(got), ms: Math.round(got.ms + got.savedMs), aloneMs: Math.round((alone.answer ? alone.answer.ms + alone.answer.savedMs : 0) + alone.draftMs),
    }
  }

  /** Undefined: there is nothing in it to search. */
  private async settingsOf(tx: AreaTx, areaId: string, base: BaseRow): Promise<Pick<BaseToAsk, 'version' | 'settings'> | undefined> {
    if (this.parts.outside?.of(areaId, base.id)) return { version: 0, settings: base.settings }
    if (base.inUse === base.startsAfter) return undefined
    return { version: base.inUse, settings: (await getVersion(tx, base.id, base.inUse))!.settings }
  }
}

/** The right text counts also when it stands in two bases, and the other one gives it. */
function isRightIn({ base, of, alsoIn, alsoInBases, text }: JoinedPart, right: string, marks: readonly Mark[]): boolean {
  const names = [...(base === right ? [of.name, ...alsoIn.map(({ name }) => name)] : []), ...alsoInBases.flatMap((other) => (other.base === right ? [other.of.name] : []))]
  return names.length > 0 && saidOfPart(marks, { names, text }) === 'right'
}
/** What was missing for this question. Null: nothing. */
function lacksOf({ chosen, asked, notSorted }: GroupAnswer): string | null {
  const [slow, words] = [asked.filter(({ trouble }) => trouble !== null), asked.filter(({ got }) => got?.answer?.without && got.by !== 'words' && PASSES.has(got.answer.without))]
  const lacks = [
    ...(chosen.why !== null && PASSES.has(chosen.why) ? [`choosing: ${chosen.why}`] : []), ...slow.map(({ base, trouble }) => `${base}: ${trouble!.why}`),
    ...words.map(({ base, got }) => `${base}: meaning ${got!.answer!.without}`), ...(notSorted !== null && PASSES.has(notSorted) ? [`sorting: ${notSorted}`] : []),
  ]
  return lacks.length === 0 ? null : startOf(lacks.join(', '), 500)
}
