/**
 * Vite / Rollup rule that gives each locale file its own chunk (FND-08).
 *
 * The web app imports `en.json` statically through `setupI18n`, so without a
 * rule the 594 KB locale lands in the app's first script: every code change
 * would invalidate it and it would count against the script's size budget.
 * With this rule the build emits it as `locale-en-<hash>.js` (with Vite's
 * default `assets/[name]-[hash].js` chunk names), loaded in parallel through
 * a modulepreload link. Its hash changes only when the locale changes, so it
 * can be served with `Cache-Control: public, max-age=31536000, immutable`
 * like every hashed asset (see `./README.md`).
 *
 * Use it in `apps/web/vite.config.ts` (WEB-01):
 *
 * ```ts
 * import { localeChunk } from '@nexgile/shared/i18n/vite'
 * const locale = localeChunk()
 * export default defineConfig({
 *   build: { rollupOptions: { output: { manualChunks: (id) => locale(id) } } },
 * })
 * ```
 *
 * The desktop renderer does not use it: its build output stays as it is.
 */

/** Chunk name prefix: `en.json` becomes the chunk `locale-en`. */
export const LOCALE_CHUNK_PREFIX = 'locale-'

/** A locale file of `@nexgile/shared`, by real path (`packages/shared/...`) or package path (`@nexgile/shared/...`). */
const LOCALE_FILE = /(?:^|\/)(?:packages\/shared|@nexgile\/shared)\/src\/i18n\/locales\/([A-Za-z0-9-]+)\.json$/

/** The locale code of a module id, or `undefined` when the module is not one of the shared locale files. */
export function localeOfModuleId(id: string): string | undefined {
  // Rollup ids can carry a query (`?commonjs-proxy`) or a `\0` plugin prefix; Windows ids use backslashes.
  const path = id.replace(/^\0/, '').replace(/[?#].*$/, '').replace(/\\/g, '/')
  return LOCALE_FILE.exec(path)?.[1]
}

/**
 * A `build.rollupOptions.output.manualChunks` function that puts each shared
 * locale file in a chunk of its own (`locale-<code>`) and leaves every other
 * module to Rollup (returns `undefined`), so it composes with other rules:
 * `manualChunks: (id) => locale(id) ?? myOtherRule(id)`.
 */
export function localeChunk(): (id: string) => string | undefined {
  return (id) => {
    const code = localeOfModuleId(id)
    return code === undefined ? undefined : `${LOCALE_CHUNK_PREFIX}${code}`
  }
}
