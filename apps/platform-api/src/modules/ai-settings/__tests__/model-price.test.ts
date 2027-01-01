/** TIM-2: what a model costs, by where its price comes from, and that an unknown price is never 0. */
import { describe, expect, test } from 'bun:test'
import { getPiCatalogModels } from '@nexgile/shared/config/models-pi'
import { costOf, priceOfModel, type PricedConnection } from '../model-price.ts'

const own = (details: PricedConnection['details']): PricedConnection => ({ presetId: 'custom', baseUrl: 'https://models.example.test/v1', details })
const provider = (presetId: string): PricedConnection => ({ presetId, baseUrl: null, details: null })

describe('a server of the organisation\'s own', () => {
  test('takes what somebody entered', () => {
    expect(priceOfModel(own({ m: { inputPrice: 2, outputPrice: 8, cachedInputPrice: 0.5 } }), 'm')).toEqual({ read: 2, written: 8, cached: 0.5 })
    // what is read again costs what is read, until somebody says that it is less
    expect(priceOfModel(own({ m: { inputPrice: 2, outputPrice: 8 } }), 'm')).toEqual({ read: 2, written: 8, cached: 2 })
    expect(priceOfModel(own({ m: { outputPrice: 8 } }), 'm')).toEqual({ read: 0, written: 8, cached: 0 })
  })

  test('has no price without one, and 0 is none', () => {
    expect(priceOfModel(own(null), 'm')).toBeNull()
    expect(priceOfModel(own({ other: { inputPrice: 2, outputPrice: 8 } }), 'm')).toBeNull()
    expect(priceOfModel(own({ m: { contextWindow: 128_000 } }), 'm')).toBeNull()
    expect(priceOfModel(own({ m: { inputPrice: 0, outputPrice: 0, cachedInputPrice: 0 } }), 'm')).toBeNull()
  })

  test('is not taken for the provider whose models it serves', () => {
    const [model] = getPiCatalogModels('anthropic')
    expect(priceOfModel({ presetId: 'anthropic', baseUrl: 'https://proxy.example.test', details: null }, model!.id)).toBeNull()
    expect(priceOfModel(provider('anthropic'), model!.id)).not.toBeNull()
  })
})

describe('a provider that publishes its prices', () => {
  const model = getPiCatalogModels('deepseek').find((m) => m.cost.input > 0 && m.cost.output > 0)!

  test('costs what it publishes, with and without the mark of the engine before the name', () => {
    const price = priceOfModel(provider('deepseek'), model.id)
    expect(price).toEqual({ read: model.cost.cacheWrite || model.cost.input, written: model.cost.output, cached: model.cost.cacheRead || model.cost.input })
    expect(priceOfModel(provider('deepseek'), `pi/${model.id}`)).toEqual(price)
  })

  test('has no price for a model that is not in the list, nor for a provider that nobody lists', () => {
    expect(priceOfModel(provider('deepseek'), 'made-up-1')).toBeNull()
    expect(priceOfModel(provider('no-such-provider'), model.id)).toBeNull()
  })
})

test('a piece of work costs each of its three kinds of tokens', () => {
  expect(costOf({ read: 2, written: 8, cached: 0.5 }, { read: 1_000_000, written: 500_000, cached: 2_000_000 })).toBe(7)
})
