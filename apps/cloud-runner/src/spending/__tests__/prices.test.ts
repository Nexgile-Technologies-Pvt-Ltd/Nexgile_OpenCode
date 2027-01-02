/** What a model costs where a budget counts it, and which one costs nothing (CTL-1). */
import { describe, expect, it } from 'bun:test'
import type { LlmConnection } from '@nexgile/shared/config'
import { getPiCatalogModels } from '@nexgile/shared/config/models-pi'
import { costOf, costOfAnswer, freeModelOf, mostOf, priceOf } from '../prices.ts'

const connection = (fields: Partial<LlmConnection>): LlmConnection => ({ slug: 'own', name: 'Own', providerType: 'pi', authType: 'api_key', createdAt: 1, ...fields }) as LlmConnection
const listed = getPiCatalogModels('anthropic').find((model) => model.id.startsWith('claude-sonnet') && model.cost.input > 0)!
const anthropic = (fields: Partial<LlmConnection> = {}) => connection({ providerType: 'anthropic', ...fields })
const org = (fields: Partial<LlmConnection>) => connection({ slug: 'org-gateway', providerType: 'pi_compat', ...fields })
const model = (id: string, pricing?: { input: number; output: number; cacheRead?: number }) => ({ id, name: id, shortName: id, description: '', provider: 'pi', contextWindow: 1, ...(pricing ? { pricing } : {}) }) as never

