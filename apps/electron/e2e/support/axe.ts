/**
 * Accessibility scans with axe-core inside the Electron window.
 *
 * axe is injected through Playwright's evaluate (CDP), which the renderer's CSP does not
 * block, and runs against the live DOM. Rules: the WCAG levels in apps/electron/quality/budgets.json.
 */
import { createRequire } from 'node:module'
import { expect, type Page } from '@playwright/test'
import { budgets } from './budgets'

const require = createRequire(import.meta.url)
const AXE_SOURCE: string = require('axe-core').source

/** The WCAG levels checked (apps/electron/quality/budgets.json). */
export const AXE_TAGS = budgets.accessibility.axeTags

/** Violations at these impacts fail a test. */
export const FAILING_IMPACTS = budgets.accessibility.failOnImpact

export interface AxeViolation {
  id: string
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null
  help: string
  helpUrl: string
  nodes: { target: string[]; html: string; failureSummary?: string }[]
}

/** Runs axe on the page (optionally only inside `include`) and returns its violations. */
export async function scanAccessibility(window: Page, include?: string): Promise<AxeViolation[]> {
  await window.evaluate((source) => {
    if (!(window as any).axe) (0, eval)(source)
  }, AXE_SOURCE)
  return window.evaluate(async ({ tags, include }) => {
    const axe = (window as any).axe
    // On Windows 11 and macOS the canvas lets the system's own material through, which has the colour of the theme. axe knows nothing
    // behind a page and counts it as white, so a dark page seemed to have too little contrast: for the scan the canvas is whole
    const root = document.documentElement
    const material = root.dataset.vibrancy
    delete root.dataset.vibrancy
    const result = await axe.run(include ? { include: [include] } : document, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations'],
    }).finally(() => { if (material !== undefined) root.dataset.vibrancy = material })
    return result.violations.map((v: any) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.map((n: any) => ({ target: n.target.map(String), html: String(n.html).slice(0, 300), failureSummary: n.failureSummary })),
    }))
  }, { tags: AXE_TAGS, include })
}

/** One line per violating node, for test output. */
export function formatViolations(violations: AxeViolation[]): string {
  return violations
    .flatMap(v => v.nodes.map(n => `[${v.impact}] ${v.id}: ${v.help}\n    ${n.target.join(' ')}\n    ${n.html}${n.failureSummary ? `\n    ${n.failureSummary.replace(/\n/g, '\n    ')}` : ''}`))
    .join('\n')
}

/** Fails with a line per element when a screen (or only `include`) has a violation of a failing impact. */
export async function expectAccessible(window: Page, include?: string): Promise<void> {
  const failing = (await scanAccessibility(window, include)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(formatViolations(failing)).toBe('')
}
