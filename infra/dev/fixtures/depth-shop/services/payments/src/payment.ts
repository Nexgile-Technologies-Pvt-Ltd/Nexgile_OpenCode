import type { Cents } from '../../../packages/common/src/money.ts'

/** A card as we keep it. Its number stays at Brackenpay, which gives us a token for it. */
export interface Card {
  id: string
  customerId: string
  token: string
  lastFour: string
}

export interface Payment {
  /** The number of the order. */
  id: string
  customerId: string
  total: Cents
  cardId: string
  /** closed: the order was cancelled before it was paid. */
  status: 'waiting' | 'paid' | 'refused' | 'closed'
  /** How often a card was tried. */
  tries: number
  reason: string | null
  /** Brackenpay did not answer: when we ask again, and how often we did. */
  askAgainAt: string | null
  askedAgain: number
  refunded: Cents
}
