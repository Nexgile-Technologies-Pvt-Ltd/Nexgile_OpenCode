/**
 * DSK-09 (#377): the install guide (packages/agent-resources/resources/docs/installing.md) followed step by step on a
 * clean computer, scripted. Aryan's update of 9 Dec 2026 moved the review by a person on three clean machines to #580 E
 * and put this in its place: fresh GitHub runners (clean VMs) with the dry run's artifacts.
 *
 * Runs only where it may (scripts/ci/install-docs.ts `installDocsWanted`): it installs into the computer's own folders
 * and deletes the app's data folders, so on a GitHub runner that names it, by hand:
 *
 *   Actions > Tests > Run workflow, e2e-files `install-docs.e2e.ts`   (macos-latest, windows-latest, ubuntu-latest)
 *
 * or anywhere with NEXGILE_E2E_INSTALL_DOCS=1. It refuses to start when one of the data folders "Remove your data"
 * names already exists (someone's data).
 *
 * 1. The dry run's artifacts: `bun run scripts/build.ts` for this computer (unsigned, the command Release runs in a dry
 *    run), the site (`bun run site:build`) and `publish.ts --dry-run`, with a throwaway OpenPGP key that signs
 *    SHA256SUMS (#580 C: the release key). The folder is served on 127.0.0.1 as code.nexgile.com would serve it.
 * 2. Download: the download page offers this computer's installer first (Chromium; on Windows Edge too); the
 *    recommended link downloads it.
 * 3. Checking a download: the guide's own lines (`gpg --import`, `gpg --verify`, `sha256sum` or on macOS `shasum`;
 *    on Windows PowerShell's `Get-FileHash` against the file's line in SHA256SUMS).
 * 4. The install script's one-liner (`curl … | bash`, `irm … | iex`) with NEXGILE_RELEASES_URL, then the OS section:
 *    macOS the DMG into /Applications; Windows the installer per user and for all users; Linux the .deb (its AppArmor
 *    profile, started with Ubuntu's user namespace restriction on) and the AppImage (FUSE 2, and
 *    --appimage-extract-and-run). Each install starts: a window, the packaged version, Help > Get Help.
 * 5. Uninstall as the guide says, then the data is still there (Windows: the uninstaller took %APPDATA%\@nexgile\electron
 *    and the Start menu and desktop shortcuts the installer made), then "Remove your data" leaves none of its folders.
 *
 * Updates are not walked here: update-e2e.yml (macOS, Windows) and linux-packages.yml (every Linux format) install a
 * dry-run build A and update it to B from the same release layout. Gatekeeper and SmartScreen judge signed and
 * notarized builds only: the unsigned app's `spctl` verdict is recorded, and the signed check is #580's.
 *
 * A step that fails is recorded and the walk goes on (a failed test would skip the rest of this serial file), so one
 * run shows every step that fails; the last test fails if any did. The run's Markdown record goes to the job summary
 * ($GITHUB_STEP_SUMMARY) and is attached as install-docs-walk.md.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, chromium, expect, firefox, test, webkit, type ElectronApplication, type Page } from '@playwright/test'
import { dataFolders, installDocsPlan, installDocsWanted, type InstallArch, type InstallDocsPlan, type InstallPlatform } from '../../../scripts/ci/install-docs'
import { INSTALLED_APP, REPO_ROOT } from './support/app'
import { enterWithoutConnection, PROVIDER_FORM_TITLE } from './support/setup'

const PLATFORM = process.platform as InstallPlatform
const ARCH: InstallArch = process.arch === 'arm64' ? 'arm64' : 'x64'
const GUIDE = join(REPO_ROOT, 'packages', 'agent-resources', 'resources', 'docs', 'installing.md')
const VERSION = JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'package.json'), 'utf8')).version as string
const HOME = homedir()

test.skip(!installDocsWanted(process.env), 'Installs into this computer and deletes the app\'s data folders: only on a GitHub runner that names install-docs.e2e.ts (E2E_FILES), or with NEXGILE_E2E_INSTALL_DOCS=1')
test.skip(!!INSTALLED_APP, 'Builds and installs its own app: not with NEXGILE_E2E_APP_EXECUTABLE')
test.skip(!['darwin', 'win32', 'linux'].includes(PLATFORM), 'macOS, Windows and Linux only')
// One build for the whole walk, which a retry would start again
test.describe.configure({ mode: 'serial', retries: 0 })

// ---- the record ----

interface Step { step: string; command: string; ok: boolean; output: string }
const record: Step[] = []
/** The first `n` characters, or for a failure the last `n`, where its error is. */
const clip = (s: string, n = 1200, tail = false) =>
  s.length <= n ? s : tail ? `(${s.length - n} characters before) …${s.slice(-n)}` : `${s.slice(0, n)}… (${s.length - n} more characters)`

