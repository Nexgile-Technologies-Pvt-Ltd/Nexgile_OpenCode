/**
 * Every window and menu that a page can open: found by pressing each of its buttons with the keyboard, looked at with each of its choices, sent empty, and left.
 * Nothing in them is in English, wider than the phone or broken, hard to use for somebody, or refused because the person may not do it.
 */
import type { Locator, Page, Response } from '@playwright/test'
import { expectNoSeriousViolations } from './axe.ts'
import { expect, test } from './fixtures.ts'
import { keyboardOf } from './hands.ts'
import { englishLeft } from './languages.ts'
import { hasLoaded, layoutProblems } from './layout.ts'
import { shot } from './looks-right.ts'
import { onPhone } from './phone.ts'
import { steady } from './waits.ts'

const WINDOWS = 'dialog[open]'
const MENUS = '[role="menu"]:visible, [role="listbox"]:visible'
const log = (what: string) => { if (process.env.NEXGILE_WALK_LOG) console.log(`${new Date().toISOString().slice(17, 23)} ${what}`) }

/** The buttons of the page, each kind of them once: those of a second row open the same window. `data-walk` is what finds one again. */
const buttonsOf = (page: Page) => page.evaluate(() => {
  const seen = new Set<string>()
  for (const one of document.querySelectorAll<HTMLButtonElement>('main button')) {
    if (one.disabled || one.closest('dialog') || !one.checkVisibility({ visibilityProperty: true }) || ['switch', 'tab', 'radio', 'option', 'checkbox'].includes(one.getAttribute('role') ?? '')) continue
    const own = one.getAttributeNames().filter(name => name.startsWith('data-') && !/^data-(walk|state|variant|size|slot|tone|focus)/.test(name)).sort().join(' ')
    const kind = own || (one.textContent?.trim() || one.getAttribute('aria-label') || '').slice(0, 60)
    if (!kind || seen.has(kind)) continue
    seen.add(kind)
    one.setAttribute('data-walk', kind)
  }
  return [...seen]
})

/** Opens each window of the page and answers with their names. `again` brings the page back to what it was; `except`: what people and the repository wrote. */
export async function everyWindow(page: Page, name: string, again: () => Promise<void>, { except = '' } = {}): Promise<string[]> {
  const hand = keyboardOf(page)
  const opened: string[] = [], wrong: string[] = []
  const known = new Set<string>()
  // what a page offers may be wrong in itself, and then the platform says 400 or 409; it is never something that the person may not do
  let at = name
  const refused = (response: Response) => {
    if (response.status() === 403 || response.status() >= 500) wrong.push(`${at}: ${response.status()} for ${response.request().method()} ${new URL(response.url()).pathname}`)
  }
  page.on('response', refused)
  /** What a window shows after one of its choices was made: its words, its width, and whether its words hold in it. Each finding stands in the list once, where it was seen first. */
  const reads = async (what: string) => {
    log(what)
    at = what
    const { wide, small } = await onPhone(page)
    // an example of an address or a number tells its form with its beginning
    const layout = (await layoutProblems(page, except)).filter(({ kind, text }) => kind !== 'cut hint' || / .* \(/.test(text)).map(({ kind, text, where }) => `${kind}: ${text} (${where})`)
    for (const one of [...(await englishLeft(page, 'de', except)).map(text => `in English: ${text}`), ...layout, ...wide.map(text => `too wide: ${text}`), ...small.map(text => `too small: ${text}`)]) {
      if (known.has(one)) continue
      known.add(one)
      wrong.push(`${what}: ${one}`)
    }
  }
  const forEverybody = (what: string, include?: string) => expectNoSeriousViolations(page, { ...(include && { include }) }).catch((error: Error) => { wrong.push(`${what}: ${error.message.slice(0, 600)}`) })

  /** Each entry of each list and each choice of a window, made once. */
  const everyChoice = async (dialog: Locator, what: string) => {
    for (let n = 0; n < await dialog.locator('select:enabled').count(); n++) {
      const list = dialog.locator('select:enabled').nth(n)
      const values = await list.locator('option:enabled').evaluateAll(all => all.map(one => (one as HTMLOptionElement).value))
      const before = await list.inputValue()
      for (const value of values.slice(0, 12)) {
        // a choice can bring other lists in the place of this one
        if (await list.selectOption(value, { timeout: 1_000 }).catch(() => null) === null) break
        await reads(`${what}, list ${n + 1}: ${value}`)
      }
      await list.selectOption(before, { timeout: 1_000 }).catch(() => null)
    }
    const radios = dialog.locator('input[type="radio"]:enabled')
    for (let n = 0; n < Math.min(await radios.count(), 16); n++) {
      if (await radios.nth(n).check({ force: true, timeout: 1_000 }).then(() => true, () => false)) await reads(`${what}, choice ${n + 1}`)
    }
  }

  await hasLoaded(page)
  await reads(name)
  await shot(page, name)
  await forEverybody(name)
  for (const kind of await buttonsOf(page)) {
    const what = `${name}-${kind.replaceAll('data-', '').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 50)}`
    await test.step(what, async () => {
      await buttonsOf(page)
      const opener = page.locator(`[data-walk=${JSON.stringify(kind)}]`).first()
      if (await opener.count() === 0 || !(await opener.isVisible()) || !(await opener.isEnabled())) return
      const address = page.url()
      await hand.press(opener)
      const window = page.locator(WINDOWS).last(), menu = page.locator(MENUS).first()
      await expect(window.or(menu).first()).toBeVisible({ timeout: 1_200 }).catch(() => undefined)
      if (page.url() !== address) return again()
      const isBack = async () => { if (await opener.count() > 0) await expect(opener).toBeFocused({ timeout: 2_000 }).catch(async () => { wrong.push(`${what}: the focus is not back, but at ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160))}`) }) }
      if (await window.isVisible()) {
        opened.push(what)
        await hasLoaded(page)
        await reads(what)
        await shot(page, what)
        await forEverybody(what)
        await everyChoice(window, what)
        const send = window.locator('button[type="submit"]:enabled').last()
        if (await window.locator('input:not([type="radio"], [type="checkbox"]), textarea').count() > 0 && await send.count() > 0) {
          await send.click()
          // what it says now, or that it is gone
          await steady(() => page.evaluate(() => document.body.innerText), 400, { timeout: 5_000 }).catch(() => undefined)
          if (await page.locator(WINDOWS).count() > 0) await reads(`${what}, sent empty`)
        }
        for (let presses = 0; presses < 3 && await page.locator(WINDOWS).count() > 0; presses++) {
          const before = await page.locator(WINDOWS).count()
          await page.keyboard.press('Escape')
          await expect.poll(() => page.locator(WINDOWS).count(), { timeout: 1_000 }).toBeLessThan(before).catch(() => undefined)
        }
        if (await page.locator(WINDOWS).count() > 0) {
          wrong.push(`${what}: Escape does not leave it`)
          return again()
        }
        await isBack()
      } else if (await menu.isVisible()) {
        opened.push(what)
        await reads(what)
        await shot(page, what)
        // the page behind a menu that is open is hidden for everybody, and not a part of it
        await forEverybody(what, '[role="menu"], [role="listbox"]')
        await page.keyboard.press('Escape')
        await expect.soft(page.locator(MENUS), `${what}: Escape closes it`).toHaveCount(0)
        await isBack()
      } else await reads(`${what}, pressed`)
    })
  }
  page.off('response', refused)
  expect.soft(wrong, `${name} and its windows`).toEqual([])
  return opened
}
