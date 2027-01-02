import type { Page } from '@playwright/test'

/**
 * The part of the page that scrolls, where the bars around it leave it less than this share of the window, and lists of a line or two that scroll by themselves.
 * `shown` finds what stands in that part: the heading of the page, or its text.
 */
export function littleRoom(page: Page, room: number, shown: string): Promise<string[]> {
  return page.evaluate(([shown, share]) => {
    let part: Element | null = [...document.querySelectorAll(shown)].find((one) => one.checkVisibility()) ?? null
    while (part && !(part.scrollHeight > part.clientHeight && /auto|scroll/.test(getComputedStyle(part).overflowY))) part = part.parentElement
    const little = (one: Element, most: number) => (one.clientHeight < most ? [`${one.clientHeight} of ${window.innerHeight} pixels: ${one.tagName.toLowerCase()} ${one.className}`] : [])
    // a list that scrolls by itself, such as the tree of Knowledge, shows some of its lines
    const lists = [...document.querySelectorAll('main *')].filter((one) => one !== part && one.clientHeight > 0 && one.scrollHeight > one.clientHeight + 8 && one.checkVisibility({ visibilityProperty: true })
      && !one.closest('textarea, [inert]') && /auto|scroll/.test(getComputedStyle(one).overflowY))
    return [...(part ? little(part, window.innerHeight * share) : []), ...lists.flatMap((one) => little(one, 96))]
  }, [shown, room] as const)
}
