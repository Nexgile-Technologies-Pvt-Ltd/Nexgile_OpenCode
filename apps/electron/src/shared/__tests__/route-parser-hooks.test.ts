/**
 * Hooks routes (`hooks`, `hooks/hook/<scope>/<id>`): route string ⇄
 * NavigationState ⇄ panel key.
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
  isHooksNavigation,
  type NavigationState,
} from '../types'
import { routes } from '../routes'

describe('hooks routes', () => {
  test('route builders', () => {
    expect(routes.view.hooks()).toBe('hooks')
    expect(routes.view.hooks('project', 'lint-on-save')).toBe('hooks/hook/project/lint-on-save')
    expect(routes.view.hooks('automation', 'abc123')).toBe('hooks/hook/automation/abc123')
  })

  test('hooks is a compound route prefix', () => {
    expect(isCompoundRoute('hooks')).toBe(true)
    expect(isCompoundRoute('hooks/hook/global/x')).toBe(true)
  })

  test('parses the list and detail routes', () => {
    expect(parseRouteToNavigationState('hooks')).toEqual({ navigator: 'hooks', details: null })
    const state = parseRouteToNavigationState('hooks/hook/global/my-hook')
    expect(state).toEqual({ navigator: 'hooks', details: { type: 'hook', scope: 'global', hookId: 'my-hook' } })
    expect(state && isHooksNavigation(state)).toBe(true)
    expect(parseCompoundRoute('hooks/hook/global/my-hook')).toEqual({ navigator: 'hooks', details: { type: 'hook', id: 'global/my-hook' } })
  })

  test('rejects unknown scopes and incomplete detail routes', () => {
    expect(parseCompoundRoute('hooks/hook/elsewhere/x')).toBeNull()
    expect(parseCompoundRoute('hooks/hook/project')).toBeNull()
  })

  test('round-trips route ⇄ state ⇄ key', () => {
    const state: NavigationState = { navigator: 'hooks', details: { type: 'hook', scope: 'project', hookId: 'say-hi' } }
    const route = buildRouteFromNavigationState(state)
    expect(route).toBe('hooks/hook/project/say-hi')
    expect(parseRouteToNavigationState(route)).toEqual(state)
    expect(buildCompoundRoute(parseCompoundRoute(route)!)).toBe(route)
    const key = getNavigationStateKey(state)
    expect(parseNavigationStateKey(key)).toEqual(state)
    expect(parseNavigationStateKey('hooks')).toEqual({ navigator: 'hooks', details: null })
  })
})
