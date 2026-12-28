/** What each setting of a base may be (KBS-4). What is refused says so in a sentence with the limit in it. */
import { describe, expect, test } from 'bun:test'
import { changedSettings, fixedConditions, settingsProblem, USUAL_SETTINGS } from '../settings.ts'

const problems = (value: unknown): string[] => {
  const read = changedSettings.safeParse(value)
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
const condition = (more: object) => problems({ where: [{ field: 'country', is: 'equals', values: ['DE'], ...more }] })

test('nothing has to be said, and the usual ones are allowed', () => {
  expect([problems({}), problems(USUAL_SETTINGS), settingsProblem(USUAL_SETTINGS)]).toEqual([[], [], null])
})

describe('Refused with a sentence', () => {
  for (const [value, says] of [
    [{ least: 1 }, 'least: A lowest score of 1 lets nothing through: no part fits a question completely. Take 0.95 or less'],
    [{ least: 0.96 }, 'least: The lowest score is at most 0.95. Above that, right parts are missing, too'],
    [{ least: -0.1 }, 'least: The lowest score is at least 0'],
    [{ meaning: 1.1 }, 'meaning: The weight of the meaning is at most 1'],
    [{ meaning: '0.6' }, 'meaning: The weight of the meaning is a number from 0 to 1, such as 0.6'],
    [{ limit: 0 }, 'limit: An agent gets at least 1 part'],
    [{ limit: 1_000 }, 'limit: An agent gets at most 50 parts'],
    [{ limit: 2.5 }, 'limit: The number of parts is a whole number from 1 to 50'],
    [{ length: 199 }, 'length: A part has room for at least 200 letters'],
    [{ length: 4_001 }, 'length: A part has at most 4,000 letters'],
    [{ shared: -1 }, 'shared: What two parts share is at least 0 letters'],
    [{ draftUsd: 0 }, 'draftUsd: The money for the drafts of a day is at least 0.01 US dollars'],
    [{ draftUsd: 1e9 }, 'draftUsd: The money for the drafts of a day is at most 1,000 US dollars'],
    [{ meaning: Number.NaN }, 'meaning: The weight of the meaning is a number from 0 to 1, such as 0.6'],
    [{ draftUsd: Number.POSITIVE_INFINITY }, 'draftUsd: The money for the drafts of a day is a number of US dollars, such as 1'],
  ] as const) test(says, () => expect(problems(value)[0]).toBe(says))

  test('a way, a word or a field that nobody knows', () => {
    for (const value of [{ by: 'magic' }, { alike: 'twice' }, { sort: 'yes' }, { wieght: 0.5 }, null, []]) expect(problems(value).length).toBeGreaterThan(0)
  })
  test('parts that share more than the half of them', () => {
    expect(settingsProblem({ length: 800, shared: 400 })).toBeNull()
    expect(settingsProblem({ length: 800, shared: 401 })).toContain('Two parts would share 401 of their 800 letters')
    expect(settingsProblem({ length: 200, shared: 200 })).toBe('Two parts cannot share 200 letters, because a part has only 200. Take at most half of its length.')
  })
})

describe('A condition', () => {
  test('that compares with something', () => {
    expect([condition({}), condition({ values: [], today: true, is: 'at_most' }), condition({ is: 'less', values: ['2027-01-31'] }), condition({ is: 'more', values: ['-10.5'] }), condition({ is: 'is_empty', values: [] })]).toEqual([[], [], [], [], []])
  })
  test('that says nothing, or two things, is refused', () => {
    for (const more of [{ values: [] }, { today: true }, { is: 'is_empty' }, { is: 'is_empty', values: [], today: true }, { is: 'is_not_empty', values: [], orEmpty: true }, { is: 'begins_with', values: [], today: true }, { is: 'less', values: ['soon'] }, { is: 'less', values: ['1e5'] }, { field: '2x' }, { field: '' }, { field: 'a/b' }, { values: ['a\u0000b'] }, { values: [' '] }, { values: ['x'.repeat(201)] }, { values: Array.from({ length: 51 }, () => 'x') }, { more: 1 }]) expect({ more, refused: condition(more).length > 0 }).toEqual({ more, refused: true })
    expect(problems({ where: Array.from({ length: 11 }, () => ({ field: 'a', is: 'is_empty' })) })).toEqual(['where: has more than 10 conditions'])
  })
  test('is compared in one form, and the day is the one of the search', () => {
    const { where } = changedSettings.parse({ where: [{ field: ' Country ', is: 'one_of', values: [' DE', 'at'] }, { field: 'until', is: 'at_least', today: true, orEmpty: true }] })
    expect(fixedConditions(where!, '2027-06-01')).toEqual([{ field: 'country', is: 'one_of', values: ['de', 'at'], orEmpty: false }, { field: 'until', is: 'at_least', values: ['2027-06-01'], orEmpty: true }])
  })
})
