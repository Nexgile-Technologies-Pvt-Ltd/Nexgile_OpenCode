import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { type CallPlace, costNow, rightCost } from '../../shared/src/config/list-prices.ts'

/** What the process was told of the connection: the variables that Pi reads too, and the speed that its form asks for. */
export const placeOfCalls = (env: Record<string, string | undefined>, model: { provider: string; baseUrl: string }, bedrockSpeed: string | undefined): CallPlace => {
  if (model.provider === 'amazon-bedrock') return { region: env.AWS_REGION || env.AWS_DEFAULT_REGION, speed: bedrockSpeed }
  if (model.provider === 'google-vertex') return { place: env.GOOGLE_CLOUD_LOCATION }
  return { place: URL.parse(model.baseUrl)?.host }
}

type Priced = Parameters<ModelRuntime['streamSimple']>[0]

/** The model with the price that holds for a request that goes out now (`list-prices.ts`). A model of an address of the customer's own keeps what was entered. */
export function atPriceNow<M extends Priced>(model: M, bedrockSpeed: string | undefined, env: Record<string, string | undefined> = process.env, at: Date = new Date()): M {
  if (model.provider === 'custom-endpoint') return model
  const cost = costNow(model.provider, model.id, rightCost(model.provider, model.id, model.cost), placeOfCalls(env, model, bedrockSpeed), at)
  return cost === model.cost ? model : { ...model, cost }
}

/**
 * Pi counts what a request cost from the price that its model has. Every request of the runtime (the chat's, a side request's, the summary that shortens a
 * conversation) goes out with the price of that moment: what the catalog has is the price of one place, and of a provider's dear hours.
 */
export function countAtPriceNow(runtime: Pick<ModelRuntime, 'streamSimple'>, bedrockSpeed: () => string | undefined): void {
  const streamSimple = runtime.streamSimple.bind(runtime)
  runtime.streamSimple = (model, context, options) => streamSimple(atPriceNow(model, bedrockSpeed()), context, options)
}
