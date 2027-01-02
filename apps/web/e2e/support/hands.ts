/** How somebody gets to a thing and uses it: with the mouse, with a thumb, or with nothing but the keyboard. */
import { expect, type Locator, type Page } from '@playwright/test'
import { tabRound } from './keys.ts'

export interface Hand {
  press(target: Locator): Promise<void>
  write(target: Locator, text: string): Promise<void>
  choose(radio: Locator): Promise<void>
  /** Shows the entry of a list beside it, where Enter would open it. */
  look(row: Locator): Promise<void>
}
export const pointer: Hand = { look: row => row.click(), press: target => target.click(), write: (target, text) => target.fill(text), choose: radio => radio.check() }
/** What is pressed has to be in the window first, as for a person. */
export const thumb: Hand = {
  look: row => row.tap(),
  press: target => target.tap(),
  write: async (target, text) => { await target.tap(); await target.fill(text) },
  choose: radio => radio.tap(),
}
export function keyboardOf(page: Page): Hand {
  const has = (target: Locator) => target.evaluate((one) => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return one === at })
  const reach = async (target: Locator) => {
    await expect(target).toBeVisible({ timeout: 60_000 })
    await expect(target).toBeEnabled()
    for (let presses = 0; presses < 250; presses++) {
      if (await has(target)) return
      await tabRound(page)
    }
    throw new Error(`The keyboard does not get to ${target}. It stands at ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 300))}`)
  }
  return {
    // one entry is the stop of the list, and the arrows go on from there
    look: async (row) => {
      await expect(row).toBeVisible({ timeout: 60_000 })
      await reach(row.page().locator(`[data-testid="${await row.getAttribute('data-testid')}"][tabindex="0"]`))
      await page.keyboard.press('Home')
      for (let presses = 0; presses < 50 && !(await has(row)); presses++) await page.keyboard.press('ArrowDown')
      expect(await has(row), 'the arrows get to the entry').toBe(true)
    },
    press: async (target) => { await reach(target); await page.keyboard.press('Enter') },
    write: async (target, text) => { await reach(target); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(text) },
    choose: async (radio) => {
      // Tab stops at the one of the group that is chosen; the arrows go on from there
      const name = await radio.getAttribute('name')
      const chosen = radio.page().locator(`input[type="radio"][name="${name}"]:checked`)
      await reach(chosen)
      for (let presses = 0; presses < 10 && !(await radio.isChecked()); presses++) {
        // Safari's engine does not go on from the last one to the first, and answers the press before the page shows the next choice
        const isAbove = await chosen.evaluate((one, other) => !!(one.compareDocumentPosition(other!) & Node.DOCUMENT_POSITION_PRECEDING), await radio.elementHandle())
        const before = await chosen.getAttribute('value')
        await page.keyboard.press(isAbove ? 'ArrowUp' : 'ArrowDown')
        await expect(chosen).not.toHaveValue(before!)
      }
      await expect(radio).toBeChecked()
    },
  }
}
