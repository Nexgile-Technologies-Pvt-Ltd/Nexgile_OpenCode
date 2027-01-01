/**
 * `run_journeys` (BRW-09): rerun the journeys saved as Playwright tests, once per environment of
 * the project's `.nexgile/browser.json`, with the project's own Playwright Test and no retries,
 * and read the result from the runner's own JSON report. A journey passes only here, never on
 * what the agent saw while it drove the browser.
 *
 * Each environment's run gets its address as `baseURL` (and `BASE_URL`), its test accounts as
 * `E2E_<ACCOUNT>_<FIELD>` variables (the same names in every environment, so one journey runs in
 * all of them) and its guardrails: production runs only journeys tagged `@smoke`, and journeys
 * tagged `@seed` run only where there is seed data (local, dev). The config is generated in the
 * run's folder, outside the project; the project's own `playwright.config.*` is not used.
 *
 * A journey whose `toHaveScreenshot` has no baseline yet is "not checked", never failed; with
 * `update_baselines` the missing and changed baselines are written beside the journey.
 *
 * Each run also gets the environment's network settings (`network` in the file: its sign-in
 * challenge, trusted certificates, client certificates and proxy; passwords reach the runner as
 * variables, never written in its config), the browsers asked for (Chromium, Firefox, WebKit:
 * one the project's Playwright has not installed is "not checked", never failed), and keeps proof
 * of every journey, passed or failed: its final screenshot, trace and video, in the run's folder.
 *
 * In the cloud (RUN-18) the rerun runs in the runner's sandbox, as every command the engine starts does (RUN-16's
 * launcher): Playwright Test runs the project's own code, so it gets the chat's sandbox, without the runner's
 * variables, with the run's folder writable and the sandbox's egress proxy as its browsers' only way out
 * (`JOURNEY_PROXY_VARIABLE`; Playwright's browsers never read `HTTPS_PROXY`). With the forced mode on and no
 * launcher it does not run. The image also brings a Playwright Test and a Chromium (`PLAYWRIGHT_DIR_VARIABLE`): a
 * project without a Playwright of its own reruns with them, and one whose Playwright has no Chromium yet reruns in that
 * Chromium; the answer says so. The desktop sets none of this, so its reruns are unchanged.
 *
 * Node-only. Every text that leaves is scrubbed of the account values the run was given.
 */

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ACCOUNT_FIELDS, nameSegment, parseSecretRef, type AccountField, type BrowserEnvironment, type ParsedBrowserProjectFile } from '../config/browser-project-file.ts'
import { browserProjectApprovalState, readBrowserProjectFile } from '../config/browser-project-approval.ts'
import { redactFilledValues, resolveAccountValue } from '../config/browser-test-accounts.ts'
import { resolveEnvironmentNetwork, type EnvironmentNetwork } from '../config/browser-environment-network.ts'
import { getCommandLauncher } from '../sandbox/command-launcher.ts'
import { isSandboxForced } from '../sandbox/settings.ts'
import { checkJourneyFiles } from './files.ts'
import { readTracePageHealth, type JourneyPageHealth } from './page-health.ts'
import { renderJourneyGrid } from './grid.ts'

export const JOURNEY_DEVICES = ['desktop', 'phone', 'tablet'] as const
export type JourneyDevice = (typeof JOURNEY_DEVICES)[number]
export const NOT_CHECKED_REASONS = ['native_desktop', 'native_mobile', 'real_person', 'other'] as const
/** The browser engines a rerun can use, each a column: Chromium (Chrome, Edge), Firefox, WebKit (Safari's). */
export const JOURNEY_BROWSERS = ['chromium', 'firefox', 'webkit'] as const
export type JourneyBrowser = (typeof JOURNEY_BROWSERS)[number]
/** At most this many pictures of passing journeys go with a rerun's result. */
export const RUN_JOURNEYS_PICTURES_MAX = 8

export const RUN_JOURNEYS_MAX_FILES = 50
export const RUN_JOURNEYS_MAX_ENVIRONMENTS = 6
/** One environment's rerun may take this long before it is stopped. */
export const RUN_JOURNEYS_TIMEOUT_MS = 10 * 60_000

/** The tags of the guardrails. */
export const SMOKE_TAG = '@smoke'
export const SEED_TAG = '@seed'

/** What the agent passes. */
export interface RunJourneysArgs {
  files: string[]
  environments?: string[] | null
  devices?: JourneyDevice[] | null
  browsers?: JourneyBrowser[] | null
  base_url?: string | null
  update_baselines?: boolean | null
  not_checked?: Array<{ what: string; why: string; detail?: string | null }> | null
}

export interface JourneyCell {
  status: 'pass' | 'fail' | 'not_checked' | 'skipped'
  /** Why it failed or was not checked */
  message?: string
  /** The journey's final screenshot (proof of every journey, passed or failed) */
  screenshot?: string
  trace?: string
  /** The journey's video */
  video?: string
  health?: JourneyPageHealth
  healthNotRead?: string
}

export interface JourneyRow {
  file: string
  title: string
  cells: Record<string, JourneyCell>
}

