/**
 * A key or a click that missed, in Cowork's own parts: a dialog with typed words asks before it closes (`lib/typed-words.ts`),
 * and what goes with one press comes back with Undo (`lib/undo-toast.ts`).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/wrong-click-entry.tsx'))
const WORDS = 'Forty percent fewer questions by the end of March'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const press = (page: Page, name: string) => button(page, name).click({ timeout: 10_000 })
const field = (page: Page) => page.getByLabel('What should be true')
const question = (page: Page) => page.getByTestId('confirm-dialog')
const undo = async (page: Page, notice: string) => {
  const toast = page.locator('[data-sonner-toast]', { hasText: notice })
  await toast.getByRole('button', { name: 'Undo' }).click({ timeout: 10_000 })
}

/** The ways out that a person takes by mistake. */
const WAYS: Array<[string, (page: Page) => Promise<unknown>]> = [
  ['Escape', (page) => page.keyboard.press('Escape')],
  ['a click beside it', (page) => page.mouse.click(5, 5)],
  ['its ✕', (page) => page.locator('[data-slot="dialog-content"]').first().locator('[data-slot="dialog-close"]').click({ timeout: 10_000 })],
  ['the key that closes the window', (page) => page.evaluate(() => (window as unknown as { closeTop: () => void }).closeTop())],
]

