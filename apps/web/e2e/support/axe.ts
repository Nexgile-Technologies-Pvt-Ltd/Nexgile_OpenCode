/**
 * Accessibility scans for the web suite (WEB-11 step 4), with the desktop's rules and budgets
 * (`apps/electron/quality/budgets.json`: `accessibility.axeTags` and `accessibility.failOnImpact`).
 *
 * The desktop helper injects axe with an in-page `eval`, which the web app's strict policy (WEB-10:
 * no `'unsafe-eval'`) blocks. This one sends axe's source as the expression of Playwright's
 * `evaluate`, which the three engines run outside the page's Content Security Policy (checked in
 * Chromium, Firefox and WebKit by `harness.e2e.ts`, "axe under a strict policy"). It reads the
 * budgets file itself instead of importing the desktop helper, which pulls in the Electron launcher.
 *
 * axe reads the page's own document only (`iframes: false`). The web app's frames are on the frames origin,
 * sandboxed without `allow-same-origin` (WEB-13), and axe is put into the page alone, so no frame could answer. With
 * frames on, axe still asks each one, with `postMessage(…, <the app's origin>)` to a window of origin `null`: Chromium
 * logs the dropped message as a warning, but Firefox and WebKit log it as an error ("Failed to execute 'postMessage'
 * on 'DOMWindow'…", "Unable to post message to … Recipient has origin null"), which failed every test with a prototype,
 * a wireframe or an HTML preview on the page (#825). Each frame also cost 500 ms of waiting for an answer.
 */
import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { animationsDone } from './waits.ts'

const require = createRequire(import.meta.url)
const BUDGETS_FILE = fileURLToPath(new URL('../../../electron/quality/budgets.json', import.meta.url))
const budgets = JSON.parse(readFileSync(BUDGETS_FILE, 'utf8')) as { accessibility: { axeTags: string[]; failOnImpact: string[] } }

/** The WCAG levels checked. */
export const AXE_TAGS: readonly string[] = budgets.accessibility.axeTags
/** Violations at these impacts fail a test. */
export const FAILING_IMPACTS: readonly string[] = budgets.accessibility.failOnImpact

const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')

export interface AxeViolation {
  id: string
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null
  help: string
  helpUrl: string
  nodes: { target: string[]; html: string; failureSummary?: string }[]
}

export interface ScanOptions {
  /** Only inside this selector (for example one state of a page). */
  include?: string
  /** Selectors left out, each with a reason in the calling test. */
  exclude?: string[]
  /**
   * One rule's findings on elements matching `selector`, not counted: a known issue of a screen the test does not
   * own, with a reason (and where it was reported) in the calling test. Every other rule is still checked on them.
   */
  allow?: Array<{ rule: string; selector: string }>
}

/** Puts axe into the page (once) through Playwright's evaluate, not through the page's own scripts. */
export async function injectAxe(page: Page): Promise<void> {
  const present = await page.evaluate(() => typeof (window as { axe?: unknown }).axe === 'object').catch(() => false)
  if (present) return
  await page.evaluate(`${AXE_SOURCE}\n;void 0`)
}

/** Runs axe on the page and returns its violations. */
export async function scanAccessibility(page: Page, options: ScanOptions = {}): Promise<AxeViolation[]> {
  // A toast or dialog still fading in would be read at half its contrast
  await animationsDone(page)
  await injectAxe(page)
  const violations = await runAxe(page, options)
  // A fade that starts while axe reads the page (a notification's toast arriving or leaving, a control enabled when
  // its data comes) is read halfway too: a contrast finding is read again once the page has settled, and one that
  // stays is reported
  if (!violations.some(v => v.id === 'color-contrast')) return violations
  await animationsDone(page)
  return runAxe(page, options)
}

function runAxe(page: Page, options: ScanOptions): Promise<AxeViolation[]> {
  return page.evaluate(async ({ tags, include, exclude, allow }) => {
    const axe = (window as unknown as { axe: { run(context: unknown, options: unknown): Promise<{ violations: any[] }> } }).axe
    const context = include || exclude.length ? { ...(include ? { include: [include] } : {}), ...(exclude.length ? { exclude: exclude.map(s => [s]) } : {}) } : document
    // the page's own document only: its frames are sandboxed on another origin (see the file's comment)
    const result = await axe.run(context, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'], iframes: false })
    // A node is allowed when its element matches an allowed selector for this rule (axe's target is a selector path)
    const allowed = (rule: string, node: any): boolean => allow.some((a) => {
      if (a.rule !== rule || node.target.length !== 1) return false
      const element = document.querySelector(String(node.target[0]))
      return !!element && element.matches(a.selector)
    })
    const violations = result.violations
      .map((v: any) => ({ ...v, nodes: v.nodes.filter((n: any) => !allowed(v.id, n)) }))
      .filter((v: any) => v.nodes.length > 0)
    return violations.map((v: any) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.map((n: any) => ({ target: n.target.map(String), html: String(n.html).slice(0, 300), failureSummary: n.failureSummary })),
    }))
  }, { tags: [...AXE_TAGS], include: options.include, exclude: options.exclude ?? [], allow: options.allow ?? [] })
}

/** One line per violating node, for test output. */
export function formatViolations(violations: AxeViolation[]): string {
  return violations
    .flatMap(v => v.nodes.map(n => `[${v.impact}] ${v.id}: ${v.help}\n    ${n.target.join(' ')}\n    ${n.html}${n.failureSummary ? `\n    ${n.failureSummary.replace(/\n/g, '\n    ')}` : ''}`))
    .join('\n')
}

/** The violations at a failing impact (serious and critical by the budgets). */
export function failingViolations(violations: AxeViolation[]): AxeViolation[] {
  return violations.filter(v => v.impact !== null && FAILING_IMPACTS.includes(v.impact))
}

/** Every journey ends with this on its last screen (WEB-11 step 9). */
export async function expectNoSeriousViolations(page: Page, options: ScanOptions = {}): Promise<AxeViolation[]> {
  const violations = await scanAccessibility(page, options)
  const failing = failingViolations(violations)
  expect(failing, `axe found ${failing.length} serious or critical violation(s) on ${page.url()}:\n${formatViolations(failing)}`).toEqual([])
  return violations
}
