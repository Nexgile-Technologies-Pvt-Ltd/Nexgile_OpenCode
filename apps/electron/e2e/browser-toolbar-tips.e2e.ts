/**
 * The Browser panel's toolbar tooltips open under their buttons, whole and on one line, in the bar
 * between the toolbar and the page. Above the buttons, Windows draws its caption buttons over the
 * row and cut "Steps: what the agent did in this session" short; a long tooltip ("Record test")
 * flipped down into the page and its address bar, which are drawn above the app too.
 *
 * The session bar's Pause, Take over and Close keep to one line together, at any panel width.
 */
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  llm = undefined
  site = undefined
})

/** Each toolbar button, by its name, and its tooltip's line */
const TIPS: Array<[name: string, text: string]> = [
  ['New tab', 'New tab'],
  ['Select an element to change it or to write about it', 'Select an element to change it or to write about it'],
  ['Annotate: mark what is wrong on a picture of the page and send it to chat', 'Annotate: mark what is wrong on a picture of the page and send it to chat'],
  ['Record workflow', 'Record workflow'],
  ['Record test', 'Record test: what you do in the page becomes a journey test'],
  ['Record a GIF of this session', 'Record a GIF of this session'],
  ['Steps: what the agent did in this session', 'Steps: what the agent did in this session'],
  ['Open window', 'Open window. The panel keeps showing it. Touching the window takes it over.'],
  ['Expand', 'Expand'],
  ['Close Browser panel', 'Close Browser panel'],
]

/** The panel's caption-button row: Windows draws minimize, maximize and close over its right end */
const TITLE_BAR_HEIGHT = 48

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(r => { resolve = r })
  return { promise, resolve }
}

/** Each tooltip opens under its button, whole, on one line, between the toolbar and the page */
async function expectTipsUnderButtons(window: Page, names: Array<[string, string]>) {
  const row = window.locator('[data-browser-tab-row]')
  const pageTop = (await window.locator('[data-browser-dock]').boundingBox())!.y
  const size = await window.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const tip = window.locator('[data-slot="tooltip-content"]')
  for (const [name, text] of names) {
    const button = row.getByRole('button', { name, exact: true })
    await expect(button, name).toBeEnabled()
    // Away over the transcript, so the last tooltip closes
    await window.mouse.move(Math.round(size.width * 0.2), Math.round(size.height * 0.6))
    await expect(tip).toHaveCount(0)
    await button.hover()
    await expect(tip, name).toContainText(text)
    await tip.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)))
    const b = (await button.boundingBox())!
    const t = (await tip.boundingBox())!
    expect(t.y, `${name}: under its button`).toBeGreaterThanOrEqual(b.y + b.height)
    expect(t.y, `${name}: clear of the caption buttons' row`).toBeGreaterThanOrEqual(TITLE_BAR_HEIGHT)
    expect(t.y + t.height, `${name}: above the page`).toBeLessThanOrEqual(pageTop)
    expect(t.height, `${name}: one line`).toBeLessThan(30)
    expect(t.x, `${name}: inside the window`).toBeGreaterThanOrEqual(0)
    expect(t.x + t.width, `${name}: inside the window`).toBeLessThanOrEqual(size.width)
    expect(await tip.evaluate(el => el.scrollWidth <= el.clientWidth), `${name}: nothing cut`).toBe(true)
  }
  await window.mouse.move(Math.round(size.width * 0.2), Math.round(size.height * 0.6))
}

/** Pause, Take over and Close sit on one line, inside the bar */
async function expectActionsOnOneLine(bar: Locator) {
  const names = ['Pause', 'Take over', 'Close this session']
  const boxes = await Promise.all(names.map(name => bar.getByRole('button', { name, exact: true }).boundingBox()))
  const barBox = (await bar.boundingBox())!
  for (const [i, box] of boxes.entries()) {
    expect(box, names[i]).not.toBeNull()
    expect(Math.abs(box!.y - boxes[0]!.y), `${names[i]} on Pause's line`).toBeLessThanOrEqual(1)
    expect(box!.x + box!.width, `${names[i]} inside the bar`).toBeLessThanOrEqual(barBox.x + barBox.width + 0.5)
  }
  expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x)
  expect(boxes[1]!.x).toBeLessThan(boxes[2]!.x)
}

test('toolbar tooltips open under their buttons, whole, above the page; Pause, Take over and Close keep to one line', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  site = await startSiteServer()
  const working = deferred()
  const checked = deferred()
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', `${site.allowedOrigin}/home`] } },
      {
        toolPattern: /browser_tool$/,
        arguments: { command: ['snapshot'] },
        // The agent stays at work while the panel is checked, as in the user's screenshots
        before: async () => { working.resolve(); await checked.promise },
      },
    ],
    finalReply: 'Done.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Open the home page')
  await working.promise

  const bar = window.locator('[data-browser-session-bar]')
  if (!(await bar.isVisible({ timeout: 5_000 }).catch(() => false))) {
    await window.getByRole('button', { name: 'Browser', exact: true }).click()
  }
  await expect(bar).toBeVisible({ timeout: 30_000 })
  await expect(bar.getByRole('button', { name: 'Take over', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(bar.getByRole('button', { name: 'Close this session', exact: true })).toHaveText('Close')
  await expect(bar.getByRole('button', { name: 'Close this session', exact: true })).toHaveAttribute('title', 'Close this session')

  await expectTipsUnderButtons(window, TIPS)
  await expectActionsOnOneLine(bar)

  // An 800px window: a narrow panel, where the bar wraps; its actions still keep to one line
  await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find(w => w.isVisible() && !w.webContents.getURL().includes('browser-toolbar'))
    main?.setSize(800, 760)
  })
  await expect.poll(() => window.evaluate(() => innerWidth)).toBeLessThanOrEqual(800)
  await expect(bar.getByRole('button', { name: 'Take over', exact: true })).toBeVisible()
  await expectActionsOnOneLine(bar)
  await expectTipsUnderButtons(window, TIPS.filter(([name]) => ['Steps: what the agent did in this session', 'Record test', 'Open window', 'Close Browser panel'].includes(name)))

  checked.resolve()
  expect(pageErrors).toEqual([])
})
