/** No part of the Runtime waits for "now and five minutes" on the clock: after the clock is put right, it would be silent (#1467). */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')

test('whoever does something again and again pauses, and does not wait for a time of the clock', async () => {
  const waits: string[] = []
  let files = 0
  for (const folder of ['apps/agent-runtime/src', 'packages/agent-runtime/src']) {
    for await (const path of new Glob('**/*.ts').scan(join(ROOT, folder))) {
      if (/__tests__|testing[\\/]/.test(path)) continue
      files++
      const text = await Bun.file(join(ROOT, folder, path)).text()
      if (/waitUntil\(new Date\([\w.]*[cC]lock\.now\(\)/.test(text)) waits.push(`${folder}/${path}`)
    }
  }
  expect(waits).toEqual([])
  expect(files).toBeGreaterThan(200)
})