function note(step: string, command: string, ok: boolean, output = ''): void {
  record.push({ step, command, ok, output: clip(output.trim(), 1200, !ok) })
  console.log(`[walk] ${ok ? 'ok  ' : 'FAIL'} ${step}: ${command}${output.trim() ? `\n${clip(output.trim(), 1200, !ok).replace(/^/gm, '        ')}` : ''}`)
}

function recordMarkdown(): string {
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
  const rows = record.map((r) => `| ${r.ok ? 'pass' : '**fail**'} | ${cell(r.step)} | \`${cell(r.command)}\` | ${cell(clip(r.output, 400, !r.ok))} |`)
  return [
    `### Install guide walk: ${PLATFORM} ${ARCH}, version ${VERSION}`,
    '',
    `Runner image: ${process.env.ImageOS ?? 'not a GitHub runner'} ${process.env.ImageVersion ?? ''}`.trim(),
    '',
    '| Result | Step | Command | Output |',
    '|---|---|---|---|',
    ...rows,
    '',
  ].join('\n')
}

// ---- running commands ----

const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0
const HAS_SUDO = PLATFORM !== 'win32' && spawnSync('sh', ['-c', 'command -v sudo'], { encoding: 'utf8' }).status === 0

interface Ran { ok: boolean; status: number | null; out: string }

/** Runs `command` in bash or PowerShell in `cwd`; root without sudo (a container) runs a guide's `sudo` line as is. */
function sh(command: string, opts: { cwd?: string; shell?: 'bash' | 'powershell'; env?: Record<string, string>; timeoutMs?: number; input?: string } = {}): Ran {
  const shell = opts.shell ?? 'bash'
  const line = shell === 'bash' && IS_ROOT && !HAS_SUDO ? command.replace(/(^|&&\s*|\|\s*)sudo /g, '$1') : command
  const [exe, args] = shell === 'powershell'
    ? ['powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `$ErrorActionPreference = 'Stop'; ${line}`]]
    : ['bash', ['-c', line]]
  const result = spawnSync(exe, args, { cwd: opts.cwd, input: opts.input, encoding: 'utf8', env: { ...process.env, ...opts.env }, timeout: opts.timeoutMs ?? 600_000, maxBuffer: 64 * 1024 * 1024 })
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`
  return { ok: result.status === 0, status: result.status, out }
}

/** `sh`, noted as a step and soft-checked. */
function step(name: string, command: string, opts: Parameters<typeof sh>[1] & { shown?: string } = {}): Ran {
  const ran = sh(command, opts)
  note(name, opts.shown ?? command, ran.ok, ran.out)
  return ran
}

/** A check without a command (a file is there, a window opened). */
function check(name: string, what: string, ok: boolean, output = ''): void {
  note(name, what, ok, output)
}

async function waitFor(what: () => boolean, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (what()) return true
    await new Promise((r) => setTimeout(r, 1_000))
  }
  return what()
}

// ---- the release folder, served ----

/**
 * The release folder, served on 127.0.0.1 by a child process. Not by a server in this process: the walk runs the
 * guide's commands with spawnSync, which blocks this process, so `curl … | bash` and `irm … | iex` would wait for a
 * server that cannot answer (the first local walk hung there for ten minutes).
 */
const SITE_SERVER = `
const { createReadStream, existsSync, statSync } = require('node:fs')
const { createServer } = require('node:http')
const { extname, join, normalize, sep } = require('node:path')
const dir = process.argv[2]
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.yml': 'text/yaml', '.sh': 'text/plain; charset=utf-8', '.ps1': 'text/plain; charset=utf-8', '.asc': 'text/plain' }
const server = createServer((req, res) => {
  let file = normalize(join(dir, decodeURIComponent(new URL(req.url || '/', 'http://site').pathname)))
  if (!file.startsWith(dir + sep) && file !== dir) return void res.writeHead(403).end()
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!existsSync(file)) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'content-length': statSync(file).size })
  createReadStream(file).pipe(res)
})
server.listen(0, '127.0.0.1', () => console.log('listening ' + server.address().port))
`

async function serve(dir: string, work: string): Promise<{ origin: string; stop: () => void }> {
  const script = join(work, 'serve-site.cjs')
  writeFileSync(script, SITE_SERVER)
  const child = spawn(process.execPath, [script, dir], { stdio: ['ignore', 'pipe', 'inherit'] })
  const port = await new Promise<number>((resolve, reject) => {
    let out = ''
    child.stdout!.on('data', (chunk: Buffer) => {
      out += chunk.toString()
      const m = /listening (\d+)/.exec(out)
      if (m) resolve(Number(m[1]))
    })
    child.on('exit', (code) => reject(new Error(`the site server stopped (exit ${code})`)))
  })
  return { origin: `http://127.0.0.1:${port}`, stop: () => void child.kill() }
}

// ---- the installed app ----

