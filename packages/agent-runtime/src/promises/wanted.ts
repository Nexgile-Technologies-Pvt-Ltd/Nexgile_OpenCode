/**
 * "If we do not hear from you by 12 January, we hand it to our lawyer" (#2215, docs/agents/promises.md): each letter that comes in is read for the day by which
 * its writer wants something of us, by a program without a model. The agent answers on the first day, and its answer waits for a yes. Whoever has to say it
 * reads the day above it, and it stands beside what we have promised ourselves until it was done.
 */
import { dueOf } from '@nexgile/agent-spec/promises'
import { type SetDay, setDaysIn } from '@nexgile/agent-spec/set-days'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { RunScope } from '../contracts/index.ts'
import type { Letter } from '../person-requests/letters.ts'
import { type Day, todayIn } from '../person-requests/times.ts'
import { encrypt, openCaseKey, unwrapUnlessLost } from '../record/index.ts'
import { formsTyped } from '../said-no/index.ts'
import { addWanted, type AreaTx, holdWanted } from '../store/index.ts'
import { placeOf, type PromisesOptions } from './keeper.ts'
import type { PromisedInWork } from './told.ts'

/** A letter that came before is read again by whoever looks up the conversation, and its day was seen to long ago. */
const OLDEST_MS = 92 * 86_400_000
/** So long after its day a letter that comes late, or is read late, is still told. */
const OVER_MS = 14 * 86_400_000
const MOST_FOUND = 50
/** To the agent that reads them: in a list of many letters, the newest. */
const MOST_TOLD = 8

export interface FoundDay extends Omit<SetDay, 'by'> {
  dueOn: Day
  letter: Pick<Letter, 'at' | 'by' | 'sender' | 'file'>
}
type Scope = Pick<RunScope, 'areaId' | 'caseId' | 'runId'>

export class WantedDays {
  private readonly sealer: Sealer
  constructor(private readonly options: Omit<PromisesOptions, 'content'>) {
    this.sealer = createSealer(options.keys)
  }

  /** Before the transaction that writes down what came in. The oldest letter first, because the newest one says until when. */
  find(areaId: string, letters: () => readonly Letter[]): FoundDay[] {
    if (!this.options.isOn(areaId)) return []
    const now = this.options.clock.now()
    const [timeZone, whenOf] = [this.options.timeZoneOf(areaId), ({ at }: Pick<Letter, 'at'>): Date => (at === null || at > now ? now : at)]
    const oldest = todayIn(timeZone, new Date(now.getTime() - OVER_MS))
    return letters().filter((one) => !one.isAnswered && now.getTime() - whenOf(one).getTime() <= OLDEST_MS).toSorted((a, b) => whenOf(a).getTime() - whenOf(b).getTime())
      .flatMap(({ text, at, by: how, sender, file, day: inHead }) => {
        const cameOn = todayIn(timeZone, whenOf({ at }))
        // a day in the head that has not been yet is a slip of the pen
        const writtenOn = inHead !== undefined && inHead < cameOn ? inHead : cameOn
        return setDaysIn(text, writtenOn).map(({ by, ...one }) => ({ ...one, dueOn: dueOf(by, writtenOn, (day) => this.options.worksOn(areaId, day)), letter: { at, by: how, sender, ...(file !== undefined && { file }) } }))
      })
      .filter(({ dueOn }) => dueOn >= oldest).slice(-MOST_FOUND)
  }

  /** Of an answer, which needs no transaction of its own: whoever reads it once more finds the same. Gives what the agent that reads it has to know. */
  async keep(scope: Scope, found: readonly FoundDay[]): Promise<PromisedInWork | null> {
    if (found.length === 0) return null
    await this.options.store.inArea(scope.areaId, (tx) => this.write(tx, scope, found), 'promises.wanted')
    const promised = found.slice(-MOST_TOLD).map(({ what, dueOn, isLast }) => ({ what, dueOn, saysDay: true, isHere: true, fromThem: true as const, ...(isLast && { isLast: true as const }) }))
    return { promised, today: todayIn(this.options.timeZoneOf(scope.areaId), this.options.clock.now()) }
  }

  /** Writes them down, in the transaction of what came in and after its run. */
  async write(tx: AreaTx, { areaId, caseId, runId }: Scope, found: readonly FoundDay[]): Promise<void> {
    if (found.length === 0) return
    const { clock, keys, countsTests = false } = this.options
    const key = await openCaseKey(keys, tx, { areaId, caseId }, unwrapUnlessLost)
    // the data of this case is deleted, or nobody can open it
    if (key === null) return
    await holdWanted(tx, runId)
    const now = clock.now()
    for (const { what, sentence, dueOn, isLast, letter: { at, by, sender, file } } of found) {
      const id = Bun.randomUUIDv7()
      // as `Promises` looks for them: an agent in another case of the same person hears of it
      // the letter of somebody else in the file of a colleague or a scanner: a name alone is nobody in another case
      const prints = sender === null || (file && sender !== file.cameFrom) ? [] : formsTyped(sender).flatMap((form) => (form.startsWith('number:') ? [] : this.sealer.digests(form, ['promised to', areaId]).slice(0, 1)))
      await addWanted(tx, { id, what, madeAt: at === null || at > now ? now : at, dueOn, isLast, inTalk: by === 'page', caseId, runId, prints, said: encrypt(key, placeOf(areaId, id), new TextEncoder().encode(sentence)), file: file?.id }, { countsTests })
    }
  }
}
