/**
 * A page that the browser translates (translated-page.ts): what React changes is seen, and what it takes away is gone,
 * instead of an error that ends the page. The translator here does what Chrome's does to the page, in both orders in
 * which a text can be exchanged for an element, and puts « » around the words.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test is skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { translate } from '@nexgile/ui/translator'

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
if (typeof browser === 'string') console.warn(`[translated-page.browser.test] skipped: Chromium is not installed (${browser})`)

const APP = `
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installTranslatedPage } from ${JSON.stringify(join(import.meta.dir, '../../../../packages/ui/src/lib/translated-page.ts'))}
if (!['#without', '#late'].includes(location.hash)) installTranslatedPage()
function App() {
  const [n, set] = useState(1)
  return h('main', null,
    h('button', { onClick: () => set(n + 1) }, 'Next'),
    h('p', { id: 'count' }, n, ' of 9 ', h('b', null, 'done'), n === 2 && ' Saving…', n >= 3 ? ' Saved' : null),
    h('p', { id: 'list' }, n >= 4 && 'First ', 'Last ', h('i', null, 'one')),
    h('p', { id: 'alone' }, 'Step ' + n),
    h('div', { id: 'code' }, h('p', null, 'Run ', h('code', null, 'bun step ' + n)), n >= 2 && h('div', { dir: 'ltr' }, h('pre', null, 'let n = ' + n)),
      h('pre', { className: 'p-1 font-mono' }, 'if (n)'), h('pre', { className: 'font-mono', dir: 'auto' }, 'A note'), h('pre', null, 'A text')),
    h('label', { id: 'typed' }, 'Type the name: ', h('span', { className: 'break-all font-mono' }, 'Orders'), h('bdi', { className: 'font-mono', dir: 'auto' }, 'of May')))
}
createRoot(document.getElementById('root')).render(h(App))
// as in the Console, where it comes after the first page
if (location.hash === '#late') setTimeout(() => { installTranslatedPage(); document.title = 'ready' }, 100)
`

describe.skipIf(typeof browser === 'string')('a page that the browser translates', () => {
  let folder = ''
  let app = ''
  beforeAll(async () => {
    // In the app's folder, so that React is found as the app finds it
    folder = mkdtempSync(join(import.meta.dir, '.translated-'))
    writeFileSync(join(folder, 'app.ts'), APP)
    const built = await Bun.build({ entrypoints: [join(folder, 'app.ts')], format: 'esm', target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })
    app = await built.outputs[0]!.text()
  })
  afterAll(async () => {
    if (folder) rmSync(folder, { recursive: true, force: true })
    if (typeof browser !== 'string') await browser.close()
  })

  async function opened(hash = '') {
    const page = await (browser as Browser).newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.name))
    await page.route('http://page.test/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><div id="root"></div></body>' }))
    await page.goto(`http://page.test/${hash}`)
    await page.addScriptTag({ type: 'module', content: app })
    await page.waitForSelector('#count')
    const said = async () => Object.fromEntries(await Promise.all(['count', 'list', 'alone'].map(async id => [id, ((await page.locator(`#${id}`).count()) ? await page.innerText(`#${id}`) : '(gone)').replace(/\s+/g, ' ').trim()])))
    return { page, errors, said, next: () => page.click('button') }
  }

  for (const insertFirst of [false, true]) {
    test(`shows what changes and drops what goes (${insertFirst ? 'the new element first, then the text out' : 'one for the other'})`, async () => {
      const { page, errors, said, next } = await opened()
      try {
        await page.evaluate(translate, insertFirst)
        expect(await said()).toEqual({ count: '«1»«of 9»«done»', list: '«Last»«one»', alone: '«Step 1»' })
        await next()
        expect(await said()).toEqual({ count: '«2»«of 9»«done»«Saving…»', list: '«Last»«one»', alone: '«Step 2»' })
        await next()
        expect(await said()).toEqual({ count: '«3»«of 9»«done»«Saved»', list: '«Last»«one»', alone: '«Step 3»' })
        await next()
        expect(await said()).toEqual({ count: '«4»«of 9»«done»«Saved»', list: '«First»«Last»«one»', alone: '«Step 4»' })
        expect(errors).toEqual([])
      } finally {
        await page.close()
      }
    })
  }

  test('code keeps its words, also code that comes later; what somebody wrote is translated', async () => {
    const { page, errors, next } = await opened()
    const code = async () => (await page.innerText('#code')).split('\n').map(line => line.trim()).filter(Boolean)
    try {
      await page.evaluate(translate, false)
      expect(await code()).toEqual(['«Run»bun step 1', 'if (n)', '«A note»', '«A text»'])
      await next()
      expect(await code()).toEqual(['«Run»bun step 2', 'let n = 2', 'if (n)', '«A note»', '«A text»'])
      await next()
      expect(await code()).toEqual(['«Run»bun step 3', 'let n = 3', 'if (n)', '«A note»', '«A text»'])
      expect(errors).toEqual([])
    } finally {
      await page.close()
    }
  })

  for (const hash of ['', '#late']) test(`a name that somebody has to type stays as it is${hash ? ', also when the page was drawn before' : ''}`, async () => {
    const { page, errors } = await opened(hash)
    try {
      if (hash) await page.waitForFunction(() => document.title === 'ready')
      await page.evaluate(translate, true)
      expect(await page.innerText('#typed')).toBe('«Type the name:»Orders«of May»')
      expect(errors).toEqual([])
    } finally {
      await page.close()
    }
  })

  test('changes nothing of the browser while nobody translates', async () => {
    const { page, said, next } = await opened()
    try {
      await next()
      expect(await said()).toEqual({ count: '2 of 9 done Saving…', list: 'Last one', alone: 'Step 2' })
      expect(await page.evaluate(() => [Node.prototype.removeChild, Node.prototype.insertBefore].every(f => String(f).includes('[native code]')))).toBe(true)
    } finally {
      await page.close()
    }
  })

  test('is needed: without it the page keeps the old number and ends with an error', async () => {
    const { page, errors, said, next } = await opened('#without')
    try {
      await page.evaluate(translate, false)
      await next()
      expect((await said()).count).toBe('«1»«of 9»«done»«Saving…»')
      await next()
      expect(errors).toContain('NotFoundError')
      expect((await said()).count).toBe('(gone)')
    } finally {
      await page.close()
    }
  })
})
