/**
 * What becomes of the words that somebody is typing when a minute goes by, or when they come back from another tab of the browser. The page
 * is drawn again then (`src/shell/use-now.ts`) and may read again what others changed, but the person goes on where they were: the words
 * stand in their fields, and the caret stands in the same one.
 */
import type { Page } from '@playwright/test'
import { steady } from '../../support/waits.ts'

/** The first fields of the page, which is enough: what is lost is lost with the whole form. */
const FIELDS_MAX = 12
/** So long after the minute no answer has changed anything any more. */
const STILL_MS = 700
/** A field that the page has taken away is waited for so long, and then named. Without a limit the walk stood still until its test ended. */
const FIELD_MS = 10_000
const LIMIT = { timeout: FIELD_MS }

export async function typedIsLost(page: Page): Promise<string[]> {
  const fields = page.locator('main :is(textarea, input:is(:not([type]), [type="text"], [type="url"], [type="number"]))').filter({ visible: true })
  const typed: number[] = []
  for (let at = 0; at < Math.min(await fields.count(), FIELDS_MAX); at++) {
    const field = fields.nth(at)
    const isEditable = await field.isEditable(LIMIT).catch(async (error: unknown) => {
      // one that went before anybody wrote in it takes no words along, such as the agent's question box when it turns out that no AI is
      // connected
      if (await fields.count() <= at) return false
      throw error
    })
    if (!isEditable) continue
    let isWritten = false
    try {
      await field.fill((await field.getAttribute('type', LIMIT)) === 'number' ? '7' : 'Words of mine', LIMIT)
      isWritten = true
      // a field may write them in its own way, such as the key of a project
      await field.evaluate((one: HTMLInputElement, at) => Object.assign(one.dataset, { typed: one.value, typedAt: at }), at, LIMIT)
    } catch (error) {
      if (await fields.count() > at) throw error
      // gone between the two looks, without a word in it: as above
      if (!isWritten) continue
      return [`field ${at + 1} went away while somebody wrote in it`]
    }
    typed.push(at)
  }
  if (typed.length === 0) return []
  const read = () => page.evaluate((typed) => typed.flatMap((at) => {
    const field = document.querySelector<HTMLInputElement>(`[data-typed-at="${at}"]`)
    if (!field) return [`field ${at + 1} is another one now, without the words`]
    const isLast = at === typed.at(-1)
    return [
      ...(field.value === field.dataset.typed ? [] : [`"${field.labels?.[0]?.textContent ?? field.getAttribute('aria-label') ?? field.name}" says "${field.value}" now`]),
      ...(isLast && document.activeElement !== field ? [`the caret left the last field for ${document.activeElement?.tagName ?? 'nothing'}`] : []),
    ]
  }), typed)
  const before = await read()
  if (before.length > 0) return before.map((one) => `at once: ${one}`)
  const answers = page.waitForResponse((one) => one.url().includes('/api/'), { timeout: 3_000 }).catch(() => null)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await answers
  return steady(read, STILL_MS)
}
