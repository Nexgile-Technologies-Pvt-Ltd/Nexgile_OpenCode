/** The names under which the ledger counts for the limits of an action. The gateway uses them, and whoever shows how much is used. */
import type { CountLimit, SumLimit } from '@nexgile/agent-spec/schema'

/**
 * One for each limit, in the order of the file: `refund/book-refund/sum-EUR/day`. The second one of a kind has `/2` at its end. Behind it stands
 * whose counter it is: `/agent:reader`, `/workflow:refund`, `/person:<id>` or `/area:<id>`.
 */
export function limitNames(packageName: string, action: string, limits: readonly (SumLimit | CountLimit)[]): string[] {
  const counted = new Map<string, number>()
  return limits.map((limit) => {
    const name = `${packageName}/${action}/${'sum_of' in limit ? `sum-${limit.currency}` : 'count'}/${limit.per}`
    const times = (counted.get(`${name}/${limit.for}`) ?? 0) + 1
    counted.set(`${name}/${limit.for}`, times)
    return times === 1 ? name : `${name}/${times}`
  })
}
