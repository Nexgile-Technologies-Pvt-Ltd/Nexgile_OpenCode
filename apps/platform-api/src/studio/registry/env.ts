/** Where the routes of the registry and its job take their network for the cards of other platforms from. Tests give one of their own. */
import type { CardRules } from './card.ts'

let rules: CardRules = {}
export const cardRules = (): CardRules => rules

/** For tests: a network in memory. NODE_ENV=test only. */
export function setCardRulesForTests(own: CardRules | null): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('setCardRulesForTests is only for NODE_ENV=test')
  rules = own ?? {}
}
