/** Prices in cents. */
export interface Tool { id: string; name: string; centsPerDay: number; deposit: number }

const DAY = 86_400_000

/** Days that are paid: each day that began, at least one. */
export function days(from: Date, to: Date): number {
  if (to < from) throw new RangeError('A tool cannot come back before it was taken.')
  return Math.max(1, Math.ceil((to.getTime() - from.getTime()) / DAY))
}

/** From 7 days on 15 % less, from 30 days on 30 % less. */
export function price(tool: Tool, count: number): number {
  const less = count >= 30 ? 30 : count >= 7 ? 15 : 0
  return Math.round((tool.centsPerDay * count * (100 - less)) / 100)
}

/** What a tool that came back late costs: one and a half times the day, and never more than the deposit. */
export function lateFee(tool: Tool, lateDays: number): number {
  if (lateDays <= 0) return 0
  return Math.min(Math.round(tool.centsPerDay * 1.5 * lateDays), tool.deposit)
}

/** As it stands on the receipt. */
export const euros = (cents: number): string => `${(cents / 100).toFixed(2)} €`
