import { expect, test } from './support/fixtures'
import { PROVIDER_FORM_TITLE } from './support/setup'

test('app zoom shortcuts work without a native menu and while typing', async ({ launch }) => {
  const { app, window, pageErrors } = await launch()
  await expect(window.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible()
  const nativeWindow = await app.browserWindow(window)
  const zoom = () => nativeWindow.evaluate(win => win.webContents.getZoomFactor())
  // CDP keyboard events bypass Electron's before-input-event. Send native input instead.
  const press = async (keyCode: string, shift = false) => nativeWindow.evaluate((win, { keyCode, shift, mac }) => {
    const modifiers = [mac ? 'meta' : 'control', ...(shift ? ['shift'] : [])]
    win.focus()
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }, { keyCode, shift, mac: process.platform === 'darwin' })

  // Keep focus in an editable field: zoom must not insert text or depend on renderer hotkeys.
  await window.getByTestId('api-provider').click()
  const search = window.getByPlaceholder('Search providers')
  await search.fill('OpenAI')
  await press('=')
  await expect.poll(zoom).toBe(1.1)
  await press('+', true)
  await expect.poll(zoom).toBe(1.2)
  await press('-')
  await expect.poll(zoom).toBe(1.1)
  await press('0')
  await expect.poll(zoom).toBe(1)
  await expect(search).toHaveValue('OpenAI')
  await window.keyboard.press('Escape')
  await expect(window.getByRole('menu')).toHaveCount(0)

  // Exercise Chromium's native Ctrl+wheel request rather than a synthetic DOM wheel event.
  if (process.platform !== 'darwin') {
    await nativeWindow.evaluate(win => {
      win.focus()
      win.webContents.sendInputEvent({ type: 'mouseWheel', x: 400, y: 300, deltaY: 120, wheelTicksY: 1, modifiers: ['control'] })
    })
    // Chromium can emit multiple zoom requests per wheel input on Windows.
    await expect.poll(zoom).toBeGreaterThan(1)
    const enlarged = await zoom()
    await nativeWindow.evaluate(win => {
      win.webContents.sendInputEvent({ type: 'mouseWheel', x: 400, y: 300, deltaY: -120, wheelTicksY: -1, modifiers: ['control'] })
    })
    await expect.poll(zoom).toBeLessThan(enlarged)
    await press('0')
    await expect.poll(zoom).toBe(1)
  }

  // Reset continues to honour the user's Appearance setting.
  await window.evaluate(() => (globalThis as unknown as {
    electronAPI: { setDefaultZoomLevel(level: number): Promise<number> }
  }).electronAPI.setDefaultZoomLevel(125))
  await press('-')
  await expect.poll(zoom).toBe(1.15)
  await press('0')
  await expect.poll(zoom).toBe(1.25)
  expect(pageErrors).toEqual([])
})
