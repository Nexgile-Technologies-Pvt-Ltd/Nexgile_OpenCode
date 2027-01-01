import type { Locator, Page } from '@playwright/test'

/**
 * How many milliseconds a page needs until something stands on it, by its own clock, which begins when somebody asks for it. An assertion looks again only half
 * a second later and would count that in: a page that needs 0.6 seconds would be one that needs 1.3.
 * From one page straight to the next, which is a new document each time: in Safari's engine, by way of `about:blank`, the next one now and then never comes.
 */
export async function opensIn(page: Page, address: string, what: string): Promise<number> {
  await page.goto(address, { waitUntil: 'commit' })
  const there = await page.waitForFunction((one) => (document.querySelector(one)?.getClientRects().length ?? 0) > 0 && performance.now(), what, { polling: 'raf' })
  return (await there.jsonValue()) as number
}

/** The same 20 times: in the middle, and what all but one of them keep to. */
export async function opensTwentyTimes(page: Page, address: string, what: string): Promise<{ p50: number; p95: number }> {
  const took: number[] = []
  for (let time = 0; time < 20; time++) took.push(await opensIn(page, address, what))
  took.sort((a, b) => a - b)
  return { p50: Math.round(took[9]!), p95: Math.round(took[18]!) }
}

/** Until something can be seen, looked for every few milliseconds: `waitFor` and an assertion look again only half a second later, and a measure would count that in. */
export async function seen(wanted: Locator): Promise<void> {
  while (!(await wanted.isVisible())) await wanted.page().waitForTimeout(10)
}
