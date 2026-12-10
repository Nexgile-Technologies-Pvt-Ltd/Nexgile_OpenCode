/**
 * Issue #11: agent shell commands run in an isolated sandbox for each session.
 *
 * The real app, a scripted model that asks for bash commands, and the real
 * sandbox (bubblewrap on Linux, sandbox-exec on macOS, DSK-12). Checks that commands can change the session's
 * working directory but nothing else, cannot read secrets, and follow the
 * network policy chosen in Settings > App > Sandbox (blocked / limited to an
 * allow-list / open), with changes applying to the next command. Covers both
 * agent backends: Pi (bash tool) and the Claude Agent SDK (Bash tool, run in
 * the SDK's sandbox with its traffic sent through our egress proxy).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, sendPrompt } from './support/chat'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { visible } from './support/custom-endpoint'
import { startFakeAnthropicServer } from './support/fake-anthropic-server'
import { detectSandboxBackend } from '../../../packages/shared/src/sandbox/backends'

const FILES = 'Check the sandbox files'
const NET = 'Check the sandbox network'

let llm: FakeLlmServer
let web: Server
let webPort = 0
const webHits: string[] = []

const OUTSIDE = `/var/tmp/nexgile-sandbox-e2e-${process.pid}-outside.txt`

// The hosts of the network checks. Linux: loopback addresses that bubblewrap's network namespace reaches only
// through the egress proxy (port 3128 inside it). macOS routes only 127.0.0.1 on its loopback interface, so there
// the allowed host is `localhost` and the denied one 127.0.0.1 (the proxy decides by the name in the request), and
// the proxy is the port in $HTTP_PROXY.
const MAC = process.platform === 'darwin'
const ALLOWED_HOST = MAC ? 'localhost' : '127.0.0.2'
const DENIED_HOST = MAC ? '127.0.0.1' : '127.0.0.3'
const DIRECT_HOST = MAC ? '127.0.0.1' : '127.0.0.2'
const PROXY_PORT = MAC ? '$(p=${HTTP_PROXY##*:}; echo ${p%%/*})' : '3128'
/** How Settings names the backend */
let backendLabel = ''
/** What the sandbox sets NEXGILE_SANDBOX to */
let backendKind = ''

const bash = (command: string) => [{ name: 'bash', arguments: { command } }]

/**
 * Whether the Claude Agent SDK can sandbox Bash on this machine (on Linux it needs socat too, and a user namespace inside
 * bubblewrap's, which GitHub's Ubuntu 26.04 runner does not allow), and if not, why: Settings shows that reason.
 */
let claudeSdkSandbox = false
let claudeSdkReason = ''

test.beforeAll(async () => {
  const backend = await detectSandboxBackend()
  claudeSdkSandbox = backend.claudeSdk?.supported === true
  claudeSdkReason = backend.claudeSdk?.reason ?? ''
  test.skip(backend.kind !== 'bwrap' && backend.kind !== 'sandbox-exec', `needs a working bubblewrap on Linux or sandbox-exec on macOS (${backend.reason ?? process.platform})`)
  backendKind = backend.kind ?? ''
  backendLabel = backend.kind === 'sandbox-exec' ? 'macOS sandbox' : 'bubblewrap'
})

