/**
 * Text that a person reads has a contrast of 4.5:1 on every ground of the web app: 65 % of the foreground is the palest
 * that has it. Paler is for marks that are hidden from a screen reader. (The scans in the browser tests find the rest.)
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..')

test('no text is paler than 65 % of the foreground', async () => {
  const pale: string[] = []
  for await (const file of new Bun.Glob('**/*.tsx').scan(SRC)) {
    if (file.includes('__tests__')) continue
    const lines = (await Bun.file(join(SRC, file)).text()).split('\n')
    lines.forEach((line, i) => {
      if ([...line.matchAll(/\btext-foreground\/(\d+)/g)].some(m => Number(m[1]) < 65) && !line.includes('aria-hidden')) pale.push(`${file}:${i + 1}`)
    })
  }
  expect(pale).toEqual([])
})
