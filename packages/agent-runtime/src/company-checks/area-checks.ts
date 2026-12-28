/** Which servers of the company an area asks, where, and what follows while one of them does not answer (SAF-7). Without one, nobody is asked. */
import { isCloudKind } from './clouds/servers.ts'
import { CONTENT_PLACES, type ContentPlace, type Json } from '../contracts/index.ts'

/** From the mildest to the strictest. `ask`: a person decides, as if the server had said so. */
export const AWAY_RULES = ['go_on', 'ask', 'stop'] as const
export type AwayRule = (typeof AWAY_RULES)[number]

/** What follows when the service of a cloud reports something, and does not hold it back by itself. From the mildest to the strictest. */
export const FOUND_RULES = ['note', 'ask', 'refuse'] as const
export type FoundRule = (typeof FOUND_RULES)[number]

export interface AreaCheck {
  /** Of values and texts, for a server that is asked over HTTP. An OPA server is asked about every read and action, so it has none. */
  places: readonly ContentPlace[]
  away: AwayRule
  /** For the service of a cloud alone. Left out: `USUAL_FOUND`. */
  found?: FoundRule
}
/** By the id of the server in the settings file. */
export type AreaChecks = Readonly<Record<string, AreaCheck>>

export const NO_CHECKS: AreaChecks = {}
/** What leaves is where a company has rules of its own most often: an order, a delivery, an answer to a customer. */
export const USUAL_PLACES: readonly ContentPlace[] = ['to_system']
export const USUAL_FOUND: FoundRule = 'ask'

const inOrder = (places: Iterable<ContentPlace>): ContentPlace[] => CONTENT_PLACES.filter((place) => new Set(places).has(place))
const stricterOf = <Rule>(rules: readonly Rule[]) => (a: Rule, b: Rule): Rule => (rules.indexOf(a) >= rules.indexOf(b) ? a : b)
const stricter = stricterOf(AWAY_RULES)
const stricterFound = stricterOf(FOUND_RULES)

/** Both hold: every server of the two is asked, in the places of both, and the stricter one says what follows while it is away. */
export function joinChecks(a: AreaChecks, b: AreaChecks): AreaChecks {
  const ids = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  return Object.fromEntries(
    ids.map((id) => {
      const both = [a, b].flatMap((one) => (Object.hasOwn(one, id) ? [one[id]!] : []))
      const found = both.some((one) => one.found) ? both.map((one) => one.found ?? USUAL_FOUND).reduce(stricterFound) : undefined
      return [id, { places: inOrder(both.flatMap(({ places }) => places)), away: both.map(({ away }) => away).reduce(stricter), ...(found && { found }) }]
    }),
  )
}

/** Where `to` asks less than `from` does. */
export function looserChecks(from: AreaChecks, to: AreaChecks): Array<{ path: string[]; message: string }> {
  return Object.entries(from).flatMap(([id, before]) => {
    if (!Object.hasOwn(to, id)) return [{ path: [id], message: 'is not asked any more' }]
    const after = to[id]!
    const [foundBefore, foundAfter] = [before.found ?? USUAL_FOUND, after.found ?? USUAL_FOUND]
    return [
      ...before.places.filter((place) => !after.places.includes(place)).map((place) => ({ path: [id, 'places'], message: `does not have "${place}" any more` })),
      ...(stricter(before.away, after.away) === after.away ? [] : [{ path: [id, 'away'], message: `is milder than "${before.away}"` }]),
      ...(stricterFound(foundBefore, foundAfter) === foundAfter ? [] : [{ path: [id, 'found'], message: `is milder than "${foundBefore}"` }]),
    ]
  })
}

/** As the settings file writes it. `kindOf`: of the server in the settings file, null for one that is not there any more. */
export const writeChecks = (checks: AreaChecks, kindOf: (id: string) => string | null): { [id: string]: Json } =>
  Object.fromEntries(Object.entries(checks).map(([id, { places, away, found }]) => [id, { ...(kindOf(id) !== 'opa' && { places: [...places] }), away, ...(isCloudKind(kindOf(id) ?? '') && { found: found ?? USUAL_FOUND }) }]))
