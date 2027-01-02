/**
 * Where something goes, and whether anything went there before for the same one (`approval.as_before`). Who asks and who goes there do it under one lock, so of two
 * first ones to different places at the same moment one waits for a person.
 */
import type { PlacesBefore, PlaceUse } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addPlace, type AreaTx, lockPlaces, placesSeen } from '../store/index.ts'
import { keyDigest } from './key.ts'
import { keyedDigests } from './keyed-digest.ts'
import type { RequestOf } from './parts.ts'

/** Why a person is asked: it goes somewhere else than before, or it is the first one. */
export type Elsewhere = { kind: 'another'; before: PlacesBefore } | { kind: 'first'; before: null }

export class Places {
  private readonly keyed: ((digest: string) => readonly { digest: string }[]) | null

  /** `keys`: nobody can tell from a copy of the database which account it is. Without them, whoever tries all numbers of accounts can. */
  constructor(keys?: RuntimeKeys) {
    this.keyed = keys ? keyedDigests(keys, 'known places: digest') : null
  }

  /** Null: it went there before, or the package says that the first one is fine. `own`: a claim of the same request that did not leave yet is not one of before. */
  async elsewhere(tx: AreaTx, use: PlaceUse, now: Date, own: RequestOf | null = null): Promise<Elsewhere | null> {
    const { belongs, place } = this.digestsOf(tx, use)
    const { here, elsewhere, since, last, lastAttempt } = await placesSeen(tx, { own, belongs, place, since: new Date(now.getTime() - use.withinMs) })
    if (here > 0) return null
    if (elsewhere > 0) return { kind: 'another', before: { count: elsewhere, since: since!.toISOString(), last: last!.toISOString(), lastAttempt: lastAttempt! } }
    return use.asksFirst ? { kind: 'first', before: null } : null
  }

  /** Writes down where this one goes, unless a person has to be asked first: then the caller has to end the transaction without a change. `isAgreed`: a person has said yes to it. */
  async go(tx: AreaTx, attemptId: string, use: PlaceUse, now: Date, isAgreed: boolean): Promise<Elsewhere | null> {
    const { belongs, place } = this.digestsOf(tx, use)
    await lockPlaces(tx, this.plainOf(tx, use).belongs)
    const found = isAgreed ? null : await this.elsewhere(tx, use, now)
    if (found === null) await addPlace(tx, { attemptId, belongs: belongs[0]!, place: place[0]!, at: now })
    return found
  }

  private digestsOf(tx: AreaTx, use: PlaceUse): { belongs: string[]; place: string[] } {
    const { belongs, place } = this.plainOf(tx, use)
    const all = (plain: string): string[] => this.keyed?.(plain).map(({ digest }) => digest) ?? [plain]
    return { belongs: all(belongs), place: all(place) }
  }

  private plainOf(tx: AreaTx, { belongs, place }: PlaceUse): { belongs: string; place: string } {
    const whose = belongs.map(oneSpelling)
    return { belongs: keyDigest(tx.area, 'known places', whose), place: keyDigest(tx.area, 'place', [JSON.stringify(whose), ...place.map(oneSpelling)]) }
  }
}

/** "DE89 3704 0044" and "de8937040044" are one account, and "C-17" and "c-17 " one customer. What is taken for another one all the same leads to a person. */
const oneSpelling = (part: string): string => part.normalize('NFKC').toLowerCase().replace(/[\s\p{Cf}\p{Default_Ignorable_Code_Point}]+/gu, '')
