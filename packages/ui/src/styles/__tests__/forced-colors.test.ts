/** The styles for a contrast theme of the system (Windows): every app has them, and they use the person's colours only. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../../..')
const read = (file: string) => Bun.file(join(ROOT, file)).text()
const FILE = 'packages/ui/src/styles/forced-colors.css'

test('each app that takes the tokens takes these styles too, and after them', async () => {
  const apps: string[] = []
  for await (const file of new Bun.Glob('{apps,packages}/*/src/**/*.css').scan(ROOT)) {
    if (file.includes('node_modules')) continue
    const imports = [...(await read(file)).matchAll(/^@import "([^"]+)"/gm)].map(([, name]) => name!.split('/').at(-1)!)
    if (!imports.includes('tokens.css')) continue
    apps.push(file.replaceAll('\\', '/'))
    expect(imports.indexOf('forced-colors.css'), file).toBeGreaterThan(Math.max(imports.indexOf('tokens.css'), imports.indexOf('base.css')))
  }
  expect(apps.sort()).toEqual(['apps/agent-console/src/style.css', 'apps/web/src/index.css', 'packages/app-ui/src/renderer/index.css', 'packages/ui/src/styles/index.css'])
})

test('every token that it sets is one of tokens.css, and every colour is one of the system', async () => {
  const css = (await read(FILE)).replaceAll(/\/\*[\s\S]*?\*\//g, '')
  const tokens = new Set([...(await read('packages/ui/src/styles/tokens.css')).matchAll(/^\s*(--[a-z-]+):/gm)].map(([, name]) => name))
  const set = [...css.matchAll(/^\s*(--[a-z-]+):\s*([^;]+);/gm)]
  expect(set.length).toBeGreaterThan(20)
  expect(set.filter(([, name]) => !tokens.has(name!)).map(([, name]) => name)).toEqual([])
  const SYSTEM = /^(Canvas|CanvasText|LinkText|GrayText|ButtonText|ButtonFace|Highlight|HighlightText|transparent)$/
  const colors = [...css.matchAll(/(?:^|[\s;{])(?:--[a-z-]+|(?:background|border|outline)?-?color|background|(?:border|outline):[^;]*solid)\s*:?\s*([^;:{}]+);/gm)].map(([, value]) => value!.trim())
  expect(colors.length).toBeGreaterThan(40)
  expect(colors.filter((value) => !SYSTEM.test(value))).toEqual([])
})
