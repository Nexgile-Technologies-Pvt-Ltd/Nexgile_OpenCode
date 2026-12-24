/**
 * BRW-09: `run_journeys` reruns saved journeys with the project's own Playwright Test, once per
 * environment, and prints the grid with page health. A missing baseline is "not checked", never
 * failed; production runs only @smoke journeys; account values go in as E2E_ variables and never
 * come back out.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'fs'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import { attachJourneyPictures, buildRerunConfig, checkJourneyFiles, CHROMIUM_FILE_VARIABLE, JOURNEY_PICTURE_MODES, PLAYWRIGHT_DIR_VARIABLE, RUN_JOURNEYS_PICTURES_MAX, findPlaywrightTest, findSharedPlaywrightTest, journeyLanguage, journeyProjectName, journeyVariableName, pageHealthFromTraceLines, picturesOfRun, RERUN_SECRET_VARIABLES, runJourneys } from '../index.ts'
import { isFileSuite } from '../run.ts'

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..')

/**
 * A folder with its own node_modules/@playwright/test (linked to the repo's), reached through a link where the
 * system has them: Playwright reports the files under the folder's real path (DSK-12: macOS's temp folder is a link)
 */
function project(files: Record<string, string>): string {
  const real = mkdtempSync(join(tmpdir(), 'nexgile-journeys-'))
  const folder = process.platform === 'win32' ? real : `${real}-link`
  if (folder !== real) symlinkSync(real, folder)
  mkdirSync(join(folder, 'node_modules', '@playwright'), { recursive: true })
  symlinkSync(join(REPO, 'node_modules', '@playwright', 'test'), join(folder, 'node_modules', '@playwright', 'test'))
  for (const dep of ['playwright', 'playwright-core']) symlinkSync(join(REPO, 'node_modules', dep), join(folder, 'node_modules', dep))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  return folder
}

let server: Server
let origin = ''

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<!doctype html><title>Shop</title><h1>Shop</h1><script>console.error("cart failed to load"); fetch("/api/cart")</script>')
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server?.close()
})

const JOURNEYS = {
  'e2e/home.spec.ts': `import { test, expect } from '@playwright/test'
test('home shows the shop @smoke', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Shop' })).toBeVisible()
  await page.waitForTimeout(300)
})
`,
  'e2e/visual.spec.ts': `import { test, expect } from '@playwright/test'
test('home looks right', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveScreenshot('home.png')
})
`,
  'e2e/broken.spec.ts': `import { test, expect } from '@playwright/test'
test('checkout', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible({ timeout: 500 })
})
`,
}

describe('journey files (BRW-09)', () => {
  it('knows a journey by its e2e folder and name, and refuses anything else', () => {
    expect(journeyLanguage('e2e/sign-in.spec.ts')).toBe('typescript')
    expect(journeyLanguage('apps/web/e2e/sign-in.test.js')).toBe('javascript')
    expect(journeyLanguage('src/sign-in.spec.ts')).toBeUndefined()
    const folder = project({ 'e2e/a.spec.ts': '', 'e2e/test_b.py': '' })
    expect(checkJourneyFiles(folder, ['e2e/a.spec.ts', './e2e/a.spec.ts'])).toEqual({ ok: true, language: 'typescript', files: ['e2e/a.spec.ts'] })
    expect(checkJourneyFiles(folder, ['../x/e2e/a.spec.ts'])).toMatchObject({ ok: false })
    expect(checkJourneyFiles(folder, ['e2e/missing.spec.ts'])).toMatchObject({ ok: false, message: expect.stringContaining('does not exist') })
    expect(checkJourneyFiles(folder, ['e2e/test_b.py'])).toMatchObject({ ok: false, message: expect.stringContaining('Python') })
    expect(journeyVariableName('admin', 'password')).toBe('E2E_ADMIN_PASSWORD')
    expect(journeyVariableName('qa-lead', 'authenticator')).toBe('E2E_QA_LEAD_OTP_KEY')
  })

  it('counts console errors, page errors and failed requests from a trace, not cancelled ones', () => {
    const health = pageHealthFromTraceLines([
      JSON.stringify({ type: 'context-options', version: 9 }),
      JSON.stringify({ type: 'console', messageType: 'error', text: 'boom' }),
      JSON.stringify({ type: 'console', messageType: 'error', text: 'Failed to load resource: the server responded with a status of 404' }),
      JSON.stringify({ type: 'console', messageType: 'log', text: 'fine' }),
      JSON.stringify({ type: 'event', method: 'pageError', params: { error: { error: { name: 'TypeError', message: 'x is undefined' } } } }),
      JSON.stringify({ type: 'resource-snapshot', snapshot: { pageref: 'p1', request: { method: 'GET', url: 'http://a/api' }, response: { status: 500 } } }),
      JSON.stringify({ type: 'resource-snapshot', snapshot: { pageref: 'p1', request: { method: 'GET', url: 'http://a/gone' }, response: { status: -1, _failureText: 'net::ERR_ABORTED' } } }),
      JSON.stringify({ type: 'resource-snapshot', snapshot: { request: { method: 'GET', url: 'http://a/by-test' }, response: { status: 500 } } }),
    ])
    expect(health).toEqual({ ok: true, health: { consoleErrors: ['boom'], pageErrors: ['TypeError: x is undefined'], failedRequests: [{ method: 'GET', url: 'http://a/api', failure: '500' }] } })
    expect(pageHealthFromTraceLines([JSON.stringify({ type: 'context-options', version: 99 })])).toMatchObject({ ok: false })
  })
})

