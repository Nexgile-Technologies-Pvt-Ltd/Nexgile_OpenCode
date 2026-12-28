/**
 * How sure an answer between classes is, from 0 to 1 (FLW-6, docs/agents/scores.md). It comes from the probabilities that the model says for its
 * words, or from the mean of several votes. Here is only the arithmetic: the same numbers always give the same score.
 */

/** One answer of a model: the class that it chose, and how sure it says to be of each class. Every number counts, whatever they come to together. */
export interface Vote {
  class: string
  /** By class. One that is not there is 0. */
  shares: Readonly<Record<string, number>>
}

/** How the answers of a step `classify` are written: two digits after the point, rounded down, so that no score says more than was found. */
export function writeShare(share: number): string {
  // 0.29 * 100 is 28.999999999999996
  const hundredths = Math.floor(Math.min(Math.max(share, 0), 1) * 100 + 1e-9)
  return hundredths === 100 ? '1.00' : `0.${String(hundredths).padStart(2, '0')}`
}

/** The shares of one vote, which come to 1 together. A vote that gives no number counts for the class that it chose. */
function whole({ class: chosen, shares }: Vote, classes: readonly string[]): number[] {
  const said = classes.map((id) => Math.max(Object.hasOwn(shares, id) ? shares[id]! : 0, 0))
  const sum = said.reduce((total, one) => total + one, 0)
  return sum > 0 && Number.isFinite(sum) ? said.map((one) => one / sum) : classes.map((id) => (id === chosen ? 1 : 0))
}

/** What a class has, the surest first. */
export interface ClassShare {
  class: string
  share: number
}

/**
 * The mean of all votes, the surest class first. Of two that are equally sure, the one that was chosen more often comes first, and then the one that
 * stands first in the package.
 */
export function meanOfVotes(votes: readonly Vote[], classes: readonly string[]): ClassShare[] {
  if (votes.length === 0) throw new RangeError('Without a vote there is no score')
  const each = votes.map((vote) => whole(vote, classes))
  const chosen = new Map(classes.map((id) => [id, votes.filter((vote) => vote.class === id).length]))
  const all = classes.map((id, index) => ({ class: id, share: each.reduce((total, one) => total + one[index]!, 0) / votes.length }))
  // what differs only in the last digits of the arithmetic is the same
  return all.sort((a, b) => (Math.abs(a.share - b.share) > 1e-9 ? b.share - a.share : chosen.get(b.class)! - chosen.get(a.class)!))
}
