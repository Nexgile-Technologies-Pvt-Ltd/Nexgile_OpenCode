import { describe, expect, it } from 'bun:test'
import { matchAfterStep, NO_MATCH, splitPlaces } from '../search-matches'

describe('matchAfterStep', () => {
  it('goes to the first match first, not to the second (#1111)', () => {
    expect(matchAfterStep(NO_MATCH, 3, 1)).toBe(0)
    expect(matchAfterStep(0, 3, 1)).toBe(1)
  })

  it('goes back from the end of the chat to the last match, and stops at both ends', () => {
    expect(matchAfterStep(NO_MATCH, 3, -1)).toBe(2)
    expect(matchAfterStep(2, 3, 1)).toBe(2)
    expect(matchAfterStep(0, 3, -1)).toBe(0)
    expect(matchAfterStep(NO_MATCH, 0, 1)).toBe(NO_MATCH)
  })
})

describe('splitPlaces', () => {
  // The newest turn's places were found first: older turns are loaded after it
  const places = new Map([['newest', ['n0', 'n1']], ['oldest', ['o0']]])

  it('draws the current match in its own turn, whatever turn came to the page first (#1111)', () => {
    expect(splitPlaces(places, { turnId: 'oldest', turnIndex: 0, matchIndexInTurn: 0 })).toEqual({ active: 'o0', passive: ['n0', 'n1'] })
    expect(splitPlaces(places, { turnId: 'newest', turnIndex: 9, matchIndexInTurn: 1 })).toEqual({ active: 'n1', passive: ['n0', 'o0'] })
  })

  it('draws a match the page does not show at the last place of its turn', () => {
    expect(splitPlaces(places, { turnId: 'newest', turnIndex: 9, matchIndexInTurn: 5 }).active).toBe('n1')
  })

  it('has no current match before one was gone to', () => {
    expect(splitPlaces(places, undefined)).toEqual({ active: undefined, passive: ['n0', 'n1', 'o0'] })
  })
})
