/**
 * The flaky summary of a web end-to-end run (WEB-11 step 8). It reads the JUnit files of the run
 * (Playwright's `junit` reporter with `includeRetries`, so a test that passed only on its retry
 * keeps its failed attempt as `<flakyFailure>` or `<flakyError>`), counts the tests tagged
 * `@quarantine` in the suite's files, and prints a Markdown summary: the flaky tests and their share
 * of the run against the 2% budget, the failed tests, and the quarantined count against its limit
 * of 5. With `GITHUB_STEP_SUMMARY` set (a GitHub Actions job) it also appends the summary there and
 * writes a warning annotation for each budget crossed.
 *
 *   bun apps/web/e2e/scripts/flaky-summary.ts [--quarantine-dir apps/web/e2e] <junit.xml | folder>...
 *
 * A folder is searched for `junit*.xml` files. It never fails the job over the numbers (the run's
 * own result does that): crossing a budget is the README's signal to stop adding journeys until
 * the suite is back under it. It exits 2 on a usage error or a file that is not JUnit XML.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

/** At most this share of the run's test runs may be flaky (over any 7 days, README). */
export const FLAKY_BUDGET = 0.02
/** At most this many tests may be in `@quarantine` at once. */
export const QUARANTINE_LIMIT = 5

export type Outcome = 'passed' | 'flaky' | 'failed' | 'skipped'

export interface TestCaseResult {
  /** The test's name as the reporter wrote it (with `[project]` in front when it includes it). */
  name: string
  /** The `classname`: the test file. */
  file: string
  outcome: Outcome
  seconds: number
}

export interface FlakySummary {
  total: number
  passed: number
  flaky: number
  failed: number
  skipped: number
  /** flaky / (passed + flaky + failed): skipped tests did not run. */
  flakyShare: number
  quarantined: number
  overFlakyBudget: boolean
  overQuarantineLimit: boolean
  flakyTests: TestCaseResult[]
  failedTests: TestCaseResult[]
}

interface XmlElement {
  name: string
  attributes: Record<string, string>
  children: XmlElement[]
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole
    }
    return ENTITIES[code.toLowerCase()] ?? whole
  })
}

function parseAttributes(text: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const m of text.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) attributes[m[1]!] = decodeEntities(m[3] ?? m[4] ?? '')
  return attributes
}

/**
 * The element tree of an XML document, without text: enough for JUnit files. Character data
 * (`<![CDATA[…]]>`, where Playwright puts the output and stack traces), comments, the declaration
 * and doctype are dropped first, so a `</testcase>` printed by a test cannot end an element.
 */
export function parseXmlElements(xml: string): XmlElement[] {
  const stripped = xml
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
  const root: XmlElement = { name: '#root', attributes: {}, children: [] }
  const open: XmlElement[] = [root]
  for (const m of stripped.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    const [, closing, name, rest = ''] = m
    if (closing) {
      const at = open.map(e => e.name).lastIndexOf(name!)
      if (at <= 0) throw new Error(`</${name}> closes no open element`)
      open.length = at
      continue
    }
    const selfClosing = /\/\s*$/.test(rest)
    const element: XmlElement = { name: name!, attributes: parseAttributes(selfClosing ? rest.replace(/\/\s*$/, '') : rest), children: [] }
    open[open.length - 1]!.children.push(element)
    if (!selfClosing) open.push(element)
  }
  if (open.length > 1) throw new Error(`<${open[open.length - 1]!.name}> is never closed`)
  return root.children
}

function outcomeOf(testcase: XmlElement): Outcome {
  const names = new Set(testcase.children.map(c => c.name))
  if (names.has('skipped')) return 'skipped'
  if (names.has('failure') || names.has('error')) return 'failed'
  if (names.has('flakyFailure') || names.has('flakyError')) return 'flaky'
  return 'passed'
}

/** Every `<testcase>` of a JUnit document with its outcome. Throws when it is not JUnit XML. */
export function parseJunit(xml: string): TestCaseResult[] {
  const top = parseXmlElements(xml)
  if (!top.some(e => e.name === 'testsuites' || e.name === 'testsuite')) throw new Error('not a JUnit file: no <testsuites> or <testsuite> element')
  const results: TestCaseResult[] = []
  const walk = (elements: XmlElement[]) => {
    for (const e of elements) {
      if (e.name === 'testcase') {
        const seconds = Number.parseFloat(e.attributes.time ?? '0')
        results.push({ name: e.attributes.name ?? '(unnamed)', file: e.attributes.classname ?? '', outcome: outcomeOf(e), seconds: Number.isFinite(seconds) ? seconds : 0 })
      } else {
        walk(e.children)
      }
    }
  }
  walk(top)
  return results
}

/**
 * How many tests or groups carry `@quarantine` in the suite's `*.e2e.ts` files: in a title or a
 * `tag` option, as a string. A `@quarantine` in a comment is not counted. A tagged
 * `test.describe` counts once, however many tests it holds.
 */
export function countQuarantined(dir: string): number {
  let count = 0
  const visit = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const path = join(folder, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (entry.isFile() && entry.name.endsWith('.e2e.ts')) count += quarantineTagsIn(readFileSync(path, 'utf-8'))
    }
  }
  visit(dir)
  return count
}

