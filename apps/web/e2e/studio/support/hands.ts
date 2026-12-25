/** How somebody works on a page: with a mouse, or with the keyboard alone. The same journey can be done in both ways. */
import type { Locator, Page } from '@playwright/test'

/** Far more elements than a page has between two places. */
const MOST_PRESSES = 400

export class Hands {
  constructor(
    readonly page: Page,
    readonly hasMouse: boolean,
  ) {}

  /**
   * Presses Tab, and the arrows inside of a group, until the element has the focus. Whoever is behind it goes back with Shift+Tab: after the
   * last element of the page Firefox goes on in its own bar, and a browser without one stays where it is.
   */
  async reach(target: Locator): Promise<void> {
    await target.waitFor()
    const at = () => target.evaluate((element) => {
      const focused = document.activeElement
      if (focused === element) return 'there'
      // one stop of Tab for a whole group: the other choices are reached with the arrows
      const [group, own] = [element, focused].map((one) => (one instanceof HTMLInputElement && one.type === 'radio' ? one.name : one?.closest('[role="radiogroup"], [role="tablist"], [data-canvas-picture], [data-workflow-canvas]')))
      if (group && group === own && (element as HTMLElement).tabIndex <= 0 && focused?.matches('input[type="radio"], [role="radio"], [role="tab"], [data-step]')) return 'beside'
      return focused && element.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING ? 'behind' : 'before'
    })
    const keys = { beside: 'ArrowDown', behind: 'Shift+Tab', before: 'Tab' } as const
    for (let press = 0; press < MOST_PRESSES; press++) {
      const place = await at()
      if (place === 'there') return
      await this.page.keyboard.press(keys[place])
    }
    throw new Error(`The keyboard does not reach ${target.toString()}`)
  }

  async press(target: Locator): Promise<void> {
    if (this.hasMouse) return target.click()
    await this.reach(target)
    await this.page.keyboard.press('Enter')
  }

  /** Marks one of several, or a box. */
  async mark(target: Locator): Promise<void> {
    if (this.hasMouse) return target.check()
    await this.reach(target)
    if (!(await target.isChecked())) await this.page.keyboard.press('Space')
  }

  async write(target: Locator, text: string): Promise<void> {
    if (this.hasMouse) return target.fill(text)
    await this.reach(target)
    await this.page.keyboard.press('ControlOrMeta+a')
    // as a paste: a letter has many characters, and nobody types a report
    await this.page.keyboard.insertText(text)
  }

  /** Takes the choice of a list whose words begin so. */
  async choose(target: Locator, label: string): Promise<void> {
    if (this.hasMouse) return void (await target.selectOption({ label }))
    await this.reach(target)
    await this.page.keyboard.type(label)
  }

  /** Gives files to a button that asks for them. */
  async give(button: Locator, files: Array<{ name: string; mimeType: string; buffer: Buffer }>): Promise<void> {
    const asked = this.page.waitForEvent('filechooser')
    await this.press(button)
    await (await asked).setFiles(files)
  }
}
