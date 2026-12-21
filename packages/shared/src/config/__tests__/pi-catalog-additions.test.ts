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

  it('leaves a catalog that already has the model, or another provider, unchanged', () => {
    const [addition] = PI_CATALOG_ADDITIONS
    const models = [{ id: addition!.sibling, name: 'sibling' }, { id: addition!.id, name: 'from the catalog' }]
    expect(withCatalogAdditions(addition!.provider, models).filter(m => m.id === addition!.id)).toEqual([models[1]!])
    expect(withCatalogAdditions('openai', models)).toEqual(models)
    expect(findCatalogAddition('openai', addition!.id)).toBeUndefined()
  })
})
