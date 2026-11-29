/**
 * The web app on the development runner (WEB-01): the shared app in Chromium, on the headless
 * server through the web app's development server (./playwright.config.ts starts both).
 *
 * 1. Connect with the server's token, finish onboarding with an "OpenAI compatible" connection to
 *    the fake model server, create a workspace and chat: "hello" gets `Hello from the fake model`.
 *    No console error, no uncaught error, no request to another host.
 * 2. Reloading on a shared-app address returns to the same view; Back moves through the shared
 *    app's history without re-mounting the page (no second WebSocket).
 * 3. A wrong token shows the error screen (`role="alert"`) with Retry and not the shared app; the
 *    right token and Retry show the shared app.
 * 4. `/does-not-exist` is the not-found page (HTTP 200, link to `/`); `/o/acme/agents` names its
 *    route and WEB-04.
 * 5. axe-core finds no serious or critical violation (apps/electron/quality/budgets.json) on
 *    `/__dev/runner`, the not-found page, a placeholder page and the error screen, light and dark.
 *
 * The tests share the one headless server and run in order: the first makes the workspace and the
 * connection the next ones open.
 */
import { expect, test, type Page, type WebSocket } from '@playwright/test'
import { createRequire } from 'node:module'
import budgets from '../../../electron/quality/budgets.json' with { type: 'json' }
import { startFakeLlmServer, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server'
import { chooseApiProvider, E2E_API_KEY, E2E_MODEL, PROVIDER_FORM_TITLE, sendPrompt, transcriptMessage } from '../../../electron/e2e/support/setup'

const require = createRequire(import.meta.url)
const WEB_HOST = 'localhost:5180'
const DEV_RUNNER = '/__dev/runner'
const WORKSPACE_NAME = 'Web smoke'
const WORKSPACE_SLUG = 'web-smoke'
const REPLY = 'Hello from the fake model'

function serverToken(): string {
  const token = process.env.NEXGILE_E2E_DEV_TOKEN
  if (!token) throw new Error('NEXGILE_E2E_DEV_TOKEN is not set: run through apps/web/e2e/dev-runner/playwright.config.ts')
  return token
}

/**
 * React 18's development build reports misuse in the shared app's own components through
 * `console.error` with a message that starts with "Warning: " (for example "Function components
 * cannot be given refs" from `components/ui/popover.tsx` inside a tooltip). The development
 * server serves that build, the desktop's production build has none of them, and they are not
 * errors of the page: they are printed for the record and not counted.
 */
const REACT_DEV_WARNING = /^Warning: /

/** What a page did that a test checks afterwards. */
interface Watch {
  consoleErrors: string[]
  reactDevWarnings: string[]
  pageErrors: string[]
  /** Requests to any host other than the web app's own. */
  otherHosts: string[]
  /** WebSockets the page opened to the development runner. */
  runnerSockets: WebSocket[]
}

function watch(page: Page): Watch {
  const seen: Watch = { consoleErrors: [], reactDevWarnings: [], pageErrors: [], otherHosts: [], runnerSockets: [] }
  page.on('console', message => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (REACT_DEV_WARNING.test(text)) {
      seen.reactDevWarnings.push(text)
      console.log(`[web-01] React development warning (not counted): ${text.split('\n')[0]}`)
    } else {
      seen.consoleErrors.push(text)
    }
  })
  page.on('pageerror', error => seen.pageErrors.push(error.message))
  page.on('request', request => {
    const url = new URL(request.url())
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.host !== WEB_HOST) seen.otherHosts.push(request.url())
  })
  page.on('websocket', socket => {
    const url = new URL(socket.url())
    if (url.host !== WEB_HOST) seen.otherHosts.push(socket.url())
    if (url.pathname === DEV_RUNNER) seen.runnerSockets.push(socket)
  })
  return seen
}

