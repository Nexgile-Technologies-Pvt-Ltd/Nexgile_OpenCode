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
 * Node-only. Every text that leaves is scrubbed of the account values the run was given.
 */

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { ACCOUNT_FIELDS, nameSegment, parseSecretRef, type AccountField, type BrowserEnvironment, type ParsedBrowserProjectFile } from '../config/browser-project-file.ts'
import { browserProjectApprovalState, readBrowserProjectFile } from '../config/browser-project-approval.ts'
import { redactFilledValues, resolveAccountValue } from '../config/browser-test-accounts.ts'
import { checkJourneyFiles } from './files.ts'
import { readTracePageHealth, type JourneyPageHealth } from './page-health.ts'
import { renderJourneyGrid } from './grid.ts'

export const JOURNEY_DEVICES = ['desktop', 'phone', 'tablet'] as const
export type JourneyDevice = (typeof JOURNEY_DEVICES)[number]
export const NOT_CHECKED_REASONS = ['native_desktop', 'native_mobile', 'real_person', 'other'] as const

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
  base_url?: string | null
  update_baselines?: boolean | null
  not_checked?: Array<{ what: string; why: string; detail?: string | null }> | null
}

export interface JourneyCell {
  status: 'pass' | 'fail' | 'not_checked' | 'skipped'
  /** Why it failed or was not checked */
  message?: string
  screenshot?: string
  trace?: string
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
const BROWSER_MISSING = /Executable doesn't exist at|Please run the following command to download new browsers/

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

/** The project's `@playwright/test`, or null when it is not installed there. */
export function findPlaywrightTest(cwd: string): { dir: string; cli: string; version: string } | null {
  try {
    const require = createRequire(join(cwd, 'package.json'))
    const manifest = require.resolve('@playwright/test/package.json', { paths: [cwd] })
    const dir = dirname(manifest)
    const version = String((JSON.parse(readFileSync(manifest, 'utf8')) as { version?: string }).version ?? '')
    const cli = join(dir, 'cli.js')
    return existsSync(cli) ? { dir, cli, version } : null
  } catch {
    return null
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
    : { command: process.execPath, env: {} }
}

function defaultExecute(request: ExecuteRequest): Promise<ExecuteOutcome> {
  return new Promise((resolve) => {
    const child = execFile(request.command, request.args, {
      cwd: request.cwd,
      env: request.env as NodeJS.ProcessEnv,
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

/** The rerun config of one environment: one project per device, as CommonJS. */
export function buildRerunConfig(input: {
  playwrightDir: string
  testDir: string
  outputDir: string
  reportFile: string
  baseUrl?: string
  devices: readonly JourneyDevice[]
  updateBaselines: boolean
}): string {
  const projects = input.devices.map((device) => {
    const use = device === 'phone'
      ? `{ ...devices['Pixel 7'] }`
      : device === 'tablet'
        ? `{ ...devices['Galaxy Tab S9'] }`
        : `{ viewport: { width: 1280, height: 720 } }`
    return `    { name: ${JSON.stringify(device)}, use: ${use} },`
  })
  return [
    '// Written by run_journeys for one rerun; the project\'s own playwright.config is not used.',
    `const { devices } = require(${JSON.stringify(input.playwrightDir)})`,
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
    "    trace: 'on',",
    "    screenshot: 'only-on-failure',",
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

function specsOf(suites: ReportSuite[] | undefined, titles: string[] = []): Array<{ spec: ReportSpec; title: string }> {
  const out: Array<{ spec: ReportSpec; title: string }> = []
  for (const suite of suites ?? []) {
    // The file's own suite has the file as its title: not part of a test's title
    const inner = suite.file && suite.title === suite.file ? titles : [...titles, suite.title ?? ''].filter(Boolean)
    for (const spec of suite.specs ?? []) out.push({ spec, title: [...inner, spec.title].join(' › ') })
    out.push(...specsOf(suite.suites, inner))
  }
  return out
}

function toFolderPath(cwd: string, path: string): string {
  const rel = relative(cwd, path)
  return !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : path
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
      const screenshot = attachments.find(a => a.name === 'screenshot' && a.path)?.path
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
        cell.status = 'not_checked'
        cell.message = 'the browser this Playwright uses is not installed: the user runs npx playwright install chromium'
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
      if (screenshot && cell.status === 'fail') cell.screenshot = screenshot
      row.cells[column] = cell
    }
  }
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
  const columnKey = (environment: string, device: JourneyDevice) => devices.length === 1 && device === 'desktop' ? environment : `${environment} · ${device}`

  const playwright = findPlaywrightTest(context.cwd)
  const resolved = resolveEnvironments(environmentNames, read?.parsed ?? null, baseUrl)
  for (const environment of resolved) {
    for (const device of devices) {
      result.columns.push({ key: columnKey(environment.name, device), environment: environment.name, device, ...('baseUrl' in environment && environment.baseUrl ? { baseUrl: environment.baseUrl } : {}) })
    }
  }

  const rows = new Map<string, JourneyRow>()
  const order: string[] = []
  const before = updateBaselines ? snapshotState(context.cwd, check.files) : new Map<string, number>()

  if (!playwright) {
    result.couldNotRun.push({ column: 'all', reason: `@playwright/test is not installed in this folder. The user installs it (npm install -D @playwright/test, then npx playwright install chromium); never install it yourself.` })
  } else {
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
      writeFileSync(configFile, buildRerunConfig({
        playwrightDir: playwright.dir,
        testDir: context.cwd,
        outputDir: join(folder, 'results'),
        reportFile,
        baseUrl: environment.baseUrl,
        devices,
        updateBaselines,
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
      if (!node.env.ELECTRON_RUN_AS_NODE) delete env.ELECTRON_RUN_AS_NODE
      if (environment.baseUrl) env.BASE_URL = environment.baseUrl
      const outcome = await (context.execute ?? defaultExecute)({
        command: node.command,
        args: [playwright.cli, 'test', '--config', configFile, ...check.files.map(fileFilter), ...grep],
        cwd: context.cwd,
        env,
        timeoutMs: RUN_JOURNEYS_TIMEOUT_MS,
        signal: context.signal,
      })
      if (context.signal?.aborted) return { ok: false, error: 'The rerun was stopped.' }

      let report: { suites?: ReportSuite[]; errors?: Array<{ message?: string }> } | null = null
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
      cellsFromReport(context.cwd, context.cwd, report, project => columnKey(environment.name, (JOURNEY_DEVICES as readonly string[]).includes(project) ? project as JourneyDevice : 'desktop'), rows, order)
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
