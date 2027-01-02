/**
 * "A colleague will call you by Friday" (#2215, docs/agents/promises.md): what goes out to people is read for such a sentence by a program without a model. It
 * is written down with its day in the transaction in which the letter leaves, or the answer is kept. What is done later in the same case may be what was
 * promised, and that is noted beside it. What is left nobody has, and a person sees it.
 */
import { dueOf, type FoundPromise, MOST_PROMISES, promisesIn } from '@nexgile/agent-spec/promises'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import { type Clock, type ContentChecks, type Json, type JsonObject, KINDS_FOR_WORK, type RunScope } from '../contracts/index.ts'
import { WhoWrote } from '../messages-to-one/who-wrote.ts'
import { type Day, todayIn } from '../person-requests/times.ts'
import { encrypt, openCaseKey, type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import { formsTyped, recipientsIn } from '../said-no/index.ts'
import { addPromise, answerWanted, type AreaTx, getAttempt, listBarePromises, listDoneOfCase, listPromisedBefore, planPromises, type Store } from '../store/index.ts'
import { holdsPromise, holdsWanted, isLetter, textsOfLetter } from './fits.ts'
import type { PromisedInWork } from './told.ts'

/** What is done so long after the letter was done for another reason than to send it. And what was done so short before may be what it speaks of. */
const BESIDE_MS = 3_600_000
/** One letter goes to so many people at most. What goes to more is no answer to anybody. */
const MOST_TO = 20

export interface PromisesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  content: Pick<ContentChecks, 'reveal'>
  /** Whether the area has the page for them. Without it nobody would look, so nothing is looked for. */
  isOn(areaId: string): boolean
  timeZoneOf(areaId: string): string
  /** Whether people of the area work on this day. */
  worksOn(areaId: string, day: Day): boolean
  /** In a Runtime for development every run is a test, and what it promises is there to be tried. Elsewhere nobody has to keep what a test has promised. */
  countsTests?: boolean
}
/** An action that is about to leave. */
export interface LeavingAction {
  id: string
  title: string
  description?: string | undefined
  /** The JSON Schema of its input. */
  schema: unknown
  /** With its true values. */
  input: JsonObject
  /** The same as the area lets it be read. */
  shown: JsonObject
}
type Scope = Pick<RunScope, 'areaId' | 'caseId' | 'runId'>
/** In the transaction in which something leaves. */
export type NotesPromises = (tx: AreaTx, attemptId: string) => Promise<void>

export const placeOf = (areaId: string, id: string): string => JSON.stringify(['promise', areaId, id])

export class Promises {
  private readonly sealer: Sealer
  private readonly writers: WhoWrote
  constructor(private readonly options: PromisesOptions) {
    this.sealer = createSealer(options.keys)
    this.writers = new WhoWrote(options)
  }

  /** Before an action leaves. Null: the area has nothing of it. */
  async ofAction(scope: Scope, { input, shown, schema, ...action }: LeavingAction): Promise<NotesPromises | null> {
    const { areaId, caseId, runId } = scope
    if (!this.options.isOn(areaId)) return null
    const now = this.options.clock.now()
    const today = this.today(areaId, now)
    const isOne = isLetter(action, input)
    const to = isOne ? recipientsIn(input) : []
    const found = isOne && to.length <= MOST_TO ? this.find(textsOfLetter(action, schema, shown), today) : []
    const done = found.length === 0 ? [] : await this.doneBefore(scope, now)
    const prints = found.length === 0 ? [] : this.printsOf(areaId, to.flat())
    const promisedFor = this.daysOf(areaId, found, today)
    return async (tx, attemptId) => {
      const bare = (await listBarePromises(tx, caseId)).filter(({ fromThem, what, dueOn, runId: of, madeAt }) =>
        fromThem || what === 'offer' ? holdsWanted({ action: action.id, title: action.title, input, isLetter: isOne }, { what, dueOn }, { promisedFor, today })
          : holdsPromise({ action: action.id, input, isLetter: isOne, isLater: of !== runId || now.getTime() - madeAt.getTime() >= BESIDE_MS }, { what, dueOn }, today))
      if (bare.length > 0) await planPromises(tx, bare.map(({ id }) => id), attemptId)
      await this.write(tx, scope, found, { now, today, attemptId, prints, done })
    }
  }

  /** What the answer of a conversation promises, before it is kept. */
  ofAnswer(areaId: string, text: string): FoundPromise[] {
    return this.options.isOn(areaId) ? this.find([text], this.today(areaId, this.options.clock.now())) : []
  }
  async doneFor(scope: Scope, found: readonly FoundPromise[]): Promise<DoneBefore[]> {
    return found.length === 0 ? [] : this.doneBefore(scope, this.options.clock.now())
  }
  /** In the transaction that keeps the answer. Whoever wanted one by a day has it now, unless it puts them off until later. */
  async writeAnswer(tx: AreaTx, scope: Scope, found: readonly FoundPromise[], done: readonly DoneBefore[]): Promise<void> {
    if (!this.options.isOn(scope.areaId)) return
    const now = this.options.clock.now()
    await answerWanted(tx, { ...scope, putOffUntil: this.daysOf(scope.areaId, found, this.today(scope.areaId, now)).toSorted().at(-1) ?? null, at: now })
    await this.write(tx, scope, found, { now, today: this.today(scope.areaId, now), attemptId: null, prints: [], done })
  }

