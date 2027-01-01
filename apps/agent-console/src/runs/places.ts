/** The places outside of the network in which code and browsers can run (APP-4, docs/agents/outside-places.md), as they call themselves. */
import { visible } from '../ui/outside.ts'

export const PLACE_NAMES: Readonly<Record<string, string>> = { e2b: 'E2B', browserbase: 'Browserbase' }
/** One that this version does not know is said as the record has it. */
export const placeName = (place: string): string => PLACE_NAMES[place] ?? visible(place)
