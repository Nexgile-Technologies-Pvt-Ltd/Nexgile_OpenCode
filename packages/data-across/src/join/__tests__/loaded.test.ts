/** What a program gets with `@nexgile/data-across/join`, as long as it asks nothing: no process and no DuckDB. And whatever that reaches is in the image of the server. */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../../../../..')
const HERE = 'packages/data-across/src/join'
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const code = new Bun.Transpiler({ loader: 'ts' })
const files = new Set<string>()
const packages = new Set<string>()
const go = (file: string): void => {
  const name = relative(ROOT, file).replaceAll('\\', '/')
  if (files.has(name)) return
  files.add(name)
  const text = readFileSync(file, 'utf8')
  // the programs that it starts
  for (const [, path] of text.matchAll(/new URL\('(\.[^']+)', import\.meta\.url\)/g)) go(resolve(dirname(file), path!))
  for (const { path } of code.scanImports(text)) {
    if (path.startsWith('.')) go(resolve(dirname(file), path))
    else if (path.startsWith('@nexgile/')) go(Bun.resolveSync(path, dirname(file)))
    else if (!path.startsWith('node:') && !path.startsWith('bun')) packages.add(path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/'))
  }
}
go(join(ROOT, HERE, 'index.ts'))

describe('what a program gets with it', () => {
  test('a program that loads it and asks nothing has no process more, and DuckDB is not in it', async () => {
    const program = `
      const { askClosed, putTogether, closedProcess } = await import(${JSON.stringify(join(import.meta.dir, '../index.ts'))})
      await Bun.sleep(300)
      const { readFileSync, readdirSync, existsSync } = await import('node:fs')
      const children = existsSync('/proc/self/task') ? readdirSync('/proc/self/task').flatMap((one) => { try { return readFileSync('/proc/self/task/' + one + '/children', 'utf8').trim().split(' ').filter(Boolean) } catch { return [] } }) : []
      const libraries = existsSync('/proc/self/maps') ? readFileSync('/proc/self/maps', 'utf8').match(/duckdb/g) ?? [] : []
      console.log(JSON.stringify({ gives: [askClosed, putTogether, closedProcess].map((one) => typeof one), children, libraries, loaded: Object.keys(require.cache).filter((one) => one.includes('@duckdb')) }))`
    const run = Bun.spawn([process.execPath, '-e', program], { stdout: 'pipe', stderr: 'pipe' })
    const [said, wrong] = await Promise.all([run.stdout.text(), run.stderr.text()])
    expect(wrong).toBe('')
    expect(JSON.parse(said)).toEqual({ gives: ['function', 'function', 'function'], children: [], libraries: [], loaded: [] })
  }, 30_000)

  test('follows what it loads and what it starts', () => {
    expect([...files]).toEqual(expect.arrayContaining([`${HERE}/child.ts`, `${HERE}/lock.ts`, 'packages/agent-runtime/src/own-process/talk.ts', 'packages/agent-ontology/src/questions/write.ts']))
    expect([...packages]).toContain('@duckdb/node-api')
  })

  // the folder of the images is not in an image, and these tests run there too
  test.skipIf(!existsSync(join(ROOT, 'infra/Dockerfile.api')))('all of it is in the image of the server, which has only a part of the Runtime', () => {
    const inImage = [...read('infra/Dockerfile.api').matchAll(/^COPY (packages\/\S+) (\S+)$/gm)].filter(([, from, to]) => from === to).map(([, from]) => from!)
    expect([...files].filter((file) => !inImage.some((from) => file.startsWith(`${from}/`)))).toEqual([])
    const named = (name: string) => Object.keys((JSON.parse(read(`${name}/package.json`)) as { dependencies?: Record<string, string> }).dependencies ?? {})
    const ours = new Set([...files].map((file) => file.split('/').slice(0, 2).join('/')))
    // of the Runtime it needs `own-process` alone, which loads no package
    ours.delete('packages/agent-runtime')
    const brought = new Set([...ours].flatMap(named))
    expect([...packages].filter((name) => !brought.has(name))).toEqual([])
    expect(named('apps/platform-api')).toContain('@nexgile/data-across')
    expect(named('packages/agent-runtime')).toContain('@nexgile/data-across')
  })
})
