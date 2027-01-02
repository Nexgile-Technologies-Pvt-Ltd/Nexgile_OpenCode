/**
 * An answer to a customer came back as undeliverable, and the case said done (#2215, docs/agents/came-back.md). Whether a letter arrives is known minutes or days after the action, so what goes
 * out over a system that can say it later is written down in the transaction in which it leaves. A program asks for it (`round.ts`), and a person sees what came back (`desk.ts`).
 */
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Clock, JsonObject, RunScope } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { formsTyped, recipientsIn } from '../said-no/index.ts'
import { addLetterOut, type AreaTx, noSuchAddressSince, type Store } from '../store/index.ts'
import { nextLook } from './looks.ts'

export interface LettersOutOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  /** Whether the area has the page for them. Without it nobody would look, so nothing is looked for. */
  isOn(areaId: string): boolean
  /** In a Runtime for development every run is a test, and what it sends is there to be tried. Elsewhere nobody waits for what a test has sent. */
  countsTests?: boolean
}
/** An action that is about to leave, over a system that can say later that it did not arrive. */
export interface LetterLeaves {
  scope: Pick<RunScope, 'areaId' | 'runId'>
  /** Of the area. */
  connection: string
  /** Those that say the same here can be asked about in one call. */
  place: string
  /** With its true values. Who gets it is found in it (`recipientsIn`). */
  input: JsonObject
}
export const placeOfLetter = (areaId: string, id: string): string => JSON.stringify(['letter', areaId, id])
/** An address is never among more of them than a letter of one person has. */
const MOST_PRINTS = 100

export class LettersOut {
  private readonly prints: Prints
  constructor(private readonly options: LettersOutOptions) {
    this.prints = new Prints(options.keys)
  }

  /** Before an action leaves: what is written down with it. Null: the area has nothing of it. */
  ofAction({ scope: { areaId, runId }, connection, place, input }: LetterLeaves): ((tx: AreaTx, attemptId: string) => Promise<void>) | null {
    const { isOn, clock, countsTests = false } = this.options
    if (!isOn(areaId)) return null
    const at = clock.now()
    const letter = { runId, connection, place: this.prints.of(areaId, [place])[0]!, at, prints: this.prints.of(areaId, recipientsIn(input).flat()), lookAt: nextLook(at, at)! }
    return (tx, attemptId) => addLetterOut(tx, { attemptId, ...letter }, { countsTests })
  }

  /** When a letter to somebody who gets this one came back last because there is no such address. Null: never, or a later one has arrived. */
  async noSuchAddress(areaId: string, input: JsonObject): Promise<Date | null> {
    const { isOn, store } = this.options
    const forms = isOn(areaId) ? recipientsIn(input).flat() : []
    return forms.length === 0 ? null : store.inArea(areaId, (tx) => noSuchAddressSince(tx, this.prints.everyOf(areaId, forms)), 'letters_out.before')
  }
}

/** By what an address is found again: nobody reads it in the database. */
export class Prints {
  private readonly sealer: Sealer
  constructor(keys: RuntimeKeys) {
    this.sealer = createSealer(keys)
  }
  /** With the current key: what is looked for has those of the older ones too. */
  of(areaId: string, forms: readonly string[]): string[] {
    return [...new Set(forms.slice(0, MOST_PRINTS).map((form) => this.sealer.digests(form, ['letter to', areaId])[0]!))]
  }
  everyOf(areaId: string, forms: readonly string[]): string[] {
    return [...new Set(forms.slice(0, MOST_PRINTS).flatMap((form) => this.sealer.digests(form, ['letter to', areaId])))]
  }
  ofAddresses(areaId: string, who: readonly string[]): string[] {
    return this.of(areaId, who.flatMap((one) => formsTyped(one).filter((form) => !form.startsWith('number:'))))
  }
}
