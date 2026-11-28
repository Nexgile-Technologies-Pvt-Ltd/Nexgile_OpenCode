/**
 * Specs routes (KR-18): route string ⇄ NavigationState ⇄ panel key.
 */

import { describe, test, expect } from 'bun:test'
import {
  isCompoundRoute,
  parseCompoundRoute,
  buildCompoundRoute,
  parseRouteToNavigationState,
  buildRouteFromNavigationState,
} from '../route-parser'
import {
  getNavigationStateKey,
  parseNavigationStateKey,
  isSpecsNavigation,
  type NavigationState,
} from '../types'
import { routes } from '../routes'

describe('specs routes', () => {
  test('route builders emit the specs prefix', () => {
    expect(routes.view.specs()).toBe('specs')
    expect(routes.view.specs('dark-mode')).toBe('specs/spec/dark-mode')
  })

  test('specs is a compound route prefix', () => {
    expect(isCompoundRoute('specs')).toBe(true)
    expect(isCompoundRoute('specs/spec/dark-mode')).toBe(true)
  })

  test('parses the bare specs route and the spec detail route', () => {
    expect(parseCompoundRoute('specs')).toEqual({ navigator: 'specs', details: null })
    const list = parseRouteToNavigationState('specs')
    expect(list).toEqual({ navigator: 'specs', details: null })
    expect(list && isSpecsNavigation(list)).toBe(true)

    expect(parseCompoundRoute('specs/spec/dark-mode')).toEqual({
      navigator: 'specs',
      details: { type: 'spec', id: 'dark-mode' },
    })
    expect(parseRouteToNavigationState('specs/spec/dark-mode')).toEqual({
      navigator: 'specs',
      details: { type: 'spec', specName: 'dark-mode' },
    })
  })

  test('rejects malformed specs routes', () => {
    expect(parseCompoundRoute('specs/unknown')).toBeNull()
    expect(parseCompoundRoute('specs/spec')).toBeNull()
  })

  test('round-trips route ⇄ navigation state', () => {
    for (const route of ['specs', 'specs/spec/dark-mode'] as const) {
      const state = parseRouteToNavigationState(route)
      expect(state).not.toBeNull()
      expect(buildRouteFromNavigationState(state!)).toBe(route)
    }
    expect(buildCompoundRoute({ navigator: 'specs', details: { type: 'spec', id: 'x' } })).toBe('specs/spec/x')
  })

  test('round-trips navigation state ⇄ panel key', () => {
    const list: NavigationState = { navigator: 'specs', details: null }
    const detail: NavigationState = { navigator: 'specs', details: { type: 'spec', specName: 'dark-mode' } }
    expect(getNavigationStateKey(list)).toBe('specs')
    expect(getNavigationStateKey(detail)).toBe('specs/spec/dark-mode')
    expect(parseNavigationStateKey('specs')).toEqual(list)
    expect(parseNavigationStateKey('specs/spec/dark-mode')).toEqual(detail)
  })
})
