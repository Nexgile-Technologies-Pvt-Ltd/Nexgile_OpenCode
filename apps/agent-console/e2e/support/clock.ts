import type { Page } from '@playwright/test'

/** From the next load on it is later, for the computer of the person and for the Runtime, whose answers say what time it is (`@nexgile/ui/server-clock`). */
export async function later(page: Page, ms: number): Promise<void> {
  await page.clock.setSystemTime(Date.now() + ms)
  await page.addInitScript((more) => {
    const { get } = Headers.prototype
    Headers.prototype.get = function (name) {
      const value = get.call(this, name)
      return value !== null && name.toLowerCase() === 'date' ? new Date(Date.parse(value) + more).toUTCString() : value
    }
  }, ms)
}
