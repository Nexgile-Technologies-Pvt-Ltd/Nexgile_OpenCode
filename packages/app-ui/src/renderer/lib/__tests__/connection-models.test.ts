import { describe, expect, it } from 'bun:test'
import { connectionModelChoices, modelChoicesOf } from '../connection-models'

const own = {
  providerType: 'pi_compat' as const,
  models: ['orca-small', { id: 'orca-large', name: 'Orca large', shortName: 'Large', description: '', provider: 'pi' as const, contextWindow: 1000 }],
}

describe('the models a setting offers', () => {
  it("are the connection's own list, else its provider's", () => {
    expect(connectionModelChoices(own).map(choice => choice.value)).toEqual(['orca-small', 'orca-large'])
    expect(connectionModelChoices(own)[1]!.label).toBe('Orca large')
    expect(connectionModelChoices({ providerType: 'anthropic', models: [] }).length).toBeGreaterThan(0)
  })

  it('name a model of two connections once', () => {
    expect(modelChoicesOf([own, own]).map(choice => choice.value)).toEqual(['orca-small', 'orca-large'])
    expect(modelChoicesOf([])).toEqual([])
  })
})
