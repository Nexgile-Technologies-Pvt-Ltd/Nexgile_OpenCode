/** The places outside of the network in which code and browsers of an area can run (APP-4), as their vendors call them. The Runtime knows them by a name of its own. */
export const PLACE_TITLES: Readonly<Record<string, string>> = { browserbase: 'Browserbase', e2b: 'E2B' }
export const placeTitle = (name: string): string => (Object.hasOwn(PLACE_TITLES, name) ? PLACE_TITLES[name]! : name)