/** `@quarantine` inside string literals of one file, with comments removed first. */
export function quarantineTagsIn(source: string): number {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  let count = 0
  for (const m of code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    if (/(^|\s)@quarantine(\b|$)/.test(m[2]!)) count++
  }
  return count
}

export function summarize(results: readonly TestCaseResult[], quarantined: number): FlakySummary {
  const of = (o: Outcome) => results.filter(r => r.outcome === o)
  const flakyTests = of('flaky')
  const failedTests = of('failed')
  const passed = of('passed').length
  const ran = passed + flakyTests.length + failedTests.length
  const flakyShare = ran === 0 ? 0 : flakyTests.length / ran
  return {
    total: results.length,
    passed,
    flaky: flakyTests.length,
    failed: failedTests.length,
    skipped: of('skipped').length,
    flakyShare,
    quarantined,
    overFlakyBudget: flakyShare >= FLAKY_BUDGET && flakyTests.length > 0,
    overQuarantineLimit: quarantined > QUARANTINE_LIMIT,
    flakyTests,
    failedTests,
  }
}

const percent = (share: number) => `${(share * 100).toFixed(1).replace(/\.0$/, '')}%`
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()

export function formatSummary(summary: FlakySummary, title = 'Web end-to-end: flaky summary'): string {
  const lines = [
    `### ${title}`,
    '',
    `${summary.total} tests: ${summary.passed} passed, ${summary.flaky} flaky (passed on retry), ${summary.failed} failed, ${summary.skipped} skipped.`,
    '',
    '| Measure | This run | Budget |',
    '|---|---|---|',
    `| Flaky share of the tests that ran | ${percent(summary.flakyShare)} (${summary.flaky}) | under ${percent(FLAKY_BUDGET)} ${summary.overFlakyBudget ? '❌ over' : '✅'} |`,
    `| Tests in @quarantine | ${summary.quarantined} | at most ${QUARANTINE_LIMIT} ${summary.overQuarantineLimit ? '❌ over' : '✅'} |`,
  ]
  if (summary.flakyTests.length > 0) {
    lines.push('', '**Flaky** (a test flaky three times in seven days goes to `@quarantine` with an issue link, apps/web/e2e/README.md):', '')
    for (const t of summary.flakyTests) lines.push(`- ${cell(t.name)} (${cell(t.file)})`)
  }
  if (summary.failedTests.length > 0) {
    lines.push('', '**Failed:**', '')
    for (const t of summary.failedTests) lines.push(`- ${cell(t.name)} (${cell(t.file)})`)
  }
  if (summary.overFlakyBudget || summary.overQuarantineLimit) lines.push('', 'Over budget: stop adding journeys until the suite is back under it (apps/web/e2e/README.md, "Flake policy").')
  return `${lines.join('\n')}\n`
}

/** The JUnit files named by the arguments: files as given, folders searched for `junit*.xml`. */
export function junitFiles(paths: readonly string[]): string[] {
  const found: string[] = []
  const visit = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (entry.isFile() && /^junit.*\.xml$/i.test(entry.name)) found.push(path)
    }
  }
  for (const p of paths) {
    if (!existsSync(p)) continue
    if (statSync(p).isDirectory()) visit(p)
    else found.push(p)
  }
  return [...new Set(found)].sort()
}

function main(argv: string[]): number {
  let quarantineDir = resolve(import.meta.dir, '..')
  const paths: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--quarantine-dir') {
      const v = argv[++i]
      if (!v) { console.error('--quarantine-dir needs a folder'); return 2 }
      quarantineDir = resolve(v)
    } else if (a === '--help' || a === '-h') {
      console.log('bun apps/web/e2e/scripts/flaky-summary.ts [--quarantine-dir <dir>] <junit.xml | folder>...')
      return 0
    } else {
      paths.push(a)
    }
  }
  if (paths.length === 0) { console.error('Name the JUnit files or the folders that hold them'); return 2 }
  const files = junitFiles(paths)
  const results: TestCaseResult[] = []
  for (const file of files) {
    try {
      results.push(...parseJunit(readFileSync(file, 'utf-8')))
    } catch (error) {
      console.error(`${relative(process.cwd(), file)}: ${(error as Error).message}`)
      return 2
    }
  }
  const summary = summarize(results, existsSync(quarantineDir) ? countQuarantined(quarantineDir) : 0)
  const text = files.length === 0 ? '### Web end-to-end: flaky summary\n\nNo JUnit file was written (the run did not reach its tests).\n' : formatSummary(summary)
  process.stdout.write(text)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
    if (summary.overFlakyBudget) console.log(`::warning title=Flaky tests::${summary.flaky} of the run's tests passed only on retry (${percent(summary.flakyShare)}, budget under ${percent(FLAKY_BUDGET)})`)
    if (summary.overQuarantineLimit) console.log(`::warning title=Quarantine::${summary.quarantined} tests are in @quarantine (at most ${QUARANTINE_LIMIT})`)
  }
  return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