test.beforeEach(async ({ profile }) => {
  web = createServer((req, res) => {
    webHits.push(req.url ?? '')
    res.end(`web-says-${(req.url ?? '').slice(1)}`)
  })
  await new Promise<void>(resolve => web.listen(0, '0.0.0.0', resolve))
  webPort = (web.address() as AddressInfo).port

  // A secret the agent must not be able to read
  mkdirSync(join(profile.home, '.ssh'), { recursive: true })
  writeFileSync(join(profile.home, '.ssh', 'id_ed25519'), 'TOP-SECRET-SSH-KEY')

  // Plain bash only (no curl needed): /dev/tcp straight to the host, and an HTTP request to the sandbox proxy
  const direct = `(exec 3<>/dev/tcp/${DIRECT_HOST}/${webPort}) 2>/dev/null && echo DIRECT-OK || echo DIRECT-BLOCKED`
  const viaProxy = (host: string, path: string) =>
    `(exec 3<>/dev/tcp/127.0.0.1/${PROXY_PORT} && printf 'GET http://${host}:${webPort}/${path} HTTP/1.1\\r\\nHost: ${host}\\r\\nConnection: close\\r\\n\\r\\n' >&3 && cat <&3 | tr -d '\\r' | grep -E '^HTTP/|web-says') 2>/dev/null || echo NO-PROXY`

  llm = await startFakeLlmServer({
    reply: 'Hello from the fake model.',
    respond: toolCallsOnPrompt({
      [FILES]: bash([
        'echo "cwd=$(pwd)"',
        'echo made-in-sandbox > sandbox-proof.txt && echo WROTE-CWD',
        // Outside the working directory (and outside /tmp, which the sandbox replaces with a private folder)
        `touch ${OUTSIDE} 2>/dev/null && echo WROTE-OUTSIDE || echo OUTSIDE-READONLY`,
        `cat ${JSON.stringify(join(profile.home, '.ssh', 'id_ed25519'))} 2>/dev/null || echo SSH-HIDDEN`,
        'echo "backend=$NEXGILE_SANDBOX network=$NEXGILE_SANDBOX_NETWORK"',
      ].join('; ')),
      [NET]: bash([
        'echo "network=$NEXGILE_SANDBOX_NETWORK"',
        direct,
        viaProxy(ALLOWED_HOST, 'allowed'),
        viaProxy(DENIED_HOST, 'denied'),
      ].join('; ')),
    }),
  })
})

test.afterEach(async () => {
  await llm.close()
  await new Promise<void>(resolve => web.close(() => resolve()))
})

/** Every bash result so far, in order (each request carries the whole conversation). */
function toolResults(): string[] {
  return llm.requests.map(r => toolResultTexts(r.body)).reduce((longest, next) => (next.length > longest.length ? next : longest), [] as string[])
}

/**
 * Sends the prompt and waits for the bash result. Commands that touch paths
 * outside the working directory get a permission prompt first; the test allows
 * them, to show that the sandbox still stops what the user allowed.
 */
async function runPrompt(window: Page, prompt: string, count: number): Promise<string> {
  await sendPrompt(window, prompt)
  const allow = visible(window.getByRole('button', { name: 'Yes', exact: true }))
  const deadline = Date.now() + 60_000
  while (toolResults().length < count) {
    if (Date.now() > deadline) throw new Error('The bash command never returned a result')
    if (await allow.isVisible().catch(() => false)) await allow.click().catch(() => {})
    await window.waitForTimeout(250)
  }
  await expect(window.getByRole('paragraph').filter({ hasText: /^Tool result:/ }).nth(count - 1)).toBeVisible({ timeout: 30_000 })
  return toolResults()[count - 1]!
}

async function executeMode(window: Page): Promise<void> {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

const sandboxConfig = (configDir: string) => JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).sandbox

test('agent commands run in the session sandbox: only the working directory is writable and secrets are hidden', async ({ launch, profile }) => {
  const { window } = await launch()
  await setUpFakeModel(window, llm)
  await executeMode(window)

  // Off by default: turn it on in Settings > App > Sandbox
  await openSettingsPage(window, 'App')
  const settings = window.getByRole('dialog')
  await expect(settings.getByTestId('sandbox-status')).toHaveText('Off')
  await settings.getByRole('switch', { name: /^Run agent commands in a sandbox/ }).click()
  await expect.poll(() => sandboxConfig(profile.configDir)?.enabled).toBe(true)
  await expect(settings.getByTestId('sandbox-status')).toHaveText(`Active (${backendLabel}, network Open)`)
  await closeSettings(window)

  const result = await runPrompt(window, FILES, 1)
  expect(result).toContain('WROTE-CWD')
  expect(result).toContain('OUTSIDE-READONLY')
  expect(result).toContain('SSH-HIDDEN')
  expect(result).not.toContain('TOP-SECRET-SSH-KEY')
  expect(result).toContain(`backend=${backendKind} network=open`)

  // What the command wrote in the working directory is really there; nothing was written outside
  const cwd = result.match(/cwd=(\S+)/)?.[1]
  expect(cwd).toBeTruthy()
  expect(readFileSync(join(cwd!, 'sandbox-proof.txt'), 'utf-8')).toBe('made-in-sandbox\n')
  expect(existsSync(OUTSIDE)).toBe(false)

  // Turned off again, the next command runs directly on the computer
  await openSettingsPage(window, 'App')
  await window.getByRole('dialog').getByRole('switch', { name: /^Run agent commands in a sandbox/ }).click()
  await expect.poll(() => sandboxConfig(profile.configDir)?.enabled).toBe(false)
  await closeSettings(window)
  const unsandboxed = await runPrompt(window, FILES, 2)
  expect(unsandboxed).toContain('backend= network=')
  expect(unsandboxed).toContain('WROTE-OUTSIDE')
  rmSync(OUTSIDE, { force: true })
})

