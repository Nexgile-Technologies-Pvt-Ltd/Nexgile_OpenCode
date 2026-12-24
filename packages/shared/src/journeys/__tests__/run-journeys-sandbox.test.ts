/**
 * RUN-18: in the cloud, `run_journeys` reruns in the runner's sandbox (RUN-16's launcher), as every command the
 * engine starts does: Playwright Test runs the project's own code.
 *
 * - With a launcher, the rerun's command goes through it (purpose `other`, the chat's id, the run's folder
 *   writable) and what it plans is what runs; the sandbox's proxy reaches the browsers as `NEXGILE_JOURNEY_PROXY`,
 *   which the rerun's config makes their proxy unless the environment names its own.
 * - A launcher that refuses, or the forced mode with no launcher: nothing runs, the reason is the outcome.
 * - Without either (the desktop) the command runs as it is, and a `NEXGILE_JOURNEY_PROXY` of the app's own
 *   environment never reaches it.
 * - For real: a journey on a host only the planned proxy serves passes, with the project's Playwright Test and
 *   Chromium. Without a Chromium for this Playwright that test is skipped with the reason.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCommandLauncher, type LaunchRequest } from '../../sandbox/command-launcher.ts'
import { SANDBOX_REQUIRED_ENV } from '../../sandbox/settings.ts'
import { buildRerunConfig, defaultExecute, JOURNEY_PROXY_LOCALHOST_VARIABLE, JOURNEY_PROXY_VARIABLE, JOURNEYS_NO_LAUNCHER, runJourneys } from '../index.ts'

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..')
const scratch = mkdtempSync(join(tmpdir(), 'nexgile-journeys-sandbox-'))
/** A script for `bun -e` that prints what the rerun's command saw. */
const PRINT_ENV = `console.log(JSON.stringify({ proxy: process.env.${JOURNEY_PROXY_VARIABLE} ?? null, marker: process.env.RUN18_MARKER ?? null }))`

afterEach(() => {
  setCommandLauncher(null)
  delete process.env[SANDBOX_REQUIRED_ENV]
})

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
})

