import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { latinOf } from '../letter-key'

test('the letter of a key: what stands on it, and on a keyboard of another script what stands there on ours', () => {
  const keys = [
    ['j', 'KeyJ', 'j'], ['J', 'KeyJ', 'j'],
    // German and French keyboards: their own letter counts, and not its place
    ['z', 'KeyY', 'z'], ['y', 'KeyZ', 'y'], ['a', 'KeyQ', 'a'],
    // Russian, Greek, Hebrew, Arabic
    ['о', 'KeyJ', 'j'], ['Т', 'KeyN', 'n'], ['ξ', 'KeyJ', 'j'], ['ח', 'KeyJ', 'j'], ['ى', 'KeyN', 'n'],
    // no letter
    ['é', 'Digit2', null], ['٣', 'KeyN', null], ['ArrowDown', 'ArrowDown', null], ['Dead', 'KeyN', null], ['?', 'Minus', null],
  ] as const
  for (const [key, code, letter] of keys) expect([key, latinOf({ key, code })]).toEqual([key, letter])
})

test('every shortcut with a letter also works on a keyboard of another script', async () => {
  const root = join(import.meta.dir, '../../../../..')
  const without: string[] = []
  for (const folder of ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src/renderer'])
    for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan(join(root, folder))) {
      if (file.includes('__tests__')) continue
      const text = await Bun.file(join(root, folder, file)).text()
      if (/\b(?:event|e|press)\.key(?:\.toLowerCase\(\))? [!=]== '[a-zA-Z]'/.test(text) && !/\.code\b|latinOf/.test(text)) without.push(`${folder}/${file}`)
    }
  expect(without).toEqual([])
})
