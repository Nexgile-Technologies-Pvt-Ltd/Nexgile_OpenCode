/**
 * OPS-04 step 9 and OPS-09 step 6: the Help menu in the shell's header.
 *
 * Its items, in order: OPS-09's "Documentation" (always), "Service status" (when the web build has
 * `NEXGILE_WEB_PUBLIC_STATUS_URL`), OPS-09's "Report a problem" (when it has `NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL`), OPS-10's
 * "Send feedback" (beta.e2e.ts) and OPS-14's "Terms and privacy" (always; legal.e2e.ts checks it). The stack this suite
 * starts gets `E2E_STATUS_URL` and `E2E_SUPPORT_EMAIL` (playwright.config.ts `webServer.env`; CI's "Start the local
 * stack" step in web-e2e.yml sets the same). Against a stack started without them their cases skip and say why.
 *
 * Checked: Enter and Space open it with focus on its first item, the arrow keys, Home and End keep focus on its items,
 * Escape closes it and puts focus back on its button, "Documentation" and "Service status" open in a new tab with
 * `rel="noopener noreferrer"`, and axe finds no violation at the failing impacts with the menu open. "Report a problem"
 * is an email draft to the support address that holds only the page's organisation and workspace ids, the last request
 * id, the browser and the build's version: after a forced error it carries that error's request id, still after a
 * reload, and a hostile id (`&`, `?`, a line break, a `Bcc:` line) stays inside the draft's body.
 */
import type { Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'

/** The status page address the suite's stack is started with (a placeholder: the tests never open it). */
export const E2E_STATUS_URL = 'http://127.0.0.1:5180/status-page-e2e'
const STATUS_URL = process.env.NEXGILE_WEB_PUBLIC_STATUS_URL || E2E_STATUS_URL
/** The support address the suite's stack is started with (a placeholder: no draft is ever sent). */
export const E2E_SUPPORT_EMAIL = 'support-e2e@nexgile.test'
const SUPPORT_EMAIL = (process.env.NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL || E2E_SUPPORT_EMAIL).replace(/^mailto:/i, '')
/** Where "Documentation" goes: cloud-help.md on the docs site (the web bundle always uses the default site). */
const DOCS_URL = 'https://code.nexgile.com/docs/cloud-help'

const LABELS: Record<string, string> = {
  documentation: en('web.help.documentation'),
  status: en('web.help.status'),
  report: en('web.help.reportProblem'),
  feedback: en('web.beta.feedback'),
  legal: en('web.legal.links.menu'),
}

const helpIds = async (page: Page) => ((await page.locator('[data-help-menu]').getAttribute('data-help-links')) ?? '').split(' ')

/**
 * Skips the case when the build lacks `id`'s variable. It reads the button's `data-help-links` instead of opening the
 * menu, so each case starts with the menu closed and focus untouched.
 */
async function skipWithout(page: Page, id: 'status' | 'report'): Promise<void> {
  const ids = await helpIds(page)
  expect(ids).toContain('documentation')
  expect(ids).toContain('legal')
  const variable = id === 'status' ? 'NEXGILE_WEB_PUBLIC_STATUS_URL' : 'NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL'
  test.skip(!ids.includes(id), `the web app was started without ${variable} (a reused stack): no ${id} item to test`)
}

/** The draft's recipient, its fields in order, and its body's lines. */
function parseDraft(href: string) {
  expect(href.startsWith('mailto:')).toBe(true)
  const query = href.indexOf('?')
  const fields = href.slice(query + 1).split('&').map((pair) => {
    const [name, value, ...rest] = pair.split('=')
    expect(rest).toEqual([])
    return [name!, decodeURIComponent(value!)] as const
  })
  return {
    to: href.slice('mailto:'.length, query),
    names: fields.map(([name]) => name),
    subject: fields.find(([name]) => name === 'subject')?.[1],
    lines: (fields.find(([name]) => name === 'body')?.[1] ?? '').split('\r\n'),
  }
}

/** Opens the menu and reads "Report a problem"'s draft as it is now. */
async function readDraft(page: Page) {
  await page.getByRole('button', { name: 'Help' }).click()
  const item = page.getByRole('menu').getByRole('menuitem', { name: LABELS.report })
  await expect(item).toBeVisible()
  // An email draft opens the mail app, not a tab
  expect(await item.getAttribute('target')).toBeNull()
  const draft = parseDraft((await item.getAttribute('href'))!)
  await page.keyboard.press('Escape')
  return draft
}

/** The draft's labelled lines (after the intro, the blank lines, `--` and the details line), as label → value. */
function draftValues(lines: readonly string[]): Record<string, string> {
  expect(lines.slice(0, 6)).toEqual([en('web.help.report.intro'), '', '', '', '--', en('web.help.report.details')])
  return Object.fromEntries(lines.slice(6).map(line => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)]))
}

