/**
 * Where a person lands after sign-in. platform-api never invents a destination: `returnTo` must be a local path of
 * the web app (plan conventions "Web routes": organisation pages are `/o/<orgSlug>/...`), otherwise the person goes
 * to `/` and the web app chooses. This stops open redirects through the sign-in.
 */
import { RETURN_TO_MAX_LENGTH } from '@nexgile/platform-client'

/**
 * `value` when it is a safe local path, else `/`. Safe means: starts with one `/` (not `//` or `/\`), has no scheme,
 * no backslash and no control or space characters anywhere (browsers strip or rewrite those, which can turn
 * `/\evil.example` or `/<tab>/evil.example` into another site), and is at most 2,048 characters.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > RETURN_TO_MAX_LENGTH) return '/'
  if (!value.startsWith('/') || value.startsWith('//')) return '/'
  if (/[\\\u0000- \u007f-\u009f\u2028\u2029]/.test(value)) return '/'
  // A path that a URL parser resolves to another origin is refused too (belt and braces for the rules above).
  try {
    const base = 'https://return-to.invalid'
    if (new URL(value, base).origin !== base) return '/'
  } catch {
    return '/'
  }
  return value
}
