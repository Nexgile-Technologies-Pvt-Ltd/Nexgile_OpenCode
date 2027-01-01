/**
 * The places outside of this network in which code and browsers of agents can run (APP-4, #2149), with an account that the customer has. The own sealed box
 * and the own computer stay what they are: a place outside is used beside them, and only when an administrator of the area has said so, with a reason.
 */
export const OUTSIDE_PLACES = {
  e2b: {
    title: 'E2B', runs: 'code', address: 'https://api.e2b.app', keyAt: 'https://console.e2b.dev/?tab=keys', pricesAt: 'https://e2b.dev/pricing',
    /** What leaves the network when it is used. */
    leaves: 'code_and_files',
  },
  browserbase: {
    title: 'Browserbase', runs: 'browsers', address: 'https://api.browserbase.com', keyAt: 'https://www.browserbase.com/settings', pricesAt: 'https://www.browserbase.com/pricing',
    leaves: 'pages_and_pictures',
  },
} as const
export type PlaceName = keyof typeof OUTSIDE_PLACES
export const PLACE_NAMES = Object.keys(OUTSIDE_PLACES) as [PlaceName, ...PlaceName[]]
export const isPlaceName = (name: string): name is PlaceName => Object.hasOwn(OUTSIDE_PLACES, name)

/** `first`: the own box or computer takes what this place cannot. `steps_in`: the other way round. */
export const PLACE_USES = ['first', 'steps_in'] as const
export type PlaceUse = (typeof PLACE_USES)[number]
