/**
 * BRW-14 (issue #140): browser_tool reaches every capability of the Coding Agent's browser tools.
 *
 * The agent opens a page that loads `/api/items` on a button press. `route` answers that request
 * with a 500: the page shows it, the network list marks it "(mocked)", every result ends with
 * "Mocked in this session", and the session bar shows "Mocked". `check-accessibility` (axe-core,
 * bundled, no network needed) lists the page's problems worst first. Offline makes a request fail;
 * `unroute` gives the page the app's real answer again. Then the verify commands, a locator,
 * fill-form, hover with the mouse, a drop, and one request in full.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { pickMode, sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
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

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(r => { resolve = r })
  return { promise, resolve }
}

async function openBrowserPanel(window: Page) {
  const bar = window.locator('[data-browser-session-bar]')
  if (!(await bar.isVisible())) await window.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(bar).toBeVisible({ timeout: 30_000 })
  return bar
}

test('route answers with a 500 and the session shows Mocked; accessibility, offline, verify, locators and low-level input (BRW-14)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const items = `${site.allowedOrigin}/items`
  const atMocked = deferred()
  const goOn = deferred()
  const tool = (command: string | string[], extra: object = {}) => ({ toolPattern: /browser_tool$/, arguments: { command }, ...extra })
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      /* 1 */ tool(['navigate', items]),
      /* 2 */ tool(['route', '**/api/items', '--status', '500', '--body', '{"error":"boom"}', '--content-type', 'application/json']),
      /* 3 */ tool('mouse-click 120 115'),
      /* 4 */ tool('wait text status:500 8000'),
      /* 5 */ tool('network 20'),
      /* 6 */ tool('route-list', { before: async () => { atMocked.resolve(); await goOn.promise } }),
      /* 7 */ tool('check-accessibility'),
      /* 8 */ tool('network-state offline'),
      /* 9 */ tool(['evaluate', "fetch('/api/other').then(r => 'ok:' + r.status, () => 'failed')"]),
      /* 10 */ tool('network-state online'),
      /* 11 */ tool('unroute'),
      /* 12 */ tool('mouse-click 120 115'),
      /* 13 */ tool('wait text status:200 8000'),
      /* 14 */ tool('snapshot'),
      /* 15 */ tool('verify-element button "Load items"'),
      /* 16 */ tool('verify-text status:200'),
      /* 17 */ tool('verify-element button "Sign out"'),
      // The snapshot's refs: @e2 Load items, @e3 Your name, @e4 I agree, @e5 Fruits, @e7 Drop zone
      /* 18 */ tool('fill-form @e3=Alice @e4=true'),
      /* 19 */ tool('verify-value @e3 textbox Alice'),
      /* 20 */ tool('verify-value @e4 checkbox true'),
      /* 21 */ tool('verify-list @e5 Apple Pear'),
      /* 22 */ tool('generate-locator @e2'),
      /* 23 */ tool('mouse-move 120 335'),
      /* 24 */ tool('verify-text Hovered'),
      /* 25 */ tool('mouse-wheel 0 200'),
      /* 26 */ tool('network 50'),
      /* 27 */ tool(['drop', '@e7', '--data', 'text/plain=apple']),
      /* 28 */ tool('verify-text dropped:apple'),
      /* 29 */ tool('network-request 3'),
      /* 30 */ tool('verify-list @e5 Banana'),
    ],
    finalReply: 'Checked the page.',
  })

  const { window } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await pickMode(window, 'tester')
  // An instruction: a question's turn asks before running JavaScript in the page (smart intent detection)
  await sendMessage(window, 'Test the items page in the browser')

  // While the route is in place: the session bar shows Mocked, with what is mocked in its hint
  await atMocked.promise
  const bar = await openBrowserPanel(window)
  const badge = bar.locator('[data-mocked="true"]')
  await expect(badge).toBeVisible({ timeout: 15_000 })
  await expect(badge).toHaveText('Mocked')
  await expect(badge).toHaveAttribute('title', /\*\*\/api\/items → 500 with a 16-byte application\/json body/)
  goOn.resolve()

  await expect.poll(() => llm!.toolResult(30), { timeout: 120_000 }).toBeDefined()
  const result = (n: number) => llm!.toolResult(n) ?? ''

  // route: added for the page's site; the page got the 500; the list marks it, every result names it
  expect(result(2)).toContain(`Added: **/api/items → 500 with a 16-byte application/json body, for ${site.allowedOrigin}.`)
  expect(result(4)).toContain('status:500')
  expect(result(5)).toMatch(/#\d+ \[[^\]]+\] GET 500 \S+ http:\/\/127\.0\.0\.1:\d+\/api\/items \(mocked\)/)
  expect(result(5)).toContain('Mocked in this session: **/api/items → 500 with a 16-byte application/json body.')
  // The mocked 500 is never counted as the app's failure
  expect(result(4)).toMatch(/Page health since the last step: [^\n]*GET \/api\/items 500 \(mocked\)/)
  expect(result(6)).toContain('Routes in this session')
  expect(result(6)).toContain('The network is online.')

  // check-accessibility: axe-core ran in the page, worst rules first
  const report = result(7).split('\n')
  expect(report[0]).toMatch(/^Accessibility check of \/items \(axe-core [\d.]+, WCAG 2\.2 A and AA\): \d+ rules failed on \d+ elements\.$/)
  const ruleLines = report.filter(line => line.startsWith('- '))
  expect(ruleLines.map(line => /^- ([a-z-]+)/.exec(line)![1])).toEqual(expect.arrayContaining(['image-alt', 'label', 'color-contrast']))
  const impacts = ruleLines.map(line => /\((critical|serious|moderate|minor)/.exec(line)?.[1] ?? 'none')
  const order = ['critical', 'serious', 'moderate', 'minor', 'none']
  expect([...impacts].sort((a, b) => order.indexOf(a) - order.indexOf(b))).toEqual(impacts)
  expect(ruleLines[0]).toMatch(/^- (image-alt|label) \(critical, WCAG A/)

  // Offline: a request fails as with no network, and comes back online
  expect(result(8)).toContain('is offline: every request fails')
  expect(result(9)).toContain('failed')
  expect(result(9)).toContain('Mocked in this session: **/api/items → 500 with a 16-byte application/json body; offline.')
  expect(result(10)).toContain('is online.')

  // unroute: the app's own answer again, and the results stop naming mocks
  expect(result(11)).toEqual(expect.stringContaining('Removed 1 route: those requests go to the app again.'))
  expect(result(13)).toContain('status:200')
  expect(result(13)).not.toContain('Mocked in this session')
  // While mocked, the request never reached the app; after unroute it did, once
  expect(site.requests.filter(request => request.endsWith(' /api/items'))).toHaveLength(1)
  await expect(bar.locator('[data-mocked="true"]')).toHaveCount(0)

  // verify-element and verify-text pass, and fail when the page does not show it
  expect(result(15)).toContain('Done: the button "Load items" is visible')
  expect(result(16)).toContain('Done: "status:200" is visible on the page.')
  expect(result(17)).toContain('No button named "Sign out" is visible on the page.')

  // fill-form, then the field's value, the checkbox, a list and a locator
  expect(result(18)).toContain('Filled 2 fields')
  expect(result(19)).toContain('Done')
  expect(result(20)).toContain('Done')
  expect(result(21)).toContain('Done')
  expect(result(22)).toContain("getByTestId('load-items')")
  expect(result(30)).toContain('The list does not show: "Banana".')

  // The mouse at a point hovers the target
  expect(result(23)).toContain('Moved the mouse to 120, 335.')
  expect(result(24)).toContain('Done: "Hovered" is visible on the page.')
  expect(result(25)).toContain('Turned the mouse wheel by 0, 200.')

  // The network list numbers each request for network-request, which shows a mocked one's answer
  expect(result(26)).toContain('Details of one request: network-request <n>')
  expect(result(29)).toMatch(/Request #3: GET http:\/\/127\.0\.0\.1:\d+\/api\/items/)
  expect(result(29)).toContain('{"error":"boom"}')

  // A drop of data on an element
  expect(result(27)).toContain('Dropped text/plain data on @e7.')
  expect(result(28)).toContain('Done: "dropped:apple" is visible on the page.')
})

/** A PNG's width and height, from its header. */
function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file)
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

test('screenshot --full takes a long page in parts of at most 2000 px, and --name keeps them as files (BRW-14)', async ({ launch, profile }) => {
  site = await startSiteServer()
  const tall = `${site.allowedOrigin}/tall`
  const tool = (command: string | string[]) => ({ toolPattern: /browser_tool$/, arguments: { command } })
  llm = await startScriptedLlmServer({
    model: MODEL,
    script: [
      { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
      /* 1 */ tool(['navigate', tall]),
      /* 2 */ tool('screenshot --full --png --name tall-page'),
      /* 3 */ tool('evaluate window.scrollY'),
      /* 4 */ tool('screenshot --png --scale device'),
    ],
    finalReply: 'Took the page.',
  })

  const { window } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await sendMessage(window, 'Take the whole tall page')
  await expect.poll(() => llm!.toolResult(4), { timeout: 120_000 }).toBeDefined()

  const full = llm.toolResult(2)!
  // The page is the three 1500 px bands under the fixture's header
  const size = /Screenshot of the full page \((\d+)x(\d+) px\) in 3 parts, top to bottom/.exec(full)
  expect(size).not.toBeNull()
  const height = Number(size![2])
  expect(height).toBeGreaterThanOrEqual(4500)
  expect(height).toBeLessThanOrEqual(6000)
  const partLines = [...full.matchAll(/^- Part (\d): x 0–\d+, y (\d+)–(\d+)$/gm)].map(match => ({ top: Number(match[2]), bottom: Number(match[3]) }))
  expect(partLines).toHaveLength(3)
  expect(partLines[0]!.top).toBe(0)
  expect(partLines[2]!.bottom).toBe(height)
  for (const part of partLines) expect(part.bottom - part.top).toBeLessThanOrEqual(2000)
  const saved = [...full.matchAll(/^Saved: (.+)$/gm)].map(match => match[1]!.trim())
  expect(saved).toHaveLength(3)
  for (const [index, file] of saved.entries()) {
    expect(file).toContain(join('browser', 'artifacts'))
    expect(file).toMatch(new RegExp(`-tall-page-part${index + 1}\\.png$`))
    expect(existsSync(file)).toBe(true)
    expect(pngSize(file).height).toBe(partLines[index]!.bottom - partLines[index]!.top)
  }
  // The page is scrolled back where it was
  expect(llm.toolResult(3)).toContain('0')
  expect(llm.toolResult(4)).toContain('Scale: device pixels')
})