/** The page's own heading and form of `/__dev/runner` (no token kept in this tab yet). */
async function connect(page: Page, token: string): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Connect to the development server' })).toBeVisible()
  await page.getByLabel('Server token').fill(token)
  await page.getByRole('button', { name: 'Connect' }).click()
}

/** The shared app is on screen once its workspace switcher is (first run: the provider form instead). */
const workspaceSwitcher = (page: Page) => page.getByRole('button', { name: /Select workspace/i, includeHidden: true }).first()

interface AxeViolation {
  id: string
  impact: string | null
  help: string
  nodes: Array<{ target: string[]; html: string }>
}

/** axe-core on the whole page with the desktop budget's tags; returns the failing violations. */
async function seriousViolations(page: Page): Promise<AxeViolation[]> {
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
  const violations = await page.evaluate(async tags => {
    const axe = (window as unknown as { axe: { run(context: unknown, options: unknown): Promise<{ violations: any[] }> } }).axe
    const result = await axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] })
    return result.violations.map(v => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n: any) => ({ target: n.target.map(String), html: String(n.html).slice(0, 200) })),
    }))
  }, budgets.accessibility.axeTags)
  return violations.filter(v => (budgets.accessibility.failOnImpact as string[]).includes(v.impact ?? ''))
}

const describeViolations = (violations: AxeViolation[]) =>
  violations.flatMap(v => v.nodes.map(n => `[${v.impact}] ${v.id}: ${v.help} at ${n.target.join(' ')}: ${n.html}`)).join('\n')

let llm: FakeLlmServer

test.beforeAll(async () => {
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterAll(async () => {
  await llm?.close()
})

test.describe.configure({ mode: 'serial' })

test('connects with the token, and a chat in a new workspace gets the fake model reply', async ({ page }) => {
  test.setTimeout(300_000)
  const seen = watch(page)

  const start = Date.now()
  await page.goto(DEV_RUNNER)
  await connect(page, serverToken())
  // The first load of a clean checkout also has Vite pre-bundle the shared app's dependencies
  await expect(page.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible({ timeout: 180_000 })
  console.log(`[web-01] first load: shared app's first screen ${Date.now() - start} ms after opening ${DEV_RUNNER}`)

  // Onboarding: an "OpenAI compatible" connection to the fake model
  await chooseApiProvider(page, 'Custom')
  await page.locator('#api-key').fill(E2E_API_KEY)
  await page.locator('#base-url').fill(llm.baseUrl)
  await page.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await page.locator('#connection-default-model').fill(E2E_MODEL)
  await page.getByTestId('provider-finish').click()
  await expect(page.getByText("You're all set!")).toBeVisible()
  await page.getByRole('button', { name: 'Get Started' }).click()

  // A fresh server has no workspace: create one
  await workspaceSwitcher(page).click()
  await page.getByRole('menuitem', { name: 'Add Workspace…' }).click()
  await page.getByRole('button', { name: /Create new/ }).click()
  await page.getByPlaceholder('My Workspace').fill(WORKSPACE_NAME)
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible()
  // The shared app keeps the workspace in the address, so a reload comes back to it
  await expect.poll(() => new URL(page.url()).searchParams.get('ws')).toBe(WORKSPACE_SLUG)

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

test('an unknown address is the not-found page with HTTP 200; a reserved one names its route and issue', async ({ page }) => {
  const response = await page.goto('/does-not-exist')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Go to the start page' })).toHaveAttribute('href', '/')

  await page.goto('/o/acme/agents')
  await expect(page.getByRole('heading', { name: 'Not built yet' })).toBeVisible()
  await expect(page.locator('[data-route-pattern="/o/:orgSlug/agents"]')).toContainText('WEB-04')

  // In a development build the start page is the development runner
  await page.goto('/')
  await expect(page).toHaveURL(new RegExp(`${DEV_RUNNER}$`))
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
      ['a placeholder page', async () => {
        await page.goto('/o/acme/agents')
        await expect(page.getByRole('heading', { name: 'Not built yet' })).toBeVisible()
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
