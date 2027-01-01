/**
 * The browser feature check (WEB-12 step 2), run by `main.tsx` right after i18n starts.
 *
 * Required features are ones the shell or the shared screens cannot work without: when one is missing the tab shows
 * `UnsupportedBrowserPage` instead of the shell (the person may still continue). Optional ones have a fallback:
 * `field-sizing` (`useFieldSizingFallback`, step 3) and the CSS Custom Highlight API (`getCSSHighlights()` answers
 * undefined without it), so they never stop the app.
 *
 * A browser that cannot even parse the ES2022 bundle never gets here; the static notice in `index.html` covers it.
 */

export interface FeatureCheck {
  /** Stable id, shown in the unsupported page's details and sent in the `browser_unsupported` breadcrumb */
  id: string
  required: boolean
  test(): boolean
}

type Supports = (property: string, value?: string) => boolean

/** `CSS.supports`, false where there is no `CSS` object at all (a very old browser, or a test without a DOM) */
function cssSupports(property: string, value?: string): boolean {
  const css = (globalThis as { CSS?: { supports?: Supports } }).CSS
  if (!css || typeof css.supports !== 'function') return false
  return value === undefined ? css.supports(property) : css.supports(property, value)
}

const has = (name: string) => typeof (globalThis as Record<string, unknown>)[name] === 'function'

export const FEATURE_CHECKS: readonly FeatureCheck[] = [
  { id: 'websocket', required: true, test: () => has('WebSocket') },
  { id: 'resize-observer', required: true, test: () => has('ResizeObserver') },
  { id: 'intersection-observer', required: true, test: () => has('IntersectionObserver') },
  { id: 'crypto-random-uuid', required: true, test: () => typeof globalThis.crypto?.randomUUID === 'function' },
  { id: 'array-at', required: true, test: () => typeof Array.prototype.at === 'function' },
  { id: 'array-find-last', required: true, test: () => typeof Array.prototype.findLast === 'function' },
  { id: 'object-has-own', required: true, test: () => typeof Object.hasOwn === 'function' },
  // Chrome 117 to 126, Firefox 119 to 126, Safari 17.4 and 18: single pages and their workers call them without asking
  { id: 'map-group-by', required: true, test: () => typeof Map.groupBy === 'function' },
  { id: 'promise-with-resolvers', required: true, test: () => typeof Promise.withResolvers === 'function' },
  { id: 'abort-signal-any', required: true, test: () => typeof globalThis.AbortSignal?.any === 'function' },
  { id: 'url-parse', required: true, test: () => typeof globalThis.URL?.parse === 'function' },
  { id: 'intl-segmenter', required: true, test: () => typeof Intl.Segmenter === 'function' },
  { id: 'check-visibility', required: true, test: () => typeof globalThis.Element?.prototype.checkVisibility === 'function' },
  { id: 'css-has', required: true, test: () => cssSupports('selector(:has(a))') },
  { id: 'css-container-queries', required: true, test: () => cssSupports('container-type', 'inline-size') },
  { id: 'css-color-mix', required: true, test: () => cssSupports('color', 'color-mix(in srgb, red 50%, blue)') },
  { id: 'css-oklch', required: true, test: () => cssSupports('color', 'oklch(50% 0.1 200)') },
  { id: 'css-field-sizing', required: false, test: () => cssSupports('field-sizing', 'content') },
  { id: 'css-highlights', required: false, test: () => typeof globalThis.CSS === 'object' && globalThis.CSS !== null && 'highlights' in globalThis.CSS },
]

/** The ids of the checks that fail, required and optional apart, in the list's order. A check that throws fails. */
export function missingFeatures(checks: readonly FeatureCheck[] = FEATURE_CHECKS): { required: string[]; optional: string[] } {
  const missing = { required: [] as string[], optional: [] as string[] }
  for (const check of checks) {
    let present: boolean
    try {
      present = check.test() === true
    } catch {
      present = false
    }
    if (!present) (check.required ? missing.required : missing.optional).push(check.id)
  }
  return missing
}
