/**
 * Accessibility scans for the web suite (WEB-11 step 4), with the desktop's rules and budgets
 * (`apps/electron/quality/budgets.json`: `accessibility.axeTags` and `accessibility.failOnImpact`).
 *
 * The desktop helper injects axe with an in-page `eval`, which the web app's strict policy (WEB-10:
 * no `'unsafe-eval'`) blocks. This one sends axe's source as the expression of Playwright's
 * `evaluate`, which the three engines run outside the page's Content Security Policy (checked in
 * Chromium, Firefox and WebKit by `harness.e2e.ts`, "axe under a strict policy"). It reads the
 * budgets file itself instead of importing the desktop helper, which pulls in the Electron launcher.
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

/**
 * Runs axe on the page and returns its violations: on all of the page, also what a person has to scroll to.
 *
 * The app scrolls inside its frame, and the frame cuts off what stands out of it (`overflow: hidden`). axe takes whatever
 * lies outside such an element for invisible, and its rules about texts (contrast, a button named as it reads) then pass
 * over it: of a page longer than the window only the first screen was checked. It does the same with what lies below the
 * window inside an element of a fixed place, as the account pages and every dialog are. So for the time of the scan the
 * elements around a scrolling one cut with `clip` and stand at an absolute place, which looks the same.
 */
export async function scanAccessibility(page: Page, options: ScanOptions = {}): Promise<AxeViolation[]> {
  await page.evaluate(uncut)
  try {
    return await scanUncut(page, options)
  } finally {
    // The page may have gone elsewhere, or closed, while axe read it
    await page.evaluate(cutAgain).catch(() => undefined)
  }
}

/** In the page: `clip` instead of `hidden`, and `absolute` instead of `fixed`, for an element that can be scrolled and what stands around it. */
function uncut(): void {
  const place = (element: HTMLElement): string => {
    const { top, left, width, height } = element.getBoundingClientRect()
    return [top, left, width, height].map(Math.round).join(' ')
  }
  for (const element of document.querySelectorAll<HTMLElement>('body *')) {
    if (element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1) continue
    const style = getComputedStyle(element)
    if (!/auto|scroll/.test(`${style.overflowX} ${style.overflowY}`)) continue
    for (let around: HTMLElement | null = element; around; around = around.parentElement) {
      const now = getComputedStyle(around)
      if (now.overflow === 'hidden') {
        around.dataset.axeUncut = around.style.overflow
        around.style.overflow = 'clip'
      }
      if (now.position === 'fixed') {
        const before = place(around)
        around.dataset.axeUnfixed = around.style.position
        around.style.position = 'absolute'
        // Around it may stand something that moves it (a page that is scrolled itself): then it stays as it was
        if (place(around) !== before) {
          around.style.position = around.dataset.axeUnfixed
          delete around.dataset.axeUnfixed
        }
      }
    }
  }
}

/** In the page: takes back what `uncut` did. */
function cutAgain(): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-axe-uncut], [data-axe-unfixed]')) {
    if (element.dataset.axeUncut !== undefined) element.style.overflow = element.dataset.axeUncut
    if (element.dataset.axeUnfixed !== undefined) element.style.position = element.dataset.axeUnfixed
    delete element.dataset.axeUncut
    delete element.dataset.axeUnfixed
    if (element.getAttribute('style') === '') element.removeAttribute('style')
  }
}