/** Starts an installed app, checks it is the packaged build of this version, and opens Help > Get Help. */
async function startInstalled(name: string, executable: string, opts: { args?: string[]; env?: Record<string, string>; ranFrom?: [RegExp, string] } = {}): Promise<void> {
  const args = [...(opts.args ?? [])]
  // An unsigned build asks the Keychain with a dialog nobody can answer on a runner (signed builds do not ask: #580)
  if (PLATFORM === 'darwin') args.push('--use-mock-keychain')
  let app: ElectronApplication | null = null
  try {
    app = await electron.launch({ executablePath: executable, args, env: { ...process.env, NEXGILE_E2E: '1', ...opts.env }, timeout: 120_000 })
    const window: Page = await app.firstWindow()
    const info = await app.evaluate(({ app: a }) => ({ version: a.getVersion(), packaged: a.isPackaged, exe: a.getPath('exe'), userData: a.getPath('userData') }))
    check(name, `starts: ${executable}`, info.packaged && info.version === VERSION, JSON.stringify(info))
    if (opts.ranFrom) check(name, opts.ranFrom[1], opts.ranFrom[0].test(info.exe), info.exe)
    await enterApp(window)
    await window.getByRole('button', { name: 'Nexgile Code menu' }).click()
    await window.getByRole('menuitem', { name: 'Help', exact: true }).click()
    await window.getByRole('menuitem', { name: 'Get Help' }).click()
    const shown = await window.getByRole('heading', { name: 'Get help', level: 1 }).waitFor({ timeout: 30_000 }).then(() => true, () => false)
    check(name, 'Help > Get Help opens the Get help page', shown)
    await window.screenshot({ path: test.info().outputPath(`${name.replace(/\W+/g, '-')}.png`) })
  } catch (err) {
    check(name, 'the window: setup screen or workspace, then the Help menu', false, err instanceof Error ? err.message : String(err))
  } finally {
    await app?.close().catch(() => {})
    // The app's helpers (and an AppImage's FUSE mount) end with it
    await new Promise((r) => setTimeout(r, 3_000))
  }
}

/**
 * The first start shows the setup screen, entered here without a connection. A later start finds what the first one
 * saved in ~/.nexgile-opencode, which an uninstall keeps (the guide says so), and opens straight on the workspace.
 */
async function enterApp(window: Page): Promise<void> {
  const setup = window.getByRole('heading', { name: PROVIDER_FORM_TITLE })
  const workspace = window.getByRole('button', { name: 'Select Workspace', includeHidden: true })
  await expect(setup.or(workspace).first()).toBeVisible({ timeout: 60_000 })
  if (await setup.isVisible()) await enterWithoutConnection(window)
}

// ---- Safari, through safaridriver (WebDriver) ----

/**
 * The download page in the runner's own Safari: `sudo safaridriver --enable` (the runner has sudo without a password),
 * a WebDriver session, the page's result, and the CSP violations Safari reported (a buffered ReportingObserver sees
 * the reports made before it was created), and a screenshot.
 */
async function safariCheck(url: string, expected: string, files: string[]): Promise<void> {
  if (!step('download page', 'sudo safaridriver --enable', { timeoutMs: 60_000 }).ok) return
  const port = 4600 + Math.floor(Math.random() * 300)
  const driver = spawn('safaridriver', ['-p', String(port)], { stdio: 'ignore' })
  const base = `http://127.0.0.1:${port}`
  const wd = async (method: string, path: string, body?: unknown): Promise<any> => {
    const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const json = (await res.json()) as { value: any }
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json.value).slice(0, 500)}`)
    return json.value
  }
  let id = ''
  try {
    const up = await waitForAsync(async () => (await fetch(`${base}/status`).then((r) => r.ok, () => false)), 30_000)
    if (!up) throw new Error('safaridriver did not answer on /status')
    id = (await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })).sessionId
    await wd('POST', `/session/${id}/url`, { url })
    const loaded = await waitForAsync(async () => (await wd('POST', `/session/${id}/execute/sync`, { script: "return document.querySelector('#download')?.getAttribute('data-loaded')", args: [] })) === 'true', 30_000)
    const seen = await wd('POST', `/session/${id}/execute/async`, {
      script: [
        'const done = arguments[arguments.length - 1]',
        "const links = (sel) => Array.from(document.querySelectorAll(sel)).map((a) => a.getAttribute('href') || '')",
        "const out = { ua: navigator.userAgent, offered: links('#recommended a'), listed: links('#download-list a'), reports: [], observer: typeof ReportingObserver === 'function' }",
        "if (!out.observer) return done(out)",
        "new ReportingObserver((reports) => { for (const r of reports) out.reports.push(JSON.stringify(r.body)) }, { types: ['csp-violation'], buffered: true }).observe()",
        'setTimeout(() => done(out), 1000)',
      ].join('\n'),
      args: [],
    }) as { ua: string; offered: string[]; listed: string[]; reports: string[]; observer: boolean }
    check('download page', `Safari (${seen.ua}): the page's script ran`, loaded)
    check('download page', 'Safari: first offered file', seen.offered[0] === `/releases/latest/${expected}`, `offered ${seen.offered.join(', ')}`)
    check('download page', 'Safari: every file of manifest.json listed', files.every((f) => seen.listed.includes(f)), `listed ${seen.listed.join(', ')}`)
    check('download page', 'Safari: no CSP violation (ReportingObserver, buffered)', seen.observer && seen.reports.length === 0, seen.observer ? seen.reports.join('\n') : 'ReportingObserver is missing')
    const png = (await wd('GET', `/session/${id}/screenshot`)) as string
    writeFileSync(test.info().outputPath('download-page-Safari.png'), Buffer.from(png, 'base64'))
  } catch (err) {
    check('download page', 'Safari through safaridriver', false, err instanceof Error ? err.message : String(err))
  } finally {
    if (id) await wd('DELETE', `/session/${id}`).catch(() => {})
    driver.kill()
  }
}

