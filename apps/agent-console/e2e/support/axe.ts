import type { Page } from '@playwright/test'
import axeCore from 'axe-core'
import { expect } from './bench.ts'

/** The levels that apps/electron/quality/budgets.json checks everywhere in this repository. */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

interface Found {
  violations: Array<{ id: string; impact: string; nodes: Array<{ html: string; failureSummary: string; element?: HTMLElement }> }>
}

/** Whoever listens goes down the headings of a page or a window one level at a time. Where a level is skipped, it sounds as if a part was missing. */
const skippedLevels = (): string[] => {
  const shown = [...document.querySelectorAll('dialog[open], [role="dialog"]')].at(-1) ?? document.querySelector('main') ?? document.body
  const heads = [...shown.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((one) => one.checkVisibility() && !one.closest('[aria-hidden="true"]'))
  const level = (one: Element) => Number(one.tagName.slice(1))
  return heads.flatMap((one, at) => (at > 0 && level(one) > level(heads[at - 1]!) + 1 ? [`${heads[at - 1]!.tagName} ${heads[at - 1]!.textContent.trim().slice(0, 60)}, and then ${one.tagName} ${one.textContent.trim().slice(0, 60)}`] : []))
}

/** Whoever listens goes from part to part by their names. Two parts with the same name are one and the same to them, unless a description tells them apart. */
const sameParts = (): string[] => {
  const shown = [...document.querySelectorAll('dialog[open], [role="dialog"]')].at(-1) ?? document.querySelector('main') ?? document.body
  const nameOf = (one: Element): string => {
    const wordsOf = (ids: string | null): string => (ids?.split(' ') ?? []).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
    const words = one.hasAttribute('aria-labelledby') ? wordsOf(one.getAttribute('aria-labelledby')) : (one.getAttribute('aria-label') ?? '')
    return `${words} ${words.trim() === '' ? '' : wordsOf(one.getAttribute('aria-describedby'))}`.replace(/\s+/g, ' ').trim()
  }
  const parts = [...shown.querySelectorAll('section, aside, nav, form, [role="region"], [role="search"]')].filter((one) => one.checkVisibility() && !one.closest('[aria-hidden="true"]'))
  const names = parts.map((one) => `${one.getAttribute('role') ?? one.tagName.toLowerCase()} "${nameOf(one)}"`.replace(/^section/, 'region')).filter((one) => !one.endsWith('""'))
  return [...new Set(names.filter((one, at) => names.indexOf(one) !== at))]
}

/**
 * What stands only in the small box at the mouse is not there for a finger, for the keyboard and for most who listen. So the words of a `title` stand on
 * the page as well. Four may be without that: the name of a button with a picture or a sign, the exact time behind "3 days ago", a picture whose numbers
 * stand in words beside it, and what the page says behind this very link (`data-more-inside`).
 */
const onlyByMouse = (): string[] => {
  const shown = [...document.querySelectorAll('dialog[open], [role="dialog"]')].at(-1) ?? document.querySelector('main') ?? document.body
  const plain = (words: string | null): string => (words ?? '').replace(/\s+/g, '')
  const all = plain(document.body.textContent)
  return [...shown.querySelectorAll<HTMLElement>('[title]:not(time, svg *, iframe)')]
    .filter((one) => one.checkVisibility() && /[\p{L}\p{N}]/u.test(one.textContent!) && !one.hasAttribute('aria-label') && !one.closest('[data-more-inside], [aria-hidden="true"]') && !all.includes(plain(one.title)))
    .map((one) => `${one.tagName.toLowerCase()} "${one.textContent!.trim().slice(0, 60)}": ${one.title}`)
}

/**
 * axe comes in through Playwright and not as a script of the page, which its policy refuses.
 * A bar that stays while the page moves can cover half a button. Whether it does depends on how far the page has moved just now, and a person moves
 * it on: such a button is measured once more in the middle of the window. One that is covered there too, or is too small, is a mistake.
 */
export async function expectAccessible(page: Page): Promise<void> {
  expect(await page.evaluate(skippedLevels), 'no level of the headings is skipped').toEqual([])
  expect(await page.evaluate(sameParts), 'no two parts of the page have the same name').toEqual([])
  expect(await page.evaluate(onlyByMouse), 'nothing is said only to whoever has a mouse').toEqual([])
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
