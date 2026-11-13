/**
 * BRW-10 (issue #136): phone and tablet devices, media and offline emulation.
 *
 * The agent signs in, then opens a page as a phone: `(pointer: coarse)` matches, the server and the
 * page get the Pixel 7's Android user agent, the page is 412 px wide with touch, and the session
 * bar says "Phone · Pixel 7". Moving the session to a tablet keeps the sign-in. Dark mode and
 * offline are emulated and undone. Screenshots are the device's whole screen.
 */
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { pickMode, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'
import { startSiteServer, type SiteServer } from './support/site-server'

const MODEL = 'fake-model'
let llm: ScriptedLlmServer | undefined
let site: SiteServer | undefined
let touchServer: Server | undefined

test.afterEach(async () => {
  await llm?.close()
  await site?.close()
  touchServer?.close()
  llm = undefined
  site = undefined
  touchServer = undefined
})

/** What the page sees, as JSON. */
const PROBE = `JSON.stringify({
  coarse: matchMedia('(pointer: coarse)').matches,
  ua: navigator.userAgent,
  serverUa: document.getElementById('ua') && document.getElementById('ua').textContent,
  width: innerWidth,
  dpr: devicePixelRatio,
  touch: navigator.maxTouchPoints,
  mobile: navigator.userAgentData ? navigator.userAgentData.mobile : null,
  cookie: document.cookie,
  dark: matchMedia('(prefers-color-scheme: dark)').matches,
  online: navigator.onLine
})`

function probeOf(result: string | undefined): Record<string, any> {
  const text = result ?? ''
  const start = text.indexOf('{')
  if (start < 0) throw new Error(`No probe in: ${text}`)
  return JSON.parse(text.slice(start, text.lastIndexOf('}') + 1))
}

test('a session becomes a phone and a tablet with its sign-in kept, emulates dark mode and goes offline (BRW-10)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const origin = site.allowedOrigin
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', `${origin}/signin`] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['navigate', `${origin}/device`, '--device', 'phone'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['evaluate', PROBE] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['screenshot', '--png'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['device', 'tablet'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['evaluate', PROBE] } },
      { toolPattern: /browser_tool$/, arguments: { command: 'emulate-media --color-scheme dark' } },
      { toolPattern: /browser_tool$/, arguments: { command: 'network-state offline' } },
      { toolPattern: /browser_tool$/, arguments: { command: ['evaluate', PROBE] } },
      { toolPattern: /browser_tool$/, arguments: { command: 'network-state online; emulate-media reset' } },
      { toolPattern: /browser_tool$/, arguments: { command: ['window-resize', '800', '600'] } },
      { toolPattern: /browser_tool$/, arguments: { command: ['device', 'phone'] } },
      { toolPattern: /browser_tool$/, arguments: { command: 'emulate-media --color-scheme dark' } },
    ],
    finalReply: 'Checked on a phone.',
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  // An instruction: a question's turn asks before running JavaScript in the page (smart intent detection)
  await sendMessage(window, 'Test the device page on a phone')
  await expect.poll(() => llm!.toolResult(13), { timeout: 120_000 }).toBeDefined()

  // A phone: coarse pointer, the Android user agent in requests and in the page, 412 px, touch
  expect(llm.toolResult(2)).toContain('This session is a phone (Pixel 7, 412×839, touch).')
  const phone = probeOf(llm.toolResult(3))
  expect(phone.coarse).toBe(true)
  expect(phone.ua).toMatch(/^Mozilla\/5\.0 \(Linux; Android 14; Pixel 7\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/[\d.]+ Mobile Safari\/537\.36$/)
  expect(phone.serverUa).toBe(phone.ua)
  expect(phone.width).toBe(412)
  // The ratio arrives as a float (2.6249998807907104 on Windows)
  expect(phone.dpr).toBeCloseTo(2.625, 5)
  expect(phone.touch).toBeGreaterThan(0)
  expect(phone.mobile).toBe(true)
  expect(phone.cookie).toContain('account=ada')

  // The screenshot is the phone's whole screen, in CSS pixels
  const saved = /Saved screenshot: (\S+)/.exec(llm.toolResult(4) ?? '')?.[1]
  expect(saved).toBeTruthy()
  const png = readFileSync(saved!)
  expect(png.readUInt32BE(16)).toBe(412)
  expect(png.readUInt32BE(20)).toBe(839)

  // A tablet, still signed in
  expect(llm.toolResult(5)).toContain('This session is a tablet (Galaxy Tab S9, 640×1024, touch). Its cookies, storage and sign-ins are kept. The page was reloaded as the device.')
  const tablet = probeOf(llm.toolResult(6))
  expect(tablet.ua).toContain('Android 14; SM-X710')
  expect(tablet.ua).not.toContain('Mobile')
  expect(tablet.serverUa).toBe(tablet.ua)
  expect(tablet.width).toBe(640)
  expect(tablet.coarse).toBe(true)
  expect(tablet.cookie).toContain('account=ada')

  // Dark mode and offline
  expect(llm.toolResult(7)).toContain('now emulates prefers-color-scheme: dark')
  expect(llm.toolResult(8)).toContain('is offline')
  const emulated = probeOf(llm.toolResult(9))
  expect(emulated.dark).toBe(true)
  expect(emulated.online).toBe(false)
  expect(llm.toolResult(10)).toContain('is online')
  expect(llm.toolResult(10)).toContain('emulates no media features')
  expect(llm.toolResult(11)).toContain('Run "device desktop" first')

  // The session bar says what the session is
  const bar = window.locator('[data-browser-session-bar]')
  if (!(await bar.isVisible().catch(() => false))) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(bar).toBeVisible({ timeout: 30_000 })
  const badge = bar.locator('[data-browser-device]')
  await expect(badge).toHaveText('Phone · Pixel 7')
  await expect(badge).toHaveAttribute('title', "This session is a phone: a Pixel 7's mobile browser, 412×839, with touch.")
  await expect(bar.locator('[data-browser-media]')).toHaveText('Dark mode')
  await expect(bar.locator('[data-browser-offline]')).toHaveCount(0)
  await window.waitForTimeout(800)
  // The panel draws the phone's screen at its own shape, centred in the panel
  const drawn = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(w => w.isVisible())!
    const view = win.getBrowserViews().find(v => v.webContents.getURL().endsWith('/device'))!
    const image = await view.webContents.capturePage()
    return { bounds: view.getBounds(), png: image.toPNG().toString('base64') }
  })
  await test.info().attach('phone-in-panel.png', { body: Buffer.from(drawn.png, 'base64'), contentType: 'image/png' })
  expect(Math.abs(drawn.bounds.width / drawn.bounds.height - 412 / 839)).toBeLessThan(0.01)

  // The steps name the devices
  await window.getByRole('button', { name: 'Steps: what the agent did in this session' }).click()
  const rail = window.locator('[data-browser-steps]')
  await expect(rail.locator('li', { hasText: `Open ${new URL(origin).host}/device on a phone` })).toHaveAttribute('data-step-status', 'ok')
  await expect(rail.locator('li', { hasText: 'Switch to a tablet' })).toHaveAttribute('data-step-status', 'ok')
  await expect(rail.locator('li', { hasText: 'Go offline' })).toHaveAttribute('data-step-status', 'ok')
  await expect(rail.locator('li', { hasText: 'The session is now a tablet (Galaxy Tab S9)' })).toHaveAttribute('data-step-status', 'note')
  expect(pageErrors).toEqual([])
})

