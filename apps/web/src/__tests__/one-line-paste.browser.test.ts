/**
 * Text of several lines or cells, pasted into a field of one line (one-line-paste.ts): its words stay apart, no tab that
 * nobody sees stays in it, and the page hears of it as of typed text. In every field an address that a mail program wrapped leads to the page
 * itself, and what a field reads out of the clipboard in its own way goes in as one step (paste-instead.ts). Signs that nobody sees stay out, and of
 * a key what stood around it (pasted-key.ts).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the second part is skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { oneLine } from '@nexgile/ui/one-line-paste'

describe('oneLine', () => {
  const KEY = 'k'.repeat(64)
  for (const [name, text, line] of [
    ['two lines', 'Save the basket\nShow the basket', 'Save the basket Show the basket'],
    ['two lines of Windows, the second one indented', 'Save the basket\r\n\tShow it', 'Save the basket Show it'],
    ['a cell of Excel', 'Save the basket\r\n', 'Save the basket'],
    ['two cells beside each other', 'SHOP-1\tSave the basket', 'SHOP-1 Save the basket'],
    ['empty lines around it', '\n\n  Save the basket \n', 'Save the basket'],
    ['line breaks of other programs', 'a\u2028b\u2029c\u0085d\ve', 'a b c d e'],
    ['a key that a mail broke in two', `${KEY}\n${KEY}\r\nend`, `${KEY}${KEY}end`],
    ['a long key and its name in two cells', `${KEY}\tmine`, `${KEY} mine`],
    ['nothing but breaks', '\r\n\t\n', ''],
    ['one line, with the spaces that somebody typed', '  Save  the basket ', '  Save  the basket '],
  ] as const) test(name, () => expect(oneLine(text)).toBe(line))

  test('a million spaces take no time', () => {
    const from = performance.now()
    expect(oneLine(`a${' '.repeat(1_000_000)}b\nc`)).toHaveLength(1_000_004)
    expect(performance.now() - from).toBeLessThan(1_000)
  })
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
if (typeof browser === 'string') console.warn(`[one-line-paste.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

describe.skipIf(typeof browser === 'string')('pasted into the fields of a browser', () => {
  test('a field that reads the clipboard in its own way gets that text, as one step of Undo, and what does not fit of it is counted', async () => {
    const entry = `import { putInstead } from '${join(import.meta.dir, '../../../../packages/ui/src/lib/paste-instead')}'\nimport { installOneLinePaste } from '${join(import.meta.dir, '../../../../packages/ui/src/lib/one-line-paste')}'\nimport { installCutPasteNotice } from '${join(import.meta.dir, '../../../../packages/ui/src/lib/cut-paste')}'
      document.getElementById('box').addEventListener('paste', (event) => putInstead(event, '| a | b |\\n| --- | --- |'))
      installCutPasteNotice((cut, max) => cut + ' of ' + max, '')
      installOneLinePaste()
      document.body.dataset.ready = ''`
    const built = await Bun.build({ entrypoints: ['paste-entry.js'], files: { 'paste-entry.js': entry }, format: 'esm', target: 'browser' })
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent('<input id="from" value="a b"><textarea id="box" maxlength="30">Look: </textarea>')
      await page.addScriptTag({ type: 'module', content: await built.outputs[0]!.text() })
      await page.waitForSelector('body[data-ready]')
      await page.focus('#from')
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('ControlOrMeta+c')
      await page.focus('#box')
      await page.evaluate(() => (document.getElementById('box') as HTMLTextAreaElement).setSelectionRange(6, 6))
      await page.keyboard.press('ControlOrMeta+v')
      expect(await page.inputValue('#box')).toBe('Look: | a | b |\n| --- | --- |')
      expect(await page.locator('[data-cut-paste]').count()).toBe(0)
      await page.keyboard.press('ControlOrMeta+v')
      expect(await page.inputValue('#box')).toHaveLength(30)
      await page.waitForSelector('[data-cut-paste]')
      expect(await page.locator('[data-cut-paste]').innerText()).toBe('22 of 30')
      await page.keyboard.press('ControlOrMeta+z')
      await page.keyboard.press('ControlOrMeta+z')
      expect(await page.inputValue('#box')).toBe('Look: ')
    } finally {
      await page.close()
    }
  }, 30_000)

  test('what was typed before a paste and after it is not taken back with it', async () => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../../../../packages/ui/src/lib/one-line-paste.ts')], format: 'esm', target: 'browser' })
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent('<textarea id="from">a\tb</textarea><input id="title"><textarea id="note"></textarea>')
      await page.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;installOneLinePaste()\ndocument.body.dataset.ready = ''` })
      await page.waitForSelector('body[data-ready]')
      const steps = async (field: string, text: string) => {
        await page.fill('#from', text)
        await page.focus('#from')
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('ControlOrMeta+c')
        await page.focus(field)
        await page.keyboard.type('Before ')
        await page.keyboard.press('ControlOrMeta+v')
        await page.keyboard.type(' after')
        const seen = [await page.inputValue(field)]
        for (let step = 0; step < 3; step++) {
          await page.keyboard.press('ControlOrMeta+z')
          seen.push(await page.inputValue(field))
        }
        return seen
      }
      expect(await steps('#title', 'a\tb')).toEqual(['Before a b after', 'Before a b', 'Before ', ''])
      const wrapped = `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://shop.test/terms')}&data=05%7C02%7Cmara%40shop.test%7C1&reserved=0`
      expect(await steps('#note', wrapped)).toEqual(['Before https://shop.test/terms after', 'Before https://shop.test/terms', 'Before ', ''])
    } finally {
      await page.close()
    }
  }, 30_000)

  test('a field of one line gets one line at the caret; every other field gets what the browser pastes', async () => {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../../../../packages/ui/src/lib/one-line-paste.ts'), join(import.meta.dir, '../../../../packages/ui/src/lib/cut-paste.ts')], format: 'esm', target: 'browser' })
    const [oneLinePaste, cutPaste] = await Promise.all(built.outputs.map((output) => output.text()))
    const page = await (browser as Browser).newPage({ viewport: { width: 800, height: 600 } })
    try {
      await page.setContent('<textarea id="from"></textarea><input id="title" value="Shop: ."><input id="mail" type="email"><input id="short" maxlength="8"><input id="secret" type="password"><input id="own"><textarea id="text"></textarea>')
      await page.evaluate(() => {
        document.getElementById('own')!.addEventListener('paste', (event) => event.preventDefault())
        document.addEventListener('input', (event) => { (event.target as HTMLElement).dataset.heard = 'yes' })
      })
      await page.addScriptTag({ type: 'module', content: `${cutPaste}\n;installCutPasteNotice((cut, max) => cut + ' of ' + max, '')` })
      await page.addScriptTag({ type: 'module', content: `${oneLinePaste}\n;installOneLinePaste()\ndocument.body.dataset.ready = ''` })
      await page.waitForSelector('body[data-ready]')
      const copy = async (text: string) => {
        await page.fill('#from', text)
        await page.focus('#from')
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('ControlOrMeta+c')
      }
      const paste = async (field: string) => {
        await page.focus(field)
        await page.keyboard.press('ControlOrMeta+v')
        return page.inputValue(field)
      }

      await copy('Save\tthe basket\nand show it\n')
      await page.focus('#title')
      await page.evaluate(() => (document.getElementById('title') as HTMLInputElement).setSelectionRange(6, 6))
      expect(await paste('#title')).toBe('Shop: Save the basket and show it.')
      expect(await page.getAttribute('#title', 'data-heard')).toBe('yes')
      await page.keyboard.press('ControlOrMeta+z')
      expect(await page.inputValue('#title')).toBe('Shop: .')
      expect(await paste('#own')).toBe('')
      expect(await paste('#text')).toBe('Save\tthe basket\nand show it\n')

      // what does not fit is counted in the line that is pasted
      expect(await paste('#short')).toBe('Save the')
      await page.waitForSelector('[data-cut-paste]')
      expect(await page.locator('[data-cut-paste]').innerText()).toBe('19 of 8')

      // an address of a mail program, in a field of one line and in one of several
      const wrapped = `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://shop.test/terms?v=2')}&data=05%7C02%7Cmara%40shop.test%7C1&reserved=0`
      await copy(`See ${wrapped} now\nplease`)
      await page.fill('#title', '')
      expect(await paste('#title')).toBe('See https://shop.test/terms?v=2 now please')
      await page.fill('#text', '')
      expect(await paste('#text')).toBe('See https://shop.test/terms?v=2 now\nplease')

      await copy('mara@shop.test\t\n')
      expect(await paste('#mail')).toBe('mara@shop.test')
      await copy('se cret\tword')
      expect(await paste('#secret')).toBe('se cret\tword')
    } finally {
      await page.close()
    }
  }, 30_000)

  test('signs that nobody sees stay out of every field of one line, and what stands around a key stays out of its field, which says so', async () => {
    const lib = join(import.meta.dir, '../../../../packages/ui/src/lib')
    const entry = `import { asSeen } from '${join(import.meta.dir, '../../../../packages/agent-spec/src/signs')}'
      import { KEY_FIELD } from '${lib}/key-field'\nimport { installOneLinePaste } from '${lib}/one-line-paste'\nimport { installCutPasteNotice } from '${lib}/cut-paste'
      for (const [name, value] of Object.entries(KEY_FIELD)) document.getElementById('key').setAttribute(name, String(value))
      installCutPasteNotice((cut, max) => cut + ' of ' + max, '', (left) => 'Without ' + left.map((one) => one ?? 'a blank').join(' and '))
      installOneLinePaste(asSeen)
      document.body.dataset.ready = ''`
    const built = await Bun.build({ entrypoints: ['signs-entry.js'], files: { 'signs-entry.js': entry }, format: 'esm', target: 'browser' })
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent('<textarea id="from"></textarea><input id="title"><input id="key" type="password" maxlength="40"><input id="password" type="password"><input id="server" inputmode="url"><input id="person" type="email"><textarea id="text"></textarea>')
      await page.addScriptTag({ type: 'module', content: await built.outputs[0]!.text() })
      await page.waitForSelector('body[data-ready]')
      const pasted = async (field: string, text: string) => {
        await page.fill('#from', text)
        await page.focus('#from')
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('ControlOrMeta+c')
        await page.fill(field, '')
        await page.focus(field)
        await page.keyboard.press('ControlOrMeta+v')
        return page.inputValue(field)
      }
      const notice = page.locator('[data-cut-paste]')

      // out of a chat, a web page, a PDF, and the window of a certificate in Windows
      expect(await pasted('#title', '\u200bNorth\u00a0wind\u2060 \u00adLtd\ufeff')).toBe('North wind Ltd')
      expect(await pasted('#title', '\u200e5f 3a 91')).toBe('5f 3a 91')
      expect(await pasted('#title', '\u05e9\u05dc\u05d5\u05dd\u200f \u0e20\u0e32\u200b\u0e29\u0e32')).toBe('\u05e9\u05dc\u05d5\u05dd \u0e20\u0e32\u0e29\u0e32')
      // what belongs to a word or a picture stays
      for (const name of ['\u0639\u0644\u06cc\u200c\u0631\u0636\u0627', '\u{1f469}\u200d\u{1f4bb} Team']) expect(await pasted('#title', name)).toBe(name)
      // a text of several lines is the person's own
      expect(await pasted('#text', 'a\u200bb')).toBe('a\u200bb')
      await page.waitForTimeout(50)
      expect(await notice.count()).toBe(0)

      // an address out of a sentence, and one out of a mail program
      expect(await pasted('#server', '(https://tools.shop.test/mcp\u200b).\n')).toBe('https://tools.shop.test/mcp')
      expect(await pasted('#person', 'Fischer, Lena <lena@shop.test>;')).toBe('lena@shop.test')
      expect(await pasted('#title', '(https://tools.shop.test/mcp).')).toBe('(https://tools.shop.test/mcp).')

      expect(await pasted('#key', 'sk-made-up\u200b\n')).toBe('sk-made-up')
      await page.waitForTimeout(50)
      expect(await notice.count()).toBe(0)
      expect(await pasted('#key', 'SHOP_KEY="Bearer sk-made-up" ')).toBe('sk-made-up')
      expect(await notice.innerText()).toBe('Without a blank and SHOP_KEY= and "\u2026" and Bearer')
      await page.keyboard.type('1')
      expect(await notice.count()).toBe(0)
      // it can be looked at while it is entered
      await page.evaluate(() => { (document.getElementById('key') as HTMLInputElement).type = 'text' })
      expect(await pasted('#key', "'sk-made-up'")).toBe('sk-made-up')
      // that it does not fit is said first
      expect(await pasted('#key', `"${'k'.repeat(50)}"`)).toBe('k'.repeat(40))
      expect(await notice.innerText()).toBe('10 of 40')
      // the password of an account is what somebody thought of
      expect(await pasted('#password', '"Bearer x" ')).toBe('"Bearer x" ')
    } finally {
      await page.close()
    }
  }, 30_000)
})
