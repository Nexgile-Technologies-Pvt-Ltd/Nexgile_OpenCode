/** The terminal of a chat in a workspace, as a person types into it. */
import type { Page } from '@playwright/test'
import { expect } from './fixtures.ts'
import { en } from './session-checks.ts'

/** The terminal of a new chat, with the keyboard; its last line, and how long a key takes until it stands there (the middle of `keys`, in ms). */
export async function openTerminal(page: Page) {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  const rows = page.locator('[data-terminal-view] .xterm-rows')
  const screen = async () => (await rows.locator('> div').evaluateAll(all => all.map(one => (one.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))).join('\n').trimEnd()
  const shows = (text: string | RegExp) => expect.poll(screen, { timeout: 30_000 }).toMatch(text)
  await shows(/\$\s*$/)
  await page.locator('[data-terminal-view]').first().click()
  return {
    async run(command: string, until: string | RegExp): Promise<void> {
      await page.keyboard.type(command)
      await page.keyboard.press('Enter')
      await shows(until)
    },
    async keyDelay(keys = 40): Promise<number> {
      const took: number[] = []
      for (let i = 0; i < keys; i++) {
        const letter = 'abcdefghij'[i % 10]!
        await rows.evaluate((el, letter) => {
          const text = () => el.textContent!.replace(/\s/g, '').length
          const state = window as unknown as { keyTook: Promise<number> }
          state.keyTook = new Promise((resolve) => {
            const before = text()
            window.addEventListener('keydown', (event) => {
              if (event.key !== letter) return
              const at = performance.now()
              const seen = new MutationObserver(() => {
                if (text() <= before) return
                seen.disconnect()
                resolve(performance.now() - at)
              })
              seen.observe(el, { childList: true, subtree: true, characterData: true })
            }, { capture: true, once: true })
          })
        }, letter)
        await page.keyboard.press(letter)
        took.push(await page.evaluate(() => (window as unknown as { keyTook: Promise<number> }).keyTook))
      }
      await page.keyboard.press('Control+U')
      return took.sort((a, b) => a - b)[Math.floor(keys / 2)]!
    },
  }
}
