/**
 * What the page says and changes of `checks`: which servers of the company (SAF-7) and which services of its cloud (SAF-6) an area asks, where, and
 * what follows. The Runtime decides what may be set; this only spares somebody a request that it would refuse.
 */
import type { Answer } from '../api/client.ts'

export type CompanyCheck = Answer<'area.get'>['content']['checks'][number]
export type CheckPlace = CompanyCheck['places'][number]
export type Away = CompanyCheck['away']
export type Found = NonNullable<CompanyCheck['found']>
export interface OneCheck {
  places: readonly CheckPlace[]
  away: Away
  /** What follows when the service of a cloud finds something. It says nothing for a server of the company, which decides that itself. */
  found: Found
}
/** By the id of the server in the settings file. */
export type Checks = Readonly<Record<string, OneCheck>>

export const PLACES = ['input', 'from_outside', 'to_model', 'to_system'] as const satisfies readonly CheckPlace[]
/** From the strictest to the mildest. */
export const AWAYS = ['stop', 'ask', 'go_on'] as const satisfies readonly Away[]
export const FOUNDS = ['refuse', 'ask', 'note'] as const satisfies readonly Found[]
/** The services of clouds, in the order in which the page names them. */
export const CLOUDS = ['azure-content-safety', 'azure-ai-language', 'bedrock-guardrail', 'model-armor', 'nemo-guardrails'] as const satisfies ReadonlyArray<CompanyCheck['kind']>
export type Cloud = (typeof CLOUDS)[number]
export const isCloud = (server: Pick<CompanyCheck, 'kind'>): server is { kind: Cloud } => (CLOUDS as ReadonlyArray<CompanyCheck['kind']>).includes(server.kind)
/** It finds personal data and nothing else. So the area says what follows with its rules for each kind, and not here. */
export const findsPeopleOnly = ({ kind }: Pick<CompanyCheck, 'kind'>): boolean => kind === 'azure-ai-language'

/** What a server is asked about when somebody switches it on. A model reads the same text many times, so that place has to be chosen. */
const atFirst = (server: CompanyCheck): OneCheck => ({ places: isCloud(server) ? ['input', 'from_outside', 'to_system'] : ['to_system'], away: 'stop', found: 'ask' })

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The value of the setting, as the Runtime writes it or as the file has it. */
export function checksIn(value: unknown): Checks {
  if (!isObject(value)) return {}
  return Object.fromEntries(
    Object.entries(value).map(([id, one]) => {
      const { places, away, found } = isObject(one) ? one : {}
      return [id, { places: Array.isArray(places) ? PLACES.filter((place) => places.includes(place)) : ['to_system'], away: AWAYS.find((rule) => rule === away) ?? 'stop', found: FOUNDS.find((rule) => rule === found) ?? 'ask' }]
    }),
  )
}
/** Those of one card. */
export const partOf = (checks: Checks, isHere: (id: string) => boolean): Checks => Object.fromEntries(Object.entries(checks).filter(([id]) => isHere(id)))

/** As the Runtime takes it: an OPA server has no places, and only the service of a cloud leaves it to the area what follows. */
export const valueOf = (checks: Checks, servers: readonly CompanyCheck[]): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(checks).map(([id, { places, away, found }]) => {
      const server = servers.find((one) => one.id === id)
      return [id, server?.kind === 'opa' ? { away } : { places: [...places], away, ...(server && isCloud(server) && { found }) }]
    }),
  )

export const switched = (checks: Checks, server: CompanyCheck, isOn: boolean, file: Checks): Checks =>
  isOn ? { ...checks, [server.id]: file[server.id] ?? atFirst(server) } : partOf(checks, (id) => id !== server.id)

/** Whether `is` asks less than `was` does. */
const isMilder = <Rule>(rules: readonly Rule[]) => (was: Rule, is: Rule): boolean => rules.indexOf(is) > rules.indexOf(was)
export const isLooserAway = isMilder<Away>(AWAYS)
export const isLooserFound = isMilder<Found>(FOUNDS)
export const isLooser = (was: Checks, is: Checks): boolean =>
  Object.entries(was).some(([id, { places, away, found }]) => {
    const now = is[id]
    return now === undefined || places.some((place) => !now.places.includes(place)) || isLooserAway(away, now.away) || isLooserFound(found, now.found)
  })

const isSameCheck = (a: OneCheck | undefined, b: OneCheck | undefined): boolean => (a && b ? a.away === b.away && a.found === b.found && PLACES.every((place) => a.places.includes(place) === b.places.includes(place)) : a === b)
/** The servers for which something is different, in the order in which they are named. */
export const changedIn = (was: Checks, is: Checks): string[] => [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((id) => !isSameCheck(was[id], is[id]))
