/**
 * What somebody writes while their new chat is still being made (typed-ahead.ts), in Chromium with real key presses.
 * The page has the box of the chat before and the box of the new one; a test says when the new chat is made and when
 * its box is there.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'

const PAGE = `<!doctype html><html><body>
  <div id="old" contenteditable="true">before </div><div id="new" contenteditable="true"></div><input id="search">
  <button id="nothing">Nothing</button><div role="dialog" id="dialog" hidden><input id="in-dialog"></div>
</body></html>`

/** The module as a page loads it, with its exports on `window`; `box()` is what the message box does with the words. */
async function script(): Promise<string> {
  const entry = join(import.meta.dir, 'typed-ahead.entry.ts')
  const built = await Bun.build({
    entrypoints: [entry],
    target: 'browser',
    format: 'iife',
    plugins: [{
      name: 'entry',
      setup(build) {
        build.onResolve({ filter: /typed-ahead\.entry\.ts$/ }, () => ({ path: entry, namespace: 'entry' }))
        build.onLoad({ filter: /.*/, namespace: 'entry' }, () => ({
          loader: 'ts',
          contents: `
            import * as ahead from ${JSON.stringify(join(import.meta.dir, '../typed-ahead.ts'))}
            import { installFocusWhileTyping } from ${JSON.stringify(join(import.meta.dir, '../../../../../../../ui/src/lib/focus-soon.ts'))}
            installFocusWhileTyping()
            Object.assign(window, ahead, {
              got: [], kept: [], keep: (id, text) => window.kept.push([id, text]),
              box: (sessionId) => ahead.takeTypedAhead(sessionId, () => document.activeElement === document.getElementById('new'), ({ files, ...words }) => {
                window.got.push({ ...words, files: files.map(file => file.name) })
                if (!words.focused) return
                document.getElementById('new').focus()
                document.execCommand('insertText', false, words.text)
              }),
            })`,
        }))
      },
    }],
  })
  if (!built.success) throw new AggregateError(built.logs, 'typed-ahead.ts did not build')
  return built.outputs[0]!.text()
}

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
if (typeof browser === 'string') console.warn(`[typed-ahead.browser.test] skipped: Chromium is not installed (${browser})`)
const code = typeof browser === 'string' ? '' : await script()

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('what is written while a new chat is being made', () => {
  async function onPage(run: (page: Page) => Promise<void>, options?: BrowserContextOptions): Promise<void> {
    const context = await (browser as Browser).newContext(options)
    try {
      const page = await context.newPage()
      await page.setContent(PAGE)
      await page.addScriptTag({ content: code })
      await run(page)
    } finally {
      await context.close()
    }
  }

  /** What stands where, and what has the focus */
  const look = (page: Page) => page.evaluate(() => ({
    old: document.getElementById('old')!.innerText.trim(),
    new: document.getElementById('new')!.innerText.trim(),
    focus: document.activeElement!.id || document.activeElement!.tagName,
    fields: document.querySelectorAll('[data-typed-ahead]').length,
  }))

  /** Time for what a page does by itself */
  const later = (page: Page, ms: number) => page.evaluate((wait) => new Promise(done => setTimeout(done, wait)), ms)

  /** The shortcut, pressed while `id` has the focus */
  async function askedFrom(page: Page, id: string): Promise<void> {
    await page.keyboard.press('Alt+n')
    await page.evaluate(`document.getElementById('${id}').focus(); startTypingAhead('Message', keep)`)
  }

  test('stands whole in the new chat and not in the one before, and the next letters follow it', async () => {
    for (const from of ['old', 'nothing']) {
      await onPage(async (page) => {
        await askedFrom(page, from)
        await page.keyboard.type('Please sax')
        await page.keyboard.press('Backspace')
        await page.evaluate(`chatIsMade('b')`)
        await page.keyboard.type('y hello')
        await page.evaluate(`box('b')`)
        await page.keyboard.type(' to all')
        expect(await look(page)).toEqual({ old: 'before', new: 'Please say hello to all', focus: 'new', fields: 0 })
      })
    }
  }, 60_000)

  test('gives the box the focus when nothing was written', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      await page.evaluate(`chatIsMade('b'); box('b')`)
      await page.keyboard.type('hello')
      expect(await look(page)).toEqual({ old: 'before', new: 'hello', focus: 'new', fields: 0 })
    })
  }, 60_000)

  test('goes to no other chat, and to the last one when two were asked for', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      await page.keyboard.type('for the ')
      await page.evaluate(`box('a'); startTypingAhead('Message', keep)`)
      await page.keyboard.type('last')
      await page.evaluate(`chatIsMade('b'); box('b')`)
      expect((await look(page)).new).toBe('')
      await page.evaluate(`chatIsMade('c'); box('a'); box('c')`)
      expect(await look(page)).toEqual({ old: 'before', new: 'for the last', focus: 'new', fields: 0 })
    })
  }, 60_000)

  test('Enter sends nothing and breaks no line, Shift+Enter breaks one, and the caret is where it was', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      await page.keyboard.type('one')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type('two')
      await page.keyboard.press('ArrowLeft')
      await page.evaluate(`chatIsMade('b'); box('b')`)
      expect(await page.evaluate<unknown>('got')).toEqual([{ text: 'one\ntwo', caret: 6, files: [], longTexts: [], focused: true }])
    })
  }, 60_000)

  test('goes back to where the person was when no chat could be made', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      await page.evaluate(`getSelection().selectAllChildren(document.getElementById('old')); getSelection().collapseToEnd(); document.querySelector('[data-typed-ahead]').focus()`)
      await page.keyboard.type('my words')
      await page.evaluate(`chatIsMade(null)`)
      const after = await look(page)
      expect(after.old).toContain('my words')
      expect(after).toMatchObject({ new: '', focus: 'old', fields: 0 })
    })
  }, 60_000)

  test('becomes the draft of the new chat when that is not shown', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      await page.keyboard.type('later')
      await page.evaluate(`chatIsMade('b')`)
      await later(page, 1_700)
      expect(await page.evaluate<unknown>('kept')).toEqual([['b', 'later']])
      // and nothing is left once it is over
      await page.evaluate(`box('b')`)
      expect(await page.evaluate<unknown>('got.length')).toBe(0)
      expect((await look(page)).fields).toBe(0)
    })
  }, 60_000)

  test('whoever goes elsewhere stays there: with words they come without the focus, without words nothing is left', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      await page.keyboard.type('half')
      await page.click('#search')
      await later(page, 40)
      await page.keyboard.type('find')
      await page.evaluate(`chatIsMade('b'); box('b')`)
      expect(await page.evaluate<unknown>('got')).toEqual([{ text: 'half', caret: 4, files: [], longTexts: [], focused: false }])
      expect(await look(page)).toMatchObject({ focus: 'search', fields: 0 })
      await askedFrom(page, 'old')
      await page.click('#search')
      await later(page, 40)
      expect(await page.evaluate<unknown>('isTypingAhead()')).toBe(false)
    })
  }, 60_000)

  test('gives the words at once to a box that the person is in already', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      await page.keyboard.type('first')
      await page.evaluate(`document.querySelector('[data-typed-ahead]').blur(); getSelection().setPosition(document.getElementById('new'), 0); chatIsMade('b'); box('b')`)
      expect(await page.evaluate<unknown>('got')).toEqual([{ text: 'first', caret: 5, files: [], longTexts: [], focused: false }])
      expect(await look(page)).toMatchObject({ focus: 'new', fields: 0 })
    })
  }, 60_000)

  test('takes a pasted picture and a long text along, and a short one as words', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      await page.evaluate(() => {
        const paste = (data: DataTransfer) => document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        const picture = new DataTransfer()
        picture.items.add(new File(['x'], 'screen.png', { type: 'image/png' }))
        const long = new DataTransfer()
        long.setData('text/plain', 'line\n'.repeat(101))
        const short = new DataTransfer()
        short.setData('text/plain', 'short')
        Object.assign(window, { taken: [picture, long, short].map(one => !paste(one)) })
      })
      // The browser writes the short one itself
      expect(await page.evaluate<unknown>('taken')).toEqual([true, true, false])
      await page.evaluate(`chatIsMade('b'); box('b')`)
      expect(await page.evaluate<unknown>('got')).toEqual([{ text: '', caret: 0, files: ['screen.png'], longTexts: ['line\n'.repeat(101)], focused: true }])
    })
  }, 60_000)

  test('waits for the word that is being composed', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      const keyboard = await page.context().newCDPSession(page)
      await keyboard.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
      await page.evaluate(`chatIsMade('b'); box('b')`)
      expect((await look(page)).fields).toBe(1)
      // However long the word takes
      await later(page, 1_700)
      await keyboard.send('Input.insertText', { text: '日本' })
      await later(page, 40)
      expect(await look(page)).toEqual({ old: 'before', new: '日本', focus: 'new', fields: 0 })
    })
  }, 60_000)

  test('leaves the focus alone on a touch screen', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'old')
      expect(await look(page)).toMatchObject({ focus: 'old', fields: 0 })
    }, { hasTouch: true, isMobile: true })
  }, 60_000)

  test('asked for in a menu that gives the focus back as it closes, and in a dialog that is still open for a moment', async () => {
    await onPage(async (page) => {
      await askedFrom(page, 'nothing')
      // The new chat is there before the menu has closed, which holds the focus for another moment
      await page.evaluate(() => {
        const menu = document.getElementById('nothing')!
        const hold = ({ target }: FocusEvent) => { if (target !== menu) menu.focus() }
        document.addEventListener('focusin', hold)
        setTimeout(() => document.removeEventListener('focusin', hold), 80)
        menu.focus()
      })
      await page.evaluate(`chatIsMade('b'); box('b')`)
      expect(await look(page)).toMatchObject({ focus: 'nothing', fields: 1 })
      await later(page, 120)
      await page.keyboard.type('by the menu')
      expect(await look(page)).toMatchObject({ new: 'by the menu', focus: 'new', fields: 0 })
    })
    await onPage(async (page) => {
      await page.evaluate(`document.getElementById('dialog').hidden = false`)
      await askedFrom(page, 'in-dialog')
      expect(await look(page)).toMatchObject({ focus: 'in-dialog', fields: 1 })
      await page.evaluate(`document.getElementById('dialog').hidden = true; document.getElementById('old').focus()`)
      await later(page, 60)
      await page.keyboard.type('by the search')
      await page.evaluate(`chatIsMade('b'); box('b')`)
      expect(await look(page)).toEqual({ old: 'before', new: 'by the search', focus: 'new', fields: 0 })
    })
  }, 60_000)

  test('never fights with what keeps the focus: a dialog that stays open', async () => {
    await onPage(async (page) => {
      await page.evaluate(`document.getElementById('dialog').hidden = false`)
      await askedFrom(page, 'in-dialog')
      await later(page, 700)
      expect(await look(page)).toMatchObject({ focus: 'in-dialog', fields: 0 })
      expect(await page.evaluate<unknown>('isTypingAhead()')).toBe(false)
    })
  }, 60_000)
})
