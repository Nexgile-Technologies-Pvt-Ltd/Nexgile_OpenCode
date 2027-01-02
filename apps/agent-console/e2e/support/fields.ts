import type { Page } from '@playwright/test'

/** What stands in each field that is there, also below the edge of the window: what a person has written, chosen and ticked. */
export const inFields = (page: Page): Promise<string[]> => page.evaluate(() => {
  // a label can go around its field. What can be chosen in that one is not its name, and some of it says what time it is now
  const nameIn = (label: HTMLLabelElement | undefined): string | undefined => {
    const copy = label?.cloneNode(true) as HTMLLabelElement | undefined
    for (const field of copy?.querySelectorAll('select, textarea') ?? []) field.remove()
    return copy?.textContent?.trim()
  }
  return [...document.querySelectorAll<HTMLInputElement>('input, select, textarea, [contenteditable=true], [role=switch], [role=checkbox], [role=radio]')].filter((one) => one.type !== 'file' && one.checkVisibility()).map((one) => {
    const name = one.getAttribute('aria-label') ?? nameIn(one.labels?.[0]) ?? (one.name || one.id)
    const isTicked = one.type === 'checkbox' || one.type === 'radio'
    return `${name}: ${one.ariaChecked ?? (isTicked ? one.checked : (one.value ?? one.textContent))}`
  })
})
