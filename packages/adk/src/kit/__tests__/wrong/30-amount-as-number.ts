/** Wrong on purpose. An amount of money is written in quotes, so no cent gets lost: money('0.10', 'EUR'). */
import { money } from '@nexgile/adk'

// tsc: TS2345 Argument of type '0.1' is not assignable to parameter of type '`${number}`'.
export const wrong = money(0.1, 'EUR')
