/** Which systems tell this Runtime at once that something changed there, and how often the others are asked (KNW-7, #2161). Without a late text, for the forms too. */
import { systemCalled } from './systems.ts'

/** As `packages/agent-runtime/src/knowledge-sources` has it: so often a system is asked that sends no notices. `scripts/__tests__/sources-page.test.ts` holds both against each other. */
export const LOOK_MINUTES = 5
/** Who sends the notices of a system. Only these two send any. */
const SENDERS: Readonly<Record<string, string>> = { sharepoint: 'Microsoft', google_drive: 'Google' }
export const sendsNotices = (kind: string): boolean => Object.hasOwn(SENDERS, kind)
export const senderOf = (kind: string): string => SENDERS[kind] ?? systemCalled(kind).title
