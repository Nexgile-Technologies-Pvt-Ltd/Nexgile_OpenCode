/**
 * The desktop title row: a chat's header ends with a hairline (no side pane needed), so a reply
 * scrolled up under it stays apart from the header. The header's buttons stay level with the
 * title-bar buttons beside them (sidebar nav, terminal / editor / Source Control / browser), and the
 * sidebar's own line (shown once its list scrolls) is on the same pixel row as the header's.
 */
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { TITLE_BAR_HEIGHT } from '@nexgile/app-ui/shared/window-chrome'

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test("the chat's title row ends with a hairline, its buttons level with the title-bar buttons", async ({ launch }) => {
  const reply = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a reply that scrolls under the header.`).join('\n\n')
  llm = await startFakeLlmServer({ reply })
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Line 40 of a reply')).toBeVisible({ timeout: 60_000 })

  const row = await window.evaluate(() => {
    const header = document.querySelector<HTMLElement>('[data-panel-role="content"] [data-panel-header]')!
    const style = getComputedStyle(header)
    const centre = (el: Element) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 }
    const glyphs = (selector: string) => Array.from(document.querySelectorAll(`${selector} button svg`)).map(centre)
    return {
      // A hairline: 1px, drawn on whole device pixels (0.8px at 125% scaling)
      line: Number.parseFloat(style.borderBottomWidth) > 0 && style.borderBottomStyle === 'solid',
      headerBottom: header.getBoundingClientRect().bottom,
      sidebarLineTop: document.querySelector('[data-sidebar-scroll]')!.getBoundingClientRect().top,
      header: glyphs('[data-panel-role="content"] [data-panel-header]'),
      nav: glyphs('[data-titlebar-nav]'),
      actions: glyphs('[data-titlebar-actions]'),
    }
  })
  expect(row.line).toBe(true)
  // On macOS the sidebar's title area is two rows (TitleBar.tsx): the traffic lights' row, level with the headers,
  // then the app menu and navigation row, a title row lower (DSK-12: 48 px on the macOS runner)
  const navRow = process.platform === 'darwin' ? TITLE_BAR_HEIGHT : 0
  // The sidebar's line is the title row's last pixel, like the header's
  expect(Math.abs(row.sidebarLineTop - (row.headerBottom - 1) - navRow)).toBeLessThan(0.5)
  // Every glyph in the row sits on one centre line
  const centres = [...row.header, ...row.nav.map(centre => centre - navRow), ...row.actions]
  expect(row.header.length).toBeGreaterThan(0)
  expect(row.actions.length).toBeGreaterThan(0)
  expect(Math.max(...centres) - Math.min(...centres)).toBeLessThan(0.25)
  await window.screenshot({ path: test.info().outputPath('title-row.png'), clip: { x: 0, y: 0, width: 1280, height: 120 } })
  expect(pageErrors).toEqual([])
})
