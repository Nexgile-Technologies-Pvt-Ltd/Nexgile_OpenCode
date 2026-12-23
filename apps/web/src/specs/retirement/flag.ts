import type { FlagKey } from '@nexgile/platform-client'

/** IMP-11. On its own, so that a page that only asks for the switch does not load the dialogs. */
export const RETIREMENT_FLAG = 'specs.feature_retirement' satisfies FlagKey
