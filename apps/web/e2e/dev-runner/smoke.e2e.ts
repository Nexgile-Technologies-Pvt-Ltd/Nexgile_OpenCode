/**
 * The web app on the development runner (WEB-01): the shared app in Chromium, Firefox and WebKit
 * (WEB-11), on the headless server through the web app's development server
 * (./playwright.config.ts starts both, and runs the browsers one after the other on them).
 *
 * 1. Connect with the server's token, finish onboarding with an "OpenAI compatible" connection to
 *    the fake model server, create a workspace and chat: "hello" gets `Hello from the fake model`.
 *    No console error, no uncaught error, no request to another host.
 * 2. Reloading on a shared-app address returns to the same view; Back moves through the shared
 *    app's history without re-mounting the page (no second WebSocket).
 * 3. A wrong token shows the error screen (`role="alert"`) with Retry and not the shared app; the
 *    right token and Retry show the shared app.
 * 4. `/does-not-exist` is the not-found page (HTTP 200, link to `/`); `/f/<org>/<token>` names its
 *    route and SAG-05. `/` follows the session (WEB-03): with no platform-api behind this suite's
 *    dev server it is the error screen, with a link to the development runner.
 * 5. axe-core finds no serious or critical violation (apps/electron/quality/budgets.json) on
 *    `/__dev/runner`, the not-found page, a placeholder page and the error screen, light and dark.
 *
 * The tests share the one headless server and run in order: the first makes the workspace and the
 * connection the next ones open (in the first browser; the later browsers find them there).
 */
import { expect, test } from '@playwright/test'
import { startFakeLlmServer, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server'
import { E2E_MODEL, PROVIDER_FORM_TITLE, sendPrompt, transcriptMessage } from '../../../electron/e2e/support/setup'
import {
  connect,
  createWorkspace,
  DEV_RUNNER,
  describeViolations,
  FAKE_LLM_PORT,
  hasSuiteWorkspace,
  onboard,
  REPLY,
  seriousViolations,
  serverToken,
  watch,
  WORKSPACE_NAME,
  WORKSPACE_SLUG,
  workspaceSwitcher,
} from './support'

/**
 * A page that needs no session: SAG-05's public feedback form. Every reserved route is built now (SAG-05 built this
 * one, OPS-14 the legal pages), so no address shows WEB-01's placeholder any more.
 */
const SIGNED_OUT_PATH = '/f/00000000-0000-4000-8000-000000000001/e2e-token'

let llm: FakeLlmServer

test.beforeAll(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, port: FAKE_LLM_PORT })
})

test.afterAll(async () => {
  await llm?.close()
})

test.describe.configure({ mode: 'serial' })

test('connects with the token, and a chat in a new workspace gets the fake model reply', async ({ page }) => {
  test.setTimeout(300_000)
  const seen = watch(page)

  // A later browser (./playwright.config.ts runs Chromium, then Firefox, then WebKit on the one
  // server) finds the first one's connection and workspace there, and opens that workspace
  const fresh = !hasSuiteWorkspace()
  const start = Date.now()
  await page.goto(fresh ? DEV_RUNNER : `${DEV_RUNNER}?ws=${WORKSPACE_SLUG}&route=allSessions`)
  await connect(page, serverToken())
  // The first load of a clean checkout also has Vite pre-bundle the shared app's dependencies
  await expect(fresh ? page.getByRole('heading', { name: PROVIDER_FORM_TITLE }) : workspaceSwitcher(page)).toBeVisible({ timeout: 180_000 })
  console.log(`[web-01] first load: shared app's first screen ${Date.now() - start} ms after opening ${DEV_RUNNER}`)

  if (fresh) {
    // Onboarding: an "OpenAI compatible" connection to the fake model
    await onboard(page, llm)
    // A fresh server has no workspace: create one. The shared app keeps the workspace in the
    // address, so a reload comes back to it
    await createWorkspace(page)
  } else {
    await expect(workspaceSwitcher(page)).toContainText(WORKSPACE_NAME, { timeout: 60_000 })
  }
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible()

  await sendPrompt(page, 'hello')
  await expect(transcriptMessage(page, REPLY)).toBeVisible({ timeout: 90_000 })
  expect(llm.requests.some(request => request.url.endsWith('/chat/completions') && request.body?.model === E2E_MODEL)).toBe(true)

  expect(seen.pageErrors, 'uncaught errors').toEqual([])
  expect(seen.consoleErrors, 'console errors').toEqual([])
  expect(seen.otherHosts, 'requests to another host').toEqual([])
  console.log(`[web-01] connections to the runner during the first load: ${seen.runnerSockets.length}`)
})

