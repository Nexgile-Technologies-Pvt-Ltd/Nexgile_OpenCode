/** Changes by hand (SHW-5) without a browser: where an element comes from in the code, the names that a project has for its values, and when two values are the same. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { designTokens, pixels } from '../design-tokens'
import { isSameValue } from '../page-editor'
import { originalPlace, placeFrom, projectPath } from '../source-place'

const dirs: string[] = []
function project(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), 'page-edits-'))
  dirs.push(folder)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  return folder
}
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }) })
const none = async () => null

describe('the place in the code', () => {
  const folder = project({ 'src/Basket.tsx': '', 'src/übersicht/Größe.vue': '', 'node_modules/ui/Button.js': '' })

  test('only files of the project, by the name that the project has for them', () => {
    // `/C:/Users/…` on Windows
    const asAddress = pathToFileURL(folder).pathname
    for (const [name, path] of [
      [`${folder}/src/Basket.tsx`, 'src/Basket.tsx'], ['/src/Basket.tsx?t=17', 'src/Basket.tsx'], ['webpack-internal:///(app-pages-browser)/./src/Basket.tsx', 'src/Basket.tsx'],
      ['webpack://shop/./src/Basket.tsx', 'src/Basket.tsx'], [`file://${asAddress}/src/Basket.tsx`, 'src/Basket.tsx'], [`/@fs${asAddress}/src/Basket.tsx`, 'src/Basket.tsx'], ['/src/%C3%BCbersicht/Gr%C3%B6%C3%9Fe.vue', 'src/übersicht/Größe.vue'],
      ['/etc/passwd', null], ['../../../../etc/hosts.txt', null], ['/src/Missing.tsx', null], [`${folder}/node_modules/ui/Button.js`, null], ['src/a\nb.tsx', null], ['', null], ['src', null],
    ] as const) expect([name, projectPath(name, folder)]).toEqual([name, path])
    expect(projectPath('./src/Any.tsx', null)).toBe('src/Any.tsx')
    expect(projectPath('/home/somebody/Any.tsx', null)).toBeNull()
  })

  test('what React, Vue and attributes say; a line that is none is left out', async () => {
    expect(await placeFrom({ file: `${folder}/src/Basket.tsx`, line: 42, column: 7, component: 'Basket' }, { folder, fetchText: none })).toEqual({ file: 'src/Basket.tsx', line: 42, column: 7, component: 'Basket' })
    expect(await placeFrom({ file: '/src/Basket.tsx', line: -1, column: 3 }, { folder, fetchText: none })).toEqual({ file: 'src/Basket.tsx' })
    for (const nothing of [null, 'x', {}, { component: 'Basket' }, { file: '/etc/passwd', line: 1 }, { stack: 'Error' }]) expect(await placeFrom(nothing, { folder, fetchText: none })).toBeUndefined()
  })

  test('React 19: the first frame that is the project\'s, through the map of its script', async () => {
    // Line 1, column 1 of the script is line 42, column 5 of Basket.tsx
    const map = { sources: ['Basket.tsx'], mappings: 'AAyCI' }
    const script = `x\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}`
    const stack = 'Error: react-stack-top-frame\n    at exports.jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=1:2:3)\n    at Basket (http://localhost:5173/src/Basket.tsx?t=9:1:1)\n    at Object.react_stack_bottom_frame (http://localhost:5173/node_modules/.vite/deps/react-dom_client.js:1:1)'
    const asked: string[] = []
    const fetchText = async (url: string) => { asked.push(url); return script }
    expect(await placeFrom({ stack, component: 'Basket' }, { folder, fetchText })).toEqual({ file: 'src/Basket.tsx', line: 42, column: 5, component: 'Basket' })
    expect(asked).toEqual(['http://localhost:5173/src/Basket.tsx?t=9'])
    // No map to read: the script's own name is still a place, without a line that would be wrong
    expect(await placeFrom({ stack, component: 'Basket' }, { folder, fetchText: none })).toEqual({ file: 'src/Basket.tsx', component: 'Basket' })
  })

  test('a map in parts, one with other letters, and one without the line', () => {
    const map = { sections: [{ offset: { line: 0, column: 0 }, map: { sources: ['a.ts'], mappings: 'AAAA' } }, { offset: { line: 10, column: 0 }, map: { sources: ['b.ts'], sourceRoot: 'src/', mappings: 'AAAA;AACA' } }] }
    expect(originalPlace(map, 12, 4)).toEqual({ file: 'src/b.ts', line: 2, column: 1 })
    expect(originalPlace(map, 3, 1)).toBeNull()
    expect(originalPlace({ sources: ['a.ts'], mappings: 'A!' }, 1, 1)).toBeNull()
    expect(originalPlace({ sources: [], mappings: '' }, 5, 1)).toBeNull()
  })
})

describe('the names of a project', () => {
  test('its own come first, then the scale of the Tailwind that is installed, each once', () => {
    const folder = project({
      'src/tokens.css': ':root { --color-brand: #00897b; --radius: 8px; --space-row: 12px }',
      'node_modules/tailwindcss/theme.css': '@theme default { --color-teal-600: oklch(60% 0.118 184.704); --color-brand: #000; --text-sm: 0.875rem; --text-sm--line-height: 1.4; --spacing: 0.25rem; --radius-lg: 0.5rem }',
    })
    const tokens = designTokens(folder)
    expect(tokens.filter(token => token.name === 'brand')).toEqual([{ name: 'brand', kind: 'colour', value: '#00897b' }])
    expect(tokens).toContainEqual({ name: 'teal-600', kind: 'colour', value: 'oklch(60% 0.118 184.704)', isScale: true })
    expect(tokens).toContainEqual({ name: 'text-sm', kind: 'type', value: '14px', isScale: true })
    expect(tokens).toContainEqual({ name: 'spacing-1.5', kind: 'spacing', value: '6px', isScale: true })
    expect(tokens).toContainEqual({ name: 'rounded-lg', kind: 'radius', value: '8px', isScale: true })
    expect(tokens.some(token => token.name.includes('line-height'))).toBe(false)
  })

  test('Tailwind 3, in a package of a repository of several; its files are read and never run', () => {
    const folder = project({
      'apps/shop/package.json': '{}',
      'apps/shop/node_modules/tailwindcss/lib/public/colors.js': 'throw new Error("run")\nconst _default = { inherit: "inherit", black: "#000", teal: { 600: "#0d9488" } };',
      'apps/shop/node_modules/tailwindcss/stubs/config.full.js': 'module.exports = { theme: { fontSize: { sm: ["0.875rem", { lineHeight: "1.25rem" }] }, spacing: { px: "1px", 2.5: "0.625rem" }, borderRadius: { DEFAULT: "0.25rem", lg: "0.5rem" }, colors: ({ colors }) => ({}) } }',
    })
    const tokens = designTokens(folder)
    expect(tokens.map(token => `${token.name} ${token.value}`)).toEqual(['black #000', 'teal-600 #0d9488', 'text-sm 14px', 'spacing-px 1px', 'spacing-2.5 10px', 'rounded 4px', 'rounded-lg 8px'])
    expect(designTokens(null)).toEqual([])
    expect(designTokens('/not/there')).toEqual([])
  })

  test('lengths in pixels', () => {
    for (const [value, is] of [['1rem', '16px'], ['0.875rem', '14px'], ['12px', '12px'], ['0', '0px'], ['50%', null], ['auto', null], ['calc(1rem + 2px)', null]] as const) expect([value, pixels(value)]).toEqual([value, is])
  })
})

test('a rounding is no difference, a step is one', () => {
  for (const [a, b, is] of [
    ['#00897b', '#00897B', true], ['#00897b', '#01887b', true], ['#00897b', '#00897b80', false], ['#00897b', '#00997b', false], ['14px', '14.4px', true], ['14px', '15px', false],
    ['12px 12px', '12px', false], ['Pay', 'Pay', true], ['Pay', 'pay', false], ['auto', 'auto', true], ['700', '600', false],
  ] as const) expect([a, b, isSameValue(a, b)]).toEqual([a, b, is])
})