/** A platform error answer with `requestId` in the body, and `header` (or the same id) in `X-Request-Id`. */
function errorBody(code: string, requestId: string, header = requestId) {
  return { contentType: 'application/json', headers: { 'x-request-id': header }, body: JSON.stringify({ error: { code, message: 'Forced by the test.', requestId } }) }
}

test.describe('the Help menu @smoke', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[data-help-menu]')).toBeVisible()
  })

  for (const key of ['Enter', 'Space'] as const) {
    test(`${key} opens it with focus on its first item, "Documentation"; Escape closes it and focus returns to its button`, async ({ page }) => {
      const button = page.getByRole('button', { name: 'Help' })
      await button.focus()
      await page.keyboard.press(key)
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('menuitem', { name: LABELS.documentation })).toBeFocused()
      // The items in the button's order, with their labels
      const ids = await helpIds(page)
      expect(ids[0]).toBe('documentation')
      expect(ids.at(-1)).toBe('legal')
      await expect(menu.getByRole('menuitem')).toHaveText(ids.map(id => LABELS[id]!))
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      await expect(button).toBeFocused()
    })
  }

  test('the arrow keys, Home and End move between its items and never leave the menu', async ({ page }) => {
    const button = page.getByRole('button', { name: 'Help' })
    await button.focus()
    await page.keyboard.press('ArrowDown')
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const items = menu.getByRole('menuitem')
    const count = await items.count()
    expect(count).toBeGreaterThanOrEqual(2)
    await expect(items.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(items.last()).toBeFocused()
    await page.keyboard.press('Home')
    await expect(items.first()).toBeFocused()
    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown']) {
      await page.keyboard.press(key)
      const focusedInMenu = await menu.evaluate(el => el.contains(document.activeElement) && document.activeElement?.getAttribute('role') === 'menuitem')
      expect([key, focusedInMenu]).toEqual([key, true])
    }
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
  })

  test('"Documentation" opens the Cloud and Specs help page on the docs site in a new tab, with noopener noreferrer', async ({ page }) => {
    await page.getByRole('button', { name: 'Help' }).click()
    const item = page.getByRole('menuitem', { name: LABELS.documentation })
    await expect(item).toHaveAttribute('href', DOCS_URL)
    await expect(item).toHaveAttribute('target', '_blank')
    expect(((await item.getAttribute('rel')) ?? '').split(/\s+/).sort()).toEqual(['noopener', 'noreferrer'])
  })

  test('"Service status" opens the status page in a new tab, with noopener noreferrer', async ({ page }) => {
    await skipWithout(page, 'status')
    await page.getByRole('button', { name: 'Help' }).click()
    const item = page.getByRole('menuitem', { name: LABELS.status })
    await expect(item).toHaveAttribute('href', new URL(STATUS_URL).href)
    await expect(item).toHaveAttribute('target', '_blank')
    const rel = (await item.getAttribute('rel')) ?? ''
    expect(rel.split(/\s+/).sort()).toEqual(['noopener', 'noreferrer'])
  })

  test('"Report a problem" signed out: a draft to the support address with the browser and the version only', async ({ page }) => {
    await skipWithout(page, 'report')
    const ids = await helpIds(page)
    expect(ids.indexOf('report')).toBe(ids.includes('status') ? ids.indexOf('status') + 1 : 1)
    const { to, names, subject, lines } = await readDraft(page)
    expect(to).toBe(SUPPORT_EMAIL)
    expect(names).toEqual(['subject', 'body'])
    expect(subject).toBe(en('web.help.report.subject', { product: en('web.shell.productName') }))
    const values = draftValues(lines)
    expect(Object.keys(values)).toEqual([en('web.help.report.userAgent'), en('web.help.report.release')])
    expect(values[en('web.help.report.userAgent')]).toBe(await page.evaluate(() => navigator.userAgent))
  })

  test('axe finds no violation at the failing impacts with the menu open', async ({ page }) => {
    await page.getByRole('button', { name: 'Help' }).click()
    await expect(page.getByRole('menu')).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})