describe('run_journeys (BRW-09)', () => {
  it('reruns per environment and prints the grid with page health; a missing baseline is not checked', async () => {
    const folder = project({
      ...JOURNEYS,
      '.nexgile/browser.json': JSON.stringify({ environments: { production: { kind: 'production', url: origin } } }),
    })
    expect(findPlaywrightTest(folder)).not.toBeNull()
    const runsDir = join(folder, '..', `${folder.split(/[\\/]/).pop()}-runs`)
    const run = await runJourneys({
      files: ['e2e/home.spec.ts', 'e2e/visual.spec.ts', 'e2e/broken.spec.ts'],
      environments: ['local', 'production'],
      base_url: origin,
      not_checked: [{ what: 'the SMS code', why: 'real_person', detail: 'Sign in on a real phone' }],
    }, { cwd: folder, runsDir })
    if (!run.ok) throw new Error(run.error)
    const { result, text } = run
    expect(result.columns.map(c => c.key)).toEqual(['local', 'production'])
    const cell = (file: string, column: string) => result.journeys.find(j => j.file === file)?.cells[column]
    expect(cell('e2e/home.spec.ts', 'local')?.status).toBe('pass')
    expect(cell('e2e/home.spec.ts', 'production')?.status).toBe('pass')
    expect(cell('e2e/visual.spec.ts', 'local')?.status).toBe('not_checked')
    expect(cell('e2e/visual.spec.ts', 'local')?.message).toContain('no baseline yet (e2e/visual.spec.ts-snapshots/home-desktop-')
    expect(cell('e2e/broken.spec.ts', 'local')?.status).toBe('fail')
    // Production runs only @smoke journeys
    expect(cell('e2e/visual.spec.ts', 'production')).toBeUndefined()
    expect(cell('e2e/broken.spec.ts', 'production')).toBeUndefined()
    expect(result.leftOut).toEqual(['In production (production) only journeys tagged @smoke ran.', 'In production (production, no seed data) journeys tagged @seed did not run.'])
    // Page health from the trace
    expect(cell('e2e/home.spec.ts', 'local')?.health?.consoleErrors).toEqual(['cart failed to load'])
    expect(cell('e2e/home.spec.ts', 'local')?.health?.failedRequests).toEqual([{ method: 'GET', url: `${origin}/api/cart`, failure: '404' }])

    expect(result.journeys.map(j => j.file)).toEqual(['e2e/home.spec.ts', 'e2e/visual.spec.ts', 'e2e/broken.spec.ts'])
    expect(text).toContain('| Journey | local | production |')
    expect(text).toContain('| home shows the shop @smoke (e2e/home.spec.ts) | pass ⚠ | pass ⚠ |')
    expect(text).toContain('| home looks right (e2e/visual.spec.ts) | not checked ⚠ | — |')
    expect(text).toContain('| checkout (e2e/broken.spec.ts) | FAIL ⚠ | — |')
    expect(text).toContain('Result: 2 passed · 1 failed · 1 not checked.')
    expect(text).toContain('Failures:\n- "checkout" (e2e/broken.spec.ts) in local:')
    expect(text).toContain('Not checked (never counted as passed):')
    expect(text).toContain('- the SMS code: only a real person can do it. Sign in on a real phone')
    expect(text).toContain(`Page health:\n- "home shows the shop @smoke" in local: 1 console error ("cart failed to load"), 1 failed request (GET ${origin}/api/cart 404)`)
    expect(existsSync(join(folder, 'e2e', 'visual.spec.ts-snapshots'))).toBe(false)
    // Proof of every journey: its final screenshot and video, kept in the run folder
    const home = cell('e2e/home.spec.ts', 'local')!
    expect(home.screenshot && existsSync(home.screenshot)).toBe(true)
    expect(home.video && existsSync(home.video)).toBe(true)
    expect(cell('e2e/broken.spec.ts', 'local')?.video).toBeTruthy()
    expect(text).toMatch(/Proof of every journey \(its final screenshot, trace and video, \d+ kept\) and the reports: /)
    expect(text).toContain('Video: ')
    expect(picturesOfRun(result, ['e2e/home.spec.ts']).pictures.map(p => p.column)).toEqual(['local', 'production'])

    // update_baselines writes the missing one; the next rerun compares against it and passes
    const update = await runJourneys({ files: ['e2e/visual.spec.ts'], base_url: origin, update_baselines: true }, { cwd: folder, runsDir })
    if (!update.ok) throw new Error(update.error)
    expect(update.result.baselinesWritten).toEqual([expect.stringMatching(/^e2e\/visual\.spec\.ts-snapshots\/home-desktop-\w+\.png$/)])
    expect(update.text).toContain('Baselines written')
    const again = await runJourneys({ files: ['e2e/visual.spec.ts'], base_url: origin }, { cwd: folder, runsDir })
    if (!again.ok) throw new Error(again.error)
    expect(again.result.journeys[0]?.cells.local?.status).toBe('pass')
  }, 180_000)

  it('reruns in each browser named; a browser that is not installed is not checked, never failed', async () => {
    const folder = project({ 'e2e/home.spec.ts': JOURNEYS['e2e/home.spec.ts'] })
    const run = await runJourneys({ files: ['e2e/home.spec.ts'], base_url: origin, browsers: ['chromium', 'firefox'] }, { cwd: folder, runsDir: join(folder, '..', `${folder.split(/[\\/]/).pop()}-runs`) })
    if (!run.ok) throw new Error(run.error)
    expect(run.result.columns.map(c => c.key)).toEqual(['local · chromium', 'local · firefox'])
    const cells = run.result.journeys[0]!.cells
    expect(cells['local · chromium']?.status).toBe('pass')
    const firefox = cells['local · firefox']!
    if (firefox.status !== 'pass') {
      expect(firefox.status).toBe('not_checked')
      expect(firefox.message).toContain('npx playwright install firefox')
    }
  }, 180_000)

  it('says what could not run: no address, an unknown environment, no Playwright', async () => {
    const folder = project({ 'e2e/home.spec.ts': JOURNEYS['e2e/home.spec.ts'] })
    const run = await runJourneys({ files: ['e2e/home.spec.ts'], environments: ['local', 'qa'] }, { cwd: folder, runsDir: join(folder, '.runs'), execute: async () => { throw new Error('not run') } })
    if (!run.ok) throw new Error(run.error)
    expect(run.text).toContain('- local: local has no address: pass base_url')
    expect(run.text).toContain('- qa: qa is not an environment of .nexgile/browser.json')

    const bare = mkdtempSync(join(tmpdir(), 'nexgile-journeys-bare-'))
    mkdirSync(join(bare, 'e2e'))
    writeFileSync(join(bare, 'e2e', 'a.spec.ts'), '')
    const none = await runJourneys({ files: ['e2e/a.spec.ts'], base_url: origin }, { cwd: bare, runsDir: join(bare, '.runs') })
    if (!none.ok) throw new Error(none.error)
    expect(none.text).toContain('Nothing ran: @playwright/test is not installed in this folder')
  })

  it('reruns with the workspace\'s Playwright Test in a folder that has none, and says so', async () => {
    const shared = mkdtempSync(join(tmpdir(), 'nexgile-journeys-shared-'))
    mkdirSync(join(shared, 'node_modules', '@playwright'), { recursive: true })
    symlinkSync(join(REPO, 'node_modules', '@playwright', 'test'), join(shared, 'node_modules', '@playwright', 'test'), 'junction')
    const bare = mkdtempSync(join(tmpdir(), 'nexgile-journeys-java-'))
    mkdirSync(join(bare, 'e2e'))
    writeFileSync(join(bare, 'build.gradle'), '')
    writeFileSync(join(bare, 'e2e', 'home.spec.ts'), JOURNEYS['e2e/home.spec.ts'])
    expect(findPlaywrightTest(bare)).toBeNull()
    expect(findSharedPlaywrightTest({})).toBeNull()
    process.env[PLAYWRIGHT_DIR_VARIABLE] = shared
    try {
      const run = await runJourneys({ files: ['e2e/home.spec.ts'], base_url: origin }, { cwd: bare, runsDir: join(bare, '.runs') })
      if (!run.ok) throw new Error(run.error)
      expect(run.result.couldNotRun).toEqual([])
      expect(run.result.journeys[0]?.cells.local?.status).toBe('pass')
      expect(run.text).toMatch(/This folder has no @playwright\/test of its own: the workspace's ran the journeys \(\d+\.\d+\.\d+\)/)
    } finally {
      delete process.env[PLAYWRIGHT_DIR_VARIABLE]
    }
  }, 180_000)

  it('reruns in the workspace\'s Chromium while the project\'s Playwright has none, and says so', async () => {
    const { chromium } = await import('@playwright/test')
    const installed = chromium.executablePath()
    const browsers = mkdtempSync(join(tmpdir(), 'nexgile-journeys-browsers-'))
    writeFileSync(join(browsers, 'chromium-executable'), `${installed}\n`)
    const folder = project({ 'e2e/home.spec.ts': JOURNEYS['e2e/home.spec.ts'] })
    const saved = process.env.PLAYWRIGHT_BROWSERS_PATH
    Object.assign(process.env, { PLAYWRIGHT_BROWSERS_PATH: browsers, [PLAYWRIGHT_DIR_VARIABLE]: join(browsers, 'none'), [CHROMIUM_FILE_VARIABLE]: join(browsers, 'chromium-executable') })
    try {
      const run = await runJourneys({ files: ['e2e/home.spec.ts'], base_url: origin }, { cwd: folder, runsDir: join(folder, '..', `${folder.split(/[\\/]/).pop()}-runs`) })
      if (!run.ok) throw new Error(run.error)
      // Its ffmpeg is missing with it, so a video would have failed the journey
      expect(run.result.journeys[0]?.cells.local).toMatchObject({ status: 'pass', screenshot: expect.any(String), trace: expect.any(String) })
      expect(run.result.journeys[0]?.cells.local?.video).toBeUndefined()
      expect(run.text).toContain('the workspace\'s own Chromium ran the journeys, without a video')
    } finally {
      if (saved === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH
      else process.env.PLAYWRIGHT_BROWSERS_PATH = saved
      delete process.env[PLAYWRIGHT_DIR_VARIABLE]
      delete process.env[CHROMIUM_FILE_VARIABLE]
    }
  }, 180_000)

  it('gives an approved environment\'s accounts as E2E_ variables and scrubs their values', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'nexgile-journeys-config-'))
    writeFileSync(join(configDir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
    const folder = project({
      'e2e/sign-in.spec.ts': '',
      '.env': 'STAGING_PW=s3cret-Value-77\n',
      '.nexgile/browser.json': JSON.stringify({ environments: { staging: { kind: 'staging', url: 'https://staging.shop.example', accounts: { admin: { email: 'admin@shop.example', password: 'env:STAGING_PW' } } } } }),
    })
    const here = (file: string) => pathToFileURL(join(import.meta.dir, '..', '..', file)).href
    const script = `
      import { mkdirSync, writeFileSync } from 'fs'
      import { join } from 'path'
      import { addTrustedFolder } from '${here('config/trusted-folders.ts')}'
      import { approveBrowserProjectFile } from '${here('config/browser-project-approval.ts')}'
      import { runJourneys } from '${here('journeys/index.ts')}'
      const folder = ${JSON.stringify(folder)}
      addTrustedFolder(folder)
      approveBrowserProjectFile(folder)
      let seen = {}
      const run = await runJourneys({ files: ['e2e/sign-in.spec.ts'], environments: ['staging'] }, {
        cwd: folder,
        runsDir: join(folder, '.runs'),
        execute: async (request) => {
          seen = { BASE_URL: request.env.BASE_URL, E2E_ADMIN_EMAIL: request.env.E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD: request.env.E2E_ADMIN_PASSWORD, grep: request.args.slice(-2) }
          const config = request.args[request.args.indexOf('--config') + 1]
          const report = join(config, '..', 'report.json')
          writeFileSync(report, JSON.stringify({ suites: [{ title: 'e2e/sign-in.spec.ts', file: 'e2e/sign-in.spec.ts', specs: [{ title: 'sign in', file: 'e2e/sign-in.spec.ts', tests: [{ projectName: 'desktop', status: 'unexpected', results: [{ status: 'failed', errors: [{ message: 'Error: typed s3cret-Value-77 into the wrong field' }] }] }] }] }] }))
          return { code: 1, stdout: '', stderr: '', timedOut: false }
        },
      })
      console.log(JSON.stringify({ seen, text: run.ok ? run.text : run.error }))
    `
    const result = Bun.spawnSync([process.execPath, '--eval', script], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    const out = JSON.parse(result.stdout.toString().trim().split('\n').at(-1)!) as { seen: Record<string, unknown>; text: string }
    expect(out.seen).toEqual({ BASE_URL: 'https://staging.shop.example/', E2E_ADMIN_EMAIL: 'admin@shop.example', E2E_ADMIN_PASSWORD: 's3cret-Value-77', grep: ['--grep-invert', '@seed'] })
    expect(out.text).toContain('typed [E2E_ADMIN_PASSWORD] into the wrong field')
    expect(out.text).not.toContain('s3cret-Value-77')
    expect(readFileSync(join(folder, 'e2e', 'sign-in.spec.ts'), 'utf8')).toBe('')
  })
})

describe('journey titles from the Playwright report', () => {
  it('leaves out the file suite, whose title has the system separators on Windows', () => {
    expect(isFileSuite({ title: 'e2e/sign-in.spec.ts', file: 'e2e/sign-in.spec.ts' })).toBe(true)
    expect(isFileSuite({ title: 'e2e\\sign-in.spec.ts', file: 'e2e/sign-in.spec.ts' })).toBe(true)
    expect(isFileSuite({ title: 'Sign in', file: 'e2e/sign-in.spec.ts' })).toBe(false)
    expect(isFileSuite({ title: 'Sign in' })).toBe(false)
  })
})

describe('rerun config, proof and pictures (BRW-09)', () => {
  const base = { playwrightDir: '/pw', testDir: '/p', outputDir: '/out', reportFile: '/out/report.json', baseUrl: 'https://staging.example.com', updateBaselines: false }

  it('runs each browser on each device (Firefox on desktop only) and keeps a screenshot, trace and video of every journey', () => {
    const config = buildRerunConfig({ ...base, devices: ['desktop', 'phone'], browsers: ['chromium', 'firefox', 'webkit'] })
    for (const name of ['desktop', 'phone', 'firefox-desktop', 'webkit-desktop', 'webkit-phone']) expect(config).toContain(JSON.stringify(name))
    expect(config).not.toContain('"firefox-phone"')
    expect(config).toContain("trace: 'on'")
    expect(config).toContain("screenshot: 'on'")
    expect(config).toContain("video: 'on'")
    expect(journeyProjectName('webkit', 'tablet')).toBe('webkit-tablet')
    expect(journeyProjectName('chromium', 'tablet')).toBe('tablet')
  })

  it('applies an environment\'s network settings with its secrets read from the rerun\'s variables, never written', () => {
    const config = buildRerunConfig({
      ...base,
      devices: ['desktop'],
      network: {
        environment: 'staging',
        hosts: ['staging.example.com'],
        trustCertificates: true,
        proxy: 'http://proxy.corp:3128',
        clientCertificates: [{ origin: 'https://mtls.example.com', pfxPath: '/p/c.pfx', passphrase: 'pfx-secret' }],
        basicAuth: { origin: 'https://staging.example.com', username: 'tester', password: 'gate-secret' },
        problems: [],
      },
    })
    expect(config).toContain(`process.env.${RERUN_SECRET_VARIABLES.httpPassword}`)
    expect(config).toContain(`process.env.${RERUN_SECRET_VARIABLES.certificatePassphrase(0)}`)
    expect(config).toContain('ignoreHTTPSErrors: true')
    expect(config).toContain('"http://proxy.corp:3128"')
    expect(config).not.toContain('gate-secret')
    expect(config).not.toContain('pfx-secret')
  })

  it('picks the passing journeys\' final screenshots in the order the files were named, at most the limit', () => {
    const columns = [{ key: 'staging', environment: 'staging', device: 'desktop' as const, browser: 'chromium' as const }]
    const cell = (status: 'pass' | 'fail', screenshot?: string) => ({ status, ...(screenshot ? { screenshot } : {}) })
    const journeys = [
      { file: 'e2e/b.spec.ts', title: 'b', cells: { staging: cell('pass', '/r/b.png') } },
      { file: 'e2e/a.spec.ts', title: 'a', cells: { staging: cell('pass', '/r/a.png') } },
      { file: 'e2e/c.spec.ts', title: 'c', cells: { staging: cell('fail', '/r/c.png') } },
    ]
    const { pictures, leftOut } = picturesOfRun({ columns, journeys } as never, ['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts'])
    expect(pictures.map(p => p.file)).toEqual(['/r/a.png', '/r/b.png'])
    expect(leftOut).toBe(0)
    const one = picturesOfRun({ columns, journeys } as never, ['e2e/a.spec.ts'], 1)
    expect(one.pictures).toHaveLength(1)
    expect(one.leftOut).toBe(1)
  })
})

describe('the Tester\'s pictures (BRW-09)', () => {
  const columns = [{ key: 'staging', environment: 'staging', device: 'desktop' as const, browser: 'chromium' as const }]
  const result = (count: number) => ({
    files: Array.from({ length: count }, (_, i) => `e2e/j${i}.spec.ts`),
    columns,
    journeys: Array.from({ length: count }, (_, i) => ({ file: `e2e/j${i}.spec.ts`, title: `journey ${i}`, cells: { staging: { status: 'pass' as const, screenshot: `/run/j${i}.png` } } })),
  }) as never

  it('attaches each passing journey\'s final screenshot in order, at most the limit, and names them', () => {
    const read = (path: string) => Buffer.from(path)
    const answer = attachJourneyPictures({ text: 'grid', result: result(RUN_JOURNEYS_PICTURES_MAX + 2) }, { readFile: read })
    expect(answer.images).toHaveLength(RUN_JOURNEYS_PICTURES_MAX)
    expect(answer.images![0]).toEqual({ data: Buffer.from('/run/j0.png').toString('base64'), mimeType: 'image/png' })
    expect(answer.text).toStartWith('grid\n\nPictures of the passing journeys, attached after this text in this order')
    expect(answer.text).toContain('1. journey 0 in staging: /run/j0.png')
    expect(answer.text).toContain('2 more pictures of passing journeys are not shown')
  })

  it('tells a model that cannot see images, and leaves out a file it cannot read', () => {
    const blind = attachJourneyPictures({ text: 'grid', result: result(1) }, { seesImages: false })
    expect(blind.images).toBeUndefined()
    expect(blind.text).toContain('your model cannot see images')
    const unreadable = attachJourneyPictures({ text: 'grid', result: result(1) }, { readFile: () => { throw new Error('gone') } })
    expect(unreadable).toEqual({ text: 'grid' })
    expect(JOURNEY_PICTURE_MODES.has('tester')).toBe(true)
  })
})