async function waitForAsync(what: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (await what().catch(() => false)) return true
    await new Promise((r) => setTimeout(r, 1_000))
  }
  return false
}

// ---- the walk ----

let work = ''
let site = ''
let downloads = ''
let origin = ''
let stopServer: (() => void) | null = null
let plan: InstallDocsPlan
let folders: string[] = []
const env = process.env as Record<string, string | undefined>

test.beforeAll(async () => {
  test.setTimeout(40 * 60_000)
  plan = installDocsPlan(readFileSync(GUIDE, 'utf8'), { platform: PLATFORM, arch: ARCH, origin: 'http://127.0.0.1' })
  folders = dataFolders(plan.removeData.command, HOME, env)
  const present = folders.filter((f) => existsSync(f))
  if (present.length) throw new Error(`Refusing to walk the guide: its data folders already exist on this computer (${present.join(', ')}); "Remove your data" would delete them`)

  work = mkdtempSync(join(tmpdir(), 'nexgile-walk-'))
  site = join(work, 'site')
  downloads = join(work, 'Downloads')
  mkdirSync(downloads, { recursive: true })
  const served = await serve(site, work)
  stopServer = served.stop
  origin = served.origin
  plan = installDocsPlan(readFileSync(GUIDE, 'utf8'), { platform: PLATFORM, arch: ARCH, origin })

  // The dry run's build for this computer, as Release builds it with "dry run" on (unsigned)
  if (PLATFORM === 'linux') step('build', 'sudo apt-get update -qq && sudo apt-get install -y -qq rpm libarchive-tools', { shown: 'apt-get install rpm libarchive-tools (rpmbuild for the .rpm, bsdtar for the .pacman)' })
  // NEXGILE_BUILD_KEEP_NODE: the Windows build ends every node.exe before packaging, this walk and its site server too
  const build = step('build', `bun run scripts/build.ts --platform=${PLATFORM} --arch=${ARCH}`, { cwd: REPO_ROOT, timeoutMs: 30 * 60_000, env: { NEXGILE_BUILD_KEEP_NODE: '1' } })
  if (!build.ok) throw new Error(`The build failed:\n${clip(build.out, 4000, true)}`)
  step('build', 'bun run site:build', { cwd: REPO_ROOT })

  // A throwaway OpenPGP key signs SHA256SUMS (the release key is #580 C); Windows' check is Get-FileHash
  const keyEnv: Record<string, string> = {}
  if (PLATFORM !== 'win32') {
    if (PLATFORM === 'darwin' && !sh('command -v gpg').ok) step('build', 'HOMEBREW_NO_AUTO_UPDATE=1 brew install gnupg', { shown: 'brew install gnupg (gpg for "Checking a download")' })
    const key = sh('bun scripts/ci/linux-packages.ts throwaway-key', { cwd: REPO_ROOT })
    note('build', 'bun scripts/ci/linux-packages.ts throwaway-key (a throwaway OpenPGP key, not printed)', key.ok && key.out.includes('PRIVATE KEY BLOCK'))
    if (key.ok) keyEnv.NEXGILE_LINUX_GPG_PRIVATE_KEY = key.out.slice(key.out.indexOf('-----BEGIN PGP PRIVATE KEY BLOCK-----'))
  }
  const publish = sh(`bun run scripts/release/publish.ts --artifacts apps/electron/release --site dist/nexgile-site --dry-run "${site}"`, { cwd: REPO_ROOT, env: { ...keyEnv, NEXGILE_SITE_URL: origin } })
  note('build', 'bun run scripts/release/publish.ts --artifacts apps/electron/release --site dist/nexgile-site --dry-run <site>', publish.ok, publish.out.split('\n').filter((l) => !/result \{/.test(l)).slice(-12).join('\n'))
  if (!publish.ok) throw new Error(`publish.ts --dry-run failed:\n${clip(publish.out, 4000, true)}`)
  note('build', `served on ${origin}`, true, sh(PLATFORM === 'win32' ? `Get-ChildItem -Name "${join(site, 'releases', 'latest')}"` : `ls "${join(site, 'releases', 'latest')}"`, { shell: PLATFORM === 'win32' ? 'powershell' : 'bash' }).out)
})

test.afterAll(async () => {
  stopServer?.()
  const md = recordMarkdown()
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md)
  writeFileSync(test.info().outputPath('install-docs-walk.md'), md)
  console.log(md)
  // The site and the downloads take about 5 GB; a runner is thrown away, a person's computer is not
  try {
    if (work) rmSync(work, { recursive: true, force: true, maxRetries: 3 })
  } catch (err) {
    console.log(`[walk] left ${work}: ${err instanceof Error ? err.message : String(err)}`)
  }
})

