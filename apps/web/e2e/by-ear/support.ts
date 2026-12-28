/** What the tests with a screen reader share: a page that Orca listens to, and a press of which it prints everything that Orca said. */
import { expect, type Locator, type Page } from '@playwright/test'
import { heardFirst, said, saidSince } from '../../../agent-console/e2e/by-ear/said.ts'

/** What says where the focus is: Orca says it at once, and it cuts off what was said before. */
const PLACE = /(heading level \d|push button|clickable|radio button|entry)( required| selected)?\.$/

/** Whether Orca reads what the page says by itself. It goes on with what has the focus when it has lost the window, but leaves this out. */
async function hearsBy(page: Page): Promise<boolean> {
  const words = 'Can you hear this?'
  const from = said().length
  await page.evaluate(() => {
    const place = document.createElement('p')
    place.id = 'can-you-hear'
    place.setAttribute('role', 'status')
    document.body.append(place)
  })
  // Firefox says nothing of a place that comes together with its words
  await saidSince(0)
  await page.evaluate((words) => void (document.getElementById('can-you-hear')!.textContent = words), words)
  const isHeard = await expect.poll(() => said().slice(from).some((sentence) => sentence.includes(words)), { timeout: 5_000 }).toBe(true).then(() => true, () => false)
  await page.evaluate(() => document.getElementById('can-you-hear')!.remove())
  await saidSince(0)
  return isHeard
}

/**
 * Opens it in a window of its own, after all others: Orca listens to the one that came last. When another one goes in that moment it may listen to
 * none of them, and a test would blame the page: then it is opened again.
 */
export async function open(page: Page, path: string): Promise<Page> {
  for (let tries = 1; ; tries++) {
    const { page: own } = await heardFirst(async () => {
      const own = await page.context().newPage()
      await own.goto(path)
      return { page: own }
    })
    if (await hearsBy(own)) return own
    if (tries === 5) throw new Error('Orca does not listen to the page')
    await own.close()
  }
}

/**
 * Presses it with the keyboard. `hears`: the sentence that says what became of it, once and at the end. `inField`: it belongs to the field that
 * has the focus now, and Chromium has it read out with the field and once more because it is new. `asks`: it is the question of a dialog that
 * opens, and what has the focus in there comes after it. `isCutOff`: the page takes the focus while the sentence is read out, and it comes
 * once more after that.
 */
export async function press(page: Page, on: Locator, hears: string | RegExp, { key = 'Enter', inField = false, asks = false, isCutOff = false }: { key?: string; inField?: boolean; asks?: boolean; isCutOff?: boolean } = {}): Promise<void> {
  await on.focus()
  await saidSince(0)
  const from = said().length
  await page.keyboard.press(key)
  const isIt = (sentence: string) => (typeof hears === 'string' ? sentence.includes(hears) : hears.test(sentence))
  await expect.poll(() => said().slice(from).some(isIt), { message: `Orca says ${hears}`, timeout: 10_000 }).toBe(true).catch(() => {})
  const all = await saidSince(from)
  console.log(`${hears}: ${all.join(' | ')}`)
  if (inField) expect(all.some(isIt), all.join(' | ')).toBe(true)
  else expect(all.filter(isIt), all.join(' | ')).toHaveLength(isCutOff ? 2 : 1)
  const after = all.slice(all.findLastIndex(isIt) + 1)
  if (!asks) expect(after.filter((sentence) => PLACE.test(sentence)), all.join(' | ')).toEqual([])
  expect(await page.evaluate(() => document.activeElement === document.body), 'the focus is somewhere').toBe(false)
}

/** Closes the dialog over the page. What the page had said before is no news then. */
export async function close(page: Page, before: string): Promise<void> {
  await expect(page.getByRole('dialog')).toBeVisible()
  await saidSince(0)
  const from = said().length
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  const all = await saidSince(from)
  console.log(`closed: ${all.join(' | ')}`)
  expect(all.length, 'Orca says where the focus is').toBeGreaterThan(0)
  expect(all.filter((sentence) => sentence.includes(before)), all.join(' | ')).toEqual([])
}
