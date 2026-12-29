/** The way from the catalogue to the chat of Studio (CHT-6). It names its models by their roles in an area for tests, so a model without a role there needs one first. */
import type { Answer } from '../api/client.ts'
import { type ModelOfCatalogue, placeOf, pricesOf } from './catalogue.ts'
import { factsName } from './facts.ts'

export type WhereToTry = Answer<'models.places_to_try'>
export type PlaceToTry = WhereToTry['areas'][number]

/** `role`: under which the chat finds it. Null: what is missing, or what is in the way. */
export type Ready = { one: ModelOfCatalogue; role: string } | { one: ModelOfCatalogue; role: null; why: 'no_role' | 'no_provider' | 'no_price' | 'not_allowed' }

export function readyIn(place: PlaceToTry, models: readonly ModelOfCatalogue[]): Ready[] {
  return models.map((one): Ready => {
    const role = place.models.find((there) => placeOf(there) === placeOf(one))?.role
    if (one.notAllowed) return { one, role: null, why: 'not_allowed' }
    if (role !== undefined) return { one, role }
    if (!place.connections.includes(one.connection)) return { one, role: null, why: 'no_provider' }
    return { one, role: null, why: pricesOf(one).every(({ price }) => price === null) ? 'no_price' : 'no_role' }
  })
}

/** The name of the role that a model gets there. */
export const roleToTry = ({ model }: Pick<ModelOfCatalogue, 'model'>, taken: Iterable<string>): string => factsName(`try-${model}`, new Set(taken))

/** What the role says: the model with everything that this area knows about it, because the other one may not know it. */
export function choiceToTry(one: ModelOfCatalogue): Record<string, unknown> {
  const price = pricesOf(one).find(({ price: known }) => known !== null)?.price
  return {
    connection: one.connection, model: one.model, thinking: 'off', ...(one.knownAs !== null && { knownAs: one.knownAs }), ...(price?.from === 'settings' && { prices: { input: price.input, output: price.output } }),
    ...(one.reads !== null && { contextTokens: one.reads }), ...(one.answers !== null && { maxOutputTokens: one.answers }), ...(one.pictures?.from === 'settings' && { sees: one.pictures.yes }),
  }
}

/** The address in Studio: it finds the project of the package by itself. */
export function studioPath({ address, runtime }: NonNullable<WhereToTry['studio']>, { area, agent, roles }: { area: string; agent: { package: string; id: string }; roles: readonly string[] }): string {
  const query = new URLSearchParams({ runtime, package: agent.package, agent: agent.id, area, models: roles.join(',') })
  return `${address.replace(/\/+$/, '')}/try-models?${query.toString()}`
}
