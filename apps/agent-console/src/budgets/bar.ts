/** How full something is that has an amount. Without any text, for whatever page shows such a line. */
import type { Answer } from '../api/client.ts'

export type Part = NonNullable<Answer<'budgets.list'>['budgets'][number]['all']>

export const share = ({ used, limit }: Pick<Part, 'used' | 'limit'>): number => (Number(limit) > 0 ? Number(used) / Number(limit) : 1)

export type Level = 'free' | 'near' | 'full'
export const levelOf = (part: Pick<Part, 'used' | 'limit' | 'isFull'>): Level => (part.isFull ? 'full' : share(part) >= 0.8 ? 'near' : 'free')

/** How long the bar is, and what of it is only set aside, in per cent. */
export function barOf({ used, held, limit }: Pick<Part, 'used' | 'held' | 'limit'>): { used: number; held: number } {
  const [most, spent, aside] = [Number(limit), Number(used), Number(held)]
  const percent = (value: number): number => (most > 0 ? Math.min(100, Math.max(0, (value / most) * 100)) : 100)
  return { used: percent(spent), held: percent(spent + aside) - percent(spent) }
}
