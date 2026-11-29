/**
 * Translations for text that becomes HTML (FND-08).
 *
 * `setupI18n` keeps `interpolation.escapeValue: false`, which is right for
 * React (it renders `t()` output as text) and wrong wherever the result is
 * parsed as HTML: an email body or any page a service renders. Such code
 * calls `tHtml`, which HTML-escapes every interpolation value before
 * translating, and never passes plain `t()` output to `innerHTML` or
 * `dangerouslySetInnerHTML` (`bun run lint:i18n:prefixes` reports that).
 */

/** A `t` function: i18next's `i18n.t`, a `useTranslation()` `t`, or a test double. */
export type TranslateFn = (key: string, options?: any) => unknown

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** Escapes `&`, `<`, `>`, `"` and `'` so the text is safe in HTML content and quoted attributes. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch)
}

/**
 * Options that i18next reads itself rather than inserting into the text.
 * They are passed through unchanged: escaping `count` would turn off plural
 * selection, and `context`, `lng` or `ns` select which string is used.
 * `defaultValue` is author-written text, like the locale string itself.
 */
const I18NEXT_OPTIONS = new Set([
  'context',
  'count',
  'defaultValue',
  'fallbackLng',
  'interpolation',
  'joinArrays',
  'keyPrefix',
  'lng',
  'lngs',
  'ns',
  'ordinal',
  'postProcess',
  'returnDetails',
  'returnObjects',
])

function escapeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return escapeHtml(value)
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date) return value
  if (seen.has(value)) return value
  seen.add(value)
  if (Array.isArray(value)) return value.map((item) => escapeValue(item, seen))
  // Nested values (`{{user.name}}`) are interpolated too.
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) out[k] = escapeValue(v, seen)
  return out
}

/**
 * Translates `key` for use as HTML: every interpolation value is
 * HTML-escaped, while the locale string's own markup is kept. Numbers,
 * booleans and dates are inserted as they are (they hold no markup).
 */
export function tHtml(t: TranslateFn, key: string, params: Record<string, unknown> = {}): string {
  const seen = new WeakSet<object>()
  const options: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(params)) {
    options[name] = I18NEXT_OPTIONS.has(name) ? value : escapeValue(value, seen)
  }
  // Values are escaped here; make sure i18next does not escape them a second time.
  const interpolation = (params.interpolation ?? {}) as Record<string, unknown>
  options.interpolation = { ...interpolation, escapeValue: false }
  return String(t(key, options))
}
