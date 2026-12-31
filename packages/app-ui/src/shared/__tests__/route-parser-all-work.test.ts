/** The page All work (CLI-8, #2377): its address, the navigation it stands for, and the key of a panel that shows it. */
import { describe, expect, test } from 'bun:test'
import { buildCompoundRoute, buildRouteFromNavigationState, isCompoundRoute, parseCompoundRoute, parseRouteToNavigationState } from '../route-parser'
import { routes } from '../routes'
import { getNavigationStateKey, isAllWorkNavigation, parseNavigationStateKey } from '../types'

describe('the route of the page All work', () => {
  test('goes there and back', () => {
    expect(routes.view.allWork()).toBe('all-work')
    expect(isCompoundRoute('all-work')).toBe(true)
    const parsed = parseCompoundRoute('all-work')!
    expect(parsed).toEqual({ navigator: 'allWork', details: null })
    expect(buildCompoundRoute(parsed)).toBe('all-work')
    const state = parseRouteToNavigationState('all-work')!
    expect(isAllWorkNavigation(state)).toBe(true)
    expect(buildRouteFromNavigationState(state)).toBe('all-work')
    expect(parseNavigationStateKey(getNavigationStateKey(state))).toEqual(state)
  })

  test('nothing hangs below it, and other pages of work stay their own', () => {
    expect(parseCompoundRoute('all-work/something')).toBeNull()
    expect(parseRouteToNavigationState('work')?.navigator).not.toBe('allWork')
  })
})
