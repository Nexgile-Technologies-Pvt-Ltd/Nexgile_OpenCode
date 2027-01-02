/** In Chromium: a dialog that connects GitHub stays open when the platform refuses, with what somebody typed and the reason in it (`InstallButton.tsx`). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/install-refused-entry.tsx'))

describe.skipIf(fixture.isMissing)('a dialog that connects GitHub and is refused', () => {
  beforeAll(() => fixture.start(), 120_000)
  afterAll(() => fixture.stop(), 30_000)

  test('keeps the name of the account, says why, and can be sent again; opened once more it is new', async () => {
    await fixture.open(async (page) => {
      const open = page.getByRole('region', { name: 'Organisation' }).getByRole('button', { name: 'cloud.github.connectExisting' })
      const dialog = page.getByRole('dialog')
      const said = dialog.getByText('web.common.unexpected')
      await open.click()
      await dialog.getByRole('textbox').fill('octo-team')
      const send = dialog.getByRole('button', { name: 'cloud.github.team.continue' })
      await send.click()
      await said.waitFor()
      expect(await dialog.getByRole('textbox').inputValue()).toBe('octo-team')
      expect(await send.isEnabled()).toBe(true)
      await dialog.getByRole('button', { name: 'cloud.common.cancel' }).click()
      await dialog.waitFor({ state: 'detached' })
      expect(await page.getByText('web.common.unexpected').count()).toBe(0)
      await open.click()
      expect(await dialog.getByRole('textbox').inputValue()).toBe('')
      expect(await said.count()).toBe(0)
    })
  }, 60_000)

  test('in a personal space the two ways stay there too', async () => {
    await fixture.open(async (page) => {
      const dialog = page.getByRole('dialog')
      await page.getByRole('region', { name: 'Personal' }).getByRole('button', { name: 'cloud.github.connect' }).click()
      for (const way of ['cloud.github.connectPersonal', 'cloud.github.install']) {
        await dialog.getByRole('button', { name: way, exact: true }).click()
        await dialog.getByText('web.common.unexpected').waitFor()
        expect(await dialog.getByRole('button', { name: way, exact: true }).isEnabled()).toBe(true)
      }
    })
  }, 60_000)
})