test('a reload returns to the same view, and Back moves through the shared app without re-mounting', async ({ page }) => {
  const seen = watch(page)
  const address = `${DEV_RUNNER}?ws=${WORKSPACE_SLUG}&route=allSessions`
  await page.goto(address)
  await connect(page, serverToken())
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  await expect(workspaceSwitcher(page)).toContainText(WORKSPACE_NAME)
  const view = new URL(page.url()).searchParams.get('route')
  expect(view).toBeTruthy()

  // Reload: the token is kept in this tab, so the page connects again by itself, to the same view
  const reloadStart = Date.now()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  console.log(`[web-01] cold start (reload, warm dev server): shared app's first screen after ${Date.now() - reloadStart} ms`)
  await expect(page.getByRole('heading', { name: 'Connect to the development server' })).toHaveCount(0)
  await expect(workspaceSwitcher(page)).toContainText(WORKSPACE_NAME)
  expect(new URL(page.url()).searchParams.get('ws')).toBe(WORKSPACE_SLUG)
  expect(new URL(page.url()).searchParams.get('route')).toBe(view)
  expect(seen.runnerSockets).toHaveLength(2)

  // Move inside the shared app (Creations, then Workstreams), then Back: the shared app moves
  // through its own history on the same page, over the same connection. Its first Back after a
  // navigation stays on the newer view, as in the desktop app: NavigationContext writes the new
  // route over the current history entry before it adds the next one (see the WEB-01 issue comment).
  await page.evaluate(() => {
    (document.querySelector('[data-workspace-app]') as HTMLElement & { __mark?: string }).__mark = 'before-back'
  })
  const route = () => new URL(page.url()).searchParams.get('route')
  await page.getByRole('button', { name: 'Creations', exact: true }).first().click()
  await expect.poll(route).toBe('artifacts')
  await page.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect.poll(route).toBe('projects')
  const seq = () => page.evaluate(() => (history.state as { seq?: number } | null)?.seq ?? 0)
  const newest = await seq()
  await page.goBack()
  await expect.poll(seq).toBe(newest - 1)
  await page.goBack()
  await expect.poll(seq).toBe(newest - 2)
  await expect.poll(route).toBe('artifacts')
  await page.goForward()
  await expect.poll(seq).toBe(newest - 1)
  const mark = await page.evaluate(() => (document.querySelector('[data-workspace-app]') as HTMLElement & { __mark?: string }).__mark)
  expect(mark, 'the page element survived Back (no re-mount)').toBe('before-back')
  expect(seen.runnerSockets, 'Back opened no new connection').toHaveLength(2)
  expect(seen.runnerSockets[1]!.isClosed()).toBe(false)
  expect(seen.pageErrors).toEqual([])
  expect(seen.consoleErrors).toEqual([])
})

test('a wrong token shows the error screen with Retry; the right token and Retry show the shared app', async ({ page }) => {
  const seen = watch(page)
  await page.goto(DEV_RUNNER)
  await connect(page, 'not-the-token')
  const alert = page.getByRole('alert')
  await expect(alert).toBeVisible({ timeout: 30_000 })
  await expect(alert.getByRole('heading', { name: 'Could not connect' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  // Not the shared app
  await expect(page.locator('[data-workspace-app]')).toBeHidden()
  await expect(workspaceSwitcher(page)).toHaveCount(0)

  // The token field sits above Retry; a token typed there replaces the kept one
  await page.getByLabel('Server token').fill(serverToken())
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('alert').filter({ hasText: 'Could not connect' })).toHaveCount(0)
  expect(seen.pageErrors).toEqual([])
  expect(seen.otherHosts).toEqual([])
})

test('an unknown address is the not-found page with HTTP 200; a page that needs no session opens signed out', async ({ page }) => {
  const response = await page.goto('/does-not-exist')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Go to the start page' })).toHaveAttribute('href', '/')

  // A page that needs no session (the organisation pages are behind WEB-03's sign-in guard): the feedback form asks
  // platform-api for the form, which this suite does not run, so it says the form could not be opened and offers
  // Retry, at its own address and without sending the visitor to the sign-in page
  await page.goto(SIGNED_OUT_PATH)
  await expect(page.getByRole('heading', { name: 'This form could not be opened' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${SIGNED_OUT_PATH}$`))

  // The start page asks the platform who is signed in; this suite runs no platform-api, so it is the
  // error screen, and in a development build it links to the development runner
  await page.goto('/')
  await expect(page.getByRole('alert').getByRole('heading', { name: 'Could not connect' })).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole('link', { name: 'Open the development runner' }).click()
  await expect(page).toHaveURL(new RegExp(`${DEV_RUNNER}$`))
  await expect(page.getByRole('heading', { name: 'Connect to the development server' })).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`axe finds no serious or critical violation on the shell's pages (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    const pages: Array<[name: string, open: () => Promise<void>]> = [
      ['the development runner form', async () => {
        await page.goto(DEV_RUNNER)
        await expect(page.getByRole('heading', { name: 'Connect to the development server' })).toBeVisible()
      }],
      ['the not-found page', async () => {
        await page.goto('/does-not-exist')
        await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
      }],
      ['a page that needs no session', async () => {
        await page.goto(SIGNED_OUT_PATH)
        await expect(page.getByRole('heading', { name: 'This form could not be opened' })).toBeVisible({ timeout: 30_000 })
      }],
      ['the start page without platform-api', async () => {
        await page.goto('/')
        await expect(page.getByRole('link', { name: 'Open the development runner' })).toBeVisible({ timeout: 30_000 })
      }],
      ['the error screen', async () => {
        await page.goto(DEV_RUNNER)
        await connect(page, 'not-the-token')
        await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 })
      }],
    ]
    const failures: string[] = []
    for (const [name, open] of pages) {
      await open()
      const violations = await seriousViolations(page)
      if (violations.length > 0) failures.push(`${name}:\n${describeViolations(violations)}`)
    }
    expect(failures.join('\n\n')).toBe('')
  })
}
