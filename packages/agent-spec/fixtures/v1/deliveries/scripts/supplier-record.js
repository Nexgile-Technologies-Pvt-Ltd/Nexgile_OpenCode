const DAY = 24 * 60 * 60 * 1000

/** How often a supplier was on time before, and the worst delivery. */
export function run(input) {
  const late = input.deliveries
    .map(({ deliveryId, due, came }) => ({ deliveryId, days: (Date.parse(came) - Date.parse(due)) / DAY }))
    .filter(({ days }) => days > 0)
    .sort((a, b) => b.days - a.days)
  return { deliveries: input.deliveries.length, late: late.length, worst: late[0]?.deliveryId ?? null }
}
