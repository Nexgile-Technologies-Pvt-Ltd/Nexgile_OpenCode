/** The styles for a contrast theme of the system (Windows): every app has them, and they use the person's colours only. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../../..')
const read = (file: string) => Bun.file(join(ROOT, file)).text()
const FILE = 'packages/ui/src/styles/forced-colors.css'
const WEB = 'apps/web/src/index.css'

test('each app that takes the tokens takes these styles too, and after them', async () => {
  const apps: string[] = []
  for await (const file of new Bun.Glob('{apps,packages}/*/src/**/*.css').scan(ROOT)) {
    if (file.includes('node_modules')) continue
    const imports = [...(await read(file)).matchAll(/^@import "([^"]+)"/gm)].map(([, name]) => name!.split('/').at(-1)!)
    if (!imports.includes('tokens.css')) continue
    apps.push(file.replaceAll('\\', '/'))
    if (apps.at(-1) === WEB) continue // behind all of its own styles: the next test
    expect(imports.indexOf('forced-colors.css'), file).toBeGreaterThan(Math.max(imports.indexOf('tokens.css'), imports.indexOf('base.css')))
  }
  expect(apps.sort()).toEqual(['apps/agent-console/src/style.css', 'apps/web/src/index.css', 'packages/app-ui/src/renderer/index.css', 'packages/ui/src/styles/index.css'])
})

test('the web app takes them behind its own styles, for a contrast theme alone: nobody else waits for them on the first page', async () => {
  const [main, seldom] = await Promise.all([read('apps/web/src/main.tsx'), read('apps/web/src/seldom-styles.ts')])
  expect(main).toContain("import './index.css'")
  expect(main).toContain('= installSeldomStyles()')
  const name = seldom.match(/^import (\w+) from '.*\/packages\/ui\/src\/styles\/forced-colors\.css\?url'$/m)?.[1]
  expect(seldom).toContain(`['(forced-colors: active)', ${name}]`)
  expect(seldom).toContain('document.head.append(...links)')
})

test('every token that it sets is one of tokens.css, and every colour is one of the system', async () => {
  const css = (await read(FILE)).replaceAll(/\/\*[\s\S]*?\*\//g, '')
  const tokens = new Set([...(await read('packages/ui/src/styles/tokens.css')).matchAll(/^\s*(--[a-z-]+):/gm)].map(([, name]) => name))
  const set = [...css.matchAll(/^\s*(--[a-z-]+):\s*([^;]+);/gm)]
  expect(set.length).toBeGreaterThan(20)
  expect(set.filter(([, name]) => !tokens.has(name!)).map(([, name]) => name)).toEqual([])
  const SYSTEM = /^(Canvas|CanvasText|LinkText|GrayText|ButtonText|ButtonFace|Highlight|HighlightText|currentColor|transparent)( !important)?$/
  const colors = [...css.matchAll(/(?:^|[\s;{])(?:--[a-z-]+|(?:background|border|outline)?-?color|background|(?:border|outline):[^;]*solid)\s*:?\s*([^;:{}]+);/gm)].map(([, value]) => value!.trim())
  expect(colors.length).toBeGreaterThan(40)
  expect(colors.filter((value) => !SYSTEM.test(value))).toEqual([])
})

/**
 * The browser takes the fill of a button away and leaves its words in the colour for that fill, on a box in the colour of the page: black on
 * black. Whoever writes words in such a colour says with `forced-color-adjust: none` that the fill stays (the tokens are system colours there).
 */
test('words in the colour that belongs on a filled area keep that area', async () => {
  /** The rule stands by itself in a block for contrast themes. */
  const OTHERWISE = ['[data-sonner-toast][data-type="error"]']
  const lost: string[] = []
  let count = 0
  for await (const file of new Bun.Glob('{apps,packages}/*/src/**/*.css').scan(ROOT)) {
    if (file.includes('node_modules') || file.replaceAll('\\', '/') === FILE) continue
    const css = (await read(file)).replaceAll(/\/\*[\s\S]*?\*\//g, '')
    for (const found of css.matchAll(/(?<![-\w])color:\s*var\(--(?:on-[a-z]+|background|surface-floating)\)/g)) {
      const start = opens(css, found.index)
      const selector = css.slice(Math.max(css.lastIndexOf('}', start), css.lastIndexOf(';', start), css.lastIndexOf('{', start - 1)) + 1, start).trim()
      if (OTHERWISE.includes(selector)) continue
      count++
      if (!/forced-color-adjust:\s*none/.test(css.slice(start, closes(css, found.index)))) lost.push(`${file}: ${selector}`)
    }
  }
  expect(count).toBeGreaterThan(20)
  expect(lost).toEqual([])
})

/** Where the block that a place stands in begins, and where it ends. */
function opens(css: string, at: number): number {
  for (let i = at - 1, inner = 0; i >= 0; i--) {
    if (css[i] === '}') inner++
    else if (css[i] === '{' && inner-- === 0) return i
  }
  return 0
}
function closes(css: string, at: number): number {
  for (let i = at, inner = 0; i < css.length; i++) {
    if (css[i] === '{') inner++
    else if (css[i] === '}' && inner-- === 0) return i
  }
  return css.length
}
