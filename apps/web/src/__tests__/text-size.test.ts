/**
 * The text follows the size that the person set in the browser's settings. Spaces and breakpoints are in rem and follow
 * it already: with letters in px a person who asked for larger ones got the phone's layout, wide gaps and small letters.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')
const read = (file: string) => Bun.file(join(ROOT, file)).text()

test('the page starts at the size of the browser, and every size of the type scale is in rem', async () => {
  expect(await read('packages/ui/src/styles/base.css')).toMatch(/\n  html \{[^}]*font-size: 100%;/)
  for (const file of ['packages/ui/src/styles/tokens.css', 'apps/web/src/index.css']) {
    const sizes = [...(await read(file)).matchAll(/(--(?:fs|lh)-[a-z-]+):\s*([^;]+);/g)]
    expect(sizes.length).toBeGreaterThan(10)
    expect(sizes.filter(([, , value]) => !/^[\d.]+rem$/.test(value!)).map(([all]) => `${file}: ${all}`)).toEqual([])
  }
})

test('no page of the shell gives a text a size in px', async () => {
  const found: string[] = []
  for await (const file of new Bun.Glob('**/*.tsx').scan(join(ROOT, 'apps/web/src'))) {
    if (/(^|[\\/])__tests__[\\/]/.test(file)) continue
    const lines = (await read(`apps/web/src/${file}`)).split('\n')
    lines.forEach((line, i) => {
      if (/\btext-\[[\d.]+px\]/.test(line)) found.push(`${file}:${i + 1}`)
    })
  }
  expect(found).toEqual([])
})