async function scanUncut(page: Page, options: ScanOptions): Promise<AxeViolation[]> {
  // A toast or dialog still fading in would be read at half its contrast
  await animationsDone(page)
  await injectAxe(page)
  const violations = await runAxe(page, options)
  // A fade that starts while axe reads the page (a notification's toast arriving or leaving, a control enabled when
  // its data comes) is read halfway too: a contrast finding is read again once the page has settled, and one that
  // stays is reported. A toast lies over the page for some seconds, perhaps one about another test of the same person,
  // and what looks from under it is measured as too small to press: such a finding is read again once it is gone
  const toasts = page.locator('[data-sonner-toast]')
  const isCovered = violations.some(v => v.id === 'target-size') && (await toasts.count()) > 0
  if (isCovered) await expect(toasts).toHaveCount(0, { timeout: 15_000 }).catch(() => {})
  if (!isCovered && !violations.some(v => v.id === 'color-contrast')) return withoutCovered(page, violations)
  let again = await readSettled(page, options)
  // Beside other tests of the same person one message leaves while the next one comes: what is found on a message alone is read twice more
  for (let more = 0; more < 2 && await isOfMessages(page, again); more++) again = await readSettled(page, options)
  return withoutCovered(page, again)
}

async function readSettled(page: Page, options: ScanOptions): Promise<AxeViolation[]> {
  await animationsDone(page)
  return runAxe(page, options)
}

/** Something has too little contrast, and all of it stands on a message in the corner, or was on one that is gone. */
async function isOfMessages(page: Page, violations: AxeViolation[]): Promise<boolean> {
  const targets = violations.filter(v => v.id === 'color-contrast').flatMap(v => v.nodes.map(({ target }) => target))
  if (targets.length === 0) return false
  return page.evaluate(targets => targets.every((target) => {
    const element = target.length === 1 ? document.querySelector(target[0]!) : null
    return !element || element.closest('[data-sonner-toast]') !== null
  }), targets)
}

/**
 * A bar that keeps its place while the page scrolls, such as the one with **Save** on a phone, lies over something wherever
 * the page stands, and what looks from under it is measured as too small to press. A person scrolls on. So each control
 * that is too small is measured again in the middle of the window, and stays a finding if it is too small there as well.
 */
async function withoutCovered(page: Page, violations: AxeViolation[]): Promise<AxeViolation[]> {
  const small = violations.find(v => v.id === 'target-size')
  if (!small) return violations
  const targets = small.nodes.map(({ target }) => target)
  const stay = await page.evaluate(async (targets) => {
    const axe = (window as unknown as { axe: { run(context: unknown, options: unknown): Promise<{ violations: unknown[] }> } }).axe
    const stay: boolean[] = []
    for (const target of targets) {
      const element = target.length === 1 ? document.querySelector(target[0]!) : null
      if (!element) {
        stay.push(true)
        continue
      }
      const before: [Element, number, number][] = []
      for (let around: Element | null = element.parentElement; around; around = around.parentElement) before.push([around, around.scrollLeft, around.scrollTop])
      element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const { violations } = await axe.run({ include: [target] }, { runOnly: { type: 'rule', values: ['target-size'] }, resultTypes: ['violations'], iframes: false })
      stay.push(violations.length > 0)
      for (const [around, left, top] of before) around.scrollTo({ left, top, behavior: 'instant' })
    }
    return stay
  }, targets)
  const nodes = small.nodes.filter((_, i) => stay[i])
  return violations.flatMap(v => (v !== small ? [v] : nodes.length > 0 ? [{ ...v, nodes }] : []))
}

function runAxe(page: Page, options: ScanOptions): Promise<AxeViolation[]> {
  return page.evaluate(async ({ tags, include, exclude, allow }) => {
    const axe = (window as unknown as { axe: { run(context: unknown, options: unknown): Promise<{ violations: any[] }> } }).axe
    const context = include || exclude.length ? { ...(include ? { include: [include] } : {}), ...(exclude.length ? { exclude: exclude.map(s => [s]) } : {}) } : document
    // `iframes: false`: axe is in the top page only, so no frame could answer it, and asking one is a `postMessage`
    // with the page's own origin as the target. A frame of the frames origin (WEB-13) has an opaque one: Firefox and
    // WebKit log each such post as a console error ("does not match the recipient window's origin ('null')", "Unable
    // to post message to … Recipient has origin null"), Chromium as a warning (#825). The frame elements themselves
    // (a title, a name) are still checked in the page.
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
