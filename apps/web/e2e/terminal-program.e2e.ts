/**
 * CLI-1 (#2370, docs/terminal/README.md): the page of the terminal program under Account, and the sign-in of the real program (`apps/terminal`)
 * with a code that the person types in the browser (docs/cloud/oauth.md, "Sign in with a code").
 *
 * With `cloud.terminal_program` off there is no such page, no such sign-in, and no word of either.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { freshOwner } from './support/notifications.ts'
import { ISSUER } from './support/oauth-client.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const SWITCH = 'cloud.terminal_program'
const THREADS = 'cloud.start_outside'
const PROGRAM = fileURLToPath(new URL('../../terminal/src/main.ts', import.meta.url))
const words = (key: string, values?: Record<string, string | number>) => en(`web.oauth.device.${key}`, values)
const code = (page: Page) => page.getByLabel(words('label'), { exact: true })
const goOn = (page: Page) => page.locator('[data-oauth-device-continue]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

test.use({ orgOwner: freshOwner('terminal') })
test.afterEach(async ({ org }) => { for (const key of [SWITCH, THREADS]) await setFlag(key, '--remove-allow-org', org.slug) })

/** The program on a computer without a browser, with a home folder of its own. */
class Computer {
  readonly home = mkdtempSync(join(tmpdir(), 'terminal-e2e-'))
  private readonly children: ChildProcess[] = []

