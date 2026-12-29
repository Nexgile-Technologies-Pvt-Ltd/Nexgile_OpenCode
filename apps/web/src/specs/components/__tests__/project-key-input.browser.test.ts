/** The key of a project, typed with an input method that is on (Japanese, Chinese, Korean): each letter stands there once. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/project-key-input-entry.tsx'))

describe.skipIf(fixture.isMissing)('the field of a project key', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test.each([
    ['letters as they are', ['k', 'ka', 'kas'], 'kas', 'KAS'],
    ['wide letters', ['Ｋ', 'ＫＡ', 'ＫＡＳ'], 'ＫＡＳ', 'KAS'],
    ['more than fit', ['k', 'kasse'], 'kasse1234', 'KASSE1'],
    ['a word that is given up', ['k', 'ka'], '', ''],
  ])('an input method gives %s', async (_, steps, word, key) => {
    await fixture.open(async (page) => {
      const field = page.getByRole('textbox', { name: 'Key' })
      await field.focus()
      const system = await page.context().newCDPSession(page)
      for (const text of steps) {
        await system.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
        expect(await field.inputValue()).toBe(text)
      }
      if (word) await system.send('Input.insertText', { text: word })
      else await system.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      await page.waitForFunction((value) => document.querySelector('input')!.value === value, key)
      // the page is not asked about the half of a key
      expect((await page.locator('output').textContent())!.split(' ').every((told) => told === key)).toBe(true)
      await page.keyboard.type('x')
      await page.waitForFunction((value) => document.querySelector('input')!.value === value, `${key}X`.slice(0, 6))
    })
  })

  test('typed letters become capitals at once, and the page is told of each', async () => {
    await fixture.open(async (page) => {
      const field = page.getByRole('textbox', { name: 'Key' })
      await field.pressSequentially('ke y')
      await page.waitForFunction(() => document.querySelector('input')!.value === 'KEY')
      await field.press('Backspace')
      await page.waitForFunction(() => document.querySelector('output')!.textContent === 'K KE KE KEY KE')
    })
  })
})