test('Download: the page offers this computer\'s installer first, and the link downloads it', async () => {
  test.setTimeout(30 * 60_000)
  const names = (JSON.parse(readFileSync(join(site, 'releases', 'latest', 'manifest.json'), 'utf8')).binaries ?? {}) as Record<string, { filename: string }>
  const expected = PLATFORM === 'win32' ? `Nexgile-Code-${ARCH}.exe` : PLATFORM === 'darwin' ? `Nexgile-Code-${ARCH}.dmg` : `Nexgile-Code-${ARCH}.AppImage`
  // The criterion names Safari, Edge and Firefox: Edge is the runner's own (Windows); Firefox and WebKit (Safari's
  // engine) are Playwright's builds, installed here on a runner; the real Safari is driven through safaridriver below
  const onRunner = env.GITHUB_ACTIONS === 'true'
  const extra = PLATFORM === 'darwin' ? 'firefox webkit' : 'firefox'
  if (onRunner) step('download page', `bun x playwright install${PLATFORM === 'linux' ? ' --with-deps' : ''} ${extra}`, { cwd: REPO_ROOT, timeoutMs: 15 * 60_000 })
  const browsers: Array<{ label: string; launch: () => ReturnType<typeof chromium.launch> }> = [{ label: 'Chromium', launch: () => chromium.launch() }]
  if (PLATFORM === 'win32') browsers.push({ label: 'Edge', launch: () => chromium.launch({ channel: 'msedge' }) })
  if (onRunner) browsers.push({ label: 'Firefox', launch: () => firefox.launch() })
  if (onRunner && PLATFORM === 'darwin') browsers.push({ label: 'WebKit', launch: () => webkit.launch() })
  for (const { label, launch } of browsers) {
    const browser = await launch().catch((err: Error) => { check('download page', `${label} starts`, false, err.message); return null })
    if (!browser) continue
    try {
      const context = await browser.newContext({ acceptDownloads: true })
      const page = await context.newPage()
      const violations: string[] = []
      page.on('console', (m) => { if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text()) })
      page.on('pageerror', (e) => violations.push(e.message))
      await page.goto(`${origin}/download/`)
      const loaded = await expect(page.locator('#download')).toHaveAttribute('data-loaded', 'true').then(() => true, () => false)
      check('download page', `${label}: the page's script ran (data-loaded)`, loaded)
      const offered = await page.locator('#recommended a').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))
      const listed = await page.locator('#download-list a').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))
      check('download page', `${label} (${await page.evaluate(() => navigator.userAgent)}): first offered file`, offered[0] === `/releases/latest/${expected}`, `offered ${offered.join(', ')}`)
      check('download page', `${label}: every file of manifest.json listed`, Object.values(names).every((b) => listed.includes(`/releases/latest/${b.filename}`)), `listed ${listed.join(', ')}`)
      check('download page', `${label}: no script error, no CSP violation`, violations.length === 0, violations.join('\n'))
      await page.screenshot({ path: test.info().outputPath(`download-page-${label}.png`), fullPage: true })
      if (label === 'Chromium') {
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#recommended a').first().click()])
        await download.saveAs(join(downloads, download.suggestedFilename()))
        check('download page', `the recommended link downloads ${download.suggestedFilename()}`, download.suggestedFilename() === expected && statSync(join(downloads, expected)).size > 50_000_000, `${statSync(join(downloads, download.suggestedFilename())).size} bytes`)
      }
      await context.close()
    } catch (err) {
      check('download page', `${label}: the page`, false, err instanceof Error ? err.message : String(err))
    } finally {
      await browser.close()
    }
  }
  if (PLATFORM === 'darwin' && onRunner) await safariCheck(`${origin}/download/`, expected, Object.values(names).map((b) => `/releases/latest/${b.filename}`))
  // The other files the guide's steps use, as a person downloads them from the list
  const more = PLATFORM === 'linux' ? [`Nexgile-Code-${ARCH}.deb`] : []
  for (const f of [...more, 'SHA256SUMS', ...(PLATFORM === 'win32' ? [] : ['SHA256SUMS.asc', 'nexgile-code-release-key.asc'])]) {
    const res = await fetch(`${origin}/releases/latest/${f}`)
    if (res.ok) writeFileSync(join(downloads, f), Buffer.from(await res.arrayBuffer()))
    check('download', `GET /releases/latest/${f}`, res.ok, `${res.status}`)
  }
})