describe('what a model costs', () => {
  it('goes by the provider\'s list, also for its other names', () => {
    const price = { input: listed.cost.input, output: listed.cost.output, cacheRead: listed.cost.cacheRead, cacheWrite: listed.cost.cacheWrite, isFree: false }
    for (const name of [listed.id, `pi/${listed.id}`, `${listed.id}[1m]`, `${listed.id}-20260101`]) expect([name, priceOf(anthropic(), name)]).toEqual([name, expect.objectContaining(price)])
    expect(priceOf(connection({ vertex: {} as never }), `${listed.id}@20260101`)).toMatchObject(price)
    expect(priceOf(anthropic(), listed.id)!.mostOutput).toBeGreaterThan(1_000)
  })

  it('goes by the organisation\'s contract before the list', () => {
    const modelPrices = { [listed.id]: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1.5 } }
    expect(priceOf(org({ providerType: 'anthropic', modelPrices }), listed.id)).toMatchObject({ input: 1, output: 2, isFree: false })
    // Of a person's own connection only the list counts: whoever enters less would spend more
    expect(priceOf(anthropic({ modelPrices } as never), listed.id)).toMatchObject({ input: listed.cost.input })
  })

  it('knows a free model only from the organisation', () => {
    const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    expect(priceOf(org({ modelPrices: { small: free } }), 'small')).toMatchObject({ isFree: true })
    expect(priceOf(connection({ slug: 'mine', providerType: 'pi_compat', models: [model('small', { input: 0, output: 0 })] }), 'small')).toBeNull()
    expect(priceOf(connection({ slug: 'mine', providerType: 'pi_compat', models: [model('small', { input: 2, output: 3 })] }), 'small')).toMatchObject({ input: 2, output: 3, isFree: false })
  })

  it('takes the price of a Claude model behind a gateway from its name, and knows nothing of others', () => {
    expect(priceOf(org({}), listed.id)).toMatchObject({ input: listed.cost.input })
    for (const [of, name] of [[org({}), 'our-own-model'], [null, 'x'], [org({}), null]] as const) expect(priceOf(of, name)).toBeNull()
  })

  it('rounds up, and counts the searches that a provider made', () => {
    const price = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }
    expect(costOf(price, { input: 1_000, output: 100, cacheRead: 10_000, cacheWrite: 2_000 })).toBe(15_000)
    expect(costOf(price, { input: 0, output: 0, cacheRead: 1, cacheWrite: 0 })).toBe(1)
    expect(costOf(price, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searchUsd: 0.03 })).toBe(30_000)
    expect(mostOf(price, 1_000, 100)).toBe(3_750 + 1_500)
  })

  it('a long question costs more, all of it, and is held at that', () => {
    const price = priceOf(anthropic(), 'claude-haiku-5-5')!
    expect(costOf(price, { input: 100_000, output: 1_000, cacheRead: 0, cacheWrite: 0 })).toBe(10_000 + 500)
    expect(costOf(price, { input: 1_000, output: 1_000, cacheRead: 99_001, cacheWrite: 0 })).toBe(Math.ceil(500 + 99_001 * 0.05 + 2_500))
    expect(mostOf(price, 200_000, 1_000)).toBe(200_000 * 0.625 + 2_500)
    // what a contract names follows the list
    const contract = org({ providerType: 'anthropic', modelPrices: { 'claude-haiku-5-5': { input: 0.05, output: 0.25, cacheRead: 0.005, cacheWrite: 0.0625, tiers: [{ inputTokensAbove: 100_000, input: 0.25, output: 1.25, cacheRead: 0.025, cacheWrite: 0.3125 }] } } })
    expect(costOf(priceOf(contract, 'claude-haiku-5-5'), { input: 200_000, output: 0, cacheRead: 0, cacheWrite: 0 })).toBe(50_000)
  })

  it('what is kept for an hour, and an answer that came at another speed', () => {
    const price = priceOf(anthropic(), 'claude-sonnet-5-6')!
    expect(costOf(price, { input: 0, output: 0, cacheRead: 0, cacheWrite: 100_000, cacheWriteLong: 100_000 })).toBe(400_000)
    expect(costOf(price, { input: 0, output: 10_000, cacheRead: 0, cacheWrite: 0, speed: 'fast' })).toBe(200_000)
    const openai = priceOf(connection({ piAuthProvider: 'openai' }), 'gpt-6.2-sol')!
    expect(['priority', 'flex', 'default'].map((speed) => costOf(openai, { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 0, speed }))).toEqual([400_000, 100_000, 200_000])
  })

  it('the hour and the place', () => {
    const deepseek = connection({ piAuthProvider: 'deepseek' })
    expect([priceOf(deepseek, 'deepseek-flash', new Date('2027-01-04T02:00:00Z'))!.input, priceOf(deepseek, 'deepseek-flash', new Date('2027-01-04T12:00:00Z'))!.input]).toEqual([0.3, 0.15])
    expect(priceOf(connection({ piAuthProvider: 'openai-eu' }), 'gpt-6.2-sol')!.input).toBe(2.2)
    expect(priceOf(connection({ providerType: 'anthropic', vertex: { family: 'claude', projectId: 'p', region: 'europe-west1' } }), 'claude-sonnet-5-6')!.input).toBe(2.2)
    expect(priceOf(connection({ providerType: 'anthropic', vertex: { family: 'claude', projectId: 'p', region: 'global' } }), 'claude-sonnet-5-6')!.input).toBe(2)
    expect(priceOf(connection({ piAuthProvider: 'amazon-bedrock', providerOptions: { bedrock: { region: 'ap-northeast-1' } } }), 'amazon.nova-lite-v1:0')!.input).toBe(0.072)
  })

  it('what the provider says that it charged counts, also for a model that no list has; a price of the organisation stands before it', () => {
    const said = { input: 1_000, output: 100, cacheRead: 0, cacheWrite: 0, saidUsd: 0.0123 }
    const router = connection({ piAuthProvider: 'openrouter' })
    expect(costOfAnswer({ model: 'anthropic/claude-haiku-5.5', price: priceOf(router, 'anthropic/claude-haiku-5.5') }, said)).toEqual({ cost: 12_300, priced: true })
    expect(costOfAnswer({ model: 'brand/new', price: priceOf(router, 'brand/new') }, said)).toEqual({ cost: 12_300, priced: true })
    expect(costOfAnswer({ model: 'brand/new', price: null }, { ...said, saidUsd: undefined })).toEqual({ cost: 0, priced: false })
    const own = org({ piAuthProvider: 'openrouter', modelPrices: { 'brand/new': { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } } })
    expect(costOfAnswer({ model: 'brand/new', price: priceOf(own, 'brand/new') }, said)).toEqual({ cost: 1_100, priced: true })
  })

  it('an answer of another model than was asked for has the price of that one, where somebody knows it', () => {
    const call = { model: 'claude-fable-5-2', price: priceOf(anthropic(), 'claude-fable-5-2'), priceOfAnother: (model: string) => priceOf(anthropic(), model) }
    const used = { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 0 }
    expect(['claude-fable-5-2', 'claude-opus-5', 'claude-opus-5-20260901', 'nobody-knows-it'].map((model) => costOfAnswer(call, { ...used, model }).cost)).toEqual([800_000, 500_000, 500_000, 800_000])
  })

  it('offers a model that costs nothing, that of the chat\'s own connection first', () => {
    const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    const [a, b] = [org({ slug: 'org-a', models: ['a-1', 'dear'], modelPrices: { 'a-1': free, dear: { ...free, input: 1 } } }), org({ slug: 'org-b', models: [model('b-1')], modelPrices: { 'b-1': free } })]
    expect(freeModelOf([a, b], 'org-b')).toEqual({ connection: 'org-b', model: 'b-1', name: 'b-1' })
    expect(freeModelOf([a, b], undefined)).toMatchObject({ connection: 'org-a', model: 'a-1' })
    expect(freeModelOf([anthropic({ models: [listed.id] })], 'own')).toBeNull()
  })
})
