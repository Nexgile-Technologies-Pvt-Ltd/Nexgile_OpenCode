/**
 * Shared steps of the web app's development-runner suite (WEB-01, WEB-02): connecting with the
 * server's token, onboarding against the fake model, watching a page for errors, and axe-core.
 * Not a test file (no `.e2e.ts`), so Playwright loads it only through the tests that import it.
 */
import { expect, type Page, type WebSocket } from '@playwright/test'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import budgets from '../../../electron/quality/budgets.json' with { type: 'json' }
import type { FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server'
import { chooseApiProvider, E2E_API_KEY, E2E_MODEL, PROVIDER_FORM_TITLE } from '../../../electron/e2e/support/setup'
import { DEFAULT_CONSOLE_ALLOW } from '../support/guards.ts'
import { animationsDone } from '../support/waits.ts'

const require = createRequire(import.meta.url)
export const WEB_HOST = 'localhost:5180'
export const DEV_RUNNER = '/__dev/runner'
export const WORKSPACE_NAME = 'Web smoke'
export const WORKSPACE_SLUG = 'web-smoke'
export const REPLY = 'Hello from the fake model'
/**
 * The fake model's port. The suite's files run one after the other on one server, whose
 * connection (made by the first file) keeps this address, so each file starts its own fake model
 * on the same port.
 */
export const FAKE_LLM_PORT = Number(process.env.NEXGILE_E2E_FAKE_LLM_PORT ?? 4196)

export function serverToken(): string {
  const token = process.env.NEXGILE_E2E_DEV_TOKEN
  if (!token) throw new Error('NEXGILE_E2E_DEV_TOKEN is not set: run through apps/web/e2e/dev-runner/playwright.config.ts')
  return token
}

/** The server's throwaway config folder (the workspaces live under it). */
export function serverConfigDir(): string {
  const dir = process.env.NEXGILE_E2E_DEV_CONFIG_DIR
  if (!dir) throw new Error('NEXGILE_E2E_DEV_CONFIG_DIR is not set: run through apps/web/e2e/dev-runner/playwright.config.ts')
  return dir
}

/** The root folder of the suite's workspace on the server (`rootPath` in the server's config). */
export function workspaceRoot(): string {
  const config = JSON.parse(readFileSync(join(serverConfigDir(), 'config.json'), 'utf8')) as { workspaces?: Array<{ slug?: string; rootPath: string }> }
  const workspace = config.workspaces?.find(w => w.slug === WORKSPACE_SLUG)
  if (!workspace) throw new Error(`The server has no workspace ${WORKSPACE_SLUG}`)
  return workspace.rootPath
}

/** Whether the server already has the suite's workspace (a browser before this one made it). */
export function hasSuiteWorkspace(): boolean {
  const file = join(serverConfigDir(), 'config.json')
  if (!existsSync(file)) return false
  const config = JSON.parse(readFileSync(file, 'utf8')) as { workspaces?: Array<{ slug?: string }> }
  return !!config.workspaces?.some(w => w.slug === WORKSPACE_SLUG)
}

/** Every file under `dir`, as paths relative to it (none when it does not exist). */
export function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  return (readdirSync(dir, { recursive: true, withFileTypes: true }) as Array<{ isFile(): boolean; name: string; parentPath: string }>)
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1))
}

export const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

/**
 * React 18's development build reports misuse in the shared app's own components through
 * `console.error` with a message that starts with "Warning: " (for example "Function components
 * cannot be given refs" from `components/ui/popover.tsx` inside a tooltip). The development
 * server serves that build, the desktop's production build has none of them, and they are not
 * errors of the page: they are printed for the record and not counted.
 */
const REACT_DEV_WARNING = /^Warning: /

/** What a browser reports as an error that is not the page's (the stack suite's list, with reasons). */
const browserNotice = (text: string) => DEFAULT_CONSOLE_ALLOW.find(({ pattern }) => pattern.test(text))

/** The frames origin's page (WEB-13, started by the web app's `dev`). */
export const FRAME_PAGE = 'http://127.0.0.1:5181/frame.html'