test('Checking a download: the guide\'s commands pass in the download folder', async () => {
  const gnupg = mkdtempSync(join(tmpdir(), 'nexgile-walk-gnupg-'))
  if (PLATFORM !== 'win32') {
    for (const line of plan.checkDownload) step('checking a download', line, { cwd: downloads, env: { GNUPGHOME: gnupg } })
  } else {
    const hash = step('checking a download', plan.windowsHash!, { cwd: downloads, shell: 'powershell' }).out.trim().toLowerCase()
    const sums = readFileSync(join(downloads, 'SHA256SUMS'), 'utf8')
    const line = sums.split('\n').find((l) => l.trim().endsWith(` Nexgile-Code-${ARCH}.exe`) || l.trim().endsWith(`*Nexgile-Code-${ARCH}.exe`)) ?? ''
    check('checking a download', 'the hash PowerShell prints is the file\'s line in SHA256SUMS', !!hash && line.toLowerCase().startsWith(hash), `${hash}\n${line}`)
  }
  rmSync(gnupg, { recursive: true, force: true })
})

test('The install script installs for this user, the app starts, and it uninstalls as the guide says', async () => {
  test.setTimeout(30 * 60_000)
  const scriptEnv = { NEXGILE_RELEASES_URL: `${origin}/releases` }
  if (PLATFORM === 'win32') {
    step('install script', `$env:NEXGILE_RELEASES_URL = '${origin}/releases'; ${plan.installScript.command}`, { shell: 'powershell', shown: `${plan.installScript.command} (NEXGILE_RELEASES_URL=${origin}/releases)` })
    const exe = join(env.LOCALAPPDATA ?? '', 'Programs', 'Nexgile Code', 'Nexgile Code.exe')
    check('install script', `installed ${exe}`, existsSync(exe))
    const shortcuts = windowsShortcuts('current user')
    for (const lnk of shortcuts) check('install script', `the installer made the shortcut ${lnk}`, existsSync(lnk))
    await startInstalled('install script', exe)
    await uninstallWindows('install script', plan.uninstall[0]!, join(env.LOCALAPPDATA ?? '', 'Programs', 'Nexgile Code'), shortcuts)
    // What the script adds besides the installer (a `nexgile-code` command): recorded, the guide's uninstall names it
    const bin = join(env.LOCALAPPDATA ?? '', 'Nexgile Code', 'bin')
    note('install script', `after uninstalling, the script's command folder ${bin}`, true, existsSync(bin) ? 'still there' : 'gone')
  } else if (PLATFORM === 'darwin') {
    step('install script', plan.installScript.command, { env: scriptEnv, shown: `${plan.installScript.command} (NEXGILE_RELEASES_URL=${origin}/releases)` })
    const app = '/Applications/Nexgile Code.app'
    check('install script', `installed ${app}`, existsSync(app))
    await startInstalled('install script', `${app}/Contents/MacOS/Nexgile Code`)
    await trashMacApp('install script', app)
  } else {
    // The AppImage needs FUSE 2 (the guide's Linux section); the script installs it for this user
    step('install script', 'sudo apt-get install -y -qq libfuse2t64', { shown: 'sudo apt-get install libfuse2t64 (FUSE 2, as the guide says)' })
    step('install script', plan.installScript.command, { env: scriptEnv, shown: `${plan.installScript.command} (NEXGILE_RELEASES_URL=${origin}/releases)` })
    // install-app.sh keeps the AppImage in ~/.nexgile-opencode/app and writes a launcher on ~/.local/bin
    const image = join(HOME, '.nexgile-opencode', 'app', `Nexgile-Code-${ARCH}.AppImage`)
    const launcher = join(HOME, '.local', 'bin', 'nexgile-code')
    check('install script', `installed ${image} and the launcher ${launcher}`, existsSync(image) && existsSync(launcher))
    await startInstalled('install script (the launcher)', launcher)
    // Uninstall: "For the AppImage, delete the .AppImage file"
    step('install script', `rm "${image}" "${launcher}"`, { shown: 'delete the .AppImage file (and the launcher the script wrote)' })
  }
  check('uninstall', 'the data stays: ~/.nexgile-opencode is still there', existsSync(folders[0]!), folders[0])
})

