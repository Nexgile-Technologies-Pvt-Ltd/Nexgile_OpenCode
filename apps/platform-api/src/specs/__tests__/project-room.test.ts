/** BIG-1 without a database: how long the room of a project lasts, and the plan of the large test product. */
import { describe, expect, test } from 'bun:test'
import { FEATURE_TREE_MAX_DEPTH, isRoomShort, ROOM_WEEKS_MAX, roomLeft } from '@nexgile/platform-client'
import { MAX_FEATURES_PER_PROJECT } from '@nexgile/spec-model/features'
import { parseSeedLargeProductArgs, runSeedLargeProductScript } from '../../../scripts/seed-large-product.ts'
import { SeedUsageError } from '../../../scripts/seed-script.ts'
import { weeksLeft } from '../project-room.ts'
import { LARGE_SHAPES, largeFeatureText, planDesigns, planFeatures } from '../seed-large-product.ts'

describe('weeksLeft', () => {
  test('goes by the middle of the weeks: one import or one week away changes nothing', () => {
    expect(weeksLeft([20, 20, 20, 20], 88)).toBe(4)
    expect(weeksLeft([600, 20, 20, 20], 88)).toBe(4)
    expect(weeksLeft([20, 0, 20, 20], 88)).toBe(4)
    expect(weeksLeft([10, 30, 10, 30], 88)).toBe(4)
  })
  test('says nothing when nobody can tell, when it is more than a year away, or when nothing is left; and never "0 weeks"', () => {
    expect(weeksLeft([0, 0, 0, 0], 88)).toBeNull()
    expect(weeksLeft([500, 0, 0, 0], 88)).toBeNull()
    expect(weeksLeft([1, 1, 1, 1], ROOM_WEEKS_MAX + 1)).toBeNull()
    expect(weeksLeft([1, 1, 1, 1], ROOM_WEEKS_MAX)).toBe(ROOM_WEEKS_MAX)
    expect(weeksLeft([50, 50, 50, 50], 0)).toBeNull()
    expect(weeksLeft([500, 500, 500, 500], 3)).toBe(1)
  })
  test('little is left from nine tenths on', () => {
    expect([899, 900, 1_000].map((used) => isRoomShort({ used, max: 1_000 }))).toEqual([false, true, true])
    expect([roomLeft({ used: 900, max: 1_000 }), roomLeft({ used: 1_200, max: 1_000 })]).toEqual([100, 0])
  })
})

describe('the large test product', () => {
  test.each(LARGE_SHAPES.map((shape) => [shape]))('%s: each parent before what is below it, no level too deep, each name once and valid', (shape) => {
    const plan = planFeatures(MAX_FEATURES_PER_PROJECT, shape)
    expect(plan.length).toBe(MAX_FEATURES_PER_PROJECT)
    expect(new Set(plan.map((f) => f.name)).size).toBe(plan.length)
    for (const [i, f] of plan.entries()) {
      expect(f.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      expect(f.name.length).toBeLessThanOrEqual(64)
      expect(f.level).toBeLessThanOrEqual(FEATURE_TREE_MAX_DEPTH)
      expect(f.parent === null || f.parent < i).toBe(true)
    }
    const deepest = Math.max(...plan.map((f) => f.level))
    expect(deepest).toBe({ shop: FEATURE_TREE_MAX_DEPTH, chains: FEATURE_TREE_MAX_DEPTH, flat: 1, same_words: 2 }[shape])
  })
  test('the same for the same numbers; designs of every kind, each name once', () => {
    const features = planFeatures(1_000)
    expect(planFeatures(1_000)).toEqual(features)
    const designs = planDesigns(1_000, features)
    expect(designs.length).toBe(1_000)
    expect(new Set(designs.map((d) => d.name)).size).toBe(1_000)
    expect(new Set(designs.map((d) => d.scope))).toEqual(new Set(['overview', 'service', 'module', 'decision', 'feature']))
    expect(planDesigns(3, features).length).toBe(3)
    expect(largeFeatureText('Pay later', 0).match(/^### /gm)!.length).toBe(12)
  })
})

describe('scripts/seed-large-product.ts', () => {
  const GOOD = ['--org', 'acme-dev', '--project', 'BIG', '--features', '1000']
  test('as many designs as features and a spec for every ten, unless something else is said', () => {
    expect(parseSeedLargeProductArgs(GOOD)).toEqual({ org: 'acme-dev', projectKey: 'BIG', features: 1_000, designs: 1_000, specs: 100, shape: 'shop', name: 'Large product, 1000 features' })
    expect(parseSeedLargeProductArgs([...GOOD, '--designs=0', '--specs', '3', '--shape', 'flat', '--name', ' Harbour shop '])).toMatchObject({ designs: 0, specs: 3, shape: 'flat', name: 'Harbour shop' })
  })
  test.each([
    [['--org', 'acme-dev', '--project', 'BIG']],
    [['--org', 'acme-dev', '--project', 'big', '--features', '5']],
    [['--org', "x'; drop", '--project', 'BIG', '--features', '5']],
    [['--org', 'acme-dev', '--project', 'BIG', '--features', '1001']],
    [['--org', 'acme-dev', '--project', 'BIG', '--features', '1.5']],
    [[...GOOD, '--shape', 'circle']],
    [[...GOOD, '--specs', '501']],
    [[...GOOD, '--features', '5']],
    [[...GOOD, '--fast', 'yes']],
    [[...GOOD, '--name', '  ']],
  ])('refused: %p', (argv) => {
    expect(() => parseSeedLargeProductArgs(argv)).toThrow(SeedUsageError)
  })
  test('staging, production and a typo are refused before a database is opened', async () => {
    for (const env of ['staging', 'production', 'developmnt']) {
      const err: string[] = []
      expect(await runSeedLargeProductScript(GOOD, { env: { NEXGILE_ENV: env, DATABASE_URL: 'postgres://nowhere.invalid/x' }, io: { out: () => {}, err: (l) => err.push(l) } })).toBe(1)
      expect(err.join('\n')).toContain('refused: NEXGILE_ENV is')
    }
  })
})
