/** Apart from `papers.ts`, which is loaded with the card about them. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { RunEventView } from './types.ts'

const saysAbout = (row: Json): boolean => typeof row === 'object' && row !== null && !Array.isArray(row) && Array.isArray(row['about']) && row['about'].length > 0

/** Whether a search of this run has found documents that name something of the company map. */
export const hasPapers = (events: readonly RunEventView[]): boolean => events.some(({ event }) => event.type === 'action.done' && 'documents' in event && event.documents.length > 0 && Array.isArray(event.output) && event.output.some(saysAbout))
