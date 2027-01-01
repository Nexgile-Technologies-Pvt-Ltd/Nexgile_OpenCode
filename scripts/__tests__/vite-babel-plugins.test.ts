/**
 * The Babel plugins that the web app's and the desktop app's Vite config name. A plugin that a package no longer has
 * stops the whole build, and the development server answers 500 for every file, while types and unit tests stay green
 * (jotai 3 moved its two plugins into a package of their own, `jotai-babel`). So the plugins run here on a small file.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { transformSync } from '@babel/core'
import { ATOMS_KEPT_TEXT } from '../../apps/web/build/guards'

const ROOT = join(import.meta.dir, '..', '..')
const CONFIGS = ['apps/web/vite.config.ts', 'apps/electron/vite.config.ts']

/** The names in the config's `babel: { plugins: […] }`, as text: loading a config would load every other plugin of the build. */
function babelPlugins(config: string): string[] {
  const text = readFileSync(join(ROOT, config), 'utf8')
  const list = /babel: \{\s*plugins: \[([\s\S]*?)\n\s*\],\n/.exec(text)?.[1] ?? ''
  return [...list.replace(/\/\/.*$/gm, '').matchAll(/^\s*\[?'([^']+)'/gm)].map(m => m[1]!)
}

// Babel puts a reader of stack traces of its own into the process at its first run and leaves it there. With one, Bun writes no trace for what is
// not an Error, and a file that loads Vite after this one (`watch-packages.test.ts`) stops with "First argument must be an Error object".
const { prepareStackTrace } = Error
afterAll(() => { Error.prepareStackTrace = prepareStackTrace })

describe('the Babel plugins of the Vite configs', () => {
  test.each(CONFIGS)('%s: each is there, and an atom keeps its name and its place when a file is loaded again', config => {
    const names = babelPlugins(config)
    expect(names).toHaveLength(2)
    const made = transformSync('import { atom } from "jotai"\nimport { atomFamily } from "jotai-family"\nconst countAtom = atom(0)\nexport const byIdAtom = atomFamily(id => atom(id))\n', {
      cwd: ROOT,
      filename: join(ROOT, 'atoms.ts'),
      babelrc: false,
      configFile: false,
      plugins: names.map(name => (name.endsWith('react-refresh') ? [name, { customAtomNames: ['atomFamily'] }] : name)),
    })!.code!
    expect(made).toContain('countAtom.debugLabel = "countAtom"')
    expect(made).toMatch(/const countAtom = globalThis\.jotaiAtomCache\.get\("[^"]*atoms\.ts\/countAtom", atom\(0\)\)/)
    // what the web build looks for, so that the plugin for the development server does not get into it
    expect(made).toContain(ATOMS_KEPT_TEXT)
    expect(made).toMatch(/byIdAtom = globalThis\.jotaiAtomCache\.get\("[^"]*atoms\.ts\/byIdAtom", atomFamily\(/)
  })
})
