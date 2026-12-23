import type { FlagKey } from '@nexgile/platform-client'

/** IMP-9. On its own, so that the page Features does not load the pages of the upgrades for their link. */
export const PLATFORM_UPGRADES_FLAG = 'specs.platform_upgrades' satisfies FlagKey
