/**
 * What the page says and changes of `checks` (SAF-7): which servers of the company an area asks, where, and what follows while one is away. The
 * Runtime decides what may be set; this only spares somebody a request that it would refuse.
 */
import type { Answer } from '../api/client.ts'

export type CompanyCheck = Answer<'area.get'>['content']['checks'][number]
export type CheckPlace = CompanyCheck['places'][number]
export type Away = CompanyCheck['away']
export type OneCheck = Pick<CompanyCheck, 'places' | 'away'>
/** By the id of the server in the settings file. */
export type Checks = Readonly<Record<string, OneCheck>>

export const PLACES = ['input', 'from_outside', 'to_model', 'to_system'] as const satisfies readonly CheckPlace[]
/** From the strictest to the mildest. */
export const AWAYS = ['stop', 'ask', 'go_on'] as const satisfies readonly Away[]
const AT_FIRST: OneCheck = { places: ['to_system'], away: 'stop' }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The value of the setting, as the Runtime writes it or as the file has it. */
export function checksIn(value: unknown): Checks {
  if (!isObject(value)) return {}
  return Object.fromEntries(
    Object.entries(value).map(([id, one]) => {
      const { places, away } = isObject(one) ? one : {}
      return [id, { places: Array.isArray(places) ? PLACES.filter((place) => places.includes(place)) : AT_FIRST.places, away: AWAYS.find((rule) => rule === away) ?? AT_FIRST.away }]
    }),
  )
}

/** As the Runtime takes it. Only a server over HTTP has places. */
export const valueOf = (checks: Checks, servers: readonly CompanyCheck[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(checks).map(([id, { places, away }]) => [id, servers.find((one) => one.id === id)?.kind === 'opa' ? { away } : { places: [...places], away }]))

export const switched = (checks: Checks, id: string, isOn: boolean, file: Checks): Checks =>
  isOn ? { ...checks, [id]: file[id] ?? AT_FIRST } : Object.fromEntries(Object.entries(checks).filter(([one]) => one !== id))

/** Whether `is` asks less than `was` does. */
export const isLooserAway = (was: Away, is: Away): boolean => AWAYS.indexOf(is) > AWAYS.indexOf(was)
export const isLooser = (was: Checks, is: Checks): boolean =>
  Object.entries(was).some(([id, { places, away }]) => {
    const now = is[id]
    return now === undefined || places.some((place) => !now.places.includes(place)) || isLooserAway(away, now.away)
  })

const isSameCheck = (a: OneCheck | undefined, b: OneCheck | undefined): boolean => (a && b ? a.away === b.away && PLACES.every((place) => a.places.includes(place) === b.places.includes(place)) : a === b)
/** The servers for which something is different, in the order in which they are named. */
export const changedIn = (was: Checks, is: Checks): string[] => [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((id) => !isSameCheck(was[id], is[id]))
