/**
 * No page reads a module that takes something from Node. A browser has none of it: the whole page stays empty from the first `import { join } from 'node:path'` in a
 * module that it reads, however far away (#2305: one line in `packages/shared` closed every page of a workspace). `bun run check:app-ui-browser` shows the same by a
 * build, for the shared app alone; this one reads the imports only and takes seconds, for every page.
 *
 * A module of `packages/shared` that pages and the runner both read keeps to what both have. What needs Node goes into a module of its own, as `agent-view.ts` beside
 * `command-env.ts`.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../..')
/** Where each of them begins: the web app, the desktop app's window, the Console of a Runtime. */
const PAGES = ['apps/web/src/main.tsx', 'packages/app-ui/src/renderer/main.tsx', 'apps/agent-console/src/main.tsx']
/** As in `apps/web/vite.config.ts`. */
const NAMES: readonly (readonly [string, string])[] = [['@web/', 'apps/web/src/'], ['@config/', 'packages/shared/src/config/'], ['@/', 'packages/app-ui/src/renderer/']]
const WORKER = /new URL\(\s*['"](\.[^'"]+\.tsx?)['"],\s*import\.meta\.url\s*\)/g

const readers = { ts: new Bun.Transpiler({ loader: 'ts', trimUnusedImports: true }), tsx: new Bun.Transpiler({ loader: 'tsx', trimUnusedImports: true }) }
const sourceOf = (path: string): string | null => ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map(end => path + end).find(file => existsSync(file) && statSync(file).isFile()) ?? null

/** Everything that a page reads of ours, and each way from it to something of Node. */
function readByPage(root: string, page: string): { modules: number; ofNode: string[]; notFound: string[] } {
  const readBy = new Map<string, string | null>([[join(root, page), null]])
  const ofNode: string[] = []
  const notFound: string[] = []
  const way = (file: string | null): string => (file === null ? '' : ` <- ${relative(root, file).replaceAll('\\', '/')}${way(readBy.get(file) ?? null)}`)
  for (const file of readBy.keys()) {
    if (!/\.tsx?$/.test(file) || file.includes('node_modules')) continue
    const text = readFileSync(file, 'utf8')
    const names = [...readers[file.endsWith('x') ? 'tsx' : 'ts'].scan(text).imports.map(({ path }) => path.replace(/\?.*$/, '')), ...[...text.matchAll(WORKER)].map(([, path]) => path!)]
    for (const name of names) {
      const own = NAMES.find(([start]) => name.startsWith(start))
      let to: string | null = null
      if (isBuiltin(name)) ofNode.push(name + way(file))
      else if (own) to = sourceOf(join(root, own[1], name.slice(own[0].length)))
      else if (name.startsWith('.')) to = sourceOf(join(dirname(file), name))
      else if (name.startsWith('@nexgile/')) to = Bun.resolveSync(name, dirname(file))
      else continue
      if (to === null && !isBuiltin(name)) notFound.push(name + way(file))
      else if (to !== null && !readBy.has(to)) readBy.set(to, file)
    }
  }
  return { modules: readBy.size, ofNode, notFound }
}

for (const page of PAGES) {
  it(`${page} reads nothing of Node`, () => {
    const { modules, ofNode, notFound } = readByPage(ROOT, page)
    expect(ofNode).toEqual([])
    expect(notFound).toEqual([])
    expect(modules).toBeGreaterThan(100)
  }, 60_000)
}

let made = ''
beforeAll(() => { made = mkdtempSync(join(tmpdir(), 'nexgile-pages-')) })
afterAll(() => rmSync(made, { recursive: true, force: true }))

it('finds it three modules away, in a part that loads later and in a worker, and not where only a type is taken', () => {
  const put = (name: string, text: string): void => { mkdirSync(dirname(join(made, name)), { recursive: true }); writeFileSync(join(made, name), text) }
  put('apps/web/src/main.tsx', "import { a } from '@web/a'\nimport type { Stats } from 'node:fs'\nimport { Dirent } from 'node:fs'\nexport const use = (one: Stats | Dirent) => [a, one, import('./later'), new Worker(new URL('./worker.ts', import.meta.url))]\n")
  put('apps/web/src/a.ts', "export { b as a } from '@/b'\n")
  put('packages/app-ui/src/renderer/b.ts', "import { delimiter } from 'path'\nexport const b = delimiter\n")
  put('apps/web/src/later/index.ts', "import * as os from 'node:os'\nexport const later = os.EOL\n")
  put('apps/web/src/worker.ts', "import './gone'\nimport { readFileSync } from 'node:fs'\nreadFileSync('x')\n")
  const { ofNode, notFound } = readByPage(made, 'apps/web/src/main.tsx')
  expect(ofNode.sort()).toEqual([
    'node:fs <- apps/web/src/worker.ts <- apps/web/src/main.tsx',
    'node:os <- apps/web/src/later/index.ts <- apps/web/src/main.tsx',
    'path <- packages/app-ui/src/renderer/b.ts <- apps/web/src/a.ts <- apps/web/src/main.tsx',
  ])
  expect(notFound).toEqual(['./gone <- apps/web/src/worker.ts <- apps/web/src/main.tsx'])
})
