import { describe, expect, test } from 'bun:test'
import type { CodeCompletionState } from '@nexgile/shared/protocol'
import { dayAmount } from '../../pages/settings/CodeCompletionSettings'
import { isSuggestedIn, readOwnChoice, type Suggestions } from '../store'

const STATE: CodeCompletionState = { isOn: true, chosen: null, dayUsd: 1, inComments: true, model: { connection: 'main', model: 'small', name: 'Small' }, trouble: null, todayUsd: 0 }
const now = (change: Partial<Suggestions> = {}): Suggestions => ({ state: STATE, hasFailed: false, trouble: null, hidden: new Set(), isAsking: false, own: { isOff: false, offFor: [] }, ...change })

describe('what is known of the suggestions', () => {
  test('nothing is asked before the settings are read, when they say no, or when this person turned them off', () => {
    expect(isSuggestedIn('python', now())).toBe(true)
    expect(isSuggestedIn('python', now({ state: null }))).toBe(false)
    expect(isSuggestedIn('python', now({ state: { ...STATE, isOn: false } }))).toBe(false)
    expect(isSuggestedIn('python', now({ state: { ...STATE, model: null, trouble: 'noModel' } }))).toBe(false)
    expect(isSuggestedIn('python', now({ own: { isOff: true, offFor: [] } }))).toBe(false)
    expect(isSuggestedIn('python', now({ own: { isOff: false, offFor: ['python'] } }))).toBe(false)
    expect(isSuggestedIn('go', now({ own: { isOff: false, offFor: ['python'] } }))).toBe(true)
    // The limit of the day is asked for again: tomorrow, or after the owner raised it
    expect(isSuggestedIn('go', now({ state: { ...STATE, trouble: 'dayLimit' } }))).toBe(true)
  })

  test('what somebody turned off is read whatever stands in the storage', () => {
    for (const stored of [null, undefined, 7, 'off', [], { isOff: 'yes', offFor: 'go' }]) expect(readOwnChoice(stored)).toEqual({ isOff: false, offFor: [] })
    expect(readOwnChoice({ isOff: true, offFor: ['go', 3, null, 'python'] })).toEqual({ isOff: true, offFor: ['go', 'python'] })
  })

  test('the amount of a day: with a point or a comma, and never less than a cent or more than the most', () => {
    expect(['2.50', '2,5', ' 1 ', '0.01', '50'].map(dayAmount)).toEqual([2.5, 2.5, 1, 0.01, 50])
    expect(['', '0', '-1', '51', '1.234', '1e3', 'two', '1,000', '१'].map(dayAmount)).toEqual(Array(9).fill(null))
  })
})
