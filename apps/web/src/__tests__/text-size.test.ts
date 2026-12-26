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

/** Pictures of a document in a card: the letters belong to the picture, which has the card's size. */
const PICTURES = [
  'packages/ui/src/components/artifacts/gallery/ArtifactGalleryCard.tsx',
  'packages/ui/src/components/artifacts/gallery/FileGalleryCard.tsx',
]

// The workspace's own screens too (packages/app-ui, packages/ui): the side list kept 14 px beside a page of 24.
test.each(['apps/web/src', 'packages/app-ui/src', 'packages/ui/src'])('no text of %s has a size in px', async (folder) => {
  const found: string[] = []
  for await (const name of new Bun.Glob('**/*.{ts,tsx,css}').scan(join(ROOT, folder))) {
    const file = `${folder}/${name.replaceAll('\\', '/')}`
    if (/\/__tests__\//.test(file) || PICTURES.includes(file)) continue
    const inPx = file.endsWith('.css') ? /\bfont-size:\s*[\d.]+px/ : /\btext-\[[\d.]+px\]/
    const lines = (await read(file)).split('\n')
    lines.forEach((line, i) => {
      if (inPx.test(line)) found.push(`${file}:${i + 1}`)
    })
  }
  expect(found).toEqual([])
})
