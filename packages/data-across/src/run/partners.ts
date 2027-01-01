/** What the answer of a question over several sources says of rows that found no partner in another one (#2461). `plan/partners.ts` says what is counted; here are the numbers, and what they mean for the answer. */
import type { Partners, Plan } from '../plan/types.ts'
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
