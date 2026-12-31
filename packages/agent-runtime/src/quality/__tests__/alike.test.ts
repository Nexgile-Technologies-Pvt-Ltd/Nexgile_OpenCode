import { describe, expect, test } from 'bun:test'
import { groupAlike } from '../alike.ts'

describe('reasons that say the same', () => {
  test('stand in one group, whatever number, name or ending they have, and the one in the middle speaks for them', () => {
    const texts = [
      'The answer says "please wait" without a date.', 'It does not say what happens next.', 'The answer says "please wait", and names no date.', 'The answer says "wait" without any date.',
      'The amount of 20 dollars stands nowhere in the policy.', 'The amount of 45 dollars stands nowhere in the policy.', 'The tone is cold.', 'It does not say what will happen next.',
    ]
    const { groups, alone } = groupAlike(texts)
    expect(groups.map(({ all }) => all)).toEqual([[0, 2, 3], [1, 7], [4, 5]])
    expect(texts[groups[0]!.first]).toBe('The answer says "please wait" without a date.')
    expect(alone).toEqual([6])
  })

  test('the same in German, and in a language without spaces between its words', () => {
    const texts = ['Die Antwort nennt kein Datum.', 'Die Antwort nennt kein Datum, bis wann.', 'Der Ton ist zu knapp.', '回答に日付がありません。', '回答に日付が書かれていません。', '口調が冷たい。']
    const { groups, alone } = groupAlike(texts)
    expect(groups.map(({ all }) => all)).toEqual([[0, 1], [3, 4]])
    expect(alone).toEqual([2, 5])
  })

  test('the same sentence is always one group, an empty one too, and one alone is none', () => {
    expect(groupAlike(['same', 'same', 'same']).groups).toEqual([{ first: 0, all: [0, 1, 2] }])
    expect(groupAlike(['', '...', 'a']).groups).toEqual([{ first: 0, all: [0, 1] }])
    expect(groupAlike(['one'])).toEqual({ groups: [], alone: [0] })
    expect(groupAlike([])).toEqual({ groups: [], alone: [] })
  })

  test('two thousand of them are grouped at once', () => {
    const texts = Array.from({ length: 2000 }, (_, index) => `The letter number ${index} to the customer does not say by when ${['the money', 'an answer', 'a new device'][index % 3]} arrives, and gives no reason.`)
    const began = performance.now()
    const { groups } = groupAlike(texts)
    expect(performance.now() - began).toBeLessThan(5_000)
    expect(groups.reduce((sum, { all }) => sum + all.length, 0)).toBe(2000)
  })
})