test('the network policy from Settings applies to the next command: limited to the allow-list, blocked, open', async ({ launch, profile }) => {
  const { window } = await launch()
  await setUpFakeModel(window, llm)
  await executeMode(window)

  // On, and Limited with only the allowed host
  await openSettingsPage(window, 'App')
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('switch', { name: /^Run agent commands in a sandbox/ }).click()
  await expect.poll(() => sandboxConfig(profile.configDir)?.enabled).toBe(true)
  await dialog.getByRole('radio', { name: 'Limited' }).click()
  await expect.poll(() => sandboxConfig(profile.configDir)?.network).toBe('limited')
  const domains = dialog.getByTestId('sandbox-allowed-domains').getByRole('textbox')
  await domains.fill(ALLOWED_HOST)
  await dialog.getByTestId('sandbox-allowed-domains').getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => sandboxConfig(profile.configDir)?.allowedDomains).toEqual([ALLOWED_HOST])
  await expect(dialog.getByTestId('sandbox-status')).toHaveText(`Active (${backendLabel}, network Limited)`)
  await closeSettings(window)

  const limited = await runPrompt(window, NET, 1)
  expect(limited).toContain('network=limited')
  expect(limited).toContain('DIRECT-BLOCKED')
  expect(limited).toContain('web-says-allowed')
  expect(limited).toMatch(/HTTP\/1\.1 403 Forbidden/)
  expect(webHits).toContain('/allowed')
  expect(webHits).not.toContain('/denied')

  // Blocked: nothing gets out, not even the allowed host
  await openSettingsPage(window, 'App')
  await window.getByRole('dialog').getByRole('radio', { name: 'Blocked' }).click()
  await expect.poll(() => sandboxConfig(profile.configDir)?.network).toBe('blocked')
  await closeSettings(window)
  const hitsBefore = webHits.length
  const blocked = await runPrompt(window, NET, 2)
  expect(blocked).toContain('network=blocked')
  expect(blocked).toContain('DIRECT-BLOCKED')
  expect(blocked).not.toContain('web-says-allowed')
  expect(webHits.length).toBe(hitsBefore)

  // Open: direct connections work again
  await openSettingsPage(window, 'App')
  await window.getByRole('dialog').getByRole('radio', { name: 'Open' }).click()
  await expect.poll(() => sandboxConfig(profile.configDir)?.network).toBe('open')
  await closeSettings(window)
  const open = await runPrompt(window, NET, 3)
  expect(open).toContain('network=open')
  expect(open).toContain('DIRECT-OK')
})