  /** What an agent of this run has to know of before it works. `isTalk`: it reads the conversation itself, so only what is due. */
  async before(scope: Scope, { isTalk }: { isTalk: boolean }): Promise<PromisedInWork | null> {
    const { areaId } = scope
    if (!this.options.isOn(areaId)) return null
    const wrote = isTalk ? [] : (await this.writers.of(scope)).flatMap((one) => [...one.wrote])
    return this.of(scope, wrote, isTalk)
  }
  /** The same of a letter that an agent reads, by who has sent it. Of a list of letters nobody knows which one it will answer. */
  async inLetters(scope: Scope, senders: readonly string[]): Promise<PromisedInWork | null> {
    const { areaId } = scope
    if (senders.length !== 1 || !this.options.isOn(areaId)) return null
    const forms = formsTyped(senders[0]!).filter((form) => !form.startsWith('number:'))
    const found = forms.length === 0 ? null : await this.of(scope, forms, true)
    const promised = found?.promised.filter(({ isHere }) => !isHere) ?? []
    return promised.length === 0 ? null : { ...found!, promised }
  }
  private async of({ areaId, caseId, runId }: Scope, wrote: readonly string[], isTalk: boolean): Promise<PromisedInWork | null> {
    const today = this.today(areaId, this.options.clock.now())
    const prints = wrote.slice(0, MOST_TO).flatMap((form) => this.sealer.digests(form, ['promised to', areaId]))
    const promised = await this.options.store.inArea(areaId, (tx) => listPromisedBefore(tx, { caseId, runId, prints, isTalk, today }), 'promises.before')
    return promised.length === 0 ? null : { promised, today }
  }

  private today(areaId: string, now: Date): Day {
    return todayIn(this.options.timeZoneOf(areaId), now)
  }
  private daysOf(areaId: string, found: readonly FoundPromise[], today: Day): Day[] {
    return found.map(({ by }) => dueOf(by, today, (day) => this.options.worksOn(areaId, day)))
  }
  private find(texts: readonly string[], today: Day): FoundPromise[] {
    return texts.flatMap((text) => promisesIn(text, today)).slice(0, MOST_PROMISES)
  }
  /** With the current key: what is looked for has those of the older ones too. */
  private printsOf(areaId: string, forms: readonly string[]): string[] {
    return [...new Set(forms.map((form) => this.sealer.digests(form, ['promised to', areaId])[0]!))]
  }

  private async doneBefore({ areaId, caseId, runId }: Scope, now: Date): Promise<DoneBefore[]> {
    const { store, content } = this.options
    const since = new Date(now.getTime() - BESIDE_MS)
    const rows = await store.inArea(areaId, async (tx) => {
      const found = []
      for (const { id, action } of await listDoneOfCase(tx, { caseId, runId, since })) found.push({ id, action, input: (await getAttempt(tx, id))?.input })
      return found
    }, 'promises.done_before')
    return Promise.all(rows.map(async ({ id, action, input }) => {
      // the data of a case can be deleted while one of its runs is at work
      const kept = input ? await store.load(areaId, input).catch(() => null) : null
      const value = kept === null ? null : (await content.reveal({ areaId, caseId, value: kept, kinds: KINDS_FOR_WORK })).value
      return { id, action, input: value, isLetter: isLetter({ id: action, title: '' }, value) }
    }))
  }

  private async write(tx: AreaTx, { areaId, caseId, runId }: Scope, found: readonly FoundPromise[], { now, today, attemptId, prints, done }: { now: Date; today: Day; attemptId: string | null; prints: readonly string[]; done: readonly DoneBefore[] }): Promise<void> {
    if (found.length === 0) return
    const { keys, worksOn, countsTests = false } = this.options
    const key = await openCaseKey(keys, tx, { areaId, caseId }, unwrapUnlessLost)
    // the data of this case is deleted, or nobody can open it
    if (key === null) return
    for (const { what, sentence, by } of found) {
      const id = Bun.randomUUIDv7()
      const dueOn = dueOf(by, today, (day) => worksOn(areaId, day))
      await addPromise(tx, {
        id, what, madeAt: now, dueOn, saysDay: by !== 'soon', caseId, runId, attemptId, prints, said: encrypt(key, placeOf(areaId, id), new TextEncoder().encode(sentence)),
        plannedBy: done.find((one) => holdsPromise({ ...one, isLater: false }, { what, dueOn }, today))?.id ?? null,
      }, { countsTests })
    }
  }
}

/** An action that was done in this work before the letter. */
export interface DoneBefore {
  id: string
  action: string
  input: Json
  isLetter: boolean
}