describe('the rerun\'s command in the cloud\'s sandbox (RUN-18)', () => {
  it('goes through the launcher with the chat, the run\'s folder and its environment; the plan runs, its proxy handed on', async () => {
    const seen: LaunchRequest[] = []
    setCommandLauncher(async (req) => {
      seen.push(req)
      return { file: process.execPath, args: ['-e', PRINT_ENV], env: { ...req.env, RUN18_MARKER: 'planned', HTTPS_PROXY: 'http://127.0.0.1:3999' } }
    })
    const outcome = await defaultExecute({
      command: '/no/such/node',
      args: ['cli.js', 'test'],
      cwd: scratch,
      env: { PATH: process.env.PATH, UNSET: undefined, E2E_ADMIN_EMAIL: 'admin@example.com' },
      timeoutMs: 30_000,
      sessionId: '260101-quiet-river',
      writable: [join(scratch, 'runs', 'local')],
    })
    expect(outcome.code).toBe(0)
    expect(JSON.parse(outcome.stdout)).toEqual({ proxy: 'http://127.0.0.1:3999', marker: 'planned' })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ command: '/no/such/node', args: ['cli.js', 'test'], cwd: scratch, purpose: 'other', sessionId: '260101-quiet-river', writable: [join(scratch, 'runs', 'local')] })
    // Only set variables reach the launcher
    expect(Object.keys(seen[0]!.env)).not.toContain('UNSET')
    expect(seen[0]!.env.E2E_ADMIN_EMAIL).toBe('admin@example.com')
  })

  it('asks for the dev servers; localhost goes to the proxy too where the plan reaches them', async () => {
    const PRINT = `console.log(JSON.stringify([process.env.${JOURNEY_PROXY_VARIABLE}, process.env.${JOURNEY_PROXY_LOCALHOST_VARIABLE}].map(v => v ?? null)))`
    const asked: Array<boolean | undefined> = []
    const outcomeOf = async (devServers: boolean, proxy: boolean) => {
      setCommandLauncher(async (req) => {
        asked.push(req.devServers)
        return { file: process.execPath, args: ['-e', PRINT], env: { ...req.env, ...(proxy ? { HTTPS_PROXY: 'http://127.0.0.1:3999' } : {}) }, ...(devServers ? { devServers: true as const } : {}) }
      })
      return JSON.parse((await defaultExecute({ command: 'node', args: [], cwd: scratch, env: { PATH: process.env.PATH }, timeoutMs: 30_000 })).stdout)
    }
    expect(await outcomeOf(true, true)).toEqual(['http://127.0.0.1:3999', '1'])
    expect(await outcomeOf(false, true)).toEqual(['http://127.0.0.1:3999', null])
    expect(await outcomeOf(true, false)).toEqual([null, null])
    expect(asked).toEqual([true, true, true])
    const config = buildRerunConfig({ playwrightDir: '/pw', testDir: '/p', outputDir: '/out', reportFile: '/out/report.json', devices: ['desktop'], updateBaselines: false })
    const use = (env: Record<string, string>) => {
      const module = { exports: {} as { use: { proxy?: unknown } } }
      new Function('require', 'module', 'process', config)(() => ({ devices: {} }), module, { env })
      return module.exports.use.proxy
    }
    expect(use({ [JOURNEY_PROXY_VARIABLE]: 'http://p', [JOURNEY_PROXY_LOCALHOST_VARIABLE]: '1' })).toEqual({ server: 'http://p', bypass: '<-loopback>' })
    expect(use({ [JOURNEY_PROXY_VARIABLE]: 'http://p' })).toEqual({ server: 'http://p', bypass: 'localhost,127.0.0.1,[::1],*.localhost' })
  })

  it('a plan with no proxy hands none on', async () => {
    setCommandLauncher(async req => ({ file: process.execPath, args: ['-e', PRINT_ENV], env: { PATH: req.env.PATH ?? '' } }))
    const outcome = await defaultExecute({ command: 'node', args: [], cwd: scratch, env: { PATH: process.env.PATH, [JOURNEY_PROXY_VARIABLE]: 'http://from-the-app:1' }, timeoutMs: 30_000 })
    expect(JSON.parse(outcome.stdout)).toEqual({ proxy: null, marker: null })
  })

  it('a launcher that refuses: nothing runs and its reason is the outcome', async () => {
    const marker = join(scratch, 'ran-after-refusal')
    setCommandLauncher(async () => { throw new Error('The cloud runner could not turn the sandbox on for this command.') })
    const outcome = await defaultExecute({ command: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`], cwd: scratch, env: { PATH: process.env.PATH }, timeoutMs: 30_000 })
    expect(outcome).toEqual({ code: null, stdout: '', stderr: 'The cloud runner could not turn the sandbox on for this command.', timedOut: false })
    expect(existsSync(marker)).toBe(false)
  })

  it('the forced mode with no launcher: nothing runs', async () => {
    const marker = join(scratch, 'ran-unsandboxed')
    process.env[SANDBOX_REQUIRED_ENV] = '1'
    const outcome = await defaultExecute({ command: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`], cwd: scratch, env: { PATH: process.env.PATH }, timeoutMs: 30_000 })
    expect(outcome).toEqual({ code: null, stdout: '', stderr: JOURNEYS_NO_LAUNCHER, timedOut: false })
    expect(existsSync(marker)).toBe(false)
  })

  it('on the desktop it runs as it is, and the app\'s own NEXGILE_JOURNEY_PROXY never reaches it', async () => {
    const outcome = await defaultExecute({
      command: process.execPath,
      args: ['-e', PRINT_ENV],
      cwd: scratch,
      env: { PATH: process.env.PATH, RUN18_MARKER: 'as-is', [JOURNEY_PROXY_VARIABLE]: 'http://from-the-app:1' },
      timeoutMs: 30_000,
    })
    expect(outcome.code).toBe(0)
    expect(JSON.parse(outcome.stdout)).toEqual({ proxy: null, marker: 'as-is' })
  })

  it('the config makes the handed proxy the browsers\' only when the environment names none', () => {
    const base = { playwrightDir: '/pw', testDir: '/p', outputDir: '/out', reportFile: '/out/report.json', devices: ['desktop' as const], updateBaselines: false }
    const plain = buildRerunConfig(base)
    expect(plain).toContain(`process.env.${JOURNEY_PROXY_VARIABLE} ? { proxy: { server: process.env.${JOURNEY_PROXY_VARIABLE}`)
    const named = buildRerunConfig({ ...base, network: { environment: 'staging', hosts: [], trustCertificates: false, proxy: 'http://proxy.corp:3128', clientCertificates: [], problems: [] } })
    expect(named).toContain('"http://proxy.corp:3128"')
    expect(named).not.toContain(JOURNEY_PROXY_VARIABLE)
    const direct = buildRerunConfig({ ...base, network: { environment: 'staging', hosts: [], trustCertificates: false, proxy: 'direct', clientCertificates: [], problems: [] } })
    expect(direct).not.toContain(JOURNEY_PROXY_VARIABLE)
    // The config is valid JavaScript either way
    for (const config of [plain, named, direct]) expect(() => new Function('require', 'module', 'process', config)).not.toThrow()
  })

  it('runJourneys gives each environment\'s command the chat and that environment\'s run folder', async () => {
    const folder = mkdtempSync(join(scratch, 'project-'))
    mkdirSync(join(folder, 'e2e'))
    writeFileSync(join(folder, 'e2e', 'home.spec.ts'), 'import { test } from \'@playwright/test\'\ntest(\'home\', async () => {})\n')
    mkdirSync(join(folder, 'node_modules', '@playwright'), { recursive: true })
    symlinkSync(join(REPO, 'node_modules', '@playwright', 'test'), join(folder, 'node_modules', '@playwright', 'test'))
    const requests: Array<{ sessionId?: string; writable?: string[]; config: string }> = []
    const runsDir = join(folder, '..', 'runs')
    await runJourneys({ files: ['e2e/home.spec.ts'], base_url: 'http://127.0.0.1:9' }, {
      cwd: folder,
      runsDir,
      sessionId: '260101-quiet-river',
      execute: async (request) => {
        const config = request.args[request.args.indexOf('--config') + 1]!
        requests.push({ ...(request.sessionId ? { sessionId: request.sessionId } : {}), ...(request.writable ? { writable: request.writable } : {}), config })
        return { code: 1, stdout: '', stderr: 'not run here', timedOut: false }
      },
    })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.sessionId).toBe('260101-quiet-river')
    expect(requests[0]!.writable).toHaveLength(1)
    const runFolder = requests[0]!.writable![0]!
    expect(runFolder.startsWith(runsDir)).toBe(true)
    expect(requests[0]!.config.startsWith(runFolder)).toBe(true)
    expect(readFileSync(requests[0]!.config, 'utf8')).toContain(`process.env.${JOURNEY_PROXY_VARIABLE}`)
  })
})