test('the Claude Agent SDK backend runs Bash in the same sandbox and network policy, or not at all where it cannot', async ({ launch, profile }) => {
  const outside = `/var/tmp/nexgile-sandbox-e2e-${process.pid}-claude.txt`
  const anthropic = await startFakeAnthropicServer([
    `touch ${outside} 2>/dev/null && echo WROTE-OUTSIDE || echo OUTSIDE-READONLY`,
    'echo claude > claude-proof.txt && echo WROTE-CWD && echo "cwd=$(pwd)"',
    `cat ${JSON.stringify(join(profile.home, '.ssh', 'id_ed25519'))} 2>/dev/null || echo SSH-HIDDEN`,
    `(exec 3<>/dev/tcp/${DIRECT_HOST}/${webPort}) 2>/dev/null && echo DIRECT-OK || echo DIRECT-BLOCKED`,
    // The SDK points HTTP(S)_PROXY at its bridge to our egress proxy (--noproxy '': localhost too goes through it)
    `curl -s -m 10 --noproxy '' http://${ALLOWED_HOST}:${webPort}/claude-allowed; echo; curl -s -m 10 --noproxy '' -o /dev/null -w "denied=%{http_code}" http://${DENIED_HOST}:${webPort}/claude-denied`,
  ].join('; '))
  try {
    // Onboard with the fake OpenAI-style model, then turn the connection into an Anthropic API-key connection
    // pointing at the fake Anthropic server (the Claude Agent SDK backend) and set Limited network.
    const first = await launch()
    await setUpFakeModel(first.window, llm)
    const configPath = join(profile.configDir, 'config.json')
    const config = JSON.parse(readFileSync(configPath, 'utf-8'))
    for (const connection of config.llmConnections) {
      Object.assign(connection, { providerType: 'anthropic', authType: 'api_key', baseUrl: anthropic.url, defaultModel: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'] })
      delete connection.customEndpoint
    }
    config.sandbox = { enabled: true, network: 'limited', allowedDomains: [ALLOWED_HOST] }
    writeFileSync(configPath, JSON.stringify(config, null, 2))
    await first.app.close()

    const { window } = await launch({ env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' } })
    await window.getByRole('button', { name: /^New\b/ }).first().click()
    await executeMode(window)
    await sendPrompt(window, 'Run the sandbox probe')

    if (!claudeSdkSandbox) {
      // The SDK cannot sandbox Bash here (no socat, or no user namespace inside bubblewrap's): the session gets no Bash
      // tool rather than running it on the host, or running it to fail every command
      await expect.poll(() => anthropic.requests.filter(r => Array.isArray(r.tools) && r.tools.length > 0).length, { timeout: 120_000 }).toBeGreaterThan(0)
      await window.waitForTimeout(3000)
      const agentRequests = anthropic.requests.filter(r => Array.isArray(r.tools) && r.tools.length > 0)
      expect(agentRequests.every(r => !r.tools.some((t: any) => t?.name === 'Bash'))).toBe(true)
      expect(anthropic.results).toEqual([])
      expect(existsSync(outside)).toBe(false)
      // Settings says why
      await openSettingsPage(window, 'App')
      expect(claudeSdkReason).toMatch(/Claude sessions have no Bash tool while the sandbox is on/)
      await expect(window.getByRole('dialog').getByText(claudeSdkReason, { exact: false })).toBeVisible()
      await closeSettings(window)
      return
    }

    const allow = visible(window.getByRole('button', { name: 'Yes', exact: true }))
    const deadline = Date.now() + 120_000
    while (anthropic.results.length === 0) {
      if (Date.now() > deadline) throw new Error('The Bash tool never returned a result')
      if (await allow.isVisible().catch(() => false)) await allow.click().catch(() => {})
      await window.waitForTimeout(250)
    }
    const result = anthropic.results[0]!
    expect(result).toContain('OUTSIDE-READONLY')
    expect(result).toContain('WROTE-CWD')
    expect(result).toContain('SSH-HIDDEN')
    expect(result).not.toContain('TOP-SECRET-SSH-KEY')
    // On macOS the SDK's Seatbelt profile lets a command reach localhost while local binding is on (dev servers;
    // claude-sdk.ts), and DIRECT_HOST is 127.0.0.1 there; Linux's sandbox has a network namespace of its own
    expect(result).toContain(MAC ? 'DIRECT-OK' : 'DIRECT-BLOCKED')
    expect(result).toContain('web-says-claude-allowed')
    expect(result).toContain('denied=403')
    expect(webHits).not.toContain('/claude-denied')
    expect(existsSync(outside)).toBe(false)
    const cwd = result.match(/cwd=(\S+)/)?.[1]
    expect(readFileSync(join(cwd!, 'claude-proof.txt'), 'utf-8')).toBe('claude\n')
  } finally {
    await anthropic.close()
  }
})
