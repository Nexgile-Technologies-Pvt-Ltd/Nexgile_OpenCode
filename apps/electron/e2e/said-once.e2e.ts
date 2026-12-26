/**
 * What the window had said, such as an error, is not read out again each time a dialog or a menu closes (#1712): Chromium takes what is behind
 * a dialog away from a screen reader, and all of it was new when it came back. `packages/ui/src/lib/__tests__/silence-behind.browser.test.ts`
 * has every case; here is that the app starts it.
 */
import { expect, test } from './support/fixtures'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { setUpCustomEndpoint } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'

let llm: FakeLlmServer
test.beforeEach(async () => { llm = await startFakeLlmServer({ reply: 'Hello from the fake model.' }) })
test.afterEach(async () => { await llm.close() })

test('an error in the window is silent after a dialog and after a menu, until it says something else', async ({ launch }) => {
  test.setTimeout(120_000)
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  await window.locator('#root > *').first().evaluate((place) => {
    const error = document.createElement('p')
    error.dataset.testid = 'an-error'
    error.setAttribute('role', 'alert')
    error.textContent = 'The list could not be read.'
    place.append(error)
  })
  const error = window.getByTestId('an-error')
  await expect(error).not.toHaveAttribute('aria-live')

  await openSettingsPage(window, 'Appearance')
  await expect(error).toHaveAttribute('aria-live', 'off')
  await closeSettings(window)
  await expect(error).toHaveAttribute('aria-live', 'off')
  // whoever goes through the window finds it as before
  await expect(error).toHaveRole('alert')

  await error.evaluate((place) => { place.textContent = 'The list could not be read a second time.' })
  await expect(error).not.toHaveAttribute('aria-live')

  await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
  await expect(window.getByRole('menu')).toBeVisible()
  await expect(error).toHaveAttribute('aria-live', 'off')
  await window.keyboard.press('Escape')
  await expect(window.getByRole('menu')).toBeHidden()
  await expect(error).toHaveAttribute('aria-live', 'off')
  expect(pageErrors).toEqual([])
})
