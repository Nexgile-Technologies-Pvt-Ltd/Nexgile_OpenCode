/**
 * Text PostgreSQL would refuse (PLT-10): NUL and unpaired UTF-16 surrogates become U+FFFD before an audit or activity
 * row is written, so a stray character in a user agent or a runner's title never drops the row (and with it the
 * change). Shared by sink.ts and activity.ts.
 */

const REPLACEMENT = '�'

/** NUL and unpaired UTF-16 surrogates become U+FFFD; PostgreSQL refuses both in `text` and `jsonb`. */
export function cleanText(value: string): string {
  // Fast path: no NUL and no surrogate code unit at all.
  if (!/[\u0000\uD800-\uDFFF]/.test(value)) return value
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    if (c === 0) {
      out += REPLACEMENT
    } else if (c >= 0xd800 && c <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value[i]! + value[i + 1]!
        i++
      } else {
        out += REPLACEMENT
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      out += REPLACEMENT
    } else {
      out += value[i]!
    }
  }
  return out
}

/** `cleanText` on every string of a JSON-like value, keys included; other values are kept. Depth is capped at 32. */
export function cleanValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return cleanText(value)
  if (depth > 32 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => cleanValue(v, depth + 1))
  if (value instanceof Date) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[cleanText(k)] = cleanValue(v, depth + 1)
  return out
}
