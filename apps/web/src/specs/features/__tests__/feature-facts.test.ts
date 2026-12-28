/** What the line under the name of a feature says of its releases and of its way out of the product (PGE-5). */
import { describe, expect, test } from 'bun:test'
import type { FeatureRetirement, Release } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { releaseWords, retirementWords } from '../FeatureFacts'

const release = (name: string, state: Release['state']) => ({ name, state })
const [three, four, five] = [release('Release 3', 'frozen'), release('Release 4', 'planned'), release('Release 5', 'planned')]

describe('the releases of a feature', () => {
  test('one is named, and it is said whether it is out', () => {
    expect(releaseWords([], false, en)).toBeNull()
    expect(releaseWords([three], false, en)).toBe('In Release 3')
    expect(releaseWords([four], false, en)).toBe('Planned for Release 4')
  })

  test('of several the one that is out is named, wherever it stands in the list', () => {
    expect(releaseWords([five, four, three], false, en)).toBe('In Release 3 and 2 more')
    expect(releaseWords([five, four], false, en)).toBe('Planned for Release 5 and 1 more')
  })

  test('where there are more than were read no number is made up', () => {
    expect(releaseWords([three, four], true, en)).toBe('In Release 3 and many more')
    expect(releaseWords([four, five], true, en)).toBe('Planned for Release 4 and many more')
  })

  test('a name with signs of its own stands as it is', () => {
    expect(releaseWords([release('<b>R&D</b> {{x}}', 'frozen')], false, en)).toBe('In <b>R&D</b> {{x}}')
  })
})

describe('the way of a feature out of the product', () => {
  const day = (date: string) => `(${date})`
  const plan = (state: string) => ({ plan: { state, retireOn: '2027-03-01' } }) as Pick<FeatureRetirement, 'plan'>

  test('says what is decided, what somebody asks for, and nothing for the rest', () => {
    expect(retirementWords(undefined, plan('approved'), day, en)).toBe('Leaves the product on (2027-03-01)')
    expect(retirementWords(undefined, plan('waiting'), day, en)).toBe('Somebody asks to retire it on (2027-03-01)')
    expect(retirementWords(undefined, plan('retired'), day, en)).toBeNull()
    expect(retirementWords(undefined, { plan: null }, day, en)).toBeNull()
    expect(retirementWords(undefined, null, day, en)).toBeNull()
  })

  test('that it is retired is said before the plan was read, and whatever the plan says', () => {
    expect(retirementWords('2027-03-01T08:00:00.000Z', null, day, en)).toBe('Retired on (2027-03-01)')
    expect(retirementWords('2027-03-01T08:00:00.000Z', plan('approved'), day, en)).toBe('Retired on (2027-03-01)')
  })
})