/**
 * A script-free document's script, refused by the frame host's `script-src 'none'`, in Chromium's,
 * Firefox's and WebKit's words: the policy doing its job (the workspace's earlier chats show their
 * HTML blocks again on load), not counted when the frames origin's page logs it.
 */
const FRAME_SCRIPT_REFUSED = /violates the following Content Security Policy directive: "script-src 'none'"|violates the following directive: “script-src 'none'”|does not appear in the script-src directive of the Content Security Policy/

type ConsolePart = { error: string; stack: string } | { text: string } | null

/** Prefix of the web host's line about a hidden method that was called (`hidden-methods.ts`). */
export const WEB_HOST_LOG_PREFIX = '[web-host]'

/** What a page did that a test checks afterwards. */
export interface Watch {
  consoleErrors: string[]
  reactDevWarnings: string[]
  pageErrors: string[]
  /** `[web-host]` lines: hidden methods the page called. */
  hostLines: string[]
  /** Requests to any host other than the web app's own. */
  otherHosts: string[]
  /** WebSockets the page opened to the development runner. */
  runnerSockets: WebSocket[]
}

export function watch(page: Page, label = 'web-01'): Watch {
  const seen: Watch = { consoleErrors: [], reactDevWarnings: [], pageErrors: [], hostLines: [], otherHosts: [], runnerSockets: [] }
  page.on('console', message => {
    const text = message.text()
    if (text.startsWith(WEB_HOST_LOG_PREFIX)) seen.hostLines.push(text)
    if (message.type() !== 'error') return
    if (REACT_DEV_WARNING.test(text)) {
      seen.reactDevWarnings.push(text)
      console.log(`[${label}] React development warning (not counted): ${text.split('\n')[0]}`)
    } else if (message.location().url?.startsWith(`${FRAME_PAGE}#`) && FRAME_SCRIPT_REFUSED.test(text)) {
      console.log(`[${label}] script-free frame refused a script (not counted): ${text.split('\n')[0]}`)
    } else if (browserNotice(text)) {
      console.log(`[${label}] browser notice (not counted, ${browserNotice(text)!.reason}): ${text}`)
    } else {
      const index = seen.consoleErrors.push(text) - 1
      console.log(`[${label}] console error from ${message.location().url || '(no address)'}: ${text.split('\n')[0]!.slice(0, 300)}`)
      // Firefox and WebKit print an Error argument as its name only ("Failed to open URL: Error"):
      // once read, the text names each Error argument's name and message, as Chromium's does, and
      // the stacks are logged
      void Promise.all(message.args().map(arg => arg.evaluate((value): ConsolePart => value instanceof Error ? { error: `${value.name}: ${value.message}`, stack: value.stack ?? '' } : { text: typeof value === 'string' ? value : String(value) }).catch((): ConsolePart => null)))
        .then(parts => {
          const errors = parts.filter((part): part is { error: string; stack: string } => part !== null && 'error' in part)
          if (errors.length === 0) return
          const full = parts.map(part => part === null ? '(gone)' : 'error' in part ? part.error : part.text).join(' ')
          if (errors.some(part => !text.includes(part.error)) && seen.consoleErrors[index] === text) seen.consoleErrors[index] = full
          console.log(`[${label}] console error in full: ${full.split('\n')[0]} | ${errors.map(part => part.stack).join(' | ').slice(0, 2000)}`)
        })
        .catch(() => {})
    }
  })
  page.on('pageerror', error => {
    if (browserNotice(error.message)) console.log(`[${label}] browser notice (not counted, ${browserNotice(error.message)!.reason}): ${error.message}`)
    else seen.pageErrors.push(error.message)
  })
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
export async function connect(page: Page, token: string): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Connect to the development server' })).toBeVisible()
  await page.getByLabel('Server token').fill(token)
  await page.getByRole('button', { name: 'Connect' }).click()
}

/** The shared app is on screen once its workspace switcher is (first run: the provider form instead). */
export const workspaceSwitcher = (page: Page) => page.getByRole('button', { name: /Select workspace/i, includeHidden: true }).first()

