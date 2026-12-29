/** Which models of an area Studio offers for a try, and which ones a try can have. */
import { expect, test } from 'bun:test'
import { isRoleOfSearch } from '@nexgile/agent-runtime/models'
import { writingModels } from '@nexgile/agent-spec/studio-link'
import type { AreaSettingsNow } from '../area-settings/kinds.ts'
import { modelsIn } from '../tries-part.ts'

const of = (models: Record<string, object>) => modelsIn({ of: () => models } as unknown as AreaSettingsNow, 'finance')
const one = (model: string) => ({ connection: 'house', model })

test('Studio hears all of them, and of those that make vectors or pictures or sort a search that no agent answers with them', () => {
  const said = of({ main: one('careful-1'), embedding: one('vectors-1'), 'search-sorting': one('sorts-1'), 'search-draft': one('small-1'), picture: { ...one('draws-1'), pictures: { price: '0.04' } } })
  expect(said).toEqual([
    { role: 'main', model: 'careful-1' }, { role: 'embedding', model: 'vectors-1', writes: false }, { role: 'search-sorting', model: 'sorts-1', writes: false }, { role: 'search-draft', model: 'small-1' },
    { role: 'picture', model: 'draws-1', writes: false },
  ])
  expect(writingModels(said).map(({ role }) => role)).toEqual(['main', 'search-draft'])
})

test('a model with the role "picture" that writes texts is one like the others', () => expect(of({ picture: one('careful-1') })).toEqual([{ role: 'picture', model: 'careful-1' }]))

test('Studio knows the same two roles of the search by their names as this program', () => {
  const roles = ['main', 'judge', 'reserve', 'embedding', 'search-sorting', 'search-draft', 'picture']
  expect(roles.filter((role) => writingModels([{ role, model: 'x' }]).length === 0)).toEqual(roles.filter(isRoleOfSearch))
})
