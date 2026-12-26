/**
 * What a person does next is about what they chose last, in Chromium on a busy machine: the question before a folder is
 * deleted is not taken for the one of the folder before, and Enter takes the first entry for the letters typed last, of the
 * people in a comment and of the commands in a message.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../shell/__tests__/fixtures/browser-page'
import type { NextChoicePage } from './fixtures/next-choice-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/next-choice-entry.tsx'))

describe.skipIf(fixture.isMissing)('the next choice', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)
  const folder = (page: Page, id: string) => page.locator(`[data-knowledge-folder="${id}"]`)
  const remove = (page: Page, name: string) => page.getByRole('button', { name: `Delete the folder ${name}` })
  const question = (page: Page) => page.locator('[data-knowledge-folder-form="delete"]')
  const drawn = (page: Page) => page.waitForTimeout(300)
  const deleted = (page: Page) => page.evaluate(() => (window as unknown as NextChoicePage).deleted)

  test('Delete asks about the folder chosen last, also right after another one was refused', async () => {
    await fixture.open(async (page) => {
      await folder(page, 'interviews').click()
      await remove(page, 'Interviews').click()
      await page.locator('[data-knowledge-folder-delete-confirm]').click()
      await page.locator('[data-knowledge-folder-error]').waitFor()

      await folder(page, 'pricing').click()
      // the question of the folder before is gone with it
      expect(await question(page).count()).toBe(0)
      await remove(page, 'Pricing').click()
      await drawn(page)
      expect(await question(page).innerText()).toContain('Pricing')
      expect(await page.locator('[data-knowledge-folder-error]').count()).toBe(0)
      await page.locator('[data-knowledge-folder-delete-confirm]').click()
      await folder(page, 'pricing').waitFor({ state: 'detached' })
      expect(await deleted(page)).toEqual(['Pricing'])
    })
  }, 60_000)

  test('a form does not come back with its folder, and a second press closes it', async () => {
    await fixture.open(async (page) => {
      await folder(page, 'interviews').click()
      await remove(page, 'Interviews').click()
      await question(page).waitFor()
      await folder(page, 'pricing').click()
      await drawn(page)
      await folder(page, 'interviews').click()
      await drawn(page)
      expect(await question(page).count()).toBe(0)
      await remove(page, 'Interviews').click()
      await question(page).waitFor()
      await remove(page, 'Interviews').click()
      await question(page).waitFor({ state: 'detached' })
      expect(await deleted(page)).toEqual([])
    })
  }, 60_000)

  test('in the settings of the organisation: the question opens at the folder under the mouse and goes with another choice', async () => {
    await fixture.open(async (page) => {
      await page.goto(`${page.url()}#popover`)
      await page.reload()
      const asked = page.getByRole('dialog', { name: 'Delete' })
      await folder(page, 'interviews').click()
      await remove(page, 'Interviews').click()
      await asked.waitFor()
      await folder(page, 'pricing').click()
      await asked.waitFor({ state: 'hidden' })
      await remove(page, 'Pricing').click()
      await drawn(page)
      expect(await asked.innerText()).toContain('Pricing')
      // the mouse is enough: the folder need not be the one that is shown
      await page.keyboard.press('Escape')
      await asked.waitFor({ state: 'hidden' })
      await folder(page, 'interviews').hover()
      await remove(page, 'Interviews').click()
      await drawn(page)
      expect(await asked.innerText()).toContain('Interviews')
      expect(await folder(page, 'pricing').getAttribute('aria-selected')).toBe('true')
    })
  }, 60_000)

  test('Enter mentions the first person of the list for the letters typed last', async () => {
    await fixture.open(async (page) => {
      const box = page.locator('[data-comment-input]')
      await box.pressSequentially('Ask @an')
      await page.getByRole('option').nth(2).waitFor()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      // both keys before the page has drawn anything late
      await page.keyboard.press('t')
      await page.keyboard.press('Enter')
      expect(await box.inputValue()).toContain('@Antje Celik')
      await page.locator('[data-comment-send]').click()
      expect(await page.evaluate(() => (window as unknown as NextChoicePage).sent)).toHaveLength(1)
    })
  }, 60_000)

  test('Enter runs the first command of the list for the letters typed last; an arrow goes on from there', async () => {
    await fixture.open(async (page) => {
      const ran = () => page.evaluate(() => (window as unknown as NextChoicePage).commands)
      const message = page.getByRole('textbox', { name: 'Message' })
      const chosen = page.locator('[data-inline-menu] [data-selected="true"]')
      await message.pressSequentially('/pla')
      await chosen.waitFor()
      await page.keyboard.press('ArrowDown')
      expect(await chosen.innerText()).not.toMatch(/^plan$/)
      await page.keyboard.press('n')
      await page.keyboard.press('Enter')
      expect(await ran()).toEqual(['command:plan'])

      await message.fill('/pla')
      await chosen.waitFor()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('n')
      await page.keyboard.press('ArrowDown')
      await drawn(page)
      expect(await chosen.innerText()).toBe('plant')
      // the same letters again are a new list
      await page.keyboard.press('Backspace')
      expect(await chosen.innerText()).toBe('plan')
      await page.keyboard.press('Escape')
      expect(await ran()).toHaveLength(1)
    })
  }, 60_000)
})