export interface JourneyColumn {
  key: string
  environment: string
  device: JourneyDevice
  browser: JourneyBrowser
  baseUrl?: string
}

export interface JourneyRunResult {
  files: string[]
  columns: JourneyColumn[]
  journeys: JourneyRow[]
  /** A column (or the whole run) that could not run, and why */
  couldNotRun: Array<{ column: string; reason: string }>
  /** What the guardrails left out, per environment */
  leftOut: string[]
  /** Account variables that have no value, and why */
  missingVariables: string[]
  /** Baselines this run wrote (update_baselines), relative to the folder */
  baselinesWritten: string[]
  notChecked: NonNullable<RunJourneysArgs['not_checked']>
  /** Where the traces, screenshots and reports are */
  runFolder: string
}

export interface ExecuteRequest {
  command: string
  args: string[]
  cwd: string
  env: Record<string, string | undefined>
  timeoutMs: number
  signal?: AbortSignal
  /** The chat the rerun is for: in the cloud its sandbox is the chat's (RUN-18). */
  sessionId?: string
  /** Folders the rerun writes besides `cwd` (the run's folder): writable in the cloud's sandbox. */
  writable?: string[]
}

export interface ExecuteOutcome {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export interface RunJourneysContext {
  /** The chat's folder (the project the journeys are in) */
  cwd: string
  /** Where this run's config, reports, traces and screenshots go (outside the project) */
  runsDir: string
  signal?: AbortSignal
  /** The chat the rerun is for (the cloud runs it in that chat's sandbox) */
  sessionId?: string
  /** Runs one environment's command (tests replace it) */
  execute?: (request: ExecuteRequest) => Promise<ExecuteOutcome>
  now?: () => Date
}

export type RunJourneysOutcome = { ok: true; text: string; result: JourneyRunResult } | { ok: false; error: string }

const FIELD_VARIABLE: Record<AccountField, string> = {
  email: 'EMAIL',
  username: 'USERNAME',
  password: 'PASSWORD',
  authenticator: 'OTP_KEY',
}

/** The variable a rerun sets for an account's field: `E2E_ADMIN_PASSWORD`. */
export function journeyVariableName(account: string, field: AccountField): string {
  return `E2E_${nameSegment(account) || 'USER'}_${FIELD_VARIABLE[field]}`
}

/** A missing baseline, as Playwright Test words it. */
const MISSING_SNAPSHOT = /A snapshot doesn't exist at (.+?)(?:, writing actual)?\.?\s*$/m
/** The browser this Playwright wants is not installed. */
const BROWSER_MISSING = /Executable doesn't exist at|Please run the following command to download new browsers|browserType\.launch: .*(?:not found|Host system is missing)/

const ANSI = /\x1b\[[0-9;]*m/g

interface ResolvedEnvironment {
  name: string
  kind: BrowserEnvironment['kind']
  baseUrl?: string
  environment?: BrowserEnvironment
}

/** The environments a call names, resolved against the project file; or why one cannot run. */
function resolveEnvironments(names: string[], parsed: ParsedBrowserProjectFile | null, baseUrl: string | undefined): Array<ResolvedEnvironment | { name: string; error: string }> {
  return names.map((name) => {
    const environment = parsed?.environments.find(e => e.name === name)
    if (!environment) {
      if (name === 'local') {
        return baseUrl
          ? { name, kind: 'local' as const, baseUrl }
          : { name, error: 'local has no address: pass base_url (the address the app runs on now, for example the dev server you started).' }
      }
      const known = parsed?.environments.map(e => e.name) ?? []
      return { name, error: `${name} is not an environment of .nexgile/browser.json${known.length ? ` (it has ${known.join(', ')})` : ''}.` }
    }
    const fixed = environment.kind === 'staging' || environment.kind === 'production'
    const address = fixed ? environment.url : (baseUrl ?? environment.url)
    if (!address) return { name, error: `${name} has no address: give it a url in .nexgile/browser.json${fixed ? '' : ', or pass base_url'}.` }
    return { name, kind: environment.kind, baseUrl: address, environment }
  })
}

/** The `E2E_` variables of an environment's accounts, and the ones that have no value. */
async function environmentVariables(
  environment: BrowserEnvironment | undefined,
  context: { cwd: string; parsed: ParsedBrowserProjectFile; approved: boolean },
  values: Map<string, string>,
): Promise<{ variables: Record<string, string>; missing: string[] }> {
  const variables: Record<string, string> = {}
  const missing: string[] = []
  if (!environment) return { variables, missing }
  const generated = new Map<string, string>()
  for (const [account, config] of Object.entries(environment.accounts)) {
    for (const field of ACCOUNT_FIELDS) {
      const raw = config[field]
      if (raw === undefined) continue
      const variable = journeyVariableName(account, field)
      const ref = parseSecretRef(raw, field)
      if (!ref.ok) {
        missing.push(`${variable} in ${environment.name}: environments.${environment.name}.accounts.${account}.${field} is not valid (${ref.message}).`)
        continue
      }
      if (!context.approved && ref.ref.kind !== 'literal') {
        missing.push(`${variable} in ${environment.name}: the user has not approved .nexgile/browser.json (or it changed since); they approve it in Settings > Browser.`)
        continue
      }
      try {
        const value = await resolveAccountValue({ name: variable, ref: ref.ref, field }, { folder: context.cwd, parsed: context.parsed, generated })
        variables[variable] = value
        if (ref.ref.kind !== 'literal') values.set(value, variable)
      } catch (error) {
        missing.push(`${variable} in ${environment.name}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  return { variables, missing }
}

export interface PlaywrightTest {
  dir: string
  cli: string
  version: string
  /** The one the computer brings (`PLAYWRIGHT_DIR_VARIABLE`), not the project's: the folder its packages are found in. */
  modules?: string
}

/**
 * The folder of a Playwright Test that the computer brings for projects without their own: the cloud's image sets it, so
 * that a journey recorded in a Java or Python repository can be rerun there. The desktop sets none.
 */
export const PLAYWRIGHT_DIR_VARIABLE = 'NEXGILE_PLAYWRIGHT_DIR'

/** The file whose first line is the Chromium the computer brings (the cloud's image). */
export const CHROMIUM_FILE_VARIABLE = 'NEXGILE_CHROMIUM_EXECUTABLE_FILE'
const CHROMIUM_FILE = '/opt/ms-playwright/chromium-executable'

function playwrightTestIn(modules: string): PlaywrightTest | null {
  const dir = join(modules, '@playwright', 'test')
  const cli = join(dir, 'cli.js')
  if (!existsSync(cli)) return null
  try {
    return { dir, cli, version: String((JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: string }).version ?? '') }
  } catch {
    return null
  }
}

/**
 * The project's `@playwright/test`, or null when it is not installed there: in `node_modules` of the folder or of one
 * above it, looked up here and not with `require.resolve`. In a folder without any `node_modules` Bun answers that with
 * a package it downloads on the spot, without what the package needs, and Playwright Test then failed at its start.
 */
export function findPlaywrightTest(cwd: string): PlaywrightTest | null {
  for (let folder = resolve(cwd); ; folder = dirname(folder)) {
    const found = playwrightTestIn(join(folder, 'node_modules'))
    if (found) return { ...found, dir: realPathOr(found.dir), cli: join(realPathOr(found.dir), 'cli.js') }
    if (dirname(folder) === folder) return null
  }
}

/** The Playwright Test the computer brings (`PLAYWRIGHT_DIR_VARIABLE`), or null. */
export function findSharedPlaywrightTest(env: NodeJS.ProcessEnv = process.env): PlaywrightTest | null {
  const root = env[PLAYWRIGHT_DIR_VARIABLE]
  if (!root) return null
  const modules = join(root, 'node_modules')
  const found = playwrightTestIn(modules)
  return found ? { ...found, modules } : null
}

/** The Chromium the computer brings beside its Playwright Test, for a project whose own one is not installed. */
function sharedChromium(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!env[PLAYWRIGHT_DIR_VARIABLE]) return undefined
  try {
    const file = readFileSync(env[CHROMIUM_FILE_VARIABLE] || CHROMIUM_FILE, 'utf8').split('\n')[0]!.trim()
    return file && existsSync(file) ? file : undefined
  } catch {
    return undefined
  }
}

/** A `node` on PATH, else this process run as Node (Electron), else this process. */
export function findNode(env: NodeJS.ProcessEnv = process.env): { command: string; env: Record<string, string> } {
  const names = process.platform === 'win32' ? ['node.exe', 'node.cmd'] : ['node']
  for (const folder of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (!folder) continue
    for (const name of names) {
      const candidate = join(folder, name)
      try {
        if (statSync(candidate).isFile()) return { command: candidate, env: {} }
      } catch {
        // not here
      }
    }
  }
  return process.versions.electron
    ? { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
    : { command: env.NEXGILE_BUN || process.execPath, env: {} }
}

/** In the cloud, when the runner's sandbox is not set up: the rerun does not run. */
export const JOURNEYS_NO_LAUNCHER = 'Journeys rerun only in the sandbox in the cloud, and the sandbox is not set up.'

/**
 * The proxy the rerun's browsers use when the environment names none: in the cloud, the sandbox's egress proxy
 * (the only way out of its network). Set only by `defaultExecute` after the launcher planned the command.
 */
export const JOURNEY_PROXY_VARIABLE = 'NEXGILE_JOURNEY_PROXY'

/**
 * Set beside it when that proxy also reaches the workspace's dev servers: `localhost` then goes to the proxy too, because
 * in the sandbox's own network nothing listens there.
 */
export const JOURNEY_PROXY_LOCALHOST_VARIABLE = 'NEXGILE_JOURNEY_PROXY_LOCALHOST'

function definedEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (typeof value === 'string') out[name] = value
  return out
}

/**
 * Runs the rerun's command: through RUN-16's launcher when the host set one (the cloud runner's bubblewrap), the
 * sandbox's proxy handed to the browsers; refused when the sandbox is forced and there is none; else as it is.
 */
export async function defaultExecute(request: ExecuteRequest): Promise<ExecuteOutcome> {
  let file = request.command
  let args = request.args
  let env: Record<string, string | undefined> = request.env
  const launcher = getCommandLauncher()
  if (launcher) {
    try {
      const plan = await launcher({
        command: request.command,
        args: request.args,
        cwd: request.cwd,
        env: definedEnv(request.env),
        purpose: 'other',
        devServers: true,
        ...(request.sessionId ? { sessionId: request.sessionId } : {}),
        ...(request.writable?.length ? { writable: request.writable } : {}),
      })
      file = plan.file
      args = plan.args
      const proxy = plan.env.HTTPS_PROXY || plan.env.https_proxy || plan.env.HTTP_PROXY || plan.env.http_proxy
      env = { ...plan.env, ...(proxy ? { [JOURNEY_PROXY_VARIABLE]: proxy } : {}), ...(proxy && plan.devServers ? { [JOURNEY_PROXY_LOCALHOST_VARIABLE]: '1' } : {}) }
    } catch (error) {
      return { code: null, stdout: '', stderr: error instanceof Error ? error.message : String(error), timedOut: false }
    }
  } else if (isSandboxForced()) {
    return { code: null, stdout: '', stderr: JOURNEYS_NO_LAUNCHER, timedOut: false }
  } else {
    // Only a launcher's plan names the rerun's proxy
    env = { ...env }
    delete env[JOURNEY_PROXY_VARIABLE]
    delete env[JOURNEY_PROXY_LOCALHOST_VARIABLE]
  }
  return new Promise((resolve) => {
    const child = execFile(file, args, {
      cwd: request.cwd,
      env: env as NodeJS.ProcessEnv,
      timeout: request.timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      signal: request.signal,
    }, (error, stdout, stderr) => {
      const err = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : null) : 0,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? '') + (err && typeof err.code === 'string' ? `\n${err.message}` : ''),
        timedOut: !!err?.killed,
      })
    })
    child.stdin?.end()
  })
}

/** The variables that carry an environment's network secrets to the rerun (never written in its config). */
export const RERUN_SECRET_VARIABLES = {
  httpUsername: 'NEXGILE_E2E_HTTP_USERNAME',
  httpPassword: 'NEXGILE_E2E_HTTP_PASSWORD',
  certificatePassphrase: (index: number) => `NEXGILE_E2E_CERT_PASSPHRASE_${index}`,
} as const

/** A project of the rerun: one browser on one device. Firefox has no phone or tablet mode. */
export function journeyProjectName(browser: JourneyBrowser, device: JourneyDevice): string {
  // Chromium keeps the bare device name, so baselines made before other browsers (`home-desktop-linux.png`) still match.
  return browser === 'chromium' ? device : `${browser}-${device}`
}

/** The `use` lines of an environment's network settings, secrets read from the rerun's variables. */
function networkUseLines(network: EnvironmentNetwork | undefined): string[] {
  if (!network) return []
  const lines: string[] = []
  if (network.basicAuth) {
    lines.push(`    httpCredentials: { username: process.env.${RERUN_SECRET_VARIABLES.httpUsername}, password: process.env.${RERUN_SECRET_VARIABLES.httpPassword}, origin: ${JSON.stringify(network.basicAuth.origin)}, send: 'unauthorized' },`)
  }
  if (network.trustCertificates) lines.push('    ignoreHTTPSErrors: true,')
  if (network.proxy) {
    lines.push(network.proxy === 'direct'
      ? "    proxy: { server: 'direct://' },"
      : `    proxy: { server: ${JSON.stringify(network.proxy)}, bypass: 'localhost,127.0.0.1,[::1],*.localhost' },`)
  }
  if (network.clientCertificates.length > 0) {
    const certificates = network.clientCertificates.map((certificate, index) => {
      const fields = [
        `origin: ${JSON.stringify(certificate.origin)}`,
        ...(certificate.certPath ? [`certPath: ${JSON.stringify(certificate.certPath)}`] : []),
        ...(certificate.keyPath ? [`keyPath: ${JSON.stringify(certificate.keyPath)}`] : []),
        ...(certificate.pfxPath ? [`pfxPath: ${JSON.stringify(certificate.pfxPath)}`] : []),
        ...(certificate.passphrase !== undefined ? [`passphrase: process.env.${RERUN_SECRET_VARIABLES.certificatePassphrase(index)}`] : []),
      ]
      return `{ ${fields.join(', ')} }`
    })
    lines.push(`    clientCertificates: [${certificates.join(', ')}],`)
  }
  return lines
}

/** The rerun config of one environment: one project per browser and device, as CommonJS. */
export function buildRerunConfig(input: {
  playwrightDir: string
  testDir: string
  outputDir: string
  reportFile: string
  baseUrl?: string
  devices: readonly JourneyDevice[]
  browsers?: readonly JourneyBrowser[]
  updateBaselines: boolean
  network?: EnvironmentNetwork
  /** The computer's own Chromium: what runs the journeys while this Playwright's is not installed. */
  sharedChromium?: string
}): string {
  const browsers = input.browsers?.length ? input.browsers : ['chromium' as const]
  const projects = browsers.flatMap(browser => input.devices
    .filter(device => browser !== 'firefox' || device === 'desktop')
    .map((device) => {
      const emulation = device === 'phone'
        ? `...devices['Pixel 7'], `
        : device === 'tablet'
          ? `...devices['Galaxy Tab S9'], `
          : 'viewport: { width: 1280, height: 720 }, '
      return `    { name: ${JSON.stringify(journeyProjectName(browser, device))}, ${input.sharedChromium && browser === 'chromium' ? '...shared, ' : ''}use: { ${emulation}browserName: ${JSON.stringify(browser)}${input.sharedChromium && browser === 'chromium' ? ', ...shared.use' : ''} } },`
    }))
  return [
    '// Written by run_journeys for one rerun; the project\'s own playwright.config is not used.',
    `const { devices${input.sharedChromium ? ', chromium' : ''} } = require(${JSON.stringify(input.playwrightDir)})`,
    ...(input.sharedChromium
      ? [
          `const installed = require('node:fs').existsSync(chromium.executablePath())`,
          // No video then: Playwright installs its ffmpeg together with its Chromium, and takes only the one it names
          `const shared = installed ? {} : { metadata: { sharedChromium: true }, use: { launchOptions: { executablePath: ${JSON.stringify(input.sharedChromium)} }, video: 'off' } }`,
        ]
      : []),
    'module.exports = {',
    `  testDir: ${JSON.stringify(input.testDir)},`,
    `  outputDir: ${JSON.stringify(input.outputDir)},`,
    '  retries: 0,',
    '  workers: 1,',
    '  forbidOnly: false,',
    `  updateSnapshots: ${JSON.stringify(input.updateBaselines ? 'changed' : 'none')},`,
    `  reporter: [['json', { outputFile: ${JSON.stringify(input.reportFile)} }]],`,
    '  use: {',
    ...(input.baseUrl ? [`    baseURL: ${JSON.stringify(input.baseUrl)},`] : []),
    // Proof of every journey, passed or failed: its trace, final screenshot and video
    "    trace: 'on',",
    "    screenshot: 'on',",
    "    video: 'on',",
    ...networkUseLines(input.network),
    // In the cloud's sandbox (RUN-18) its egress proxy is the browsers' only way out, unless the environment names one
    ...(input.network?.proxy ? [] : [`    ...(process.env.${JOURNEY_PROXY_VARIABLE} ? { proxy: { server: process.env.${JOURNEY_PROXY_VARIABLE}, bypass: process.env.${JOURNEY_PROXY_LOCALHOST_VARIABLE} ? '<-loopback>' : 'localhost,127.0.0.1,[::1],*.localhost' } } : {}),`]),
    '  },',
    '  projects: [',
    ...projects,
    '  ],',
    '}',
    '',
  ].join('\n')
}

/** A journey path as a Playwright Test file filter (a regular expression matched against the path). */
function fileFilter(file: string): string {
  return `${file.replace(/[.+]/g, m => `\\${m}`)}$`
}

/** The baselines beside the journeys, with their modification times. */
function snapshotState(cwd: string, files: readonly string[]): Map<string, number> {
  const state = new Map<string, number>()
  for (const file of files) {
    const folder = join(cwd, `${file}-snapshots`)
    let entries: string[]
    try {
      entries = readdirSync(folder)
    } catch {
      continue
    }
    for (const entry of entries) {
      try {
        state.set(join(folder, entry), statSync(join(folder, entry)).mtimeMs)
      } catch {
        // gone
      }
    }
  }
  return state
}

interface ReportSpec {
  title: string
  file: string
  tags?: string[]
  tests: Array<{
    projectName: string
    status: string
    results: Array<{
      status: string
      errors?: Array<{ message?: string }>
      error?: { message?: string }
      attachments?: Array<{ name: string; path?: string; contentType?: string }>
    }>
  }>
}

interface ReportSuite {
  title?: string
  file?: string
  specs?: ReportSpec[]
  suites?: ReportSuite[]
}

/**
 * A report's suite for a whole file: its title is the file (with the system's separators on Windows,
 * e2e\sign-in.spec.ts, while `file` has /). Its title is not part of a test's title.
 */
export function isFileSuite(suite: Pick<ReportSuite, 'title' | 'file'>): boolean {
  if (!suite.file || !suite.title) return false
  const slashes = (path: string) => path.replace(/\\/g, '/')
  return slashes(suite.title) === slashes(suite.file)
}

function specsOf(suites: ReportSuite[] | undefined, titles: string[] = []): Array<{ spec: ReportSpec; title: string }> {
  const out: Array<{ spec: ReportSpec; title: string }> = []
  for (const suite of suites ?? []) {
    const inner = isFileSuite(suite) ? titles : [...titles, suite.title ?? ''].filter(Boolean)
    for (const spec of suite.specs ?? []) out.push({ spec, title: [...inner, spec.title].join(' › ') })
    out.push(...specsOf(suite.suites, inner))
  }
  return out
}

function toFolderPath(cwd: string, path: string): string {
  const inside = (base: string) => {
    const rel = relative(base, path)
    return !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : null
  }
  // Playwright reports the files under the folder's real path: on macOS a folder under /var or /tmp is
  // reached through a link into /private (DSK-12)
  return inside(cwd) ?? inside(realPathOr(cwd)) ?? path
}

function realPathOr(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** One report's cells, by journey. */
function cellsFromReport(cwd: string, testDir: string, report: { suites?: ReportSuite[]; errors?: Array<{ message?: string }> }, columnFor: (device: string) => string, rows: Map<string, JourneyRow>, order: string[]): void {
  for (const { spec, title } of specsOf(report.suites)) {
    const file = toFolderPath(cwd, isAbsolute(spec.file) ? spec.file : join(testDir, spec.file))
    const key = `${file}\u0000${title}`
    let row = rows.get(key)
    if (!row) {
      row = { file, title, cells: {} }
      rows.set(key, row)
      order.push(key)
    }
    for (const test of spec.tests) {
      const result = test.results.at(-1)
      const column = columnFor(test.projectName)
      const attachments = result?.attachments ?? []
      const trace = attachments.find(a => a.name === 'trace' && a.path)?.path
      // The last screenshot is the journey's final one (screenshot: 'on' takes it as the test ends)
      const screenshot = attachments.filter(a => a.name === 'screenshot' && a.path).at(-1)?.path
      const video = attachments.find(a => a.name === 'video' && a.path)?.path
      const messages = (result?.errors?.length ? result.errors : result?.error ? [result.error] : [])
        .map(e => (e.message ?? '').replace(ANSI, '').trim())
        .filter(Boolean)
      const cell: JourneyCell = { status: 'pass' }
      if (!result || test.status === 'skipped' || result.status === 'skipped') {
        cell.status = 'skipped'
      } else if (result.status === 'passed') {
        cell.status = 'pass'
      } else if (messages.length > 0 && messages.every(m => MISSING_SNAPSHOT.test(m))) {
        const paths = messages.map(m => toFolderPath(cwd, MISSING_SNAPSHOT.exec(m)![1]!.trim()))
        cell.status = 'not_checked'
        cell.message = `no baseline yet (${paths.join(', ')}); rerun with update_baselines: true only to make one you were asked for`
      } else if (messages.some(m => BROWSER_MISSING.test(m))) {
        const browser = browserOfProject(test.projectName)
        cell.status = 'not_checked'
        cell.message = `${browser === 'chromium' ? 'Chromium' : browser === 'firefox' ? 'Firefox' : 'WebKit'} is not installed for this project's Playwright: the user runs npx playwright install ${browser} (never install a browser yourself)`
      } else {
        cell.status = 'fail'
        cell.message = messages.join('\n\n') || `ended ${result.status}`
      }
      if (trace) {
        cell.trace = trace
        const health = readTracePageHealth(trace)
        if (health.ok) cell.health = health.health
        else cell.healthNotRead = health.reason
      }
      if (screenshot && cell.status !== 'skipped') cell.screenshot = screenshot
      if (video && cell.status !== 'skipped') cell.video = video
      row.cells[column] = cell
    }
  }
}

function browserOfProject(project: string): JourneyBrowser {
  const browser = project.split('-')[0] as JourneyBrowser
  return (JOURNEY_BROWSERS as readonly string[]).includes(browser) ? browser : 'chromium'
}

function deviceOfProject(project: string): JourneyDevice {
  const device = project.split('-').slice(1).join('-') || project
  return (JOURNEY_DEVICES as readonly string[]).includes(device) ? device as JourneyDevice : 'desktop'
}

/** A passing journey's final screenshot, in one column of the grid. */
export interface JourneyPicture {
  title: string
  column: string
  file: string
}

/**
 * The pictures a rerun hands the model (the Tester's second look): the final screenshot of each
 * passing journey, one per column, in the order of the call's files, at most `max`.
 */
export function picturesOfRun(result: Pick<JourneyRunResult, 'columns' | 'journeys'>, files: readonly string[], max = RUN_JOURNEYS_PICTURES_MAX): { pictures: JourneyPicture[]; leftOut: number } {
  const rank = (file: string) => {
    const at = files.indexOf(file)
    return at === -1 ? files.length : at
  }
  const all = result.journeys
    .map((journey, index) => ({ journey, index }))
    .sort((a, b) => rank(a.journey.file) - rank(b.journey.file) || a.index - b.index)
    .flatMap(({ journey }) => result.columns.flatMap((column) => {
      const cell = journey.cells[column.key]
      return cell?.status === 'pass' && cell.screenshot ? [{ title: journey.title, column: column.key, file: cell.screenshot }] : []
    }))
  return { pictures: all.slice(0, max), leftOut: Math.max(0, all.length - max) }
}

function stamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

/** Reruns the journeys and returns the grid. */
export async function runJourneys(args: RunJourneysArgs, context: RunJourneysContext): Promise<RunJourneysOutcome> {
  const files = Array.isArray(args.files) ? args.files.filter(f => typeof f === 'string' && f.trim()) : []
  if (files.length === 0) return { ok: false, error: 'Name at least one saved journey file in files.' }
  if (files.length > RUN_JOURNEYS_MAX_FILES) return { ok: false, error: `Rerun at most ${RUN_JOURNEYS_MAX_FILES} journey files in one call.` }
  const check = checkJourneyFiles(context.cwd, files)
  if (!check.ok) return { ok: false, error: check.message }

  const environmentNames = [...new Set((args.environments ?? []).map(n => String(n).trim()).filter(Boolean))]
  if (environmentNames.length === 0) environmentNames.push('local')
  if (environmentNames.length > RUN_JOURNEYS_MAX_ENVIRONMENTS) return { ok: false, error: `Rerun in at most ${RUN_JOURNEYS_MAX_ENVIRONMENTS} environments in one call.` }
  const devices = [...new Set((args.devices ?? []).filter((d): d is JourneyDevice => (JOURNEY_DEVICES as readonly string[]).includes(d)))]
  if (devices.length === 0) devices.push('desktop')
  const browsers = [...new Set((args.browsers ?? []).filter((b): b is JourneyBrowser => (JOURNEY_BROWSERS as readonly string[]).includes(b)))]
  if (browsers.length === 0) browsers.push('chromium')
  const baseUrl = typeof args.base_url === 'string' && /^https?:\/\//i.test(args.base_url.trim()) ? args.base_url.trim() : undefined
  if (args.base_url && typeof args.base_url === 'string' && args.base_url.trim() && args.base_url.trim() !== 'null' && !baseUrl) {
    return { ok: false, error: `base_url must be an http or https address, not "${args.base_url}".` }
  }
  const updateBaselines = args.update_baselines === true

  const read = (() => {
    try {
      const file = readBrowserProjectFile(context.cwd)
      return file.exists ? { parsed: file.parsed, approved: browserProjectApprovalState(file) === 'trusted' } : null
    } catch {
      return null
    }
  })()

  const now = (context.now ?? (() => new Date()))()
  const runFolder = join(context.runsDir, stamp(now))
  mkdirSync(runFolder, { recursive: true })

  const result: JourneyRunResult = {
    files: check.files,
    columns: [],
    journeys: [],
    couldNotRun: [],
    leftOut: [],
    missingVariables: [],
    baselinesWritten: [],
    notChecked: (args.not_checked ?? []).filter(item => item && typeof item.what === 'string'),
    runFolder,
  }
  const values = new Map<string, string>()
  const columnKey = (environment: string, device: JourneyDevice, browser: JourneyBrowser = 'chromium') => [
    environment,
    ...(devices.length === 1 && device === 'desktop' ? [] : [device]),
    ...(browsers.length === 1 && browser === 'chromium' ? [] : [browser]),
  ].join(' · ')

  const playwright = findPlaywrightTest(context.cwd) ?? findSharedPlaywrightTest()
  const chromiumFile = sharedChromium()
  const resolved = resolveEnvironments(environmentNames, read?.parsed ?? null, baseUrl)
  for (const environment of resolved) {
    for (const browser of browsers) {
      for (const device of devices) {
        if (browser === 'firefox' && device !== 'desktop') continue
        result.columns.push({ key: columnKey(environment.name, device, browser), environment: environment.name, device, browser, ...('baseUrl' in environment && environment.baseUrl ? { baseUrl: environment.baseUrl } : {}) })
      }
    }
  }
  if (browsers.includes('firefox') && devices.some(device => device !== 'desktop')) {
    result.leftOut.push('Firefox has no phone or tablet mode: it ran on desktop only.')
  }

  const rows = new Map<string, JourneyRow>()
  const order: string[] = []
  const before = updateBaselines ? snapshotState(context.cwd, check.files) : new Map<string, number>()

  if (!playwright) {
    result.couldNotRun.push({ column: 'all', reason: `@playwright/test is not installed in this folder. The user installs it (npm install -D @playwright/test, then npx playwright install chromium); never install it yourself.` })
  } else {
    if (playwright.modules) result.leftOut.push(`This folder has no @playwright/test of its own: the workspace's ran the journeys (${playwright.version}).`)
    const node = findNode()
    for (const environment of resolved) {
      if ('error' in environment) {
        result.couldNotRun.push({ column: environment.name, reason: environment.error })
        continue
      }
      const folder = join(runFolder, environment.name.replace(/[^A-Za-z0-9_-]/g, '_'))
      mkdirSync(folder, { recursive: true })
      const reportFile = join(folder, 'report.json')
      const configFile = join(folder, 'playwright.config.cjs')
      // The environment's network settings (BRW-12), only from a file the user approved
      const network = read?.approved && environment.environment?.network
        ? await resolveEnvironmentNetwork(environment.environment, context.cwd, async (ref) => {
          const parsed = parseSecretRef(ref, 'network')
          if (!parsed.ok) return undefined
          return resolveAccountValue({ name: ref, ref: parsed.ref, field: 'password' }, { folder: context.cwd, parsed: read.parsed, generated: new Map() })
        })
        : undefined
      if (network) result.missingVariables.push(...network.problems)
      if (!read?.approved && environment.environment?.network) {
        result.missingVariables.push(`${environment.name}'s network settings were not used: the user has not approved .nexgile/browser.json (or it changed since); they approve it in Settings > Browser.`)
      }
      writeFileSync(configFile, buildRerunConfig({
        playwrightDir: playwright.dir,
        testDir: context.cwd,
        outputDir: join(folder, 'results'),
        reportFile,
        baseUrl: environment.baseUrl,
        devices,
        browsers,
        updateBaselines,
        ...(network ? { network } : {}),
        ...(chromiumFile ? { sharedChromium: chromiumFile } : {}),
      }))
      const { variables, missing } = read
        ? await environmentVariables(environment.environment, { cwd: context.cwd, parsed: read.parsed, approved: read.approved }, values)
        : { variables: {}, missing: [] }
      result.missingVariables.push(...missing)

      const grep: string[] = []
      if (environment.kind === 'production') {
        grep.push('--grep', SMOKE_TAG)
        result.leftOut.push(`In ${environment.name} (production) only journeys tagged ${SMOKE_TAG} ran.`)
      }
      if (environment.kind !== 'local' && environment.kind !== 'dev') {
        grep.push('--grep-invert', SEED_TAG)
        result.leftOut.push(`In ${environment.name} (${environment.kind}, no seed data) journeys tagged ${SEED_TAG} did not run.`)
      }

      const env: Record<string, string | undefined> = { ...process.env, ...node.env, ...variables, FORCE_COLOR: '0', PLAYWRIGHT_HTML_OPEN: 'never' }
      // The journeys import '@playwright/test', which only the workspace's folder has
      if (playwright.modules) env.NODE_PATH = [playwright.modules, process.env.NODE_PATH].filter(Boolean).join(delimiter)
      if (!node.env.ELECTRON_RUN_AS_NODE) delete env.ELECTRON_RUN_AS_NODE
      if (environment.baseUrl) env.BASE_URL = environment.baseUrl
      if (network?.basicAuth) {
        env[RERUN_SECRET_VARIABLES.httpUsername] = network.basicAuth.username
        env[RERUN_SECRET_VARIABLES.httpPassword] = network.basicAuth.password
        values.set(network.basicAuth.password, 'the environment\'s sign-in password')
      }
      network?.clientCertificates.forEach((certificate, index) => {
        if (certificate.passphrase === undefined) return
        env[RERUN_SECRET_VARIABLES.certificatePassphrase(index)] = certificate.passphrase
        values.set(certificate.passphrase, 'a client certificate passphrase')
      })
      const outcome = await (context.execute ?? defaultExecute)({
        command: node.command,
        args: [playwright.cli, 'test', '--config', configFile, ...check.files.map(fileFilter), ...grep],
        cwd: context.cwd,
        env,
        timeoutMs: RUN_JOURNEYS_TIMEOUT_MS,
        signal: context.signal,
        ...(context.sessionId ? { sessionId: context.sessionId } : {}),
        writable: [folder],
      })
      if (context.signal?.aborted) return { ok: false, error: 'The rerun was stopped.' }

      let report: { suites?: ReportSuite[]; errors?: Array<{ message?: string }>; config?: { projects?: Array<{ metadata?: { sharedChromium?: boolean } }> } } | null = null
      try {
        report = JSON.parse(readFileSync(reportFile, 'utf8'))
      } catch {
        report = null
      }
      const tail = (outcome.stderr || outcome.stdout).replace(ANSI, '').trim().split('\n').slice(-12).join('\n')
      if (!report) {
        result.couldNotRun.push({ column: environment.name, reason: outcome.timedOut ? `the rerun took longer than ${RUN_JOURNEYS_TIMEOUT_MS / 60_000} minutes and was stopped.` : `Playwright Test wrote no report (exit ${outcome.code ?? 'unknown'}). ${tail}` })
        continue
      }
      const note = 'The Chromium of this project\'s Playwright is not installed: the workspace\'s own Chromium ran the journeys, without a video. A picture can differ from a baseline made elsewhere.'
      if (!playwright.modules && report.config?.projects?.some(p => p.metadata?.sharedChromium) && !result.leftOut.includes(note)) result.leftOut.push(note)
      cellsFromReport(context.cwd, context.cwd, report, project => columnKey(environment.name, deviceOfProject(project), browserOfProject(project)), rows, order)
      const reportErrors = (report.errors ?? []).map(e => (e.message ?? '').replace(ANSI, '').trim()).filter(Boolean)
      if (reportErrors.length) result.couldNotRun.push({ column: environment.name, reason: reportErrors.join('\n').slice(0, 2000) })
      if (outcome.timedOut) result.couldNotRun.push({ column: environment.name, reason: `the rerun took longer than ${RUN_JOURNEYS_TIMEOUT_MS / 60_000} minutes and was stopped.` })
    }
  }

  // Journeys in the order of the files given, then as the runner listed them
  const fileIndex = (row: JourneyRow) => check.files.indexOf(row.file)
  result.journeys = order.map(key => rows.get(key)!).map((row, index) => ({ row, index }))
    .sort((a, b) => fileIndex(a.row) - fileIndex(b.row) || a.index - b.index)
    .map(({ row }) => row)
  if (updateBaselines) {
    for (const [path, mtime] of snapshotState(context.cwd, check.files)) {
      const old = before.get(path)
      if (old === undefined || mtime > old) result.baselinesWritten.push(toFolderPath(context.cwd, path))
    }
  }

  const text = redactFilledValues(renderJourneyGrid(result), values)
  return { ok: true, text, result }
}
