/**
 * The digits of other keyboards in the fields for numbers (usual-digits.ts), typed, pasted and chosen in an input method of Chromium, in a field
 * of the browser and in one of React.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { usualDigits } from '../usual-digits'

test('digits, points and signs of other keyboards are the usual ones, and nothing else changes', () => {
  expect(usualDigits('１２．５０')).toBe('12.50')
  expect(usualDigits('－１，２３４')).toBe('-1,234')
  expect(usualDigits('٣٫٥')).toBe('3.5')
  expect(usualDigits('۱۲۳۴۵۶۷۸۹۰')).toBe('1234567890')
  expect(usualDigits('०१२३ ৪৫ ๖๗')).toBe('0123 45 67')
  for (const same of ['12.50', '1 234,5', 'twelve', '', '十二', '½']) expect(usualDigits(same)).toBe(same)
})

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[usual-digits.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

const PAGE = `
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installUsualDigits } from '../usual-digits'
installUsualDigits()
window.told = []
function Fields() {
  const [amount, setAmount] = useState('')
  const [name, setName] = useState('')
  return h('div', null,
    h('input', { id: 'amount', inputMode: 'decimal', maxLength: 8, value: amount, onChange: (e) => { window.told.push(e.target.value); setAmount(e.target.value) } }),
    h('input', { id: 'code', inputMode: 'numeric', defaultValue: '' }),
    h('input', { id: 'number', type: 'number', step: 'any' }),
    h('input', { id: 'name', value: name, onChange: (e) => setName(e.target.value) }),
    h('output', null, amount))
}
createRoot(document.getElementById('root')).render(h(Fields))
`

describe.skipIf(typeof browser === 'string')('a number of another keyboard in a field', () => {
  test('is the usual one for the page at once, the caret stays, and a field for a name keeps what was written', async () => {
    const folder = mkdtempSync(join(import.meta.dir, '.usual-digits-'))
    const page = await (browser as Browser).newPage()
    try {
      writeFileSync(join(folder, 'page.tsx'), PAGE.replace("'../usual-digits'", "'../../usual-digits'"))
      const built = await Bun.build({ entrypoints: [join(folder, 'page.tsx')], format: 'esm', target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })
      await page.setContent('<div id="root"></div>')
      await page.addScriptTag({ type: 'module', content: await built.outputs[0]!.text() })
      const amount = page.locator('#amount')
      const told = () => page.evaluate(() => (window as unknown as { told: string[] }).told.splice(0))
      const shown = page.locator('output')

      // typed, as an Arabic keyboard does
      await amount.focus()
      await page.keyboard.type('١٢٫٥')
      expect(await amount.inputValue()).toBe('12.5')
      expect(await shown.textContent()).toBe('12.5')
      expect(await told()).toEqual(['1', '12', '12.', '12.5'])
      // in the middle: the caret stays behind the new sign
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.type('٣')
      await page.keyboard.type('4')
      expect(await amount.inputValue()).toBe('1234.5')

      // chosen in an input method: nothing is touched before the word is done
      await amount.fill('')
      const system = await page.context().newCDPSession(page)
      await system.send('Input.imeSetComposition', { text: '１２．５', selectionStart: 4, selectionEnd: 4 })
      expect(await amount.inputValue()).toBe('１２．５')
      await system.send('Input.insertText', { text: '１２．５' })
      expect(await amount.inputValue()).toBe('12.5')
      expect(await shown.textContent()).toBe('12.5')

      // a field that React does not hold, and one for a name
      await page.focus('#code')
      await page.keyboard.insertText('１２３４５６')
      expect(await page.inputValue('#code')).toBe('123456')
      await page.focus('#number')
      await page.keyboard.type('٣٥٫٥')
      expect(await page.inputValue('#number')).toBe('35.5')
      await page.focus('#name')
      await page.keyboard.insertText('第１課')
      expect(await page.inputValue('#name')).toBe('第１課')
    } finally {
      await page.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
