/**
 * CW-54 (issue #16): site allow-lists and block-lists for the built-in browser.
 *
 * The user sets the lists in Settings > Browser > Site access; the built-in browser then refuses
 * blocked (or, with an allow-list, unlisted) sites whether the user types the address, follows a
 * link, gets redirected, opens a pop-up, or the agent navigates. A refused page shows why, and
 * the refused site's server is never contacted.
 *
 * The test server answers as two sites: 127.0.0.1 (allowed) and localhost (refused).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startSiteServer, type SiteServer } from './support/site-server'
import { startScriptedLlmServer, type ScriptedLlmServer } from './support/scripted-llm-server'

let site: SiteServer

test.beforeEach(async () => {
  site = await startSiteServer()
})

test.afterEach(async () => {
  await site.close()
})

/** Settings > Browser (the settings page, not the window's Browser button). */
async function openBrowserSettings(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Settings', exact: true }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(window.getByText('Site access', { exact: true })).toBeVisible()
}

/** Settings > Browser > Site access: replace both lists and save. */
async function saveSiteLists(window: Page, lists: { allow: string; block: string }): Promise<void> {
  await openBrowserSettings(window)
  await window.getByLabel('Allow-list').fill(lists.allow)
  await window.getByLabel('Block-list').fill(lists.block)
  await window.getByRole('button', { name: 'Save site access' }).click()
  await expect(window.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(window.getByText('Site access', { exact: true })).toBeHidden()
}

/** The docked browser's toolbar and page, after opening it with the window's Browser button. */
async function openDockedBrowser(app: ElectronApplication, window: Page): Promise<{ toolbar: Page; instanceId: string }> {
  await window.getByRole('button', { name: 'Browser' }).click()
  await expect.poll(() => app.windows().some(p => p.url().includes('browser-toolbar.html'))).toBe(true)
  const toolbar = app.windows().find(p => p.url().includes('browser-toolbar.html'))!
  const instanceId = new URL(toolbar.url()).searchParams.get('instanceId')!
  return { toolbar, instanceId }
}

async function browserState(window: Page, instanceId: string): Promise<{ url: string; title: string }> {
  const list: Array<{ id: string; url: string; title: string }> = await window.evaluate(() => (globalThis as any).electronAPI.browserPane.list())
  const info = list.find(i => i.id === instanceId)
  return { url: info?.url ?? '', title: info?.title ?? '' }
}

/** Text of the page at `url` in a browser pane ('browserView') or pop-up ('window'), read in the main process. */
async function pageText(app: ElectronApplication, url: string, type: 'browserView' | 'window' = 'browserView'): Promise<string> {
  return app.evaluate(async ({ webContents }, { url, type }) => {
    const wc = webContents.getAllWebContents().find(w => w.getType() === type && w.getURL() === url)
    return wc ? String(await wc.executeJavaScript('document.body.innerText')) : ''
  }, { url, type })
}

/** Click an element in the browser page whose URL starts with `prefix`, like the user would. */
async function clickInPage(app: ElectronApplication, prefix: string, selector: string): Promise<void> {
  await app.evaluate(async ({ webContents }, { prefix, selector }) => {
    const wc = webContents.getAllWebContents().find(w => w.getURL().startsWith(prefix))
    if (!wc) throw new Error(`no page at ${prefix}`)
    const rect = await wc.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    // Trusted mouse input: window.open from a real click is not blocked as an unrequested pop-up.
    wc.sendInputEvent({ type: 'mouseDown', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', clickCount: 1 })
  }, { prefix, selector })
}

test('the block-list refuses a site typed in the address bar, linked, redirected to, framed or opened as a pop-up (CW-54)', async ({ launch, profile }) => {
  const { app, window, pageErrors } = await launch()
  await window.getByText('Setup later').click()

  await saveSiteLists(window, { allow: '', block: '# test site\nlocalhost' })
  const stored = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf8'))
  expect(stored.browserSitePolicy).toEqual({ allowList: [], blockList: ['# test site', 'localhost'] })

  const { toolbar, instanceId } = await openDockedBrowser(app, window)
  const address = toolbar.locator('input')

  // An allowed site opens.
  await address.fill(`${site.allowedOrigin}/home`)
  await address.press('Enter')
  await expect.poll(() => browserState(window, instanceId)).toEqual({ url: `${site.allowedOrigin}/home`, title: 'Allowed home' })
  // Its frame from the blocked site was refused.
  await expect.poll(() => site.requests.some(r => r.startsWith('127.0.0.1 /home'))).toBe(true)

  // Typed address of a blocked site: the page explains, the address bar keeps the address.
  await address.fill(`${site.otherOrigin}/secret`)
  await address.press('Enter')
  await expect.poll(() => browserState(window, instanceId)).toEqual({ url: `${site.otherOrigin}/secret`, title: 'Site blocked' })
  await expect(address).toHaveValue(`${site.otherOrigin}/secret`)
  await expect.poll(() => pageText(app, `${site.otherOrigin}/secret`)).toContain('localhost is blocked')
  const typedText = await pageText(app, `${site.otherOrigin}/secret`)
  expect(typedText).toContain('"localhost"')
  expect(typedText).toContain('Settings > Browser > Site access')

  // A link to the blocked site.
  await address.fill(`${site.allowedOrigin}/home`)
  await address.press('Enter')
  await expect.poll(() => browserState(window, instanceId)).toMatchObject({ title: 'Allowed home' })
  await clickInPage(app, `${site.allowedOrigin}/home`, '#link-blocked')
  await expect.poll(() => browserState(window, instanceId)).toEqual({ url: `${site.otherOrigin}/secret`, title: 'Site blocked' })

  // A redirect from an allowed page to the blocked site.
  await toolbar.getByRole('button', { name: 'Back' }).click()
  await expect.poll(() => browserState(window, instanceId)).toMatchObject({ title: 'Allowed home' })
  await clickInPage(app, `${site.allowedOrigin}/home`, '#link-redirect')
  await expect.poll(() => browserState(window, instanceId)).toEqual({ url: `${site.otherOrigin}/secret`, title: 'Site blocked' })
  expect(site.requests).toContain('127.0.0.1 /redirect')

  // A pop-up to the blocked site opens on the explanation instead.
  await toolbar.getByRole('button', { name: 'Back' }).click()
  await expect.poll(() => browserState(window, instanceId)).toMatchObject({ title: 'Allowed home' })
  await clickInPage(app, `${site.allowedOrigin}/home`, '#popup-blocked')
  await expect.poll(() => pageText(app, `${site.otherOrigin}/secret`, 'window')).toContain('localhost is blocked')

  // The blocked site was never contacted, by any of these routes.
  expect(site.requests.filter(r => r.startsWith('localhost '))).toEqual([])
  expect(pageErrors).toEqual([])
})

test('an allow-list limits the browser to the listed sites and survives a restart (CW-54)', async ({ launch }) => {
  const first = await launch()
  await first.window.getByText('Setup later').click()
  await saveSiteLists(first.window, { allow: '127.0.0.1', block: '' })

  const { toolbar, instanceId } = await openDockedBrowser(first.app, first.window)
  const address = toolbar.locator('input')
  await address.fill(`${site.otherOrigin}/secret`)
  await address.press('Enter')
  await expect.poll(() => browserState(first.window, instanceId)).toEqual({ url: `${site.otherOrigin}/secret`, title: 'Site blocked' })
  await expect.poll(() => pageText(first.app, `${site.otherOrigin}/secret`)).toContain('localhost is not on the allow-list')

  // Search terms go to a search site, which is not listed either.
  await address.fill('nexgile site policy')
  await address.press('Enter')
  await expect.poll(() => browserState(first.window, instanceId)).toMatchObject({ title: 'Site blocked' })

  await address.fill(`${site.allowedOrigin}/page`)
  await address.press('Enter')
  await expect.poll(() => browserState(first.window, instanceId)).toEqual({ url: `${site.allowedOrigin}/page`, title: 'Allowed page' })
  expect(site.requests.filter(r => r.startsWith('localhost '))).toEqual([])
  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // The lists are kept and shown again after a restart.
  const second = await launch()
  await openBrowserSettings(second.window)
  await expect(second.window.getByLabel('Allow-list')).toHaveValue('127.0.0.1')
  await expect(second.window.getByLabel('Block-list')).toHaveValue('')
  // An invalid entry is reported and cannot be saved.
  await second.window.getByLabel('Block-list').fill('ftp://files.example.com')
  await expect(second.window.getByText(/Only http:\/\/ and https:\/\/ addresses can be listed/)).toBeVisible()
  await expect(second.window.getByRole('button', { name: 'Save site access' })).toBeDisabled()
  expect(second.pageErrors).toEqual([])
})

test('the agent cannot navigate to a blocked site and is told why (CW-54)', async ({ launch, profile }) => {
  const MODEL = 'fake-model'
  let llm: ScriptedLlmServer | undefined
  try {
    llm = await startScriptedLlmServer({
      model: MODEL,
      script: [
        // The app requires the browser guide to be read before the first browser_tool call.
        { toolPattern: /^read$/i, arguments: { path: join(profile.configDir, 'docs', 'browser-tools.md') } },
        { toolPattern: /browser_tool$/, arguments: { command: `navigate ${site.otherOrigin}/secret` } },
      ],
      finalReply: 'The site is blocked.',
    })
    const { app, window, pageErrors } = await launch()

    // Onboarding with a custom OpenAI-compatible endpoint (the scripted model).
    await window.getByText('I use other provider').click()
    await expect(window.getByText('API Configuration')).toBeVisible()
    await window.getByRole('button', { name: 'Anthropic' }).click()
    await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
    await window.locator('#api-key').fill('sk-e2e-test-key')
    await window.locator('#base-url').fill(llm.baseUrl)
    await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
    await window.locator('#connection-default-model').fill(MODEL)
    await window.getByRole('button', { name: 'Continue' }).click()
    await expect(window.getByText("You're all set!")).toBeVisible()
    await window.getByRole('button', { name: 'Get Started' }).click()

    await saveSiteLists(window, { allow: '', block: 'localhost' })

    // Ask the agent; the scripted model makes it call `browser_tool navigate <blocked site>`.
    await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
    await window.locator('[contenteditable="true"]').first().click()
    await window.keyboard.type('Open the secret page')
    await window.getByRole('button', { name: 'Send message' }).click()

    await expect.poll(() => llm!.toolResult(1), { timeout: 90_000 }).toBeDefined()
    const result = llm.toolResult(1)!
    expect(result).toContain(`Navigation to ${site.otherOrigin}/secret was refused`)
    expect(result).toContain('block-list')
    await expect(window.getByText('The site is blocked.').first()).toBeVisible({ timeout: 60_000 })

    // The agent's browser shows the explanation too, and the site was never contacted.
    await expect.poll(() => pageText(app, `${site.otherOrigin}/secret`)).toContain('localhost is blocked')
    expect(site.requests.filter(r => r.startsWith('localhost '))).toEqual([])
    expect(pageErrors).toEqual([])
  } finally {
    await llm?.close()
  }
})
