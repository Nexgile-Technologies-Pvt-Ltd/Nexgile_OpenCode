/**
 * What was left last at a record of a business system, and whether the next action would leave the same once more (docs/agents/changed-by-hand.md). Only digests are kept:
 * which record it was, and what stands there, nobody can tell from a copy of the database.
 */
import type { InTurns, LeftUse, SameLeft } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addLeft, type AreaTx, keepAsItIs, type LeftBefore, listLeft } from '../store/index.ts'
import { keyDigest } from './key.ts'
import { keyedDigests } from './keyed-digest.ts'
import type { RequestOf } from './parts.ts'

const DAY = 24 * 60 * 60_000
/** Two that set a field in turns each night have done so several times in it. Once a week, such as a price for the weekend, is none of that. */
export const TURNS_MS = 7 * DAY
/** So long the yes of a person holds that both may set it. */
export const AGREED_MS = 30 * DAY
/** So many turns somebody sees. */
const MOST_SHOWN = 6

export class Left {
  private readonly keyed: ((digest: string) => readonly { digest: string }[]) | null

  constructor(keys?: RuntimeKeys) {
    this.keyed = keys ? keyedDigests(keys, 'left there: digest') : null
  }

  /** Null: nothing of ours stands there, or something else that this one has not set before. Then it changes nothing back. */
  async before(tx: AreaTx, use: LeftUse, own: RequestOf, now: Date): Promise<SameLeft | null> {
    const rows = await listLeft(tx, { record: this.recordOf(tx.area, use), fields: use.fields.map(({ name }) => name), own: { ...own, agent: use.agent } })
    const last = rows[0]
    if (last === undefined) return null
    if (this.valueOf(tx.area, use).includes(last.value)) return last.state === 'done' && !last.isMadeUp ? { ...picked(last), turns: null } : null
    return this.inTurns(tx.area, use, rows.filter(isThere), now)
  }

  /** The other one has set one of the fields to something else, after this stood there. */
  private inTurns(area: string, use: LeftUse, rows: readonly LeftBefore[], now: Date): SameLeft | null {
    let most: (SameLeft & { turns: InTurns }) | null = null
    for (const { name, value } of use.fields) {
      if (value === null) continue
      const digests = this.fieldOf(area, use, name, value)
      const all = rows.flatMap((row) => (row.fields[name] === undefined ? [] : [{ row, isSame: digests.includes(row.fields[name] ?? '') }]))
      const mine = all.find(({ isSame }) => isSame)
      if (!mine || all[0]!.isSame || all[0]!.row.isOwn) continue
      // each time that something else follows on it
      const times = all.filter(({ row, isSame }, index) => isSame && index > 0 && !all[index - 1]!.isSame && now.getTime() - row.at.getTime() <= TURNS_MS).length
      if (most && most.turns.times >= times) continue
      const { agreedAt } = mine.row
      most = {
        ...picked(mine.row),
        turns: {
          times, agreedAt: agreedAt !== null && now.getTime() - agreedAt.getTime() <= AGREED_MS ? agreedAt : null,
          by: all.slice(0, MOST_SHOWN).map(({ row, isSame }) => ({ runId: row.runId, at: row.at, isSame, isAgreed: row.agreedAt !== null, by: row.by })),
        },
      }
    }
    return most
  }

  async add(tx: AreaTx, attemptId: string, use: LeftUse & { agreedAt?: Date | null }, at: Date): Promise<void> {
    await addLeft(tx, {
      attemptId, record: this.recordOf(tx.area, use)[0]!, value: this.valueOf(tx.area, use)[0]!, at, agreedAt: use.agreedAt ?? null,
      fields: Object.fromEntries(use.fields.map(({ name, value }) => [name, value === null ? null : this.fieldOf(tx.area, use, name, value)[0]!])),
    })
  }

  async keep(tx: AreaTx, attemptId: string, use: LeftUse, { at, approvalId, now }: { at: Date; approvalId: string; now: string }): Promise<void> {
    await keepAsItIs(tx, attemptId, { at, approvalId, now: this.nowOf(tx.area, use, now)[0]! })
  }

  /** Whether there stands still what a person has said is to stay. */
  isKept(area: string, use: LeftUse, kept: NonNullable<SameLeft['kept']>, now: string): boolean {
    return this.nowOf(area, use, now).includes(kept.now)
  }

  private recordOf = (area: string, { record }: LeftUse): string[] => this.digests(area, 'left there', record)
  // the same value has another digest at each record
  private valueOf = (area: string, { record, value }: LeftUse): string[] => this.digests(area, 'value left there', [JSON.stringify(record), ...value])
  private fieldOf = (area: string, { record }: LeftUse, name: string, value: string): string[] => this.digests(area, 'field left there', [JSON.stringify(record), name, value])
  private nowOf = (area: string, { record, fields }: LeftUse, now: string): string[] => this.digests(area, 'stands there now', [JSON.stringify(record), ...fields.map(({ name }) => name), now])
  private digests(area: string, what: string, parts: readonly string[]): string[] {
    // as one text: a part may be empty here, or hold half a character, and still says which record it is
    const plain = keyDigest(area, what, [JSON.stringify(parts)])
    return this.keyed?.(plain).map(({ digest }) => digest) ?? [plain]
  }
}

const isThere = ({ state, isMadeUp, undoneBy }: LeftBefore): boolean => state === 'done' && !isMadeUp && undoneBy === null
const picked = ({ attemptId, runId, at, undoneBy, kept }: LeftBefore): Omit<SameLeft, 'turns'> => ({ attemptId, runId, at, undoneBy, kept })
