/** What the browser tests of preview addresses share (SHW-1, SHW-2, the epic #2298): a chat's terminal, and the bar over somebody else's app. */
import { expect, type Frame, type Locator, type Page } from '@playwright/test'
import { said } from './languages.ts'
import { en } from './session-checks.ts'

/** Presses a button of the visitor's bar. It lies in a closed shadow tree, where the app cannot reach it, so it is found by its name as a screen reader finds it. */
export async function pressInBar(page: Page, name: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  try {
    await expect(async () => {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree')
      const button = nodes.find(node => node.role?.value === 'button' && node.name?.value === name)
      expect(button?.backendDOMNodeId, `the bar has the button "${name}"`).toBeDefined()
      const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: button!.backendDOMNodeId! })
      const [x1, y1, , , x3, y3] = model.border as [number, number, number, number, number, number]
      await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2)
    }).toPass({ timeout: 20_000 })
  } finally {
    await cdp.detach()
  }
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

/** Whether the bar, or what covers a page that is over, says this. */
export async function barSays(page: Page, text: string): Promise<boolean> {
  const cdp = await page.context().newCDPSession(page)
  try {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    return nodes.some(node => typeof node.name?.value === 'string' && node.name.value.includes(text))
  } finally {
    await cdp.detach()
  }
}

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
