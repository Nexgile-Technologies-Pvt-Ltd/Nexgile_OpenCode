/**
 * WEB-12 (#482) steps 2 and 3 on the local stack, in every project of the config (WEB-11):
 *
 * - The feature check finds every required feature: the sign-in page shows, never the unsupported page. The optional
 *   features the browser lacks are logged (`[web-12] optional features …`), since those run a fallback.
 * - With `:has()` reported missing (`CSS.supports` stubbed before the app starts) the unsupported page shows the policy
 *   table and the missing id under a closed "Details", passes axe, and "Continue anyway" opens the app for that tab
 *   only: a reload keeps it, a new tab asks again.
 * - With `field-sizing` reported missing and switched off in CSS, the project chat's box grows to show 5 lines and stops
 *   at its 12rem maximum (192 px at the default root size), then scrolls. Where the browser has the property and it is
 *   not stubbed, the box gets no inline height (the desktop's path).
 * - A browser that never runs the app (JavaScript off stands in for one that cannot parse the bundle) shows the static
 *   notice after 15 s and not before; where the app runs, the notice is gone.
 * - The program or its style sheet gets lost on the way (`packages/ui/src/lib/first-files.ts`): the page asks again by itself, and says so after a while.
 * - Step 4: in a browser on Windows (`navigator.platform` stubbed) the workspace page keeps no space for window controls
 *   and names the project from the runner's path, as on Linux.
 */
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

const POLICY = [
  ['web.browser.policy.chrome', 'web.browser.policy.latestTwoStable'],
  ['web.browser.policy.edge', 'web.browser.policy.latestTwo'],
  ['web.browser.policy.firefox', 'web.browser.policy.firefoxVersions'],
  ['web.browser.policy.safariMac', 'web.browser.policy.latestTwo'],
  ['web.browser.policy.safariIos', 'web.browser.policy.latestTwo'],
] as const

/** Before the app starts: `CSS.supports` answers false for the given checks, as an older browser would. */
async function reportMissing(page: Page, values: string[]): Promise<void> {
  await page.addInitScript((missing: string[]) => {
    const supports = CSS.supports.bind(CSS)
    CSS.supports = ((property: string, value?: string) => {
      const asked = value === undefined ? property : `${property}: ${value}`
      return missing.includes(asked) ? false : value === undefined ? supports(property) : supports(property, value)
    }) as typeof CSS.supports
  }, values)
}

const unsupportedPage = (page: Page) => page.getByTestId('unsupported-browser')
const signInHeading = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.signIn.title') })

test.describe('the feature check', () => {
  test('finds every required feature: the sign-in page shows, not the unsupported page', async ({ page }) => {
    await page.goto('/sign-in')
    await expect(signInHeading(page)).toBeVisible()
    await expect(unsupportedPage(page)).toHaveCount(0)
    const optional = await page.evaluate(() => ({
      'css-field-sizing': CSS.supports('field-sizing', 'content'),
      'css-highlights': 'highlights' in CSS,
    }))
    const lacking = Object.entries(optional).filter(([, present]) => !present).map(([id]) => id)
    console.log(`[web-12] optional features missing in ${test.info().project.name}: ${lacking.length ? lacking.join(', ') : 'none'}`)
  })

  test('with :has() missing: the unsupported page lists the policy, passes axe, and Continue anyway opens the app for this tab only', async ({ page, context }) => {
    await reportMissing(page, ['selector(:has(a))'])
    await page.goto('/sign-in')
    const unsupported = unsupportedPage(page)
    await expect(unsupported).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: en('web.browser.unsupported.title') })).toBeFocused()
    await expect(page).toHaveTitle(`${en('web.titles.unsupported')} · ${en('web.shell.productName')}`)
    const rows = unsupported.getByTestId('supported-browsers').getByRole('listitem')
    await expect(rows).toHaveCount(POLICY.length)
    for (const [index, [name, versions]] of POLICY.entries()) {
      await expect(rows.nth(index)).toContainText(en(name))
      await expect(rows.nth(index)).toContainText(en(versions))
    }
    // Details is closed; opened, it names the missing feature
    const missing = unsupported.getByTestId('missing-features')
    await expect(missing).toBeHidden()
    await expectNoSeriousViolations(page)
    await shot(page, 'unsupported-browser')
    await unsupported.getByText(en('web.browser.unsupported.details'), { exact: true }).click()
    await expect(missing).toHaveText('css-has')
    await expectNoSeriousViolations(page)
    await expect(signInHeading(page)).toHaveCount(0)

    await unsupported.getByRole('button', { name: en('web.browser.unsupported.continue') }).click()
    await expect(signInHeading(page)).toBeVisible()
    await expect(unsupported).toHaveCount(0)
    // The same tab after a reload: still the app
    await page.reload()
    await expect(signInHeading(page)).toBeVisible()
    await expect(unsupported).toHaveCount(0)

    // A new tab asks again (its own sessionStorage)
    const second = await context.newPage()
    await reportMissing(second, ['selector(:has(a))'])
    await second.goto('/sign-in')
    await expect(unsupportedPage(second)).toBeVisible()
    await second.close()
  })
})

