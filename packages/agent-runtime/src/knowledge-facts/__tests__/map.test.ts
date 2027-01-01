import { expect, test } from 'bun:test'
import { FactMapSchema } from '../map.ts'
import { mapFrom } from '../reader.ts'

const kind = { id: 'machine', title: 'Machine', about: 'Something that we build' }
const link = { id: 'part-of', title: 'is built into', from: 'machine', to: 'machine' }

test('kinds that a newer version of the Runtime has kept are read without what only that one knows', () => {
  const kept = { kinds: [{ ...kind, color: 'green' }], links: [{ ...link, weight: 3 }], trusted: [], trustedBy: null }
  const { kinds: [read], links: [between], ...more } = mapFrom(kept)
  expect(read).toMatchObject(kind)
  expect(read).not.toHaveProperty('color')
  expect(between).toMatchObject(link)
  expect(between).not.toHaveProperty('weight')
  expect(more).toEqual({ trusted: [], trustedBy: null })
  // nobody sets such a thing here
  expect(FactMapSchema.safeParse({ kinds: kept.kinds, links: [] }).success).toBe(false)
})
