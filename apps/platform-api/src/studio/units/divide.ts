/**
 * How the limit of a unit is divided between its Runtimes (BLD-10, docs/agents/units.md#limits-over-several-runtimes). Pure.
 *
 * Each Runtime holds a share by itself, so that it needs nobody for it, also when its line to Studio is cut. All shares together are never more than the
 * limit: whoever gets more gets it from what is free, and what is taken from somebody else is free only after that Runtime has said that it holds the
 * smaller share. So nothing is lost and nothing is there twice, whatever comes late, twice or not at all.
 *
 * Every amount is a whole number: runs, tokens, or millionths of a US dollar.
 */

export interface Holder {
  id: string
  /** What Studio tells it, and the number under which it does so. 0: it has not been told anything yet. */
  share: number
  number: number
  /** What it is to have. The share goes there as soon as there is room. */
  target: number
  /** The largest share that it can still go by: a smaller one counts from when it has said so. */
  holds: number
  /** What it has used in the time that runs, with what is on its way. */
  used: number
  /** The same, with what is set aside there for the runs at work, and what the next one that waits needs. */
  wants: number
  /** Nothing of the unit works there: it gets something when somebody wants to begin something there, and not before. */
  isIdle?: boolean
  /** It has no line to Studio now, or it belongs to the unit no more: what it holds stays with it, and nobody can take it back. */
  isAway: boolean
}

/** One whose share is used to this part asks for more before it comes to its end. */
const SHORT_AT = 0.7
/** Less than this part of the limit is not worth a word to several Runtimes. */
const WORTH = 0.02

const sum = <T>(list: readonly T[], of: (one: T) => number): number => list.reduce((all, one) => all + of(one), 0)
/** What it can use without asking anybody. */
export const mostOf = ({ holds, used }: Pick<Holder, 'holds' | 'used'>): number => Math.max(holds, used)

/** Whole numbers that are `total` together, as near as they can be to the parts. What is left over goes to the largest remainders; of equal ones to whoever stands first. */
function whole(parts: readonly number[], total: number): number[] {
  const floors = parts.map((part) => Math.floor(part + 1e-6))
  let left = total - sum(floors, (one) => one)
  const order = parts.map((part, index) => ({ index, rest: part - floors[index]! })).sort((a, b) => b.rest - a.rest || a.index - b.index)
  for (const { index } of order) {
    if (left <= 0) break
    floors[index]! += 1
    left -= 1
  }
  return floors
}

/**
 * What each is to have. A tenth of what is free goes to all alike, so that each one can begin something by itself. Then each gets what it has set aside or
 * waits for, as far as there is enough. What is left goes one half to all alike, and one half by what each of them needs already.
 */
export function targetsOf(limit: number, holders: readonly Holder[]): Map<string, number> {
  const here = holders.filter(({ isAway }) => !isAway)
  const there = Math.max(0, limit - sum(holders.filter(({ isAway }) => isAway), mostOf))
  if (here.length === 0) return new Map()
  const used = sum(here, (one) => one.used)
  if (used >= there) return new Map(whole(here.map((one) => (used === 0 ? 0 : (there * one.used) / used)), there).map((share, index) => [here[index]!.id, share]))
  const free = there - used
  const isIdle = (one: Holder): boolean => one.isIdle === true && one.used === 0 && one.wants === 0
  const working = here.filter((one) => !isIdle(one)).length
  if (working === 0) return new Map(here.map(({ id }) => [id, 0]))
  const alike = free / 10 / working
  const asks = here.map((one) => (isIdle(one) ? 0 : Math.max(0, one.wants - one.used - alike)))
  const asked = sum(asks, (one) => one)
  const forAsks = Math.min(asked, free * 0.9)
  const rest = free * 0.9 - forAsks
  const needs = sum(here, (one) => Math.max(one.used, one.wants))
  const parts = here.map((one, index) => {
    if (isIdle(one)) return 0
    const byNeed = needs === 0 ? 1 / working : Math.max(one.used, one.wants) / needs
    return one.used + alike + (asked === 0 ? 0 : (forAsks * asks[index]!) / asked) + (rest / 2) * (1 / working + byNeed)
  })
  // of two with the same part, the one that needs something now goes first
  const order = here.map((_, index) => index).sort((a, b) => asks[b]! - asks[a]! || here[b]!.used - here[a]!.used)
  const shares = whole(order.map((index) => parts[index]!), there)
  return new Map(order.map((index, place) => [here[index]!.id, shares[place]!]))
}

