/**
 * What the programs of a workspace load at their start, and do not need. A small workspace has 2 GB for the runner, a program for each agent and the apps of a
 * person, so what one of them holds for nothing is missing for an agent. Both lines here were so for weeks, and nobody saw it:
 *
 * - The whole API. `@nexgile/platform-client` describes each route and each answer: 8,000 schemas, 110 MB and 1.5 seconds. Code of the runner imports a schema
 *   or a limit from its own file (`@nexgile/platform-client/schemas/tunnels`), and what the workspace's own routes need from `/internal`.
 * - All texts of the app. Nobody reads them here: 30 MB in the runner, and 60 MB in each agent. Shared code that wants to know whether texts are there asks
 *   `@nexgile/shared/i18n/instance`, and which languages there are `i18n/languages`.
 *
 * A type costs nothing. What is loaded later with `import()` is not looked at, except in the files of the runner itself.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { Glob } from 'bun'

const ROOT = resolve(import.meta.dir, '../../../..')
const TOO_MUCH = ['packages/platform-client/src/index.ts', 'packages/platform-client/src/routes.ts', 'packages/shared/src/i18n/registry.ts', 'packages/shared/src/i18n/locales/en.json']

const code = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) }
const nameOf = (file: string) => relative(ROOT, file).replaceAll('\\', '/')

/** Each file of ours that is loaded with the entries, and the one that brought it. */
function loadedWith(entries: readonly string[]): Map<string, string | null> {
  const broughtBy = new Map<string, string | null>(entries.map((entry) => [nameOf(join(ROOT, entry)), null]))
  for (const name of broughtBy.keys()) {
    const file = join(ROOT, name)
    if (!/\.tsx?$/.test(name) || !existsSync(file)) continue
    for (const { path, kind } of code[name.endsWith('x') ? 'tsx' : 'ts'].scanImports(readFileSync(file, 'utf8').replace(/^#!.*/, ''))) {
      if (kind === 'dynamic-import' || (!path.startsWith('.') && !path.startsWith('@nexgile/'))) continue
      const found = nameOf(Bun.resolveSync(path, dirname(file)))
      if (!broughtBy.has(found)) broughtBy.set(found, name)
    }
  }
  return broughtBy
}

/** From the program to the file: what to look at when a line here is red. */
function wayTo(file: string, broughtBy: ReadonlyMap<string, string | null>): string[] {
  const way: string[] = []
  for (let at: string | null | undefined = broughtBy.has(file) ? file : null; at; at = broughtBy.get(at)) way.unshift(at)
  return way
}

const runner = [...new Glob('apps/cloud-runner/src/**/*.ts').scanSync(ROOT)].map((file) => file.replaceAll('\\', '/')).filter((file) => !file.includes('/__tests__/') && !/\.test(-[a-z]+)?\.ts$/.test(file))

describe.each([
  { program: 'the runner', entries: runner, reaches: ['packages/server-core/src/handlers/rpc/index.ts', 'packages/shared/src/config/validators.ts', 'packages/platform-client/src/internal/index.ts'] },
  { program: 'an agent', entries: ['packages/pi-agent-server/src/index.ts'], reaches: ['packages/shared/src/config/validators.ts'] },
])('$program', ({ entries, reaches }) => {
  const broughtBy = loadedWith(entries)

  test('is followed to what it loads', () => {
    for (const file of reaches) expect([...broughtBy.keys()]).toContain(file)
  })

  test.each(TOO_MUCH)('does not load %s', (file) => {
    expect(existsSync(join(ROOT, file))).toBe(true)
    expect(wayTo(file, broughtBy)).toEqual([])
  })
})
