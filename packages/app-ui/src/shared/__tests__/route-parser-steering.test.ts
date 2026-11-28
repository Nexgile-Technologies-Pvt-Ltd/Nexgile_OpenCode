/**
 * Steering routes (E6-1): route string ⇄ NavigationState ⇄ panel key.
 */

import { describe, test, expect } from 'bun:test'
import {
  isCompoundRoute,
  parseCompoundRoute,
  parseRouteToNavigationState,
  buildRouteFromNavigationState,
  parseSteeringRouteId,
} from '../route-parser'
import {
  getNavigationStateKey,
  parseNavigationStateKey,
  isSteeringNavigation,
  type NavigationState,
} from '../types'
import { routes } from '../routes'

describe('steering routes', () => {
  test('route builders', () => {
    expect(routes.view.steering()).toBe('steering')
    expect(routes.view.steering({ scope: 'workspace', name: 'tech' })).toBe('steering/file/workspace/tech')
    expect(routes.view.steering({ scope: 'global', name: 'tone' })).toBe('steering/file/global/tone')
  })

  test('steering is a compound route prefix', () => {
    expect(isCompoundRoute('steering')).toBe(true)
    expect(isCompoundRoute('steering/file/global/tone')).toBe(true)
  })

  test('parses the list and a file', () => {
    expect(parseCompoundRoute('steering')).toEqual({ navigator: 'steering', details: null })
    const list = parseRouteToNavigationState('steering')
    expect(list).toEqual({ navigator: 'steering', details: null })
    expect(list && isSteeringNavigation(list)).toBe(true)

    expect(parseCompoundRoute('steering/file/workspace/api-style')).toEqual({
      navigator: 'steering',
      details: { type: 'steering', id: 'workspace/api-style' },
    })
    expect(parseRouteToNavigationState('steering/file/workspace/api-style')).toEqual({
      navigator: 'steering',
      details: { type: 'steering', scope: 'workspace', name: 'api-style' },
    })
  })

  test('rejects unknown scopes', () => {
    expect(parseCompoundRoute('steering/file/other/x')).toBeNull()
    expect(parseSteeringRouteId('nope')).toBeNull()
    expect(parseSteeringRouteId('global/')).toBeNull()
  })

  test('round-trips through NavigationState and panel keys', () => {
    const state: NavigationState = { navigator: 'steering', details: { type: 'steering', scope: 'global', name: 'tone' } }
    expect(buildRouteFromNavigationState(state)).toBe('steering/file/global/tone')
    const key = getNavigationStateKey(state)
    expect(key).toBe('steering/file/global/tone')
    expect(parseNavigationStateKey(key)).toEqual(state)
    expect(parseNavigationStateKey('steering')).toEqual({ navigator: 'steering', details: null })
    expect(buildRouteFromNavigationState({ navigator: 'steering', details: null })).toBe('steering')
  })
})
