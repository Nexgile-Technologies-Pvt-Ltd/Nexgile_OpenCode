/**
 * The models of the makers that are ready to choose (BLD-1), as one connection has them: the list of Pi, with what `maker-prices.ts` knows better. A price
 * holds for the address that is asked: a region can cost more, and a server of the customer's own costs what its machine costs, which nobody here knows.
 */
import { makerAt, type MakerId } from '@nexgile/agent-spec/model-makers'
import type { Api, Model } from '@earendil-works/pi-ai'
import { perMillion } from './decimal.ts'
import { holdsShape, isForTries, MAKER_SOURCES, type MakerModel, modelOfMaker, modelsOfMaker, offPeakOf, PI_NAMES, rightedCost } from './maker-prices.ts'
import type { ListedModel } from './price-list.ts'
import type { ModelPrices, TokenRates } from './prices.ts'
import { isATenthMore } from './right-prices.ts'
import type { MakerConnection } from './settings.ts'

/** One model with its names: the one that is sent, and the one for people. */
export interface NamedModel {
  model: string
  title: string
  listed: ListedModel
}

const hostOf = (address: string): string | null => URL.parse(address)?.host.toLowerCase() ?? null
/** The way of OpenAI that Pi's adapter for this maker takes, when that is ours too. Else what it says of the interface does not hold. */
const apiOf = (connection: MakerConnection): Api => (connection.kind === 'google-gemini' ? 'google-generative-ai' : connection.api === 'responses' ? 'openai-responses' : 'openai-completions')

type Priced = (model: Model<Api>) => ModelPrices | null

/** The model with this name, or null. `priced` reads a price of Pi's list. */
export async function modelAtMaker(maker: MakerId, connection: MakerConnection, name: string, priced: Priced): Promise<ListedModel | null> {
  const [ofPi, ofMaker] = [(await modelsOfPi(maker)).get(name), modelOfMaker(maker, name)]
  return ofPi || ofMaker ? listedHere(maker, connection, name, ofPi, ofMaker, priced) : null
}

/** Every model that somebody can choose there, without those that their maker has taken away. */
export async function modelsAtMaker(maker: MakerId, connection: MakerConnection, priced: Priced, today: string): Promise<NamedModel[]> {
  const [ofPi, own] = [await modelsOfPi(maker), modelsOfMaker(maker)]
  // the list that this maker itself gives is all that it has
  const isWhole = maker === 'openrouter' || maker === 'hugging-face'
  const names = isWhole ? [...own.keys()] : [...new Set([...ofPi.keys(), ...own.keys()])]
  return names.flatMap((model) => {
    const listed = listedHere(maker, connection, model, ofPi.get(model), own.get(model) ?? null, priced)
    return listed.ends !== undefined && listed.ends < today ? [] : [{ model, title: ofPi.get(model)?.name ?? model, listed }]
  })
}

function listedHere(maker: MakerId, connection: MakerConnection, name: string, ofPi: Model<Api> | undefined, ofMaker: MakerModel | null, priced: Priced): ListedModel {
  const isSameApi = ofPi?.api === apiOf(connection)
  const prices = ofMaker ? (ofMaker.rates && { ...ofMaker.rates, above: ofMaker.above, from: 'list' as const }) : priced({ ...ofPi!, cost: rightedCost(maker, ofPi!) })
  const offPeak = offPeakOf(maker, name)
  const at = makerAt(connection.address)
  // the servers that these two let one run oneself have an address that nobody knows. In front of the others stands a program of the customer, and they send the bill
  const isOwn = at?.id === 'own' || (at === null && (maker === 'nvidia-nim' || maker === 'hugging-face'))
  const thinkingLevelMap = ofMaker?.thinkingLevelMap ?? (isSameApi || maker === 'mistral' ? ofPi?.thinkingLevelMap : undefined)
  return {
    prices: isOwn ? null : pricesHere(maker, connection, name, prices && { ...prices, ...(offPeak && { offPeak }) }),
    contextTokens: ofMaker ? ofMaker.reads : ofPi!.contextWindow,
    maxOutputTokens: ofMaker?.writes ?? ofPi?.maxTokens ?? ofMaker?.reads ?? null,
    sees: ofMaker?.sees ?? ofPi!.input.includes('image'),
    // the list of Pi has only models that call tools
    tools: ofMaker ? ofMaker.tools : true,
    shape: ofMaker?.shape ?? holdsShape(maker, name),
    reasoning: ofMaker?.reasons ?? ofPi!.reasoning,
    thinkingLevelMap,
    compat: isSameApi ? ofPi.compat : undefined,
    source: MAKER_SOURCES[maker],
    ...(isForTries(maker, name, isOwn) && { onlyTries: true as const }),
    ...(ofMaker?.ends !== undefined && { ends: ofMaker.ends }),
  }
}

function pricesHere(maker: MakerId, connection: MakerConnection, name: string, prices: ModelPrices | null): ModelPrices | null {
  if (prices === null) return null
  const more = maker === 'openai' ? (isATenthMore(connection, name, hostOf(connection.address)) ? 10 : 0) : (makerAt(connection.address)?.morePercent ?? 0)
  return more === 0 ? prices : morePercent(prices, more)
}

export function morePercent({ above, offPeak, from, ...rates }: ModelPrices, percent: number): ModelPrices {
  const times = (rate: string): string => perMillion(rate, 1_000_000 + percent * 10_000)
  const more = (one: TokenRates): TokenRates => ({ input: times(one.input), output: times(one.output), cacheRead: times(one.cacheRead), cacheWrite: times(one.cacheWrite) })
  return { ...more(rates), above: above.map(({ inputTokens, ...tier }) => ({ inputTokens, ...more(tier) })), ...(offPeak && { offPeak: { ...more(offPeak), peak: offPeak.peak } }), from }
}

/** The list comes with the program and never changes. An area can have a thousand roles, and each of them asks. */
const read = new Map<MakerId, Promise<ReadonlyMap<string, Model<Api>>>>()
function modelsOfPi(maker: MakerId): Promise<ReadonlyMap<string, Model<Api>>> {
  const known = read.get(maker)
  if (known) return known
  const reading = import('@earendil-works/pi-ai/providers/all').then((list) => new Map(maker === 'cohere' ? [] : (list.getBuiltinModels(PI_NAMES[maker]) as ReadonlyArray<Model<Api>>).map((one) => [one.id, one] as const)))
  read.set(maker, reading)
  return reading
}
