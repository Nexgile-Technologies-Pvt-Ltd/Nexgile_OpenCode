import type { Page } from '@playwright/test'
import axeCore from 'axe-core'
import { expect } from './bench.ts'

/** The levels that apps/electron/quality/budgets.json checks everywhere in this repository. */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

interface Found {
  violations: Array<{ id: string; impact: string; nodes: Array<{ html: string; failureSummary: string; element?: HTMLElement }> }>
}

/**
 * axe comes in through Playwright and not as a script of the page, which its policy refuses.
 * A bar that stays while the page moves can cover half a button. Whether it does depends on how far the page has moved just now, and a person moves
 * it on: such a button is measured once more in the middle of the window. One that is covered there too, or is too small, is a mistake.
 */
export async function expectAccessible(page: Page): Promise<void> {
  await page.evaluate(`${axeCore.source}\n;void 0`)
  const found = await page.evaluate(async (tags) => {
    const { axe } = window as unknown as { axe: { run(context: unknown, options: unknown): Promise<Found> } }
    // it is in no frame of the page, so nothing there can answer it; WebKit writes down each question to a locked one as a mistake
    const { violations } = await axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'], elementRef: true, iframes: false })
    const said: string[] = []
    for (const { id, impact, nodes } of violations) {
      if (impact !== 'serious' && impact !== 'critical') continue
      for (const { html, failureSummary, element } of nodes) {
        if (id === 'target-size' && element) {
          const before = [scrollX, scrollY] as const
          element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
          const again = await axe.run(element, { runOnly: { type: 'rule', values: [id] }, resultTypes: ['violations'], iframes: false })
          scrollTo(...before)
          if (again.violations.length === 0) continue
        }
        said.push(`${id}: ${html}\n${failureSummary}`)
      }
    }
    return said
  }, TAGS)
  expect(found).toEqual([])
}
