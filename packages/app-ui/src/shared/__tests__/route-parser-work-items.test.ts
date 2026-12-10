/**
 * Work items routes (HND-03, #435): route string ⇄ NavigationState ⇄ panel key, and the view is full width.
 */

import { describe, test, expect } from 'bun:test'
import { isCompoundRoute, parseCompoundRoute, parseRouteToNavigationState, buildRouteFromNavigationState } from '../route-parser'
import { getNavigationStateKey, parseNavigationStateKey, isWorkItemsNavigation, type NavigationState } from '../types'
import { routes } from '../routes'
import { isDetailNavState } from '../../renderer/lib/nav-helpers'

describe('work items routes', () => {
  test('route builders', () => {
    expect(routes.view.workItems()).toBe('work-items')
    expect(routes.view.workItems({ organisation: 'acme-dev', key: 'NEX-2' })).toBe('work-items/item/acme-dev/NEX-2')
  })

  test('work-items is a compound route prefix', () => {
    expect(isCompoundRoute('work-items')).toBe(true)
    expect(isCompoundRoute('work-items/item/acme-dev/NEX-2')).toBe(true)
  })

  test('parses the list and an item', () => {
    expect(parseCompoundRoute('work-items')).toEqual({ navigator: 'workItems', details: null })
    const list = parseRouteToNavigationState('work-items')
    expect(list).toEqual({ navigator: 'workItems', details: null })
    expect(list && isWorkItemsNavigation(list)).toBe(true)
    expect(parseRouteToNavigationState('work-items/item/acme-dev/NEX-2')).toEqual({
      navigator: 'workItems',
      details: { type: 'item', organisation: 'acme-dev', key: 'NEX-2' },
    })
    expect(parseCompoundRoute('work-items/item/acme-dev')).toBeNull()
  })

  test('round-trips through NavigationState and panel keys, and renders full width', () => {
    const state: NavigationState = { navigator: 'workItems', details: { type: 'item', organisation: 'acme-dev', key: 'WEB-3' } }
    expect(buildRouteFromNavigationState(state)).toBe('work-items/item/acme-dev/WEB-3')
    const key = getNavigationStateKey(state)
    expect(key).toBe('work-items/item/acme-dev/WEB-3')
    expect(parseNavigationStateKey(key)).toEqual(state)
    const bare: NavigationState = { navigator: 'workItems', details: null }
    expect(buildRouteFromNavigationState(bare)).toBe('work-items')
    expect(parseNavigationStateKey(getNavigationStateKey(bare))).toEqual(bare)
    expect(isDetailNavState(bare)).toBe(true)
  })
})