/** Onboarding on a fresh server: an "OpenAI compatible" connection to the fake model. */
export async function onboard(page: Page, llm: FakeLlmServer): Promise<void> {
  await chooseApiProvider(page, 'Custom')
  await page.locator('#api-key').fill(E2E_API_KEY)
  await page.locator('#base-url').fill(llm.baseUrl)
  await page.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await page.locator('#connection-default-model').fill(E2E_MODEL)
  await page.getByTestId('provider-finish').click()
  await expect(page.getByText("You're all set!")).toBeVisible()
  await page.getByRole('button', { name: 'Get Started' }).click()
}

/**
 * A fresh server has no workspace: create the suite's one. Waits for the switcher to name it, not for
 * the composer: on a settings address the Settings pop-up hides the composer from the accessibility
 * tree (a host-methods Settings test run first on a fresh server, as a `--grep` run does).
 */
export async function createWorkspace(page: Page): Promise<void> {
  await workspaceSwitcher(page).click()
  await page.getByRole('menuitem', { name: 'Add Workspace…' }).click()
  await page.getByRole('button', { name: /Create new/ }).click()
  await page.getByPlaceholder('My Workspace').fill(WORKSPACE_NAME)
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(workspaceSwitcher(page)).toContainText(WORKSPACE_NAME, { timeout: 60_000 })
  await expect.poll(() => new URL(page.url()).searchParams.get('ws')).toBe(WORKSPACE_SLUG)
}

/**
 * Opens the shared app on the suite's workspace at `route`, onboarding and creating the workspace
 * first when the server is fresh (a file run on its own, `--grep host-methods`).
 */
export async function openWorkspace(page: Page, llm: FakeLlmServer, route = 'allSessions'): Promise<void> {
  const address = `${DEV_RUNNER}?ws=${WORKSPACE_SLUG}&route=${encodeURIComponent(route)}`
  await page.goto(address)
  await connect(page, serverToken())
  const providerForm = page.getByRole('heading', { name: PROVIDER_FORM_TITLE })
  await expect(providerForm.or(workspaceSwitcher(page))).toBeVisible({ timeout: 180_000 })
  let fresh = false
  if (await providerForm.isVisible()) {
    await onboard(page, llm)
    await expect(workspaceSwitcher(page)).toBeVisible()
    fresh = true
  }
  // The server's own config says whether the workspace exists: just after the switcher shows,
  // its text can lack the workspace's name for a moment (seen in Firefox)
  if (!hasSuiteWorkspace()) {
    await createWorkspace(page)
    fresh = true
  }
  if (fresh) {
    // Back to the address asked for; the tab keeps its token, so the page connects by itself
    await page.goto(address)
  }
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  await expect(workspaceSwitcher(page)).toContainText(WORKSPACE_NAME)
}

export interface AxeViolation {
  id: string
  impact: string | null
  help: string
  nodes: Array<{ target: string[]; html: string }>
}

/**
 * axe-core on the whole page (or only the elements `include` selects) with the desktop budget's
 * tags; returns the failing violations.
 */
export async function seriousViolations(page: Page, include?: string): Promise<AxeViolation[]> {
  // A toast still fading in or out (sonner's stack) would be read at half its contrast
  await animationsDone(page)
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
  const violations = await page.evaluate(async ({ tags, include }) => {
    const axe = (window as unknown as { axe: { run(context: unknown, options: unknown): Promise<{ violations: any[] }> } }).axe
    const result = await axe.run(include ? { include: [include] } : document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] })
    return result.violations.map(v => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n: any) => ({ target: n.target.map(String), html: String(n.html).slice(0, 200) })),
    }))
  }, { tags: budgets.accessibility.axeTags, include })
  return violations.filter(v => (budgets.accessibility.failOnImpact as string[]).includes(v.impact ?? ''))
}

export const describeViolations = (violations: AxeViolation[]) =>
  violations.flatMap(v => v.nodes.map(n => `[${v.impact}] ${v.id}: ${v.help} at ${n.target.join(' ')}: ${n.html}`)).join('\n')
