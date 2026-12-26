/**
 * The recorder's page script on a real page in a real Chromium: which steps one press of a key or the
 * mouse leaves. Without a Chromium for this Playwright the whole file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chromium, type Browser, type Page } from 'playwright-core'
import { buildCaptureScript, WORKFLOW_SIGNAL_PREFIX } from '@nexgile/server-core/browser/workflow-recorder/capture-script'
import { keepBunChildPipes } from '../chromium'

keepBunChildPipes()

interface Step { type: string; key?: string; value?: string; secret?: boolean; field?: string; target?: { role: string; name: string } }

const SIGNAL = `${WORKFLOW_SIGNAL_PREFIX}test:`
const FORM = `<form id="sign-in" onsubmit="event.preventDefault(); window.sent = (window.sent || 0) + 1">
  <label for="serial">Serial number</label><input id="serial" type="text">
  <button type="submit">Sign in</button>
</form>`

let browser: Browser | null = null
let skipped = ''
if (process.platform === 'win32') skipped = "Playwright's Chromium launch never connects under Bun on Windows"
else {
  try {
    browser = await chromium.launch({ headless: true, chromiumSandbox: false })
  } catch (error) {
    skipped = String((error as Error).message).split('\n')[0] ?? 'no Chromium'
  }
}
if (skipped) console.warn(`workflow-capture.integration: skipped, ${skipped}`)

describe.skipIf(Boolean(skipped))('what the recorder writes down', () => {
  let page: Page
  let steps: Step[] = []

  beforeAll(async () => {
    page = await browser!.newPage()
    page.on('console', (message) => {
      if (message.text().startsWith(SIGNAL)) steps.push(JSON.parse(message.text().slice(SIGNAL.length)) as Step)
    })
  })

  afterAll(async () => { await browser?.close() })

  async function open(html: string): Promise<void> {
    await page.goto('about:blank')
    await page.setContent(html)
    await page.evaluate(buildCaptureScript(SIGNAL))
    steps = []
  }

  const seen = () => steps.map((step) => [step.type, step.target?.name ?? '', step.key ?? step.value ?? ''].join(' ').trim())
  const sent = () => page.evaluate('window.sent || 0')

  test('Enter in a field of a form is one step: the click it makes on the button is not written down too', async () => {
    await open(FORM)
    await page.click('#serial')
    await page.keyboard.type('GW-0815')
    await page.keyboard.press('Enter')
    expect(await sent()).toBe(1)
    expect(seen()).toEqual(['fill Serial number GW-0815', 'key Serial number Enter'])
  })

  test('Enter on a button is one step, and a click or Space after it is written down', async () => {
    await open(FORM)
    await page.focus('button')
    await page.keyboard.press('Enter')
    expect(seen()).toEqual(['key Sign in Enter'])
    await page.click('button')
    await page.keyboard.press('Space')
    expect(await sent()).toBe(3)
    expect(seen()).toEqual(['key Sign in Enter', 'click Sign in', 'click Sign in'])
  })

  test('a password is never written down, only the name of its field, which a form sent with GET puts into the next address (#1121)', async () => {
    await open('<form action="about:blank"><label>Street <input name="street"></label> <label>Password <input type="password" name="gw"></label> <button>Send</button></form>')
    await page.fill('input[name=street]', 'Canal St')
    await page.fill('input[name=gw]', 'made-up-word')
    await page.click('button')
    expect(JSON.stringify(steps)).not.toContain('made-up-word')
    expect(steps.find((step) => step.secret)).toMatchObject({ type: 'fill', field: 'gw', value: '', target: { role: 'password field', name: 'Password' } })
    expect(steps.some((step) => !step.secret && step.field !== undefined)).toBe(false)
  })
})
