/**
 * WEB-12 step 2: the browser feature check. Each check is run with the feature present and taken away (a stub of the
 * global or of `CSS.supports`), required and optional apart; a check that throws counts as missing. The page and the
 * "Continue anyway" choice: unsupported-page.test.tsx. In a real browser: apps/web/e2e/browsers.e2e.ts (M4).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { FEATURE_CHECKS, missingFeatures, type FeatureCheck } from '../check'

const REQUIRED = ['websocket', 'resize-observer', 'intersection-observer', 'crypto-random-uuid', 'array-at', 'array-find-last', 'object-has-own', 'map-group-by', 'promise-with-resolvers', 'abort-signal-any', 'url-parse', 'intl-segmenter', 'check-visibility', 'css-has', 'css-container-queries', 'css-color-mix', 'css-oklch']
const OPTIONAL = ['css-field-sizing', 'css-highlights']

/** What a current browser answers to the CSS checks */
const CURRENT_CSS = new Set(['selector(:has(a))', 'container-type: inline-size', 'color: color-mix(in srgb, red 50%, blue)', 'color: oklch(50% 0.1 200)', 'field-sizing: content'])

const g = globalThis as unknown as Record<string, unknown>
const saved = new Map<string, PropertyDescriptor | undefined>()

/** Replaces a global for one test (restored in afterEach). */
function stubGlobal(name: string, value: unknown) {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}

/** A browser with every feature: the DOM classes this test runner lacks, and a `CSS` that knows the checked values. */
function currentBrowser(css: { without?: string[]; highlights?: boolean } = {}) {
  for (const name of ['WebSocket', 'ResizeObserver', 'IntersectionObserver']) if (typeof g[name] !== 'function') stubGlobal(name, class {})
  stubGlobal('Element', class {
    checkVisibility() {}
  })
  const known = new Set([...CURRENT_CSS].filter(item => !(css.without ?? []).includes(item)))
  stubGlobal('CSS', {
    supports: (property: string, value?: string) => known.has(value === undefined ? property : `${property}: ${value}`),
    ...(css.highlights === false ? {} : { highlights: new Map() }),
  })
}

afterEach(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete g[name]
  }
  saved.clear()
})

describe('FEATURE_CHECKS', () => {
  test('lists the required and the optional features of the issue, in that order, with unique ids', () => {
    expect(FEATURE_CHECKS.filter(c => c.required).map(c => c.id)).toEqual(REQUIRED)
    expect(FEATURE_CHECKS.filter(c => !c.required).map(c => c.id)).toEqual(OPTIONAL)
    expect(new Set(FEATURE_CHECKS.map(c => c.id)).size).toBe(FEATURE_CHECKS.length)
  })

  test('a current browser misses nothing', () => {
    currentBrowser()
    expect(missingFeatures()).toEqual({ required: [], optional: [] })
  })

  test.each([
    ['WebSocket', 'websocket'],
    ['ResizeObserver', 'resize-observer'],
    ['IntersectionObserver', 'intersection-observer'],
  ])('without %p: %p is missing and required', (name, id) => {
    currentBrowser()
    stubGlobal(name, undefined)
    expect(missingFeatures()).toEqual({ required: [id], optional: [] })
  })

  test('without crypto.randomUUID (a page outside a secure context)', () => {
    currentBrowser()
    stubGlobal('crypto', { getRandomValues: () => new Uint8Array(0) })
    expect(missingFeatures().required).toEqual(['crypto-random-uuid'])
  })

  test.each([
    [Array.prototype, 'at', 'array-at'],
    [Array.prototype, 'findLast', 'array-find-last'],
    [Object, 'hasOwn', 'object-has-own'],
    [Map, 'groupBy', 'map-group-by'],
    [Promise, 'withResolvers', 'promise-with-resolvers'],
    [AbortSignal, 'any', 'abort-signal-any'],
    [URL, 'parse', 'url-parse'],
    [Intl, 'Segmenter', 'intl-segmenter'],
  ] as const)('without %#: the language feature %p is missing', (owner, name, id) => {
    currentBrowser()
    const descriptor = Object.getOwnPropertyDescriptor(owner, name)!
    Object.defineProperty(owner, name, { value: undefined, configurable: true, writable: true })
    try {
      expect(missingFeatures().required).toEqual([id])
    } finally {
      Object.defineProperty(owner, name, descriptor)
    }
  })

  test('without checkVisibility', () => {
    currentBrowser()
    stubGlobal('Element', class {})
    expect(missingFeatures().required).toEqual(['check-visibility'])
  })

  test.each([
    ['selector(:has(a))', 'css-has'],
    ['container-type: inline-size', 'css-container-queries'],
    ['color: color-mix(in srgb, red 50%, blue)', 'css-color-mix'],
    ['color: oklch(50% 0.1 200)', 'css-oklch'],
  ])('CSS.supports(%p) false: %p is missing and required', (value, id) => {
    currentBrowser({ without: [value] })
    expect(missingFeatures()).toEqual({ required: [id], optional: [] })
  })

  test('without field-sizing or the highlight API only optional features are missing', () => {
    currentBrowser({ without: ['field-sizing: content'], highlights: false })
    expect(missingFeatures()).toEqual({ required: [], optional: ['css-field-sizing', 'css-highlights'] })
  })

  test('without any CSS object every CSS check fails, without throwing', () => {
    currentBrowser()
    stubGlobal('CSS', undefined)
    expect(missingFeatures()).toEqual({ required: ['css-has', 'css-container-queries', 'css-color-mix', 'css-oklch'], optional: OPTIONAL })
  })

  test('a CSS.supports that throws (an old engine that does not know selector()) fails the check', () => {
    currentBrowser()
    stubGlobal('CSS', { supports: () => { throw new SyntaxError('not supported') }, highlights: new Map() })
    expect(missingFeatures().required).toEqual(['css-has', 'css-container-queries', 'css-color-mix', 'css-oklch'])
  })
})

describe('missingFeatures', () => {
  test('takes its own list; a throwing or non-true test is missing, in the list order', () => {
    const checks: FeatureCheck[] = [
      { id: 'a', required: true, test: () => true },
      { id: 'b', required: false, test: () => { throw new Error('boom') } },
      { id: 'c', required: true, test: () => 1 as unknown as boolean },
      { id: 'd', required: true, test: () => false },
    ]
    expect(missingFeatures(checks)).toEqual({ required: ['c', 'd'], optional: ['b'] })
    expect(missingFeatures([])).toEqual({ required: [], optional: [] })
  })
})
