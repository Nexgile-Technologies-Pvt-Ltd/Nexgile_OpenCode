import { describe, expect, it } from 'bun:test'
import { getModels } from '@earendil-works/pi-ai/compat'
import type { KnownProvider } from '@earendil-works/pi-ai'
import { getPiCatalogModels } from '../models-pi.ts'
import { findCatalogAddition, PI_CATALOG_ADDITIONS, withCatalogAdditions } from '../pi-catalog-additions.ts'

describe('Pi catalog additions', () => {
  for (const addition of PI_CATALOG_ADDITIONS) {
    it(`${addition.provider} ${addition.id} copies a model the catalog lists`, () => {
      const catalog = getModels(addition.provider as KnownProvider)
      const sibling = catalog.find(m => m.id === addition.sibling)
      expect(sibling).toBeDefined()
      // Fails once a Pi release lists the model: delete the entry then.
      expect(catalog.some(m => m.id === addition.id)).toBe(false)

      const models = getPiCatalogModels(addition.provider)
      const index = models.findIndex(m => m.id === addition.id)
      expect(models[index]).toEqual({ ...sibling!, id: addition.id, name: addition.name })
      expect(models[index - 1]?.id).toBe(addition.sibling)
      expect(findCatalogAddition(addition.provider, addition.id)).toBe(addition)
    })
  }

  // Entries of this list until Pi 1.12 brought the models itself: whoever picked one keeps it
  it.each([
    ['amazon-bedrock', 'us.anthropic.claude-opus-5-6', 'Claude Opus 5.6 (US)'],
    ['amazon-bedrock', 'global.anthropic.claude-opus-5-6', 'Claude Opus 5.6 (Global)'],
    ['amazon-bedrock', 'us.anthropic.claude-sonnet-5-6', 'Claude Sonnet 5.6 (US)'],
    ['amazon-bedrock', 'global.anthropic.claude-sonnet-5-6', 'Claude Sonnet 5.6 (Global)'],
    ['github-copilot', 'claude-opus-5.6', 'Claude Opus 5.6'],
    ['github-copilot', 'claude-sonnet-5.6', 'Claude Sonnet 5.6'],
  ])('%s offers %s, once', (provider, id, name) => {
    expect(getPiCatalogModels(provider).filter(m => m.id === id).map(m => m.name)).toEqual([name])
  })

  const ENTRY = { provider: 'github-copilot', id: 'new-6', name: 'New 6', sibling: 'new-5' }

  it('puts a model that the catalog lacks behind its sibling, with the sibling\'s limits and prices', () => {
    const models = [{ id: 'new-5', name: 'New 5', cost: 4 }, { id: 'other', name: 'Other', cost: 1 }]
    expect(withCatalogAdditions('github-copilot', models, [ENTRY])).toEqual([models[0]!, { id: 'new-6', name: 'New 6', cost: 4 }, models[1]!])
    expect(findCatalogAddition('github-copilot', 'new-6', [ENTRY])).toBe(ENTRY)
  })

  it('leaves a catalog that already has the model, or another provider, unchanged', () => {
    const models = [{ id: 'new-5', name: 'sibling' }, { id: 'new-6', name: 'from the catalog' }]
    expect(withCatalogAdditions('github-copilot', models, [ENTRY])).toEqual(models)
    expect(withCatalogAdditions('openai', models.slice(0, 1), [ENTRY])).toEqual(models.slice(0, 1))
    expect(findCatalogAddition('openai', 'new-6', [ENTRY])).toBeUndefined()
  })
})
