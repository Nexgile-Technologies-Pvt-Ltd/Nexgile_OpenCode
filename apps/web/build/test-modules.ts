/**
 * The modules that a browser test puts into the page itself. Vite's server gives each file by its path; the build for the tests has
 * these as `tests/<name>.js` (`moduleForPage` in e2e/support/perf.ts).
 *
 * The entry of the app imports them lazily, in this build alone, and never calls it. As entries of their own they would move what
 * they share with the app into other files, and with it the order of the app's style sheets.
 */
import { basename, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { TESTS_MODE } from './guards'

const APP = resolve(__dirname, '..')
const MODULES = ['e2e/specs/support/sheet-with-text.tsx']
const NAMES = new Set(MODULES.map((file) => basename(file, '.tsx')))

export const testFileNames = (chunk: { name: string }): string => (NAMES.has(chunk.name) ? 'tests/[name].js' : 'assets/[name]-[hash].js')

export function testModules(): Plugin {
  return {
    name: 'nexgile:test-modules',
    apply: (_config, { command, mode }) => command === 'build' && mode === TESTS_MODE,
    transform(code, id) {
      if (id !== resolve(APP, 'src/main.tsx')) return null
      return { code: `${code}\nglobalThis.__testModules = [${MODULES.map((file) => `() => import(${JSON.stringify(resolve(APP, file))})`).join(', ')}]\n`, map: null }
    },
  }
}
