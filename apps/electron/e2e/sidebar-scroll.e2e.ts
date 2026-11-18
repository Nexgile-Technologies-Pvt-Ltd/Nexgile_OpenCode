/**
 * The left sidebar scrolls as one list from New down (New … More, then Pinned and Recents), under
 * its title row. The title row has no hairline while New is at the top; once the list is scrolled
 * a hairline closes it. The scrollbar (the thin system one, not faded at its end) runs down from the
 * top against the divider beside the sidebar, and the sidebar's resize grab starts at that divider,
 * so both the scrollbar and resizing stay reachable.
 */
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { transcriptMessage } from './support/setup'

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('the sidebar scrolls from New down, with a hairline under the title row once scrolled', async ({ launch }) => {
  test.setTimeout(120_000)
  llm = await startFakeLlmServer({ reply: 'Done.' })
  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl)
  // New … More and the history do not fit: the window at its least height (600px), zoomed in, and
  // wide enough to keep its sidebar (914 CSS px; under 768 the app goes compact)
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!
    win.setSize(1600, 600)
    win.webContents.setZoomFactor(1.75)
  })

  const list = window.locator('[data-sidebar-scroll]')
  const look = () => list.evaluate((el) => {
    const slot = el.closest('[data-panel-role="sidebar"]')!
    const handle = document.querySelector('[data-shell-resize-handle="left"]')!
    const newRow = el.querySelector('[data-tutorial="new-chat-button"]')!
    return {
      scrolls: el.scrollHeight > el.clientHeight,
      newInList: !!newRow,
      line: getComputedStyle(el).borderTopColor,
      newTop: Math.round(newRow.getBoundingClientRect().top - el.getBoundingClientRect().top),
      // The scrollbar is the list's own, at its right edge, which reaches the divider (the 6px gap
      // past the sidebar); the resize grab starts there
      toDivider: Math.round(el.getBoundingClientRect().right - slot.getBoundingClientRect().right),
      grabAtDivider: Math.round(handle.getBoundingClientRect().left - el.getBoundingClientRect().right),
      scrollbar: (el as HTMLElement).offsetWidth - el.clientWidth,
      mask: getComputedStyle(el).maskImage,
    }
  })
  await expect.poll(async () => (await look()).scrolls).toBe(true)
  const top = await look()
  expect(top).toMatchObject({ newInList: true, line: 'rgba(0, 0, 0, 0)', toDivider: 6, grabAtDivider: 0, mask: 'none' })
  expect(top.scrollbar).toBeGreaterThan(0)
  await window.screenshot({ path: test.info().outputPath('sidebar-top.png') })

  // Scrolled: New goes up with the list, and the title row gets its hairline
  await list.evaluate((el) => { el.scrollTop = 60 })
  await expect.poll(async () => (await look()).line).not.toBe('rgba(0, 0, 0, 0)')
  expect((await look()).newTop).toBeLessThan(top.newTop - 50)
  await window.screenshot({ path: test.info().outputPath('sidebar-scrolled.png') })

  // Back at the top: no hairline
  await list.evaluate((el) => { el.scrollTop = 0 })
  await expect.poll(async () => (await look()).line).toBe('rgba(0, 0, 0, 0)')

  // The resize grab still resizes the sidebar: dragged 40px right, the sidebar is 40px wider
  const sidebar = window.locator('[data-panel-role="sidebar"]')
  const before = await sidebar.evaluate(el => Math.round(el.getBoundingClientRect().width))
  const grab = (await window.locator('[data-shell-resize-handle="left"]').boundingBox())!
  await window.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2)
  await window.mouse.down()
  await window.mouse.move(grab.x + grab.width / 2 + 40, grab.y + grab.height / 2, { steps: 5 })
  await window.mouse.up()
  await expect.poll(() => sidebar.evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(before + 40)

  // Rows stay 2px apart, as the navigation rows: a selected chat and a hovered one stay apart
  // (at 100%: Playwright's clicks miss under Electron's zoom factor)
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1) })
  await sendMessage(window, 'First chat')
  await expect(transcriptMessage(window, 'Done.')).toBeVisible({ timeout: 30_000 })
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await sendMessage(window, 'Second chat')
  const rows = list.locator('[data-session-id]')
  await expect.poll(() => rows.count()).toBe(2)
  await rows.nth(1).hover()
  const gap = await window.evaluate(() => {
    const [a, b] = Array.from(document.querySelectorAll('[data-sidebar-scroll] [data-session-id]')).map(el => el.getBoundingClientRect())
    return Math.round((b!.top - a!.bottom) * 100) / 100
  })
  expect(gap).toBe(2)
  await window.screenshot({ path: test.info().outputPath('sidebar-rows.png') })
  expect(pageErrors).toEqual([])
})
