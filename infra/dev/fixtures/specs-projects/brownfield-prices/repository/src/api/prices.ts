import { requireRole, type Session } from './session.ts'

export interface Price {
  article: string
  cents: number
}

const prices = new Map<string, number>()

/** A price that ends in 7 is shown one cent higher: `497` is `498`. */
export function shownCents(cents: number): number {
  return cents % 10 === 7 ? cents + 1 : cents
}

export function getPrice(_session: Session, article: string): Price | null {
  const cents = prices.get(article)
  return cents === undefined ? null : { article, cents: shownCents(cents) }
}

export function deletePrice(session: Session, article: string): void {
  requireRole(session, 'price_manager')
  prices.delete(article)
}

export function updatePrice(_session: Session, article: string, cents: number): Price {
  prices.set(article, cents)
  return { article, cents }
}
