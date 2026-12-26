/**
 * Who works with the keyboard goes on from the button that they pressed (#1500). A button is locked while its press is
 * answered, and the browser takes the focus from what is locked: without `installFocusAfterLock` (main.tsx) the next
 * Tab started at the top of the window, or of the dialog.
 */
import { createServer } from 'node:net'
import { expect, test } from './support/fixtures'
import { setUpCustomEndpoint } from './support/custom-endpoint'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { openSettingsPage } from './support/settings-dialog'

let llm: FakeLlmServer
test.beforeEach(async () => { llm = await startFakeLlmServer({ reply: 'Hello from the fake model.' }) })
test.afterEach(async () => { await llm.close() })

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer()
  server.on('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number }
    server.close(() => resolve(port))
  })
})

test('a button that was locked while its press was answered has the focus again, unless the person went on', async ({ launch }) => {
  test.setTimeout(120_000)
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)

  await test.step('Settings, MCP Servers: read the list again', async () => {
    await openSettingsPage(window, 'MCP Servers')
    const refresh = window.getByRole('button', { name: 'Refresh servers' })
    await refresh.focus()
    await window.keyboard.press('Enter')
    await expect(refresh).toHaveAttribute('aria-busy', 'false')
    await expect(refresh).toBeEnabled()
    await expect(refresh).toBeFocused()
  })

  await test.step('Settings, Office add-ins: a new code, and one more, without going back to the button', async () => {
    await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Office add-ins', exact: true }).click()
    await window.getByRole('switch', { name: 'Turn on Office add-ins' }).click()
    const port = window.getByPlaceholder('47318')
    await port.fill(String(await freePort()))
    await window.getByRole('button', { name: 'Save' }).click()
    const code = window.getByTestId('office-pairing-code')
    const first = await code.textContent()
    const another = window.getByRole('button', { name: 'New code' })
    await another.focus()
    await window.keyboard.press('Enter')
    await expect(code).not.toHaveText(first!)
    await expect(another).toBeFocused()
    const second = await code.textContent()
    await window.keyboard.press('Enter')
    await expect(code).not.toHaveText(second!)
    await expect(another).toBeFocused()

    // whoever goes on into a field while the answer is on its way stays there
    const third = await code.textContent()
    await window.keyboard.press('Enter')
    await port.click()
    await expect(code).not.toHaveText(third!)
    await expect(another).toBeEnabled()
    await expect(port).toBeFocused()
  })
  expect(pageErrors).toEqual([])
})
