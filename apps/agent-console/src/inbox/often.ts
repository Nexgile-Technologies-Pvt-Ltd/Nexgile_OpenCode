/**
 * How often a page of the inbox asks again. Somebody else can be faster, and what an agent asks in a conversation can be answered there too: then
 * both places say the same within two seconds.
 */
import type { AreaOfMe } from '../pages/index.ts'

const EVERY_MS = 5000
const OF_TALK_MS = 1500

/** For the list: something of a conversation can stand in it as soon as the area has them. */
export const oftenIn = ({ features }: Pick<AreaOfMe, 'features'>): number => (features?.includes('chat') ? OF_TALK_MS : EVERY_MS)

/** For one thing that waits, or that did. */
export const oftenFor = (one: { state: string; run: { workflow: string } } | undefined): number => (one?.state === 'open' && one.run.workflow.startsWith('chat:') ? OF_TALK_MS : EVERY_MS)
