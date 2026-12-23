/**
 * TRC-9: the kill switch of asking. While it is off, no text waits, and nobody is asked before a document leaves its project. What
 * waits already can still be decided, and documents keep their marks.
 */
import type { FlagKey } from '@nexgile/platform-client'

export const RESTRICTED_FLAG = 'specs.restricted_sources' satisfies FlagKey
