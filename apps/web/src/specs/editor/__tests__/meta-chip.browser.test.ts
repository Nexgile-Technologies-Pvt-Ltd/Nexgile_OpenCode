/** The chip of a task's meta line, in Chromium: what a person types in its field is what the file says. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/meta-chip-entry.ts'))

describe.skipIf(fixture.isMissing)('the chip of a meta line', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const stored = (page: Page) => page.evaluate(() => (window as unknown as { stored(): string }).stored())
  const type = async (page: Page, key: string, value: string, end: 'Enter' | 'Escape') => {
    const line = page.locator(`[data-meta-key="${key}"]`).last()
    await line.locator('[data-meta-chip]').click()
    await line.locator('input').fill(value)
    await line.locator('input').press(end)
  }

  test('a new value is written, an emptied line goes and leaves its task as it is, Escape changes nothing', async () => {
    await fixture.open(async (page) => {
      await type(page, 'Requirements', '1.2, 1.3', 'Enter')
      await type(page, 'Depends', '  ', 'Escape')
      expect(await stored(page)).toContain('- [ ] 2. Read the table\n  - _Requirements: 1.2, 1.3_\n  - _Depends: 1_')
      await type(page, 'Depends', '  ', 'Enter')
      expect(await stored(page)).toContain('- [ ] 1. Create the table\n  - _Requirements: 1.1_\n- [ ] 2. Read the table\n  - _Requirements: 1.2, 1.3_')
      expect(await stored(page)).not.toContain('Depends')
    })
  }, 60_000)
})
