/** What the answer of a question over several sources says of rows that found no partner in another one (#2461). `plan/partners.ts` says what is counted; here are the numbers, and what they mean for the answer. */
import type { InPlaceOf, Partners, Plan } from '../plan/types.ts'
import type { TogetherAnswer } from '../join/index.ts'

/**
 * - `none`: each row has its partner. `below`: a few have none, and that is said under the answer.
 * - `beside`: so many that it stands beside the number.
 * - `no_number`: so many that there is no number.
 */
export type PartnersLevel = 'none' | 'below' | 'beside' | 'no_number'
export type PartnersFound = Pick<Partners, 'kind' | 'of' | 'partner' | 'link' | 'missing'> & (
  | {
      /** Of the side `of`, that are in the question whatever the partner says. */
      rows: number
      without: number
      /** Different keys that found nobody. A row without a key is none of them. */
      keys: number
      /** In percent of the rows. */
      share: number
      level: PartnersLevel
      notCounted?: undefined
    }
  | { /** `failed`: the source or the time did not allow it. */ notCounted: NonNullable<Partners['notCounted']> | 'failed' }
)

/** What is not in the answer makes it wrong. What is there and empty is seen, and so is each line of a list. */
export function levelOf({ kind, missing }: Pick<Partners, 'kind' | 'missing'>, share: number, isList: boolean): PartnersLevel {
  if (share === 0) return 'none'
  if (kind === 'lost' && !isList && share > missing.no_number) return 'no_number'
  return share > missing.beside ? 'beside' : 'below'
}

/** So many have none that it is worth to look from the other side. */
export const isMany = (one: PartnersFound): boolean => one.notCounted === undefined && one.level !== 'none' && one.share > one.missing.beside
/**
 * Of those that were chosen many have no partner, and now it is known how many rows have none on their side. What is missing is without a partner on both sides: of 366 customers with a contract
 * whom Support does not know, and 12 in Support whom the CRM does not know, at most 12 can be the same. So those 366 are only said, and how much can be missing decides about the number.
 */
export function bothSides(chosen: PartnersFound, { partners: { counts, extra, by, notCounted: _, ...one } }: InPlaceOf, also: ReadonlyArray<TogetherAnswer | null>, { isList, isGone, seesAll }: { isList: boolean; isGone(part: string): boolean; seesAll(part: string): boolean }): PartnersFound[] {
  if (chosen.notCounted !== undefined || counts === null || extra.some(isGone) || !seesAll(by!)) return [chosen]
  const [all, without, unnamed] = [also[counts.all]?.rows[0], also[counts.without]?.rows[0], also[counts.unnamed!]?.rows[0]]
  if (!all || !without || !unnamed) return [chosen]
  const [rows, missing, keys] = [Number(all[0] ?? 0), Number(without[0] ?? 0), Number(without[1] ?? 0)]
  // of a row without any key nobody knows whose it is, so each of them can be another one
  const most = keys + Number(unnamed[0] ?? 0)
  if (most >= chosen.without) return [chosen]
  const level = levelOf(chosen, (100 * most) / chosen.rows, isList)
  // the refusal says it of those that were chosen: there it is that share that is too large
  if (level === 'no_number') return [chosen]
  return [{ ...chosen, level: 'below' }, ...(missing === 0 ? [] : [{ ...one, rows, without: missing, keys, share: (100 * missing) / rows, level }])]
}

/** That none of so few has a partner says nothing. */
const FEW = 20
/**
 * The same, where whoever asks may not see all that would have to be counted from the other side. Nobody can say then what is missing, as of any other rows that lead to such a source, and the number
 * stays: that a third of their customers never wrote to Support is no mistake. Where not one of many has a partner, the two do not find each other, and there is no number.
 */
export function unseen(chosen: PartnersFound, { partners: { counts: _counts, extra: _extra, by: _by, notCounted: _, ...one } }: Pick<InPlaceOf, 'partners'>): PartnersFound[] {
  if (chosen.notCounted !== undefined || (chosen.without === chosen.rows && chosen.rows > FEW)) return [chosen]
  return [{ ...chosen, level: 'beside' }, { ...one, notCounted: 'rights' }]
}

/** `also`: the answers of `plan.also`. `isGone`: whether a part that was asked for this alone has given nothing. `seesAll`: whether whoever asks sees all rows behind a part. */
export function partnersFound({ partners = [], last }: Plan, also: ReadonlyArray<TogetherAnswer | null>, { isGone, seesAll }: { isGone(part: string): boolean; seesAll(part: string): boolean }): PartnersFound[] {
  return partners.map(({ counts, extra, by, notCounted, ...one }): PartnersFound => {
    if (counts === null) return { ...one, notCounted: notCounted! }
    if (!seesAll(by!)) return { ...one, notCounted: 'rights' }
    const [all, without] = [also[counts.all]?.rows[0], also[counts.without]?.rows[0]]
    if (!all || !without || extra.some(isGone)) return { ...one, notCounted: 'failed' }
    const [rows, missing, keys] = [Number(all[0] ?? 0), Number(without[0] ?? 0), Number(without[1] ?? 0)]
    const share = rows === 0 ? 0 : (100 * missing) / rows
    return { ...one, rows, without: missing, keys, share, level: levelOf(one, share, !last!.isGrouped) }
  })
}
