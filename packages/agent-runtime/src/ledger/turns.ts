/**
 * One change after the other in a thing of another system that takes no condition with a change (ACT-1): Excel writes into a cell whatever stands
 * there now. An attempt has the turn from before it reads until its work is done, whichever run or program it belongs to, so nobody writes between the
 * two. People who have the same workbook open are not held by it.
 */
import { pause, systemClock } from '../clock/index.ts'
import type { Turn } from '../contracts/index.ts'
import { endTurn, takeTurn, type Store, type TurnOf } from '../store/index.ts'

/** So long others wait for a program that was killed. A living one says all the time that it goes on. */
export const TURN_MS = 45_000
/** Of its turn. What is on its way then has the rest of the time to arrive, before the next one reads. */
const SAFE_PART = 0.75
const [FIRST_WAIT_MS, LONGEST_WAIT_MS] = [60, 700]

export interface Waiting {
  signal: AbortSignal
  /** After so long nobody waits any more. */
  withinMs: number
  /** How long a turn is when its program says nothing more. */
  turnMs?: number
}

/** Null: another one had the turn all this time. Rejects when the database does not answer or the signal comes. */
export async function turnOf(store: Store, areaId: string, turn: TurnOf, { signal, withinMs, turnMs = TURN_MS }: Waiting): Promise<Turn | null> {
  const end = performance.now() + withinMs
  let ours = 0
  const take = async (): Promise<boolean> => {
    // the time counts from before the question: its answer can take long
    const asked = performance.now()
    const isTaken = await store.inArea(areaId, (tx) => takeTurn(tx, turn, turnMs), 'ledger.turn')
    if (isTaken) ours = asked + turnMs * SAFE_PART
    return isTaken
  }
  for (let wait = FIRST_WAIT_MS; !(await take()); wait = Math.min(wait * 1.6, LONGEST_WAIT_MS)) {
    if (performance.now() + wait > end) return null
    // not all of them at the same moment
    await pause(systemClock, wait * (0.5 + Math.random() / 2), signal)
  }
  // when it was over once, another one may have had the turn in between: then it never comes back
  const isOurs = () => performance.now() < ours
  let going: Promise<void> | null = null
  const goOn = setInterval(() => {
    going ??= (isOurs() ? take().then((stays) => { if (!stays) ours = 0 }) : Promise.resolve())
      // when the database is away for a moment, the next one says it
      .catch(() => {})
      .finally(() => (going = null))
  }, turnMs / 4)
  goOn.unref()
  return {
    isOurs,
    async end(isSettled) {
      clearInterval(goOn)
      await going
      ours = 0
      // what nobody has seen the end of may still arrive, so the others wait until the turn is over by itself
      if (isSettled) await store.inArea(areaId, (tx) => endTurn(tx, turn), 'ledger.turn_ends').catch(() => {})
    },
  }
}
