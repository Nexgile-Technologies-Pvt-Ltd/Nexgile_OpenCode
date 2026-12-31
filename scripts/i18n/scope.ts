/**
 * EVR-5: which texts of `en.json` are translated now, and where each one stands.
 *
 * Specs and Studio show English until their turn (docs/translations.md). So the texts are those that the web app can show outside their pages (what the modules name
 * that its entry reaches without going through `SPECS_BOUNDARIES` and `STUDIO_BOUNDARIES`, as the build splits them), those of the desktop app, of the emails and of
 * what the runner says. A text that no code names whole is translated unless it belongs to Specs or Studio.
 */
import { Glob } from 'bun'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { SPECS_BOUNDARIES, STUDIO_BOUNDARIES } from '../../apps/web/build/locale-split'
import { keysNamed, namedAs } from '../build/keys-in-code'

export const ROOT = resolve(import.meta.dir, '../..')
/** Read as they are: they have no pages of Specs or Studio, or only write emails. */
const WHOLE = ['apps/platform-api/src/notifications', 'apps/cloud-runner/src', 'apps/electron/src', 'packages/app-ui/src', 'packages/ui/src', 'packages/server-core/src', 'packages/shared/src', 'packages/browser-host/src']
const LATER_KEYS = /^(?:specs|studio)\./
/** 2,300 names and points of laws and standards. Only Studio shows them, and the settings of messages take the words for "how bad" from the same file. */
const NOT_NOW = /^studio\.contentRules\.sets\./
const isTest = (path: string) => /(?:^|\/)__tests__\/|\.(?:test|integration|isolated)\.tsx?$/.test(path)

export interface Scope {
  keys: Set<string>
  /** The file that names a key, for whoever translates it. */
  placeOf: Map<string, string>
}

/** The files of the repository that the web app's entry reaches, by static and lazy imports, without going through `stops`. */
function reached(root: string, entry: string, stops: readonly string[]): string[] {
  const seen = new Set<string>()
  const stack = [resolve(root, entry)]
  const imports = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) }
  while (stack.length > 0) {
    const path = stack.pop()!
    const own = `/${relative(root, path).replaceAll('\\', '/')}`
    if (seen.has(path) || own.includes('/node_modules/') || own.startsWith('/..') || !/\.tsx?$/.test(path) || stops.some((stop) => own.endsWith(stop))) continue
    seen.add(path)
    for (const { path: name } of imports[path.endsWith('x') ? 'tsx' : 'ts'].scanImports(readFileSync(path, 'utf8'))) {
      if (!/^(?:\.|@\/|@nexgile\/)/.test(name)) continue
      // Vite's `?worker` and `?raw` are no part of the name
      try { stack.push(Bun.resolveSync(name.replace(/\?.*$/, ''), dirname(path))) } catch { /* a virtual module of the build */ }
    }
  }
  return [...seen]
}

export function scopeOf(messages: Readonly<Record<string, string>>, root = ROOT): Scope {
  const paths = new Set(reached(root, 'apps/web/src/main.tsx', [...SPECS_BOUNDARIES, ...STUDIO_BOUNDARIES]))
  for (const folder of WHOLE) if (existsSync(resolve(root, folder))) for (const file of new Glob('**/*.{ts,tsx}').scanSync({ cwd: resolve(root, folder) })) paths.add(resolve(root, folder, file))
  const files = [...paths].map((path) => ({ path, own: relative(root, path).replaceAll('\\', '/') })).filter(({ own }) => !isTest(own) && !own.startsWith('packages/shared/src/i18n/'))
    // `specs.${action}` is the name of a right, and would name every text of Specs
    .map(({ path, own }) => ({ own, code: readFileSync(path, 'utf8').replace(/([`'"])(?:specs|studio)\.(?=\$\{|[`'"]\s*\+)/g, '$1') }))
  const isNamed = keysNamed(messages)(files.map(({ code }) => code))
  const all: string[] = []
  for (const file of new Glob('{apps/web,apps/platform-api,packages/platform-client}/src/**/*.{ts,tsx}').scanSync({ cwd: root })) if (!isTest(file)) all.push(readFileSync(resolve(root, file), 'utf8'))
  const isNamedLater = keysNamed(messages)(all)
  const keys = new Set(Object.keys(messages).filter((key) => !NOT_NOW.test(key) && (isNamed(key) || (!LATER_KEYS.test(key) && !isNamedLater(key)))))
  const bases = new Set([...keys].map(namedAs))
  const placeOf = new Map<string, string>()
  // a component says more about a text than a table of keys
  for (const { own, code } of files.sort((a, b) => Number(b.own.endsWith('x')) - Number(a.own.endsWith('x')) || a.own.localeCompare(b.own))) {
    for (const [, name] of code.matchAll(/['"`]([A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)+)['"`]/g)) if (bases.has(name!) && !placeOf.has(name!)) placeOf.set(name!, own.slice(own.lastIndexOf('/') + 1))
  }
  return { keys, placeOf }
}