describe.skipIf(fixture.isMissing)('a wrong click', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test.each(WAYS)('%s asks before typed words go: Keep writing has the focus, Escape keeps them, Discard drops them', (_way, leave) => fixture.open(async (page) => {
    await press(page, 'New goal')
    await field(page).pressSequentially(WORDS)
    await leave(page)
    await question(page).waitFor({ timeout: 10_000 })
    expect(await question(page).innerText()).toContain('Discard what you typed?')
    // on top, and it takes keys
    await page.waitForFunction(() => {
      const button = document.activeElement
      return button?.textContent === 'Keep writing' && getComputedStyle(button).pointerEvents !== 'none'
    }, undefined, { timeout: 10_000 })
    await page.keyboard.press('Escape')
    await question(page).waitFor({ state: 'hidden', timeout: 10_000 })
    expect(await field(page).inputValue()).toBe(WORDS)
    await page.waitForFunction(() => getComputedStyle(document.querySelector('textarea')!).pointerEvents !== 'none', undefined, { timeout: 10_000 })
    await leave(page)
    await question(page).getByRole('button', { name: 'Discard' }).click({ timeout: 10_000 })
    await field(page).waitFor({ state: 'hidden', timeout: 10_000 })
    expect(await page.locator('output').getAttribute('data-open')).toBe('false')
  }), 60_000)

  test.each(WAYS)('%s closes a dialog without typed words at once, also one in which somebody searched', (_way, leave) => fixture.open(async (page) => {
    await press(page, 'New goal')
    await page.getByLabel('Find a number').pressSequentially(WORDS)
    await field(page).pressSequentially('Q3')
    await leave(page)
    await field(page).waitFor({ state: 'hidden', timeout: 10_000 })
    expect(await question(page).count()).toBe(0)
  }), 60_000)

  test('a double click on the button that opens a dialog leaves it open; a click beside it after that closes it', () => fixture.open(async (page) => {
    const box = (await button(page, 'New goal').boundingBox())!
    const at = { x: box.x + 10, y: box.y + 10 }
    await page.mouse.click(at.x, at.y)
    // The second press of the hand, when the dialog is there and listens for what is pressed beside it
    await page.waitForFunction(() => document.querySelector('textarea') !== null && getComputedStyle(document.querySelector('textarea')!).pointerEvents !== 'none', undefined, { timeout: 10_000, polling: 10 })
    await page.evaluate(() => new Promise((done) => setTimeout(done, 20)))
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await field(page).pressSequentially('Q3')
    await page.mouse.click(5, 5)
    await field(page).waitFor({ state: 'hidden', timeout: 10_000 })
  }), 60_000)

  test('two presses beside it ask once; Cancel and Save ask nothing', () => fixture.open(async (page) => {
    await press(page, 'New goal')
    await field(page).pressSequentially(WORDS)
    await page.keyboard.press('Escape')
    await page.evaluate(() => (window as unknown as { closeTop: () => void }).closeTop())
    await question(page).getByRole('button', { name: 'Keep writing' }).click({ timeout: 10_000 })
    await question(page).waitFor({ state: 'hidden', timeout: 10_000 })
    await press(page, 'Save')
    await field(page).waitFor({ state: 'hidden', timeout: 10_000 })
    expect(await page.locator('output').innerText()).toBe(WORDS)
    await press(page, 'New goal')
    await field(page).pressSequentially(WORDS)
    await press(page, 'Cancel')
    await field(page).waitFor({ state: 'hidden', timeout: 10_000 })
    expect(await question(page).count()).toBe(0)
  }), 60_000)

  test('what counts: words that were typed, not those that stood there, were taken back, are being saved or keep themselves', () => fixture.open(async (page) => {
    const isOpen = () => page.locator('output').getAttribute('data-open')
    const leaves = async (isAsked: boolean) => {
      await page.keyboard.press('Escape')
      if (!isAsked) {
        await field(page).waitFor({ state: 'hidden', timeout: 10_000 })
        expect(await question(page).count()).toBe(0)
        return
      }
      await question(page).getByRole('button', { name: 'Discard' }).click({ timeout: 10_000 })
      await page.waitForFunction(() => document.querySelector('output')?.dataset.open === 'false', undefined, { timeout: 10_000 })
    }
    const begin = async () => { await press(page, 'New goal'); await field(page).click({ timeout: 10_000 }) }

    await begin()
    await page.keyboard.insertText(WORDS)
    await field(page).fill('')
    await leaves(false)
    // pasted
    await begin()
    await page.keyboard.insertText(WORDS)
    await leaves(true)
    for (const mark of ['disabled', 'readonly', 'data-is-confirming', 'data-keeps-itself']) {
      await begin()
      await page.keyboard.insertText(WORDS)
      await field(page).evaluate((one, name) => one.setAttribute(name, ''), mark)
      if (mark === 'disabled') await page.locator('[data-slot="dialog-content"]').focus()
      // a mark that is there when the typing begins
      if (mark.startsWith('data-')) {
        await page.keyboard.press('Escape')
        await question(page).getByRole('button', { name: 'Discard' }).click({ timeout: 10_000 })
        await begin()
        await field(page).evaluate((one, name) => one.setAttribute(name, ''), mark)
        await page.keyboard.insertText(WORDS)
      }
      await leaves(false)
    }
    expect(await isOpen()).toBe('false')
  }), 60_000)

  test('a recording that was closed without saving comes back with its name and its steps', () => fixture.open(async (page) => {
    await press(page, 'Stop recording')
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Order two books')
    await dialog.getByRole('button', { name: 'Remove step 2' }).click({ force: true, timeout: 10_000 })
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden', timeout: 10_000 })
    await undo(page, 'The recording was not saved')
    expect(await dialog.getByLabel('Name').inputValue()).toBe('Order two books')
    expect(await dialog.getByRole('listitem').count()).toBe(1)
    await dialog.getByRole('button', { name: 'Discard' }).click({ timeout: 10_000 })
    // a new recording starts over
    await dialog.waitFor({ state: 'hidden', timeout: 10_000 })
    await press(page, 'Stop recording')
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[role=dialog] input')?.value === 'Order a book', undefined, { timeout: 10_000 })
    expect(await dialog.getByRole('listitem').count()).toBe(2)
  }), 60_000)

  test('a review that was discarded comes back before the comments that were written meanwhile, and only once', () => fixture.open(async (page) => {
    const held = page.locator('[data-held]')
    await press(page, 'Write a comment')
    await press(page, 'Write a comment')
    await press(page, 'Discard the review')
    expect(await held.innerText()).toBe('')
    await press(page, 'Write a comment')
    // the third one has the name of the first: what stands there already is not put in twice
    await undo(page, 'The review was discarded')
    await page.waitForFunction(() => document.querySelector('[data-held]')?.textContent === 'note 2, note 1', undefined, { timeout: 10_000 })
  }), 60_000)

  test('words for a thread that has not started are there again after another thread and a reload, and go on in its chat when it starts', () => fixture.open(async (page) => {
    const load = (kept: Record<string, string>) => page.evaluate((all) => (window as unknown as { load: (kept: Record<string, string>) => void }).load(all), kept)
    await press(page, 'The thread')
    const box = page.getByLabel('Add to the task')
    await box.pressSequentially('Look at the rounding')
    await press(page, 'Another thread')
    await box.waitFor({ state: 'hidden', timeout: 10_000 })
    await press(page, 'The thread')
    expect(await box.inputValue()).toBe('Look at the rounding')
    // what comes from the server afterwards does not write over words, and fills an empty box
    await load({ 'thread:t1': 'older words' })
    expect(await box.inputValue()).toBe('Look at the rounding')
    await box.fill('')
    await load({ 'thread:t1': 'words of the page before', 'chat-1': 'And this' })
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('[aria-label="Add to the task"]')?.value === 'words of the page before', undefined, { timeout: 10_000 })

    await press(page, 'It starts')
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('[aria-label="Message"]')?.value.endsWith('words of the page before'), undefined, { timeout: 10_000 })
    expect((await page.getByLabel('Message').inputValue()).split(/\n+/)).toEqual(['And this', 'words of the page before'])
    await press(page, 'The thread')
    expect(await box.inputValue()).toBe('')
  }), 60_000)
})
