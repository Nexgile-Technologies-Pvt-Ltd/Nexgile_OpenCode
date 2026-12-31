/** What a model costs where a budget counts it, and which one costs nothing (CTL-1). */
import { describe, expect, it } from 'bun:test'
import type { LlmConnection } from '@nexgile/shared/config'
import { getPiCatalogModels } from '@nexgile/shared/config/models-pi'
import { costOf, freeModelOf, mostOf, priceOf } from '../prices.ts'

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

  it('offers a model that costs nothing, that of the chat\'s own connection first', () => {
    const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    const [a, b] = [org({ slug: 'org-a', models: ['a-1', 'dear'], modelPrices: { 'a-1': free, dear: { ...free, input: 1 } } }), org({ slug: 'org-b', models: [model('b-1')], modelPrices: { 'b-1': free } })]
    expect(freeModelOf([a, b], 'org-b')).toEqual({ connection: 'org-b', model: 'b-1', name: 'b-1' })
    expect(freeModelOf([a, b], undefined)).toMatchObject({ connection: 'org-a', model: 'a-1' })
    expect(freeModelOf([anthropic({ models: [listed.id] })], 'own')).toBeNull()
  })
})
