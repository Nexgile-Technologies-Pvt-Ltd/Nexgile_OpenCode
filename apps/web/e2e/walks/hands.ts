/**
 * The hands of somebody at a page: with the mouse, with the keyboard alone, or with a finger on a phone. A walk is written once and done with each of them, so what
 * only a mouse reaches stops the walk of the other two.
 */
import type { Locator, Page } from '@playwright/test'
import { expect } from '../support/fixtures.ts'

export const HOW = ['mouse', 'keyboard', 'finger'] as const
export type How = (typeof HOW)[number]

/** So many presses of Tab reach everything of a settings page with its list of pages. */
const FAR = 400

const isAt = (target: Locator) => target.evaluate((element) => element === document.activeElement).catch(() => false)

export class Hands {
  constructor(readonly page: Page, readonly how: How) {}

  /** To `target` with Tab alone. Of the buttons of a radio group Tab finds one; the arrows go on from there, until `question` comes when there is one. */
  private async walkTo(target: Locator, question?: Locator): Promise<void> {
    await expect(target).toBeVisible()
    const radio = await target.evaluate((element) => element instanceof HTMLInputElement && element.type === 'radio' ? element.name : null)
    for (let n = 0; n < FAR; n++) {
      if (await isAt(target)) return
      if (radio && await this.page.evaluate((name) => document.activeElement instanceof HTMLInputElement && document.activeElement.name === name, radio)) {
        for (let m = 0; m < 20 && !(await isAt(target)) && !(await question?.isVisible()); m++) await this.page.keyboard.press('ArrowDown')
        if (await isAt(target) || (await question?.isVisible())) return
      }
      await this.page.keyboard.press('Tab')
    }
    const at = await this.page.evaluate(() => `${document.activeElement?.tagName.toLowerCase()} "${(document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '').trim().slice(0, 60)}"`)
    throw new Error(`the keyboard does not reach ${target}; it is at ${at}`)
  }

  /** Presses a button, a link, a switch or a card. */
  async press(target: Locator): Promise<void> {
    await expect(target).toBeEnabled()
    if (this.how === 'mouse') return target.click()
    if (this.how === 'finger') return target.tap()
    await this.walkTo(target)
    const isBox = await target.evaluate((element) => element instanceof HTMLInputElement || element.getAttribute('role') === 'switch' || element.getAttribute('role') === 'checkbox')
    await this.page.keyboard.press(isBox ? 'Space' : 'Enter')
  }

  async write(target: Locator, words: string): Promise<void> {
    if (this.how !== 'keyboard') return target.fill(words)
    await this.walkTo(target)
    await this.page.keyboard.press('ControlOrMeta+a')
    await this.page.keyboard.press('Delete')
    for (const [n, line] of words.split('\n').entries()) {
      if (n > 0) await this.page.keyboard.press('Enter')
      await this.page.keyboard.insertText(line)
    }
    await expect(target).toHaveValue(words)
  }

  /** Takes an entry of a list that the browser draws. */
  async choose(target: Locator, value: string): Promise<void> {
    if (this.how !== 'keyboard') {
      await target.selectOption(value)
      return
    }
    await this.walkTo(target)
    const at = () => this.page.evaluate(() => {
      const now = document.activeElement
      const option = now instanceof HTMLOptionElement ? now : (now as HTMLSelectElement | null)?.selectedOptions?.[0]
      return option ? [option.value, option.label] : []
    })
    // where the list of a page is drawn by the page itself (`appearance: base-select`) the arrows walk in it and Enter takes the entry; else they change the field at once
    await this.page.keyboard.press('ArrowDown')
    await this.page.keyboard.press('Home')
    const all = await target.evaluate((element) => (element as HTMLSelectElement).options.length)
    for (let n = 0; n < all && !(await at()).includes(value); n++) await this.page.keyboard.press('ArrowDown')
    if (await this.page.evaluate(() => document.activeElement instanceof HTMLOptionElement)) await this.page.keyboard.press('Enter')
    await expect.poll(() => target.evaluate((element) => { const { value: now, selectedOptions: [chosen] } = element as HTMLSelectElement; return [now, chosen?.label] })).toContain(value)
  }

  /** Chooses a box or one of several, whatever it was. */
  async tick(target: Locator, on = true): Promise<void> {
    await expect(target).toBeEnabled()
    if ((await target.isChecked()) === on) return
    if (this.how === 'mouse') await target.setChecked(on)
    // on a phone the words lie over the whole line, so that a finger need not hit the small box: the finger goes down where the box is
    else if (this.how === 'finger') await target.tap({ force: true })
    else {
      await this.walkTo(target)
      if ((await target.isChecked()) !== on) await this.page.keyboard.press('Space')
    }
    await expect(target).toBeChecked({ checked: on })
  }

  /** Chooses one of several where a question comes first, so that nothing is chosen yet. */
  async asksFor(target: Locator, question: Locator): Promise<void> {
    await expect(target).toBeEnabled()
    if (this.how === 'mouse') await target.click()
    else if (this.how === 'finger') await target.tap({ force: true })
    else await this.walkTo(target, question)
    await expect(question).toBeVisible()
  }

  /** Writes into a field that offers what fits, and takes `name` of that. */
  async find(field: Locator, name: string): Promise<void> {
    await this.write(field, name)
    const first = this.page.getByRole('option', { name }).first()
    await expect(first).toBeVisible()
    if (this.how !== 'keyboard') return this.press(first)
    await this.page.keyboard.press('ArrowDown')
    await this.page.keyboard.press('Enter')
  }
}
