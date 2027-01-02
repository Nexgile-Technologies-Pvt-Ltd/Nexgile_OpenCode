import { describe, expect, test } from 'bun:test'
import { bordersOf, MISSING, MissingSchema } from '../missing.ts'

describe('what an answer does when rows have no partner', () => {
  test('is 2 and 20 percent where nobody says it', () => {
    expect(bordersOf()).toEqual({ beside: 2, no_number: 20 })
    expect(MISSING).toEqual({ beside: 2, no_number: 20 })
  })
  test('one of the two is enough, and the other one never contradicts it', () => {
    expect(bordersOf({ beside: 5 })).toEqual({ beside: 5, no_number: 20 })
    expect(bordersOf({ beside: 50 })).toEqual({ beside: 50, no_number: 50 })
    expect(bordersOf({ no_number: 1 })).toEqual({ beside: 1, no_number: 1 })
    expect(bordersOf({ no_number: 100 })).toEqual({ beside: 2, no_number: 100 })
    expect(bordersOf({ beside: 0 })).toEqual({ beside: 0, no_number: 20 })
  })
  test('a share is a percentage, and the smaller one stands beside the number', () => {
    const said = (value: unknown): string[] => MissingSchema.safeParse(value).error?.issues.map(({ message }) => message) ?? []
    expect(said({ beside: 1, no_number: 100 })).toEqual([])
    expect(said({})).toEqual([])
    expect(said({ beside: 120 })).toEqual(['A share is at most 100 percent.'])
    expect(said({ no_number: -1 })).toEqual(['A share is at least 0 percent.'])
    for (const no of ['2%', 0.5]) expect(said({ beside: no })).toEqual(['Write the percent as a whole number, such as 2.'])
    expect(said({ beside: 30, no_number: 20 })).toEqual(['There is no number any more from 20 percent on, so nothing can stand beside it from 30 percent on. Write the smaller one under "beside".'])
    expect(said({ above: 2 })).toHaveLength(1)
  })
})
