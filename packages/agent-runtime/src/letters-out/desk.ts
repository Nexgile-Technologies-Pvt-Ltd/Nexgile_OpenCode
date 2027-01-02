/** What came back as undeliverable, for the people who see to it (docs/agents/came-back.md). */
import { addAreaEvent, CannotDecrypt, decrypt, type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import {
  type AreaActor, type AreaTx, countLettersBack, decideLetter, getLetterBack, type LetterDecision, type LetterRow, type LettersAsked, listCaseKeys, listLettersBack, listNotAskedLetters, type Store,
} from '../store/index.ts'
import type { Clock } from '../contracts/index.ts'
import { placeOfLetter } from './keeper.ts'

export interface ShownLetter extends Omit<LetterRow, 'said'> {
  /** Whom it did not reach, and what the other side said. Null: the data of its case is deleted, or nobody can open it. */
  said: { who: string[]; said: string } | null
}
const EVENTS: Readonly<Record<LetterDecision | 'open', string>> = { done: 'letter.seen_to', right: 'letter.address_is_right', open: 'letter.opened' }

export class LettersDesk {
  constructor(private readonly options: { store: Store; clock: Pick<Clock, 'now'>; keys: RuntimeKeys }) {}

  /** `open`: so many came back and nobody has seen to them. `notAsked`: where nobody can look, and why. */
  async list(areaId: string, asked: Omit<LettersAsked, 'limit'> & { limit: number }): Promise<{ letters: ShownLetter[]; open: number; notAsked: Array<{ connection: string; why: string; count: number }> }> {
    return this.options.store.inArea(areaId, async (tx) => ({
      letters: await this.shown(tx, areaId, await listLettersBack(tx, { ...asked, limit: asked.limit + 1 })), open: await countLettersBack(tx), notAsked: await listNotAskedLetters(tx),
    }), 'letters_out.list')
  }
  get(areaId: string, id: string): Promise<ShownLetter | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const row = await getLetterBack(tx, id)
      return row && (await this.shown(tx, areaId, [row]))[0]!
    }, 'letters_out.get')
  }

  /** A person has seen to it, or knows that the address is right. Or takes that back. `same`: it stands so. `is_late`: its system still tries, so there is nothing to see to. */
  decide(areaId: string, id: string, is: LetterDecision | 'open', actor: AreaActor & { id: string }): Promise<'done' | 'same' | 'is_late' | 'not_there'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const row = await getLetterBack(tx, id, { hold: true })
      if (!row) return 'not_there'
      if (row.state === 'late') return 'is_late'
      if ((row.decision ?? 'open') === is) return 'same'
      await decideLetter(tx, id, is === 'open' ? null : is, actor.id, clock.now())
      await addAreaEvent(tx, clock, { type: EVENTS[is], v: 1, actor, details: { action: row.action, attempt: id, run: row.runId, why: row.why } })
      return 'done'
    }, 'letters_out.decide')
  }

  private async shown(tx: AreaTx, areaId: string, rows: readonly LetterRow[]): Promise<ShownLetter[]> {
    const cases = [...new Set(rows.map(({ caseId }) => caseId))].toSorted()
    const kept = cases.length === 0 ? new Map<string, Uint8Array>() : await listCaseKeys(tx, cases)
    const opened = new Map([...kept].map(([caseId, key]) => [caseId, unwrapUnlessLost(this.options.keys, { areaId, caseId }, key)]))
    return rows.map(({ said, ...row }) => {
      const key = opened.get(row.caseId) ?? null
      return { ...row, said: said && key && open(key, placeOfLetter(areaId, row.id), said) }
    })
  }
}

function open(key: Uint8Array, place: string, said: Uint8Array): ShownLetter['said'] {
  try {
    return JSON.parse(new TextDecoder().decode(decrypt(key, place, said))) as ShownLetter['said']
  } catch (err) {
    if (err instanceof CannotDecrypt) return null
    throw err
  }
}