/** A page that logs where each touch and mouse event lands. */
const TOUCH_PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Touch</title></head><body style="margin:0">
<div id="pad" style="position:absolute;left:0;top:0;width:300px;height:300px;background:#eee"></div>
<input id="name" aria-label="Name" style="position:absolute;left:20px;top:340px;width:200px;height:30px">
<script>window.events = []
for (const type of ['touchstart', 'touchmove', 'touchend', 'pointerdown', 'mousedown', 'click']) document.addEventListener(type, (event) => {
  const point = event.touches ? (event.touches[0] || event.changedTouches[0]) : event
  window.events.push(type + (event.pointerType ? ':' + event.pointerType : '') + '@' + (event.target.id || event.target.tagName) + '(' + Math.round(point.clientX) + ',' + Math.round(point.clientY) + ')')
}, true)</script></body></html>`

test('the agent taps, types, drags and mouse-clicks where it aims on a phone, and every call returns (BRW-10)', async ({ launch, profile }) => {
  touchServer = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(TOUCH_PAGE) })
  await new Promise<void>(resolve => touchServer!.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(touchServer.address() as AddressInfo).port}/`
  const tool = (command: string | string[]) => ({ toolPattern: /browser_tool$/, arguments: { command } })
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      tool(['navigate', url, '--device', 'phone']), // 1
      tool('click-at 50 60'), // 2
      tool('click-at 100 355'), // 3
      tool(['type', 'Ada']), // 4
      tool('mouse-click 70 80'), // 5
      tool(['drag', '20', '20', '200', '200']), // 6
      tool(['evaluate', `JSON.stringify({ value: document.getElementById('name').value, events: window.events })`]), // 7
      tool(['device', 'desktop']), // 8
      tool('click-at 40 45'), // 9
      tool(['evaluate', 'JSON.stringify({ events: window.events })']), // 10
    ],
    finalReply: 'Tapped.',
  })

  const { window } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Tap the page on a phone')
  await expect.poll(() => llm!.toolResult(10), { timeout: 120_000 }).toBeDefined()

  expect(llm.toolResult(2)).toContain('Clicked at coordinates (50, 60)')
  const phone = probeOf(llm.toolResult(7))
  // A finger tap, at the point the agent named, then the click the page makes of it
  expect(phone.events.slice(0, 5)).toEqual([
    'pointerdown:touch@pad(50,60)', 'touchstart@pad(50,60)', 'touchend@pad(50,60)', 'mousedown@pad(50,60)', 'click:touch@pad(50,60)',
  ])
  // Tapping the field focuses it and typing fills it
  expect(phone.events).toContain('touchstart@name(100,355)')
  expect(phone.value).toBe('Ada')
  // An explicit mouse command is a mouse, not a finger, at its point
  expect(phone.events).toContain('pointerdown:mouse@pad(70,80)')
  expect(phone.events).toContain('click:mouse@pad(70,80)')
  // A drag on a touch screen is a finger moving
  expect(phone.events).toContain('touchstart@pad(20,20)')
  expect(phone.events.some((event: string) => event.startsWith('touchmove@pad('))).toBe(true)
  expect(llm.toolResult(6)).toContain('Dragged from (20, 20) to (200, 200)')

  // Back on the desktop the agent clicks with the mouse again
  const desktop = probeOf(llm.toolResult(10)).events
  expect(desktop).toContain('pointerdown:mouse@pad(40,45)')
  expect(desktop).toContain('click:mouse@pad(40,45)')
})

test("the agent's first click lands while the Browser panel opens around the page, and is not sent twice", async ({ launch, profile }) => {
  touchServer = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(TOUCH_PAGE) })
  await new Promise<void>(resolve => touchServer!.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(touchServer.address() as AddressInfo).port}/`
  const tool = (command: string | string[]) => ({ toolPattern: /browser_tool$/, arguments: { command } })
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      tool(['navigate', url]), // 1: the panel opens and docks while the page loads
      tool('click-at 50 60'), // 2
      tool('click-at 100 355'), // 3
      tool(['type', 'Ada']), // 4
      tool(['evaluate', `JSON.stringify({ value: document.getElementById('name').value, events: window.events })`]), // 5
    ],
    finalReply: 'Clicked.',
  })

  const { window } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  await sendMessage(window, 'Click the page')
  await expect.poll(() => llm!.toolResult(5), { timeout: 120_000 }).toBeDefined()

  const page = probeOf(llm.toolResult(5))
  expect(page.events.filter((event: string) => event.startsWith('pointerdown:mouse@pad(50,60)'))).toHaveLength(1)
  expect(page.events.filter((event: string) => event.startsWith('click:mouse@pad(50,60)'))).toHaveLength(1)
  expect(page.value).toBe('Ada')
})