// -- For real: Playwright Test's Chromium reaches a host only the planned proxy serves ----------------------

async function chromiumFor(): Promise<string | null> {
  // Under Bun on Windows Playwright's Chromium launch never connects and waits out its 3-minute timeout (DSK-06)
  if (process.platform === 'win32' && typeof Bun !== 'undefined') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('playwright-core')
    const browser = await chromium.launch({ headless: true })
    await browser.close()
    return null
  } catch (error) {
    return String((error as Error).message).split('\n')[0] ?? 'no Chromium'
  }
}

const noChromium = await chromiumFor()
if (noChromium) console.log(`run-journeys-sandbox.test: the rerun through a proxy is skipped, no Chromium for this Playwright here (${noChromium})`)

describe.skipIf(!!noChromium)('a rerun through the sandbox\'s proxy, for real (RUN-18)', () => {
  const HOST = 'journey.run18.invalid'
  let proxy: Server
  let proxyUrl = ''
  const asked: string[] = []

  beforeAll(async () => {
    // The sandbox's egress proxy stands here: it serves the journey's host, which no name server knows
    proxy = createServer((req, res) => {
      asked.push(`${req.method} ${req.url}`)
      let url: URL
      try { url = new URL(req.url ?? '') } catch { res.writeHead(400).end(); return }
      if (url.hostname !== HOST) { res.writeHead(403, { 'content-type': 'text/plain' }).end('not allowed'); return }
      res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Tasks</title><h1>Tasks</h1>')
    })
    await new Promise<void>(done => proxy.listen(0, '127.0.0.1', done))
    proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  })

  afterAll(() => {
    proxy?.close()
  })

  it('passes on a host only the proxy serves, and fails without the proxy', async () => {
    const folder = mkdtempSync(join(scratch, 'real-'))
    mkdirSync(join(folder, 'e2e'))
    writeFileSync(join(folder, 'e2e', 'tasks.spec.ts'), [
      'import { test, expect } from \'@playwright/test\'',
      'test(\'the tasks page\', async ({ page }) => {',
      '  await page.goto(\'/\')',
      '  await expect(page.getByRole(\'heading\', { name: \'Tasks\' })).toBeVisible()',
      '})',
      '',
    ].join('\n'))
    mkdirSync(join(folder, 'node_modules', '@playwright'), { recursive: true })
    symlinkSync(join(REPO, 'node_modules', '@playwright', 'test'), join(folder, 'node_modules', '@playwright', 'test'))
    for (const dep of ['playwright', 'playwright-core']) symlinkSync(join(REPO, 'node_modules', dep), join(folder, 'node_modules', dep))

    const launched: LaunchRequest[] = []
    setCommandLauncher(async (req) => {
      launched.push(req)
      return { file: req.command, args: req.args ?? [], env: { ...req.env, HTTPS_PROXY: proxyUrl, HTTP_PROXY: proxyUrl } }
    })
    const passed = await runJourneys({ files: ['e2e/tasks.spec.ts'], base_url: `http://${HOST}` }, { cwd: folder, runsDir: join(folder, '..', 'real-runs'), sessionId: 'chat-1' })
    if (!passed.ok) throw new Error(passed.error)
    expect(launched).toHaveLength(1)
    expect(passed.result.couldNotRun).toEqual([])
    expect(passed.result.journeys[0]?.cells.local?.status).toBe('pass')
    expect(asked.some(line => line.startsWith(`GET http://${HOST}/`))).toBe(true)

    // Without the launcher's proxy the host is not reached: the journey fails
    setCommandLauncher(async req => ({ file: req.command, args: req.args ?? [], env: req.env }))
    const failed = await runJourneys({ files: ['e2e/tasks.spec.ts'], base_url: `http://${HOST}` }, { cwd: folder, runsDir: join(folder, '..', 'real-runs-2'), sessionId: 'chat-1' })
    if (!failed.ok) throw new Error(failed.error)
    expect(failed.result.journeys[0]?.cells.local?.status).toBe('fail')
  }, 180_000)
})
