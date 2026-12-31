/**
 * Where a page may let a named secret of an area lie (TOL-1, docs/agents/named-secrets.md): `areas.<id>.secretPlaces` of the settings file. Without it, only in the
 * Runtime itself. What the Runtime may read outside is a right of the whole installation, and an administrator of an area could else take a secret that
 * is not for their area.
 */
import { resolve } from 'node:path'
import { KEY_SERVICES, type PlaceOfNamed } from '@nexgile/agent-runtime/secrets'
import { z } from 'zod'

export const PLACES_OUTSIDE = [...KEY_SERVICES, 'env', 'file'] as const
export type PlaceOutside = (typeof PLACES_OUTSIDE)[number]
/** By the service: the places that it opens. A `*` at the end stands for everything that begins so. */
export type SecretPlaces = Readonly<Partial<Record<PlaceOutside, string[]>>>

const pattern = z.string().min(1).max(1000).refine((text) => !text.slice(0, -1).includes('*') && !/\s/.test(text), 'is a place, or the beginning of places with one "*" at its end, such as "finance/*"')
const patterns = z.array(pattern).min(1).max(100).optional()
export const secretPlacesSchema = z
  .strictObject({ vault: patterns, aws: patterns, azure: patterns, google: patterns, env: patterns, file: patterns })
  .nullish()
  .transform((places): SecretPlaces => Object.fromEntries(Object.entries(places ?? {}).filter(([, all]) => all !== undefined)))

/** Which of them it is, and what it names there. */
export function outsideOf(place: Exclude<PlaceOfNamed, 'stored'>): { service: PlaceOutside; reference: string } {
  const [[service, reference]] = Object.entries(place) as [[PlaceOutside, string]]
  return { service, reference }
}

/** Whether the settings file has opened this place for the pages of the area. `folder`: from where the file looks for files. */
export function isOpenPlace(places: SecretPlaces, place: PlaceOfNamed, folder: string): boolean {
  if (place === 'stored') return true
  const { service, reference } = outsideOf(place)
  // "/run/secrets/finance/../ledger" is not in the folder of finance
  const plain = (text: string): string => (service !== 'file' ? text : text.endsWith('/*') ? `${resolve(folder, text.slice(0, -2))}/*` : resolve(folder, text))
  const asked = plain(reference)
  return (places[service] ?? []).map(plain).some((one) => (one.endsWith('*') ? asked.startsWith(one.slice(0, -1)) && asked.length >= one.length : asked === one))
}
