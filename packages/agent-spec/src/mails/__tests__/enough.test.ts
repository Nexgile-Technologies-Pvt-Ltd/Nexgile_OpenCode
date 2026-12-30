/** How many people outside have to say yes, and when it is settled (STP-3). */
import { describe, expect, test } from 'bun:test'
import { fewestYes, howItStands, isStillNeeded, type Enough, type OneAsked } from '../index.ts'

/** `y`, `n`, `o` and `g` for yes, no, open and gone. */
const IS = { y: 'yes', n: 'no', o: 'open', g: 'gone' } as const
const all = (letters: string, groups = ''): OneAsked[] => [...letters].map((letter, index) => ({ is: IS[letter as keyof typeof IS], group: groups[index] ?? null }))
const stands = (enough: Enough, letters: string, groups?: string): string | number => {
  const how = howItStands(enough, all(letters, groups))
  return how.kind === 'open' ? how.missing : how.kind
}

describe('how it stands', () => {
  test.each<[string, Enough, string, number | string]>([
    ['three of eight: nobody yet', 3, 'oooooooo', 3],
    ['three of eight: two', 3, 'yoyooooo', 1],
    ['three of eight: the third yes ends it', 3, 'yyyooooo', 'reached'],
    ['three of eight: five no are not too many', 3, 'nnnnnooo', 3],
    ['three of eight: six are', 3, 'nnnnnnoo', 'missed'],
    ['three of eight: a yes between five no', 3, 'nnynnnoo', 2],
    ['three of eight: a yes between six', 3, 'nnynnnno', 'missed'],
    ['three of eight: whom no email reached can still be brought back', 3, 'nnnnnggo', 3],
    ['one: the first no ends nothing', 'one', 'no', 1],
    ['one: the last no does', 'one', 'nn', 'missed'],
    ['one: one yes', 'one', 'ny', 'reached'],
    ['all: one is missing', 'all', 'yyo', 1],
    ['all: one no is enough', 'all', 'ynoo', 'missed'],
    ['all: everybody', 'all', 'yyy', 'reached'],
    ['all: one who is gone is missing', 'all', 'yyg', 1],
    ['all: nobody at all', 'all', '', 'reached'],
  ])('%s', (_, enough, letters, is) => expect(stands(enough, letters)).toBe(is))

  test.each<[string, string, string, number | string]>([
    ['nobody yet', 'oooo', 'aabb', 2],
    ['one group has said it', 'yooo', 'aabb', 1],
    ['twice in one group is not once in each', 'yyoo', 'aabb', 1],
    ['one of each', 'yono', 'aabb', 1],
    ['a no in a group with another one', 'ynoy', 'aabb', 'reached'],
    ['a whole group says no', 'yonn', 'aabb', 'missed'],
    ['a group of one who cannot be reached', 'yyg', 'aab', 1],
    ['those without a group are one', 'yo', '', 'reached'],
  ])('one of each group: %s', (_, letters, groups, is) => expect(stands('each_group', letters, groups)).toBe(is))
})

test('somebody is still needed as long as their yes changes something', () => {
  expect(isStillNeeded('each_group', 'a', all('yooo', 'aabb'))).toBe(false)
  expect(isStillNeeded('each_group', 'b', all('yooo', 'aabb'))).toBe(true)
  expect(isStillNeeded(2, null, all('yooo'))).toBe(true)
  expect(isStillNeeded(2, null, all('yyoo'))).toBe(false)
  expect(isStillNeeded('all', null, all('noo'))).toBe(false)
})

test('the fewest yes of a rule', () => {
  const groups = [...'aabbc'].map((group) => ({ group }))
  expect((['one', 3, 'all', 'each_group'] as const).map((enough) => fewestYes(enough, groups))).toEqual([1, 3, 5, 3])
})