  start(...args: string[]) {
    const child = spawn('bun', ['run', PROGRAM, ...args], {
      cwd: this.home,
      env: { PATH: process.env.PATH, HOME: this.home, USERPROFILE: this.home, TMPDIR: process.env.TMPDIR, NEXGILE_ENGINE_IDLE_MS: '1500', NEXGILE_CREDENTIAL_STORE: 'file', NO_PROXY: '127.0.0.1,localhost' } as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.children.push(child)
    const run = { said: '', out: '', code: new Promise<number | null>((done) => { child.once('close', done) }) }
    child.stderr.on('data', (data: Buffer) => { run.said += data.toString() })
    child.stdout.on('data', (data: Buffer) => { run.out += data.toString() })
    return run
  }

  /** `nexgile login cloud`, until the code stands there. */
  async signsIn() {
    const run = this.start('login', 'cloud', ISSUER)
    await expect.poll(() => run.said, { timeout: 60_000 }).toContain('Ctrl+C')
    return { run, code: /^ {4}(\S{4}-\S{4})$/m.exec(run.said)![1]! }
  }

  async doctor(): Promise<string> {
    const run = this.start('doctor', '--json')
    await run.code
    return (JSON.parse(run.out) as { id: string; what: string }[]).find((one) => one.id === 'cloud')!.what
  }

  async close(): Promise<void> {
    for (const child of this.children) child.kill()
    const here = join(this.home, '.nexgile-opencode', '.nexgile-engine', 'here.json')
    // Its engine goes by itself, a moment after its last window
    await expect.poll(() => existsSync(here) && isAlive((JSON.parse(readFileSync(here, 'utf8')) as { pid: number }).pid), { timeout: 20_000 }).toBe(false)
    rmSync(this.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('switched off: no tab, no page, and no sign-in with a code', async ({ page, signInAs, org, consoleGuard }) => {
  const server = (await (await fetch(`${stack.web}/.well-known/oauth-authorization-server`)).json()) as { grant_types_supported: string[] }
  expect(server).not.toHaveProperty('device_authorization_endpoint')
  expect(server.grant_types_supported).toEqual(['authorization_code', 'refresh_token'])
  await signInAs(page, org.owner.email, '/account')
  await expect(page.locator('[data-account-tab="connected-apps"]')).toBeVisible()
  await expect(page.locator('[data-account-tab="terminal"]')).toHaveCount(0)
  consoleGuard.allow(/status of 404/)
  for (const path of ['/account/terminal', '/oauth/device?code=WDJB-MJHT']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  }
})

test('the page says how to get the program and how to sign it in', async ({ page, signInAs, org }) => {
  await setFlag(SWITCH, '--allow-org', org.slug)
  await signInAs(page, org.owner.email, '/account/terminal')
  await expect(page.getByRole('tab', { name: en('web.account.tabs.terminal') })).toHaveAttribute('aria-selected', 'true')
  const command = (name: string) => page.locator(`[data-terminal-command="${name}"] pre`)
  // The system of the browser stands first; here it says that it is Windows
  await page.locator('[data-terminal-system="linux"]').click()
  await expect(command('install')).toHaveText('curl -fsSL https://code.nexgile.com/install-terminal.sh | sh')
  await expect(command('sign-in')).toHaveText(`nexgile login cloud ${ISSUER}`)
  await page.keyboard.press('End')
  await expect(page.locator('[data-terminal-system="windows"]')).toBeFocused()
  await expect(command('install')).toHaveText('irm https://code.nexgile.com/install-terminal.ps1 | iex')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('[data-terminal-system="linux"]')).toBeFocused()
  // Threads in the cloud have a switch of their own, and no word about them stands here without it
  await expect(command('begin')).toBeVisible()
  await expect(command('cloud')).toHaveCount(0)
  await setFlag(THREADS, '--allow-org', org.slug)
  await page.reload()
  await page.locator('[data-terminal-system="linux"]').click()
  await expect(command('cloud')).toHaveText(/^nexgile cloud run --here /)
  await expectNoSeriousViolations(page)
  await shot(page, 'terminal-page')
  // A phone: the commands scroll inside their boxes, never the page
  await page.setViewportSize({ width: 375, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await shot(page, 'terminal-page-phone')
  // The guide opens beside it, and shows the examples for build servers
  const [guide] = await Promise.all([page.waitForEvent('popup'), page.locator('a[href="/guides/terminal-cloud"]').click()])
  await expect(guide.getByRole('heading', { level: 1 })).toHaveText('Threads in the cloud from the terminal')
  await expect(guide.locator('pre').filter({ hasText: 'NEXGILE_TOKEN: ${{ secrets.NEXGILE_TOKEN }}' })).toBeVisible()
  await guide.close()
})

test('the program signs in with a code that is typed in the browser, and is signed out under Connected apps', async ({ page, signInAs, org, consoleGuard }) => {
  test.setTimeout(240_000)
  await setFlag(SWITCH, '--allow-org', org.slug)
  const computer = new Computer()
  try {
    await signInAs(page, org.owner.email, '/oauth/device')
    const { run, code: shown } = await computer.signsIn()
    expect(run.said).toContain(`Open ${ISSUER}/oauth/device on any computer or phone`)
    await expect(goOn(page)).toBeDisabled()
    await expectNoSeriousViolations(page)

    // What is no code, and one that nobody was given
    await code(page).fill('12345')
    await goOn(page).click()
    await expect(page.getByText(words('noCode'))).toBeVisible()
    consoleGuard.allow(/status of 404/)
    await code(page).fill('BBBB-BBBB')
    await goOn(page).click()
    await expect(page.getByText(words('unknown'))).toBeVisible()
    await shot(page, 'device-unknown')

    // Small letters and a space, as somebody types on a phone
    await code(page).fill(shown.toLowerCase().replace('-', ' '))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(words('consentTitle'))
    await expect(page.locator('[data-oauth-device-fact="code"]')).toHaveText(shown)
    await expect(page.locator('[data-oauth-device-fact="program"]')).toHaveText(/^nexgile\/\S+ \((Linux|macOS|Windows)\)$/)
    await expect(page.getByText(words('onlyYours'))).toBeVisible()
    await expect(page.locator('[data-oauth-email]')).toHaveText(en('web.oauth.consent.signedInAs', { email: org.owner.email }))
    await expectNoSeriousViolations(page)
    await shot(page, 'device-consent')
    expect(run.said).not.toContain('Signed in')
    await page.locator('[data-oauth-allow]').click()
    await expect(page.locator('[data-oauth-device-done="allowed"]')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(words('allowedTitle'))
    await expectNoSeriousViolations(page)
    expect(await run.code).toBe(0)
    expect(run.said).toContain(org.owner.email)

    await page.goto('/account/connected-apps')
    const row = page.locator('[data-connected-app="nexgile-desktop-cloud"]')
    await expect(row).toContainText('nexgile/')
    expect(await computer.doctor()).toContain(org.owner.email)
    await row.getByRole('button').click()
    const revoked = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/api\/v1\/me\/oauth-grants\//.test(r.url()))
    await page.locator('[data-connected-app-revoke-confirm]').click()
    expect((await revoked).status()).toBe(204)

    // The next sign-in: the code is in the address, nothing happens before a press, and a refusal reaches the program
    const second = await computer.signsIn()
    await page.goto(`/oauth/device?code=${second.code}`)
    await expect(code(page)).toHaveValue(second.code)
    await goOn(page).click()
    await page.locator('[data-oauth-cancel]').click()
    await expect(page.locator('[data-oauth-device-done="refused"]')).toBeVisible()
    expect(await second.run.code).toBe(1)
    expect(second.run.said).toContain('refused in the browser')
  } finally {
    await computer.close()
  }
})
