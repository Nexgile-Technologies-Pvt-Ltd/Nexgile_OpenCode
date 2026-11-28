/**
 * Artifacts route round-trips (ART-16 #249): `artifacts` (gallery), `artifacts/<id>` and
 * `artifacts/<id>/v/<n>`, route string ⇄ NavigationState ⇄ panel key.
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
  isArtifactsNavigation,
  parseArtifactRouteSegments,
  type NavigationState,
} from '../types'
import { routes } from '../routes'

describe('artifacts routes', () => {
  test('route builders', () => {
    expect(routes.view.artifacts()).toBe('artifacts')
    expect(routes.view.artifacts('art_1')).toBe('artifacts/art_1')
    expect(routes.view.artifacts('art_1', 3)).toBe('artifacts/art_1/v/3')
  })

  test('artifacts is a compound route prefix', () => {
    expect(isCompoundRoute('artifacts')).toBe(true)
    expect(isCompoundRoute('artifacts/art_1/v/2')).toBe(true)
  })

  test('parses the gallery, an artifact and a version', () => {
    const gallery = parseRouteToNavigationState('artifacts')
    expect(gallery).toEqual({ navigator: 'artifacts', details: null })
    expect(gallery && isArtifactsNavigation(gallery)).toBe(true)
    expect(parseRouteToNavigationState('artifacts/art_1')).toEqual({
      navigator: 'artifacts',
      details: { type: 'artifact', artifactId: 'art_1' },
    })
    expect(parseRouteToNavigationState('artifacts/art_1/v/12')).toEqual({
      navigator: 'artifacts',
      details: { type: 'artifact', artifactId: 'art_1', version: 12 },
    })
  })

  test('rejects malformed and path-like routes', () => {
    expect(parseCompoundRoute('artifacts/..')).toBeNull()
    expect(parseCompoundRoute('artifacts/a/b')).toBeNull()
    expect(parseCompoundRoute('artifacts/a/v/0')).toBeNull()
    expect(parseCompoundRoute('artifacts/a/v/x')).toBeNull()
    expect(parseCompoundRoute('artifacts/a/v/1/extra')).toBeNull()
    expect(parseArtifactRouteSegments(['a%2F..'])).toBeNull()
    expect(parseArtifactRouteSegments(['..\\x'])).toBeNull()
  })

  test('round-trips route ⇄ navigation state', () => {
    for (const route of ['artifacts', 'artifacts/art_1', 'artifacts/art_1/v/2'] as const) {
      const state = parseRouteToNavigationState(route)
      expect(state).not.toBeNull()
      expect(buildRouteFromNavigationState(state!)).toBe(route)
    }
  })

  test('buildCompoundRoute emits artifacts routes', () => {
    expect(buildCompoundRoute({ navigator: 'artifacts', details: null })).toBe('artifacts')
    expect(buildCompoundRoute({ navigator: 'artifacts', details: { type: 'artifact', id: 'x/v/2' } })).toBe('artifacts/x/v/2')
  })

  test('round-trips navigation state ⇄ panel key', () => {
    const states: NavigationState[] = [
      { navigator: 'artifacts', details: null },
      { navigator: 'artifacts', details: { type: 'artifact', artifactId: 'art_1' } },
      { navigator: 'artifacts', details: { type: 'artifact', artifactId: 'art_1', version: 4 } },
    ]
    expect(states.map(getNavigationStateKey)).toEqual(['artifacts', 'artifacts/art_1', 'artifacts/art_1/v/4'])
    for (const state of states) expect(parseNavigationStateKey(getNavigationStateKey(state))).toEqual(state)
  })
})
