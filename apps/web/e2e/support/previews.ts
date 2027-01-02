/** What the browser tests of preview addresses share (SHW-1, SHW-2, the epic #2298): a chat's terminal, and the bar over somebody else's app. */
import { expect, type Frame, type Locator, type Page } from '@playwright/test'
import { said } from './languages.ts'
import { en } from './session-checks.ts'
import { buttonInBar } from './visitors-bar.ts'

/** Presses a button of the visitor's bar. */
export async function pressInBar(page: Page, name: string): Promise<void> {
  await expect(async () => {
    const button = await buttonInBar(page, name)
    expect(button, `the bar has the button "${name}"`).not.toBeNull()
    await page.mouse.click(button!.x, button!.y)
  }).toPass({ timeout: 20_000 })
}

/** Points at a part of the app and writes what should be different. The card with the words stands open; its frame is answered. */
export async function commentAt(page: Page, part: Locator, words: string, code = 'en'): Promise<Frame> {
  await pressInBar(page, said(code, 'web.preview.bar.comment'))
  const place = (await part.boundingBox())!
  await page.mouse.click(place.x + place.width / 2, place.y + place.height / 2)
  // The card lies in a frame of an address of its own, below the same closed shadow tree
  const card = async () => { for (const frame of page.frames()) if (await frame.locator('#text').count() > 0) return frame; return null }
  await expect.poll(async () => (await card()) !== null, { timeout: 15_000, message: 'the card for the comment' }).toBe(true)
  const frame = (await card())!
  await frame.locator('#text').fill(words)
  return frame
}

export { barSays } from './visitors-bar.ts'

/** A new chat with its terminal, running. */
export async function openTerminal(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  await terminalHere(page)
}
/** The terminal of the chat that is open. */
export async function terminalHere(page: Page): Promise<void> {
  await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  await expect.poll(() => screen(page), { timeout: 30_000, message: 'the shell\'s prompt' }).toMatch(/\$\s*$/)
}
const screen = async (page: Page): Promise<string> =>
  (await page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(lines => lines.map(line => (line.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))).join('\n').trimEnd()
/** Types a command, and waits for what the screen shows then. */
export async function run(page: Page, command: string, until: string | RegExp): Promise<void> {
  await page.locator('[data-terminal-view]').first().click()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
  await expect.poll(() => screen(page), { timeout: 60_000, message: `the terminal after ${command}` }).toMatch(until)
}
