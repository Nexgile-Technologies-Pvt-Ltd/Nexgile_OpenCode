/** How large an event may be that another system sends. */
import { MOST_KILOBYTES } from '@nexgile/agent-runtime/event-addresses'
import { MOST_AS_BASE64 } from '@nexgile/agent-runtime/files'
import { MAX_BODY } from './body.ts'

/** With a file in it, as base64, and its other fields. */
const WITH_A_FILE = Math.ceil((MOST_AS_BASE64 * 4) / 3) + MAX_BODY
/** Where nobody has said another limit. */
export const mostOfAnEvent = (takesFiles: boolean): number => (takesFiles ? WITH_A_FILE : MAX_BODY)
/** Of any address there is. */
export const MOST_OF_AN_EVENT = Math.max(WITH_A_FILE, MOST_KILOBYTES * 1024)
