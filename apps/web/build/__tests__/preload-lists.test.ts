/** What is loaded later names the files that come with it, and none that the start of the app brought. */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { build } from 'vite'
import { filesOfStart, shortPreloadLists } from '../preload-lists'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'preload-lists-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const write = (at: string, files: Record<string, string>) => {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, at, file)), { recursive: true })
    writeFileSync(join(dir, at, file), text)
  }
}
/** Each file of a build of `page` with the names that its list holds, and the page as it is built. */
async function built(at: string, page: string, isShort: boolean): Promise<{ lists: Record<string, string[]>; html: string }> {
  const outDir = join(dir, at, isShort ? 'short' : 'long')
  await build({
    root: join(dir, at),
    configFile: false,
    logLevel: 'silent',
    plugins: isShort ? [shortPreloadLists()] : [],
    build: { outDir, minify: false, rollupOptions: { input: join(dir, at, page), output: { codeSplitting: { groups: [{ name: 'both', test: /both\.js$/ }] }, entryFileNames: '[name].js', chunkFileNames: '[name].js', assetFileNames: '[name][extname]' } } },
  })
  const lists = Object.fromEntries(readdirSync(outDir).filter((name) => name.endsWith('.js')).map((name) => {
    const list = /m\.f=\[(.*?)\]/.exec(readFileSync(join(outDir, name), 'utf8').replaceAll(/\s+/g, ''))?.[1] ?? ''
    return [name, [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]!).sort()]
  }))
  return { lists, html: readFileSync(join(outDir, page), 'utf8') }
}

test('a page that loads later names its own files and its stylesheet, and not those of the start', async () => {
  write('one', {
    'both.js': "export const both = ['both', window.a]\n",
    'index.html': '<script type="module" src="./main.js"></script>',
    'main.js': "import { both } from './both'\nconsole.log(both, () => import('./page'), () => import('./other'))\n",
    'page.js': "import { both } from './both'\nimport { part } from './part'\nimport './page.css'\nexport default [both, part]\n",
    'other.js': "import { both } from './both'\nimport { part } from './part'\nexport default [part, both, 'other']\n",
    'part.js': "export const part = ['part', window.b]\n",
    'page.css': 'p { color: blue }\n',
  })
  const long = await built('one', 'index.html', false)
  const short = await built('one', 'index.html', true)
  // The start is in Vite's own list: without that there would be nothing to take out
  expect(long.lists['index.js']).toEqual(expect.arrayContaining(['page.js', 'other.js', 'part.js', 'page.css']))
  const ofStart = long.lists['index.js']!.filter((file) => !['page.js', 'other.js', 'part.js', 'page.css'].includes(file))
  expect(ofStart.length).toBeGreaterThan(0)
  expect(short.lists['index.js']).toEqual(['other.js', 'page.css', 'page.js', 'part.js'])
  // What the page itself asks for first is the same
  expect(short.html).toBe(long.html)
  for (const file of ofStart) expect(short.html).toContain(file)
}, 60_000)

test('with two pages in a build, only what both start with is of the start', () => {
  const chunk = (fileName: string, imports: string[], isEntry = false) => ({ type: 'chunk' as const, fileName, imports, isEntry })
  const bundle = {
    'a.js': chunk('a.js', ['react.js', 'only-a.js'], true),
    'b.js': chunk('b.js', ['react.js'], true),
    'react.js': chunk('react.js', ['runtime.js', 'https://elsewhere.test/x.js']),
    // Two files that import each other
    'runtime.js': chunk('runtime.js', ['react.js']),
    'only-a.js': chunk('only-a.js', []),
    'later.js': chunk('later.js', ['react.js']),
    'look.css': { type: 'asset' as const },
  }
  expect([...filesOfStart(bundle)].sort()).toEqual(['react.js', 'runtime.js'])
  expect([...filesOfStart({ 'later.js': bundle['later.js'] })]).toEqual([])
})
