import type { FlagKey } from '@nexgile/platform-client'

/** IMP-8. On its own, so that a page with a link to the measurements does not load what computes a target. */
export const MEASUREMENTS_FLAG = 'specs.measurements' satisfies FlagKey
