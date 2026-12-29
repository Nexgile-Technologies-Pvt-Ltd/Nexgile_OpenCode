/** The icons of the web app in two files: those of the first page, and those that several others show. */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { ICON_GROUPS, ICONS_CHUNK, namedChunks, SHELL_ICONS_CHUNK } from '../icon-chunks'

const ROOT = resolve(import.meta.dir, '../../../..')
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'icon-chunks-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('a built page: one file with the icons that two parts share, and none of them in what the first page loads', async () => {
  const src = join(dir, 'apps/web/src')
  mkdirSync(src, { recursive: true })
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction')
  const files: Record<string, string> = {
    'main.ts': "import { Check } from 'lucide-react'\nimport { createElement } from 'react'\nimport { words } from './words'\nconsole.log(createElement(Check), words, [() => import('./one'), () => import('./two'), () => import('./three')])\n",
    'words.ts': "export const words = ['a', 'b']\n",
    'one.ts': "import { Check, Star, Sun, Moon } from 'lucide-react'\nexport default [Check, Star, Sun, Moon]\n",
    'two.ts': "import { Star, Sun } from 'lucide-react'\nexport default [Star, Sun]\n",
    'three.ts': "import { Sun } from 'lucide-react'\nexport default [Sun]\n",
  }
  for (const [file, text] of Object.entries(files)) writeFileSync(join(src, file), text)
  const outDir = join(dir, 'dist')
  await build({
    root: src,
    configFile: false,
    logLevel: 'silent',
    resolve: { preserveSymlinks: true },
    build: { outDir, minify: false, modulePreload: false, rollupOptions: { input: join(src, 'main.ts'), output: { codeSplitting: { groups: [namedChunks((id) => (/words\.ts$/.test(id) ? 'words' : undefined)), ...ICON_GROUPS] }, entryFileNames: '[name].mjs', chunkFileNames: '[name].mjs' } } },
  })
  const code = Object.fromEntries(readdirSync(outDir).filter((name) => name.endsWith('.mjs')).map((name) => [name, readFileSync(join(outDir, name), 'utf8')]))
  const holds = (name: string) => ['check', 'star', 'sun', 'moon'].filter((one) => new RegExp(`createLucideIcon\\("${one}"`).test(code[name]!))
  expect(holds(`${ICONS_CHUNK}.mjs`)).toEqual(['star', 'sun'])
  expect(holds(`${SHELL_ICONS_CHUNK}.mjs`)).toEqual(['check'])
  // each holds icons alone: whoever needs React does not load them for it
  for (const name of [ICONS_CHUNK, SHELL_ICONS_CHUNK]) expect(code[`${name}.mjs`]).not.toContain('node_modules/react/')
  expect(code['words.mjs']).toContain("'a'".replaceAll("'", '"'))
  expect(holds('one.mjs')).toEqual(['moon'])
  // what the first page loads: main and what it imports
  const first = new Set<string>()
  const waiting = ['main.mjs']
  while (waiting.length > 0) {
    const name = waiting.pop()!
    if (first.has(name)) continue
    first.add(name)
    for (const [, next] of code[name]!.matchAll(/^import[^'"]*["']\.\/([\w.-]+\.mjs)["']/gm)) waiting.push(next!)
  }
  expect(first.has(`${ICONS_CHUNK}.mjs`)).toBe(false)
  expect([...first].flatMap(holds)).toEqual(['check'])
}, 60_000)