test.describe('growing text boxes', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  // The page leaves the app before its workspace's runner goes, so no read is cut off by the deletion
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('without field-sizing the project chat box grows to 5 lines and stops at 192 px; with it, no inline height', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const box = page.getByTestId('project-chat-input')
    await expect(box).toBeVisible()
    const native = await page.evaluate(() => CSS.supports('field-sizing', 'content'))
    const inline = () => box.evaluate(el => (el as HTMLTextAreaElement).style.height)
    if (native) {
      // The browser grows the box itself (every desktop build): the hook leaves it alone
      await box.fill('one\ntwo\nthree')
      expect(await inline()).toBe('')
    }

    // The same page as an older browser sees it: the check says no, and the property does nothing
    await reportMissing(page, ['field-sizing: content'])
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style')
        style.textContent = 'textarea { field-sizing: fixed !important; }'
        document.head.append(style)
      })
    })
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
    await expect(box).toBeVisible({ timeout: 60_000 })
    const size = () => box.evaluate(el => {
      const style = getComputedStyle(el)
      return { height: el.getBoundingClientRect().height, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, lineHeight: Number.parseFloat(style.lineHeight), fieldSizing: style.getPropertyValue('field-sizing') }
    })
    // What was typed and not sent is still there; without it the box is one line high
    if (native) await expect(box).toHaveValue('one\ntwo\nthree')
    await box.fill('')
    const one = await size()
    if (native) expect(one.fieldSizing).toBe('fixed')

    await box.fill(['1', '2', '3', '4', '5'].join('\n'))
    const five = await size()
    // All five lines show: no scrolling inside the box, and it grew by four lines
    expect(five.scrollHeight).toBeLessThanOrEqual(five.clientHeight)
    expect(five.height - one.height).toBeCloseTo(4 * five.lineHeight, 0)
    expect(five.height).toBeLessThan(192)

    await box.fill(Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n'))
    const twelve = await size()
    expect(twelve.height).toBe(192)
    expect(twelve.scrollHeight).toBeGreaterThan(twelve.clientHeight)
    await shot(page, 'project-chat-box-without-field-sizing')

    // Emptied without typing (sent), it shrinks back to one line
    await box.fill('')
    await expect.poll(async () => (await size()).height).toBe(one.height)
    console.log(`[web-12] growing box (${test.info().project.name}, native field-sizing ${native}): 1 line ${one.height} px, 5 lines ${five.height} px, 12 lines ${twelve.height} px`)
  })
})

test.describe('a browser on Windows', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  // The page leaves the app before its workspace's runner goes, so no read is cut off by the deletion
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  // Step 4: paths and the title row follow the host (the runner, a Linux container), not the person's OS
  test('the workspace page keeps no space for window controls and reads the runner\'s paths', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width: 1280, height: 800 })
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const inset = () => page.locator('[data-shell-desktop]').evaluate(el => (el as HTMLElement).style.getPropertyValue('--titlebar-right-inset'))
    const project = page.getByTestId('project-name-menu')
    const here = { inset: await inset(), project: await project.textContent() }
    expect(here.inset).toMatch(/^\d+px$/)

    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Win32', configurable: true }))
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
    await expect(project).toBeVisible({ timeout: 60_000 })
    expect(await page.evaluate(() => navigator.platform)).toBe('Win32')
    // The desktop app on Windows reserves 138 px for its caption buttons; the browser has none
    expect(await inset()).toBe(here.inset)
    expect(await project.textContent()).toBe(here.project)
    await expect(project).toContainText('hello-world')
  })
})

/** A tab of a browser that never runs the app: JavaScript off stands in for one that cannot parse the bundle. */
async function withoutScripts(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL: stack.web })
  try {
    await run(await context.newPage())
  } finally {
    await context.close()
  }
}

