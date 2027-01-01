/** Apart from `across.ts`, which is loaded with the card about them. */
import type { RunEventView } from './types.ts'

/** Whether an agent of a run has asked a question over several sources. */
export const hasAcross = (events: readonly RunEventView[]): boolean => events.some(({ event }) => event.type === 'database.put_together' || (event.type === 'database.asked' && 'part' in event && event.part !== undefined))