test.describe('"Report a problem" after an error @smoke', () => {
  test('carries the forced error\'s request id and the organisation id, then the workspace id, still after a reload', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 500/)
    const requestId = `req_e2e_${randomUUID().slice(0, 8)}`
    const list = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/workspaces`
    await page.route(list, route => route.fulfill({ status: 500, ...errorBody('internal', requestId) }))
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.locator('[data-help-menu]')).toBeVisible()
    await skipWithout(page, 'report')
    // The page names the reference the draft carries
    await expect(page.getByText(requestId)).toBeVisible()
    const first = await readDraft(page)
    expect(first.to).toBe(SUPPORT_EMAIL)
    expect(first.names).toEqual(['subject', 'body'])
    expect(draftValues(first.lines)).toEqual({
      [en('web.help.report.orgId')]: org.id,
      [en('web.help.report.requestId')]: requestId,
      [en('web.help.report.userAgent')]: await page.evaluate(() => navigator.userAgent),
      [en('web.help.report.release')]: expect.any(String),
    })
    // Nothing from the page: not its address, its slug or its name
    expect(first.lines.join('\n')).not.toContain(org.slug)
    expect(first.lines.join('\n')).not.toContain(org.name)
    await page.unroute(list)

    // A workspace page (a full page load): its id joins, and the tab still has the reference. Its workspace is never
    // answered, so the page stays on its loading screen, inside the shell's frame
    const workspaceId = randomUUID()
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/workspaces/${workspaceId}`, () => {})
    await page.goto(`/o/${org.slug}/agents/w/${workspaceId}`)
    await expect(page.locator('[data-help-menu]')).toBeVisible()
    const second = draftValues((await readDraft(page)).lines)
    expect(second[en('web.help.report.orgId')]).toBe(org.id)
    expect(second[en('web.help.report.workspaceId')]).toBe(workspaceId)
    expect(second[en('web.help.report.requestId')]).toBe(requestId)
    // Leave with the workspace's request still held, so it never reaches platform-api (a 404 for a made-up id)
    await page.goto('about:blank')
  })

  test('a hostile request id on the error screen stays inside the draft\'s body: no recipient, field or header is added', async ({ page, signInAs, consoleGuard }) => {
    consoleGuard.allow(/status of 500/)
    await signInAs(page, 'member@acme.test')
    await skipWithout(page, 'report')
    // 61 characters: within PLT-01's 64, so the client reads it from the body and the error screen shows it
    const hostile = 'req&cc=a@evil.example?bcc=b@evil.example\r\nBcc: c@evil.example'
    await page.route('**/api/v1/me', route => route.fulfill({ status: 500, ...errorBody('internal', hostile, 'req_e2e_header_only') }))
    await page.goto('/account')
    await expect(page.getByRole('heading', { level: 1, name: en('web.shell.connectionFailed') })).toBeVisible()
    await expect(page.getByText('req&cc=a@evil.example?bcc=b@evil.example')).toBeVisible()
    const { to, names, lines } = await readDraft(page)
    expect(to).toBe(SUPPORT_EMAIL)
    expect(names).toEqual(['subject', 'body'])
    // The id the screen shows, its line break turned into spaces: still one line, under its label
    const values = draftValues(lines)
    expect(values[en('web.help.report.requestId')]).toBe('req&cc=a@evil.example?bcc=b@evil.example  Bcc: c@evil.example')
    expect(lines.filter(line => /^(to|cc|bcc|subject|body):/i.test(line.trim()))).toEqual([])
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })
})
