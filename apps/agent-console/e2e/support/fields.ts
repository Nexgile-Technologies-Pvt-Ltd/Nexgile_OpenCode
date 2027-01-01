import type { Page } from '@playwright/test'

/** What stands in each field that is there, also below the edge of the window: what a person has written, chosen and ticked. */
export const inFields = (page: Page): Promise<string[]> => page.evaluate(() =>
  [...document.querySelectorAll<HTMLInputElement>('input, select, textarea, [contenteditable=true], [role=switch], [role=checkbox], [role=radio]')].filter((one) => one.type !== 'file' && one.checkVisibility()).map((one) => {
    const name = one.getAttribute('aria-label') ?? one.labels?.[0]?.textContent?.trim() ?? (one.name || one.id)
    const isTicked = one.type === 'checkbox' || one.type === 'radio'
    return `${name}: ${one.ariaChecked ?? (isTicked ? one.checked : (one.value ?? one.textContent))}`
  }))
