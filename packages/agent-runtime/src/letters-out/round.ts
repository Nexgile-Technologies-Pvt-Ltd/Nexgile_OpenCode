/** Asks the systems over which something went out whether it came back (docs/agents/came-back.md#when-the-runtime-looks). It only reads over there. */
import { type CameBackThen, type Clock, isBusy, NOBODY_ANSWERED } from '../contracts/index.ts'
import type { LedgerAttempt } from '../ledger/index.ts'
import { encrypt, openCaseKey, type RuntimeKeys, type StoredRunRecord, unwrapUnlessLost } from '../record/index.ts'
import { forgetLetters, letterCameBack, type LetterToAsk, askLettersLater, type Store, takeLettersDue } from '../store/index.ts'
import { placeOfLetter, Prints } from './keeper.ts'
import { lookAfterFailure, nextLook } from './looks.ts'

/** One that came back, and the same as the area lets it be read. */
export type LetterBack = CameBackThen & { shown: Pick<CameBackThen, 'who' | 'said'> }
/** `asked`: of these its system was asked. Of the others the release or the run is not there any more. */
export type LettersLooked = { kind: 'done'; asked: readonly string[]; back: LetterBack[] } | { kind: 'not_seen'; code: string }
export interface LettersRoundOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  record: Pick<StoredRunRecord, 'appendIn'>
  ledger: { get(areaId: string, attemptId: string): Promise<LedgerAttempt | null> }
  /** Asks the system of these, which all have the same place. The oldest first. */
  look(attempts: readonly LedgerAttempt[], signal: AbortSignal): Promise<LettersLooked>
  /** What went wrong with one place does not stop the others. */
  onError(error: unknown, areaId: string): void
}
export interface RoundDone { asked: number; back: number; late: number; notAsked: number }

/** For so long they belong to the program that asks for them. */
const LEASE_MS = 10 * 60_000
/** What one system is asked about at once. */
const MOST_TOGETHER = 50
/** So many systems and mailboxes in a round of one area. The next round goes on. */
const MOST_PLACES = 40

export class LettersRound {
  private readonly prints: Prints
  constructor(private readonly options: LettersRoundOptions) {
    this.prints = new Prints(options.keys)
  }

  /** All that are due in an area. */
  async work(areaId: string, signal: AbortSignal): Promise<RoundDone> {
    const { store, clock, onError } = this.options
    const done: RoundDone = { asked: 0, back: 0, late: 0, notAsked: 0 }
    for (let places = 0; places < MOST_PLACES && !signal.aborted; places += 1) {
      const now = clock.now()
      const due = await store.inArea(areaId, (tx) => takeLettersDue(tx, { now, until: new Date(now.getTime() + LEASE_MS), limit: MOST_TOGETHER }), 'letters_out.due')
      if (due.length === 0) break
      try {
        await this.ask(areaId, due, signal, done)
      } catch (error) {
        // they belong to this program for some minutes, and then somebody asks after them again
        if (signal.aborted) break
        onError(error, areaId)
      }
    }
    return done
  }

  private async ask(areaId: string, due: readonly LetterToAsk[], signal: AbortSignal, done: RoundDone): Promise<void> {
    const { store, clock, ledger, look } = this.options
    const [out, never]: [Array<{ letter: LetterToAsk; attempt: LedgerAttempt }>, LetterToAsk[]] = [[], []]
    for (const letter of due) {
      const attempt = await ledger.get(areaId, letter.id)
      if (attempt === null || (attempt.state === 'failed' && attempt.contradiction?.kind !== 'happened_after_all')) never.push(letter)
      else out.push({ letter, attempt })
    }
    if (never.length > 0) await store.inArea(areaId, (tx) => forgetLetters(tx, never, { hasArrived: false, at: clock.now() }), 'letters_out.never')
    if (out.length === 0) return
    const seen = await look(out.map(({ attempt }) => attempt), signal)
    signal.throwIfAborted()
    const now = clock.now()
    const letters = out.map(({ letter }) => letter)
    if (seen.kind === 'not_seen') {
      done.notAsked += letters.length
      await this.later(areaId, letters, (sentAt) => lookAfterFailure(sentAt, now, NOBODY_ANSWERED.has(seen.code) || isBusy(seen.code)), { notAsked: seen.code, now })
      return
    }
    const unasked = letters.filter(({ id }) => !seen.asked.includes(id))
    done.asked += letters.length - unasked.length
    done.notAsked += unasked.length
    const quiet: LetterToAsk[] = []
    for (const { letter, attempt } of out) {
      if (unasked.includes(letter)) continue
      const back = seen.back.find(({ attemptId }) => attemptId === letter.id)
      if (back && (await this.cameBack(letter, attempt, back, now))) done[back.isLate ? 'late' : 'back'] += 1
      else quiet.push(letter)
    }
    await this.later(areaId, quiet, (sentAt) => nextLook(sentAt, now), { notAsked: null, now })
    await this.later(areaId, unasked, () => null, { notAsked: 'cannot_look', now })
  }

  /** Nobody has said anything new about these. */
  private async later(areaId: string, letters: readonly LetterToAsk[], when: (sentAt: Date) => Date | null, { notAsked, now }: { notAsked: string | null; now: Date }): Promise<void> {
    if (letters.length === 0) return
    const next = letters.flatMap((letter) => {
      const at = when(letter.sentAt)
      return at === null ? [] : [{ id: letter.id, at }]
    })
    const over = letters.filter(({ id }) => !next.some((one) => one.id === id))
    const [back, arrived] = [over.filter(({ state }) => state === 'back'), over.filter(({ state }) => state !== 'back')]
    await this.options.store.inArea(areaId, async (tx) => {
      await askLettersLater(tx, next, notAsked)
      await forgetLetters(tx, arrived, { hasArrived: notAsked === null, at: now })
      await forgetLetters(tx, back, { hasArrived: false, at: now })
    }, 'letters_out.later')
  }

  /** False: that is known already. */
  private async cameBack(letter: LetterToAsk, { scope, requestKey, attemptId }: LedgerAttempt, { at, isLate, why, who, shown }: LetterBack, now: Date): Promise<boolean> {
    const { store, keys, record } = this.options
    const { areaId, caseId } = scope
    // a system that names nobody means the one who has got it
    const named = this.prints.ofAddresses(areaId, who)
    const prints = named.length === 0 && letter.prints.length === 1 ? letter.prints : named
    const lookAt = isLate || letter.prints.length > prints.length ? nextLook(letter.sentAt, now) : null
    return store.inArea(areaId, async (tx) => {
      const key = await openCaseKey(keys, tx, { areaId, caseId }, unwrapUnlessLost)
      // the data of this case is deleted, or nobody can open it
      if (key === null) return false
      const said = encrypt(key, placeOfLetter(areaId, letter.id), new TextEncoder().encode(JSON.stringify(shown)))
      if (!(await letterCameBack(tx, letter.id, { isLate, why, at: new Date(at), prints, said, lookAt }))) return false
      await record.appendIn(tx, {
        scope, eventKey: `${requestKey}/came_back/${attemptId}/${isLate ? 'late' : prints.length}`, actor: { kind: 'system' },
        event: { type: 'action.came_back', v: 1, requestKey, attemptId, isLate, why, at, who: shown.who, said: shown.said },
      })
      return true
    }, 'letters_out.came_back')
  }
}
