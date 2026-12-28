/** Wrong on purpose. Nothing is kept for ever: how long is missing. */
import { kept } from '@nexgile/adk'

// tsc: TS2769 No overload matches this call.
export const wrong = kept('last-letter', { holds: 'integer' })
