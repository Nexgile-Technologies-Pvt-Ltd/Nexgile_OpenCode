/**
 * Text that a person reads has a contrast of 4.5:1 on every ground: 65 % of the foreground is the palest that has it.
 * Paler is for marks that are hidden from a screen reader. (The scans in the browser tests find the rest.) The shared
 * packages count as well: the review of an agent's changes said how many are left at 50 %.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')

test.each(['apps/web/src', 'packages/ui/src', 'packages/app-ui/src/renderer'])('no text of %s is paler than 65 %% of the foreground', async (folder) => {
  const pale: string[] = []
  let files = 0
  for await (const file of new Bun.Glob('**/*.tsx').scan(join(ROOT, folder))) {
    if (/(^|[\\/])(__tests__|playground)[\\/]/.test(file)) continue
    files++
    const lines = (await Bun.file(join(ROOT, folder, file)).text()).split('\n')
    lines.forEach((line, i) => {
      if ([...line.matchAll(/\btext-foreground\/(\d+)/g)].some(m => Number(m[1]) < 65) && !line.includes('aria-hidden')) pale.push(`${folder}/${file}:${i + 1}`)
    })
  }
  expect(pale).toEqual([])
  expect(files).toBeGreaterThan(50)
})
