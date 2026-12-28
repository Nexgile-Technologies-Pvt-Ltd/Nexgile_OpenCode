/** The model that a role of an area means, with all that a call of it needs. */
import type { ModelName } from '../contracts/index.ts'
import type { ListedModel } from './price-list.ts'
import type { ModelPrices } from './prices.ts'
import type { ModelChoice, StepInReason, WritingConnection } from './settings.ts'
import type { ModelValues } from './values.ts'

export interface Chosen {
  connectionId: string
  connection: WritingConnection
  choice: ModelChoice
  listed: ListedModel | null
  prices: ModelPrices | null
  /** Temperature and top-p as asked for, also when this model does not take them. */
  values: ModelValues
}

/** A model that can step in, and for which reasons. */
export interface NextChosen extends Chosen {
  when: readonly StepInReason[]
}

/** A model that is not in the list of the program takes no pictures, unless the settings say so. */
export const seesPictures = (choice: Pick<ModelChoice, 'sees'>, listed: Pick<ListedModel, 'sees'> | null): boolean => choice.sees ?? listed?.sees ?? false

export const placeOf = (chosen: Pick<Chosen, 'connectionId' | 'choice'>): { connection: string; model: string } => ({ connection: chosen.connectionId, model: chosen.choice.model })
export const nameOf = (chosen: Pick<Chosen, 'connectionId' | 'choice'>, version: string | null): ModelName => ({ ...placeOf(chosen), version })