const isWorth = (limit: number, by: number): boolean => by >= Math.max(1, limit * WORTH)

/** Whether one of them comes to the end of its share, or has none though something of the unit works there, while there is something for it elsewhere. */
export function isShort(limit: number, holders: readonly Holder[]): boolean {
  const short = holders.filter(({ isAway, isIdle, wants, target }) => !isAway && ((wants > 0 && wants >= target * SHORT_AT) || (target === 0 && !isIdle)))
  if (short.length === 0) return false
  const targets = targetsOf(limit, holders)
  return short.some(({ id, target }) => isWorth(limit, targets.get(id)! - target))
}

/** Divides anew: from now on each share goes to its new target. */
export const divided = (limit: number, holders: readonly Holder[]): Holder[] => {
  const targets = targetsOf(limit, holders)
  return holders.map((one) => ({ ...one, target: targets.get(one.id) ?? one.target }))
}

/**
 * The next shares on the way to the targets. A smaller one is told at once. A larger one only out of what nobody can still go by, and in one word where
 * that is possible. Doing it twice changes nothing the second time.
 */
export function moved(limit: number, holders: readonly Holder[]): Holder[] {
  const next = holders.map((one) => (!one.isAway && one.target < one.share ? { ...one, share: one.target, number: one.number + 1 } : one))
  const room = Math.max(0, limit - sum(next, mostOf))
  const asks = next.map((one) => (one.isAway || one.target <= one.share ? 0 : Math.max(0, one.target - Math.max(one.share, mostOf(one)))))
  const asked = sum(asks, (one) => one)
  return next.map((one, index) => {
    if (one.isAway || (one.target <= one.share && one.number > 0)) return one
    // what it may still go by costs nobody anything
    const share = Math.min(one.target, Math.max(one.share, mostOf(one)) + (asked <= room ? asks[index]! : Math.floor((room * asks[index]!) / asked)))
    if (one.number > 0 && (share <= one.share || (share < one.target && !isWorth(limit, share - one.share)))) return one
    return { ...one, share, number: one.number + 1, holds: Math.max(one.holds, share) }
  })
}

/** What a Runtime says: the share by which it goes in all of its programs, by its number, and what it has used. */
export interface Heard {
  number: number
  share: number
  used: number
  wants: number
}

/**
 * The largest share that one of them could have now, if it needed all there is. What it has already when more is not worth a word: then there is nothing for
 * which it could wait.
 */
export function couldHave(limit: number, holders: readonly Holder[], id: string): number {
  const one = holders.find((holder) => holder.id === id)!
  if (one.isAway) return one.share
  const most = targetsOf(limit, holders.map((holder) => (holder.id === id ? { ...holder, wants: Math.max(holder.wants, limit) } : holder))).get(id)!
  return most > one.share && isWorth(limit, most - one.share) ? most : one.share
}

/**
 * What is known of it after that. An older number says that it has not heard the newer word yet. A higher one than ours: Studio came back from a backup, or
 * had forgotten this Runtime. Everything that it was told is older then, so it goes by what it says, and that is where Studio goes on.
 */
export function heardFrom(one: Holder, { number, share, used, wants }: Heard): Holder {
  const now = { ...one, used, wants: Math.max(used, wants), isAway: false }
  if (number === one.number) return { ...now, holds: one.share }
  if (number > one.number) return { ...now, share, number, holds: share }
  return { ...now, holds: Math.max(one.holds, share) }
}