test('The OS section: install, start, uninstall; then Remove your data leaves none of its folders', async () => {
  test.setTimeout(30 * 60_000)
  if (PLATFORM === 'win32') await walkWindows()
  else if (PLATFORM === 'darwin') await walkMac()
  else await walkLinux()

  // PowerShell exits 1 when `-ErrorAction SilentlyContinue` hid an error, here a folder that is already gone (the
  // uninstaller takes the app-data folder): the person sees nothing, so that is a pass, and the check below decides
  const removed = sh(plan.removeData.command, { shell: plan.removeData.shell })
  const hidden = !removed.ok && plan.removeData.shell === 'powershell' && /-ErrorAction SilentlyContinue/.test(plan.removeData.command) && removed.out.trim() === ''
  note('remove your data', plan.removeData.command, removed.ok || hidden, hidden ? `exit ${removed.status} with nothing shown (a folder it names was already gone)` : removed.out)
  const left = folders.filter((f) => existsSync(f))
  check('remove your data', `none of ${folders.join(', ')} is left`, left.length === 0, left.join('\n'))
})

async function walkWindows(): Promise<void> {
  const perUser = join(env.LOCALAPPDATA ?? '', 'Programs', 'Nexgile Code')
  const allUsers = 'C:\\Program Files\\Nexgile Code'
  const installers: Array<[string, string, string]> = [[plan.install[0]!, perUser, plan.uninstall[0]!], [plan.install[1]!, allUsers, plan.uninstall[1]!]]
  for (const [line, dir, uninstall] of installers) {
    const name = line.includes('/allusers') ? 'Windows, all users' : 'Windows, only for me'
    // The guide's line, run where the download is; the installer works on in the background, so wait for its uninstaller
    step(name, line, { cwd: downloads, shell: 'powershell' })
    const done = await waitFor(() => existsSync(join(dir, 'Uninstall Nexgile Code.exe')) && existsSync(join(dir, 'Nexgile Code.exe')) && !sh(`Get-Process -Name 'Nexgile-Code-${ARCH}' -ErrorAction SilentlyContinue`, { shell: 'powershell' }).out.trim(), 180_000)
    check(name, `installed ${dir}`, done)
    const shortcuts = windowsShortcuts(dir === perUser ? 'current user' : 'all users')
    for (const lnk of shortcuts) check(name, `the installer made the shortcut ${lnk}`, existsSync(lnk))
    const hive = dir === perUser ? 'HKCU' : 'HKLM'
    const listed = sh(`Get-ItemProperty ${hive}:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* -ErrorAction SilentlyContinue | Where-Object DisplayName -like 'Nexgile Code*' | Select-Object -ExpandProperty DisplayName`, { shell: 'powershell' })
    check(name, `Settings > Apps > Installed apps lists it (${hive} Uninstall key)`, listed.out.includes('Nexgile Code'), listed.out)
    await startInstalled(name, join(dir, 'Nexgile Code.exe'))
    await uninstallWindows(name, uninstall, dir, shortcuts)
  }
}

/**
 * The Start menu and desktop shortcuts the installer makes (electron-builder.yml nsis: createStartMenuShortcut,
 * createDesktopShortcut, shortcutName), in the folders Windows names for this user or for all users (DSK-02 step 6).
 */
function windowsShortcuts(who: 'current user' | 'all users'): string[] {
  const folders = who === 'current user' ? ['Programs', 'Desktop'] : ['CommonPrograms', 'CommonDesktopDirectory']
  const out = sh(folders.map((f) => `[Environment]::GetFolderPath('${f}')`).join('; '), { shell: 'powershell' }).out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  expect(out, `the ${who}'s Start menu and desktop folders`).toHaveLength(2)
  return out.map((folder) => join(folder, 'Nexgile Code.lnk'))
}

async function uninstallWindows(name: string, line: string, dir: string, shortcuts: string[]): Promise<void> {
  const appData = join(env.APPDATA ?? '', '@nexgile', 'electron')
  const hadAppData = existsSync(appData)
  step(name, line, { shell: 'powershell' })
  check(name, `the uninstaller removed ${dir}`, await waitFor(() => !existsSync(join(dir, 'Nexgile Code.exe')), 180_000))
  check(name, `the uninstaller removed ${appData}`, hadAppData && await waitFor(() => !existsSync(appData), 60_000), hadAppData ? '' : 'the app had not made it')
  check(name, `the uninstaller kept ${folders[0]}`, existsSync(folders[0]!))
  for (const lnk of shortcuts) check(name, `the uninstaller removed the shortcut ${lnk}`, await waitFor(() => !existsSync(lnk), 60_000))
}

