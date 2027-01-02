/**
 * SAF-2: Studio's server runs the content checks with the code of the Runtime, and its image has only a part of that. Whatever `alone/` reaches
 * has to be in the image.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../../../../../..')
const RUNTIME = 'packages/agent-runtime'
const image = readFileSync(join(ROOT, 'infra/Dockerfile.api'), 'utf8')
const inImage = [...image.matchAll(new RegExp(`^COPY (${RUNTIME}/src/\\S+) (\\S+)$`, 'gm'))].map(([, from, to]) => ({ from: from!, to: to! }))

const code = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) }
/** Every file of the repository that the entries reach, and the packages of npm. `new URL('./x', import.meta.url)` counts: that is how a process and a model are named. */
function reached(entries: readonly string[]): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>()
  const packages = new Set<string>()
  const go = (file: string): void => {
    const name = relative(ROOT, file).replaceAll('\\', '/')
    if (files.has(name)) return
    if (!existsSync(file)) throw new Error(`${name} is not there`)
    files.add(name)
    if (!/\.tsx?$/.test(file)) return
    const text = readFileSync(file, 'utf8')
    for (const [, path] of text.matchAll(/new URL\('(\.[^']+)', import\.meta\.url\)/g)) go(resolve(dirname(file), path!))
    for (const { path } of code[file.endsWith('x') ? 'tsx' : 'ts'].scanImports(text)) {
      if (path.startsWith('.')) go(resolve(dirname(file), path))
      else if (path.startsWith('@nexgile/')) go(Bun.resolveSync(path, dirname(file)))
      else if (!path.startsWith('node:') && !path.startsWith('bun')) packages.add(path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/'))
    }
  }
  for (const entry of entries) go(join(ROOT, entry))
  return { files, packages }
}

describe.each([
  { entry: 'alone', reaches: ['meaning/worker.ts', 'meaning/model.bin', 'harm/model.bin', 'harm/second/model.bin', 'places/model.bin', 'checks.ts'], steps: [], store: [] },
  // CTL-13: a subject is asked of a model, whose answer is read as a step of an agent reads one. `saveable.ts` says which letters a text may hold and imports nothing
  { entry: 'messages', reaches: ['meaning/worker.ts', 'meaning/model.bin', 'checks.ts', 'topics-asked.ts'], steps: ['answer.ts', 'data-text.ts'], store: ['saveable.ts'] },
])('content-checks/$entry without the rest of the Runtime', ({ entry, reaches, steps, store }) => {
  const { files, packages } = reached([`${RUNTIME}/src/content-checks/${entry}/index.ts`])

  test('reach the finders and their models, so this test follows what a program loads', () => {
    for (const file of reaches) expect(files).toContain(`${RUNTIME}/src/content-checks/${file}`)
  })

  test('are in the image of Studio, each file at its place', () => {
    expect(inImage.length).toBeGreaterThan(0)
    for (const { from, to } of inImage) expect(to).toBe(from)
    const missing = [...files].filter((file) => file.startsWith(`${RUNTIME}/`) && !inImage.some(({ from }) => file.startsWith(`${from}/`)))
    expect(missing).toEqual([])
    expect(image).toContain('ln -s ../../packages/agent-runtime node_modules/@nexgile/agent-runtime')
  })

  test('need no database, no engine, no connector, and no package that Studio does not have', () => {
    expect([...files].filter((file) => file.startsWith(`${RUNTIME}/src/store/`))).toEqual(store.map((file) => `${RUNTIME}/src/store/${file}`))
    for (const folder of ['engine', 'gateway', 'connectors', 'record', 'models']) expect([...files].filter((file) => file.startsWith(`${RUNTIME}/src/${folder}/`))).toEqual([])
    expect([...files].filter((file) => file.startsWith(`${RUNTIME}/src/agent-step/`)).sort()).toEqual(steps.map((file) => `${RUNTIME}/src/agent-step/${file}`))
    const ofOthers = (name: string) => Object.keys((JSON.parse(readFileSync(join(ROOT, name, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {})
    const api = ofOthers('apps/platform-api')
    // what a package of this repository needs comes with that package
    const brought = new Set([...api, ...api.filter((name) => name.startsWith('@nexgile/')).flatMap((name) => ofOthers(`packages/${name.slice('@nexgile/'.length)}`))])
    expect([...packages].filter((name) => !brought.has(name))).toEqual([])
    const ours = new Set([...files].map((file) => file.split('/').slice(0, 2).join('/')).filter((folder) => folder !== RUNTIME))
    expect([...ours].filter((folder) => !brought.has(`@nexgile/${folder.split('/')[1]}`))).toEqual([])
  })
})
