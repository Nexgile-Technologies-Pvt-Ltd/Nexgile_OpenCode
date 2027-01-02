/**
 * The phases of the roadmap on a busy machine, in Chromium: a change is sent once and the next field takes the letters,
 * and an old answer does not replace a newer one.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'
import type { PhasesPage } from './fixtures/phases-dialog-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/phases-dialog-entry.tsx'))

describe.skipIf(fixture.isMissing)('the phases dialog on a busy machine', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const changes = (page: Page) => page.evaluate(() => (window as unknown as PhasesPage).changes)
  /** The move is stored and read again. The fields stay usable all the while, the buttons that move and delete do not. */
  const isUnlocked = (page: Page) => page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-phase-delete="two"]')!.disabled)

  test('a day is sent once, and the name that is typed right after it is not lost', async () => {
    await fixture.open(async (page) => {
      const start = page.locator('[data-phase-start="two"]')
      await start.fill('2027-01-11')
      await start.press('Enter')
      await isUnlocked(page)
      const name = page.locator('[data-phase-name="two"]')
      await name.focus()
      await name.selectText()
      await page.keyboard.type('Sprint 3')
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => (window as unknown as PhasesPage).changes.length > 1)
      expect(await changes(page)).toEqual([
        { startDate: '2027-01-11', was: { startDate: '2027-01-10' } },
        { name: 'Sprint 3', was: { name: 'Sprint 2' } },
      ])
      await isUnlocked(page)
      expect([await start.inputValue(), await name.inputValue()]).toEqual(['2027-01-11', 'Sprint 3'])
    })
  }, 60_000)

  test('a click on a button that leaves a day behind stores the day and does what the button says', async () => {
    await fixture.open(async (page) => {
      /** A press takes a while: the field is left when it begins, and the button gets the click when it ends. */
      const press = async (selector: string) => {
        const box = (await page.locator(selector).boundingBox())!
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down()
        await page.waitForTimeout(100)
        await page.mouse.up()
      }
      await page.locator('[data-phase-start="three"]').fill('2027-02-01')
      await press('[data-phase-up="three"]')
      await page.waitForFunction(() => (window as unknown as PhasesPage).changes.length > 1, undefined, { timeout: 5_000 })
      expect(await changes(page)).toEqual([{ startDate: '2027-02-01', was: { startDate: null } }, { position: 1 }])
      await isUnlocked(page)
      await page.locator('[data-phase-target="two"]').fill('2027-01-24')
      await press('[data-phase-delete="two"]')
      await page.locator('[data-phase-delete-confirm="two"]').waitFor({ timeout: 5_000 })
    })
  }, 60_000)

  test('Done right after a name closes when the name is stored; when it is not, the dialog stays with the words and says why', async () => {
    await fixture.open(async (page) => {
      const name = page.locator('[data-phase-name="two"]')
      const dialog = page.locator('[data-settings-dialog="phases"]')
      const done = page.locator('[data-phases-done]')
      await page.evaluate(() => { (window as unknown as PhasesPage).refused = 2 })
      await name.fill('The bank and its cards')
      await done.click()
      expect(await done.textContent()).toBe('Saving...')
      await dialog.getByRole('alert').waitFor({ timeout: 5_000 })
      expect([await name.inputValue(), await done.textContent()]).toEqual(['The bank and its cards', 'Done'])
      // Escape waits for it too
      await name.press('Enter')
      await name.blur()
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => (window as unknown as PhasesPage).refused === 0)
      // The answer has come to the dialog when it does not wait for it any more
      await page.locator('[data-phases-done]:not([aria-disabled])').waitFor({ timeout: 5_000 })
      expect(await name.inputValue()).toBe('The bank and its cards')
      // The service is back: the same words are sent once more, and the dialog goes
      await name.press('Enter')
      await done.click()
      await dialog.waitFor({ state: 'detached', timeout: 5_000 })
      expect(await page.evaluate(() => (window as unknown as PhasesPage).stored().map((phase) => phase.name))).toEqual(['Sprint 1', 'The bank and its cards', 'Later'])
    })
  }, 60_000)

  test('who was told that a name is not stored, and presses Done again, is done', async () => {
    await fixture.open(async (page) => {
      const dialog = page.locator('[data-settings-dialog="phases"]')
      await page.evaluate(() => { (window as unknown as PhasesPage).refused = 1 })
      await page.locator('[data-phase-name="two"]').fill('The bank and its cards')
      await page.locator('[data-phases-done]').click()
      await dialog.getByRole('alert').waitFor({ timeout: 5_000 })
      await page.locator('[data-phases-done]').click()
      await dialog.waitFor({ state: 'detached', timeout: 5_000 })
    })
  }, 60_000)

  test('a phase that is moved twice goes two places', async () => {
    await fixture.open(async (page) => {
      await page.locator('[data-phase-down="one"]').click()
      await page.locator('[data-phase-down="one"]').click()
      await page.waitForFunction(() => (window as unknown as PhasesPage).changes.length > 1)
      expect(await changes(page)).toEqual([{ position: 1 }, { position: 2 }])
      await isUnlocked(page)
      expect(await page.locator('[data-phase-row]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-phase-row')))).toEqual(['two', 'three', 'one'])
    })
  }, 60_000)

  test('the answer to an earlier question does not replace the one to a later question', async () => {
    await fixture.open(async (page) => {
      const name = page.locator('[data-phase-name="one"]')
      await name.waitFor()
      await page.evaluate(() => {
        const it = window as unknown as PhasesPage
        it.slowReads = [700, 20]
        it.colleague('one', { name: 'Old' })
        it.colleague('one', { name: 'New' })
      })
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-phase-name="one"]')!.value === 'New')
      await page.waitForTimeout(1_000)
      expect(await name.inputValue()).toBe('New')
    })
  }, 60_000)

  test('two changes of one field, one right after the other, are of the same person: nobody is asked', async () => {
    await fixture.open(async (page) => {
      const name = page.locator('[data-phase-name="two"]')
      await name.fill('Till')
      await name.press('Enter')
      await name.fill('Tills')
      await name.press('Enter')
      await page.waitForFunction(() => (window as unknown as PhasesPage).changes.length > 1)
      await isUnlocked(page)
      expect(await changes(page)).toEqual([
        { name: 'Till', was: { name: 'Sprint 2' } },
        { name: 'Tills', was: { name: 'Till' } },
      ])
      expect(await name.inputValue()).toBe('Tills')
      expect(await page.locator('[data-saved-meanwhile]').count()).toBe(0)
    })
  }, 60_000)

  test('a name that a colleague changed first is said, and Enter puts the typed one in its place; a day too', async () => {
    await fixture.open(async (page) => {
      const told = page.locator('[data-phase-row="two"] [data-saved-meanwhile]')
      for (const [field, theirs, mine, says] of [
        ['name', 'Payment', 'Till', 'Payment'],
        ['start', '2027-01-12', '2027-01-15', 'Jan 12, 2027'],
      ] as const) {
        const input = page.locator(`[data-phase-${field}="two"]`)
        await input.fill(mine)
        await page.evaluate(([at, to]) => (window as unknown as PhasesPage).colleague('two', at === 'name' ? { name: to } : { startDate: to }, false), [field, theirs])
        await input.press('Enter')
        await told.waitFor()
        expect(await told.innerText()).toContain(says)
        expect(await input.inputValue()).toBe(mine)
        await isUnlocked(page)
        await input.press('Enter')
        await told.waitFor({ state: 'detached' })
      }
      await isUnlocked(page)
      expect(await page.evaluate(() => (window as unknown as PhasesPage).stored()[1])).toMatchObject({ name: 'Till', startDate: '2027-01-15' })
    })
  }, 60_000)

  test('a note keeps the lines of both, also when the page has not heard of the other one', async () => {
    for (const isHeard of [true, false]) {
      await fixture.open(async (page) => {
        const note = page.locator('[data-phase-note="two"]')
        await note.fill('The bank first\nThen the till')
        await page.evaluate((heard) => (window as unknown as PhasesPage).colleague('two', { note: 'The bank first\nNot before February' }, heard), isHeard)
        await page.waitForTimeout(500)
        expect(await note.inputValue()).toBe('The bank first\nThen the till')
        await note.blur()
        await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('[data-phase-note="two"]')!.value.includes('February'))
        expect(await note.inputValue()).toBe('The bank first\nNot before February\nThen the till')
        expect(await page.evaluate(() => (window as unknown as PhasesPage).stored()[1]!.note)).toBe('The bank first\nNot before February\nThen the till')
        expect(await page.locator('[role="alert"]').count()).toBe(0)
      })
    }
  }, 60_000)

  test('the words of a note whose phase a colleague deletes are there to copy; a note that is stored is not lost', async () => {
    await fixture.open(async (page) => {
      const note = page.locator('[data-phase-note="three"]')
      await note.fill('Ask the bank')
      await note.blur()
      await page.waitForFunction(() => (window as unknown as PhasesPage).changes.length > 0)
      await isUnlocked(page)
      await page.locator('[data-phase-note="two"]').fill('The bank first, and then the shops')
      await page.evaluate(() => {
        ;(window as unknown as PhasesPage).colleague('three', null)
        ;(window as unknown as PhasesPage).colleague('two', null)
      })
      await page.locator('[data-phase-lost="two"]').waitFor()
      expect(await page.locator('[data-phase-lost]').count()).toBe(1)
      expect(await page.locator('[data-phase-lost="two"]').innerText()).toContain('Sprint 2')
      expect(await page.locator('[data-phase-lost="two"] [data-kept-words]').innerText()).toBe('The bank first, and then the shops')
    })
  }, 60_000)
})