async function walkMac(): Promise<void> {
  const name = 'macOS, the DMG'
  const dmg = join(downloads, `Nexgile-Code-${ARCH}.dmg`)
  const mount = join(tmpdir(), 'nexgile-walk-dmg')
  // "Open the .dmg and drag Nexgile Code to Applications, then eject the disk image"
  step(name, `hdiutil attach -nobrowse -readonly -mountpoint "${mount}" "${dmg}"`)
  check(name, 'the disk image holds Nexgile Code.app and an Applications link', existsSync(join(mount, 'Nexgile Code.app')) && existsSync(join(mount, 'Applications')))
  step(name, `ditto "${mount}/Nexgile Code.app" "/Applications/Nexgile Code.app"`, { shown: 'drag Nexgile Code to Applications (ditto)' })
  step(name, `hdiutil detach "${mount}"`)
  // Gatekeeper judges a notarized app; this build is unsigned (#580 checks the signed one)
  const gatekeeper = sh('spctl --assess --type execute -vv "/Applications/Nexgile Code.app"')
  note(name, 'spctl --assess --type execute (Gatekeeper; an unsigned dry-run build is rejected, the notarized build is #580\'s)', true, gatekeeper.out)
  await startInstalled(name, '/Applications/Nexgile Code.app/Contents/MacOS/Nexgile Code')
  await trashMacApp(name, '/Applications/Nexgile Code.app')
}

async function trashMacApp(name: string, app: string): Promise<void> {
  // "Quit Nexgile Code, then drag Nexgile Code from Applications to the Trash" (the app quit with the test)
  step(name, `mv "${app}" ~/.Trash/`, { shown: 'drag Nexgile Code from Applications to the Trash (mv to ~/.Trash)' })
  check(name, `${app} is gone`, !existsSync(app))
  rmSync(join(HOME, '.Trash', 'Nexgile Code.app'), { recursive: true, force: true })
}

async function walkLinux(): Promise<void> {
  const name = 'Linux, the .deb'
  // apt asks "Do you want to continue? [Y/n]" when it adds packages or removes one; the person answers Y
  step(name, plan.install[0]!, { cwd: downloads, timeoutMs: 10 * 60_000, input: 'Y\n' })
  check(name, 'installed /opt/nexgile-code and the nexgile-code command', existsSync('/opt/nexgile-code/nexgile-code') && sh('command -v nexgile-code').ok, sh('ls -l "$(command -v nexgile-code)"').out)
  check(name, 'the menu entry /usr/share/applications/nexgile-code.desktop', existsSync('/usr/share/applications/nexgile-code.desktop'))
  // The package's postinst writes the profile only where AppArmor runs (`apparmor_status --enabled`), as on Ubuntu 24.04
  if (sh('sudo apparmor_status --enabled').ok) check(name, 'the AppArmor profile /etc/apparmor.d/nexgile-code', existsSync('/etc/apparmor.d/nexgile-code'))
  else note(name, 'the AppArmor profile', true, 'AppArmor does not run on this machine (apparmor_status --enabled fails), so the package writes no profile')
  // Ubuntu 24.04 restricts unprivileged user namespaces; the runner turns that off for the other tests, so it goes back on
  // here (as on a desktop), and the profile must let the sandbox start
  const knob = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns'
  const had = existsSync(knob) ? readFileSync(knob, 'utf8').trim() : null
  if (had !== null) {
    step(name, 'sudo apparmor_parser -r /etc/apparmor.d/nexgile-code && sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=1', { shown: 'load the profile and turn the user namespace restriction on, as on Ubuntu Desktop' })
  } else note(name, 'user namespace restriction', true, 'this kernel has no apparmor_restrict_unprivileged_userns (not Ubuntu 24.04): started without it')
  try {
    await startInstalled(name, sh('command -v nexgile-code').out.trim())

    // The AppImage: "make it executable and run it", and without FUSE with --appimage-extract-and-run
    const image = `Nexgile-Code-${ARCH}.AppImage`
    for (const line of plan.appImage.slice(0, -1)) step('Linux, the AppImage', line, { cwd: downloads })
    await startInstalled('Linux, the AppImage', join(downloads, image), { ranFrom: [/\/\.mount_/, 'runs from its FUSE mount'] })
    // The AppImage runtime reads --appimage-* only as the first argument, and Playwright puts its own first, so a
    // two-line script runs the guide's command with Playwright's arguments after it
    const withoutFuse = join(downloads, 'appimage-extract-and-run.sh')
    writeFileSync(withoutFuse, `#!/bin/sh\nexec "${join(downloads, image)}" --appimage-extract-and-run "$@"\n`, { mode: 0o755 })
    await startInstalled('Linux, the AppImage --appimage-extract-and-run', withoutFuse, { ranFrom: [/\/appimage_extracted_/, 'runs from the extracted folder, not a FUSE mount'] })
  } finally {
    if (had !== null) sh(`sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=${had}`)
  }
  step(name, plan.uninstall[0]!, { timeoutMs: 5 * 60_000, input: 'Y\n' })
  check(name, '/opt/nexgile-code and the command are gone', !existsSync('/opt/nexgile-code') && !sh('command -v nexgile-code').ok)
  check(name, 'the data stays', existsSync(folders[0]!) && existsSync(folders[1]!), `${folders[0]}, ${folders[1]}`)
}

test('Every step of the walk passed', () => {
  expect(record.filter((r) => !r.ok).map((r) => `${r.step}: ${r.command}\n${r.output}`)).toEqual([])
})