test.describe('the fallback notice', () => {
  test('shows after 15 s in a browser that never runs the app, not before; the app removes it', async ({ page, browser }) => {
    test.setTimeout(90_000)
    const words = 'Nexgile Code is taking a long time to start. If nothing appears, reload the page. If that does not help, this browser may not be able to run it: use a current version of Chrome, Microsoft Edge, Firefox or Safari.'
    await withoutScripts(browser, async notRunning => {
      const loaded = Date.now()
      await notRunning.goto('/sign-in')
      const notice = notRunning.locator('#_unsupported')
      await expect(notice).toHaveText(words)
      await holds(() => notice.isVisible(), false, 10_000, 'the notice before 15 s')
      await expect(notice).toBeVisible({ timeout: 15_000 })
      const shownMs = Date.now() - loaded
      expect(shownMs).toBeGreaterThanOrEqual(15_000)
      console.log(`[web-12] fallback notice (${test.info().project.name}): visible ${shownMs} ms after the page loaded`)
      await shot(notRunning, 'fallback-notice')
    })

    // Where the app runs, React replaced the loader and the notice
    await page.goto('/sign-in')
    await expect(signInHeading(page)).toBeVisible()
    await expect(page.locator('#_unsupported')).toHaveCount(0)
    await expect(page.locator('#_loader')).toHaveCount(0)
  })
})

test.describe('a first file that gets lost on the way', () => {
  /** Loses the files of this name in so many loads of the page, and says what was asked for. */
  const loses = async (page: Page, what: RegExp, times: number): Promise<string[]> => {
    const asked: string[] = []
    const left = new Map<string, number>()
    await page.route(what, route => {
      const path = new URL(route.request().url()).pathname
      asked.push(path)
      const now = left.get(path) ?? times
      left.set(path, now - 1)
      return now > 0 ? route.abort('connectionreset') : route.fallback()
    })
    return asked
  }

  test('the program twice, one of its parts, and the style sheet: the page begins by itself and looks as ever', async ({ page, consoleGuard }) => {
    consoleGuard.allow(/ERR_CONNECTION_RESET|NS_ERROR_NET_RESET|Failed to load resource|access control checks|connection was lost/i)
    const first = await page.request.get('/sign-in').then(answer => answer.text())
    const names = (tag: RegExp) => [...first.matchAll(tag)].map(([, path]) => path!)
    const [program] = names(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)
    const styles = names(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)
    test.skip(!program?.startsWith('/assets/'), 'the development server builds each file when it is asked for')
    const asked = await loses(page, new RegExp(`${program!.replaceAll('.', '\\.')}$`), 2)
    await page.goto('/sign-in')
    await expect(signInHeading(page)).toBeVisible({ timeout: 20_000 })
    expect(asked).toHaveLength(3)
    await page.unrouteAll()
    const part = names(/<link[^>]*rel="modulepreload"[^>]*href="([^"]*react[^"]*)"/g)[0]!
    await loses(page, new RegExp(`${part.replaceAll('.', '\\.')}$`), 1)
    await page.reload()
    await expect(signInHeading(page)).toBeVisible({ timeout: 20_000 })
    await page.unrouteAll()
    await loses(page, /\/assets\/[^/]+\.css$/, 1)
    await page.reload()
    await expect.poll(() => page.evaluate(() => [...document.styleSheets].length)).toBeGreaterThanOrEqual(styles.length)
    await expect(signInHeading(page)).toBeVisible()
    await shot(page, 'after-lost-styles')
  })

  test('nothing comes for a while: the page says so with a button, and begins when it comes again', async ({ page, consoleGuard }) => {
    consoleGuard.allow(/ERR_CONNECTION_RESET|NS_ERROR_NET_RESET|Failed to load resource|access control checks|connection was lost/i)
    test.skip(!(await page.request.get('/sign-in').then(answer => answer.text())).includes('/assets/'), 'the development server builds each file when it is asked for')
    await page.route(/\/assets\//, route => route.abort('connectionreset'))
    await page.goto('/sign-in')
    const notice = page.locator('#_unsupported')
    await expect(notice).toHaveText('The connection was lost while Nexgile Code was loading. The page tries again by itself. Reload', { timeout: 15_000 })
    await expect(notice).toBeVisible()
    await shot(page, 'first-files-lost')
    await page.unrouteAll()
    await expect(signInHeading(page)).toBeVisible({ timeout: 20_000 })
    await expect(notice).toHaveCount(0)
  })
})
