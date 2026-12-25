import type { Page } from '@playwright/test'
import axeCore from 'axe-core'
import { expect } from './bench.ts'

/** The levels that apps/electron/quality/budgets.json checks everywhere in this repository. */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/** axe comes in through Playwright and not as a script of the page, which its policy refuses. */
export async function expectAccessible(page: Page): Promise<void> {
  await page.evaluate(`${axeCore.source}\n;void 0`)
  const found = await page.evaluate(async (tags) => {
    const { axe } = window as unknown as { axe: { run(context: unknown, options: unknown): Promise<{ violations: Array<{ id: string; impact: string; nodes: Array<{ html: string; failureSummary: string }> }> }> } }
    const { violations } = await axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] })
    return violations.filter(({ impact }) => impact === 'serious' || impact === 'critical').flatMap(({ id, nodes }) => nodes.map(({ html, failureSummary }) => `${id}: ${html}\n${failureSummary}`))
  }, TAGS)
  expect(found).toEqual([])
}
