/**
 * Where the focus starts in a dialog with a choice (components/show-dialog.ts), in Chromium: on the option that is chosen,
 * also in a browser that starts on the first one, as Safari does. An arrow key goes on from there. And that Tab comes back into it
 * once the last button, which had the focus, is gone.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

/** A file as the page gets it, without what it takes from others and without its exports. */
const own = (file: string): string => new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, file), 'utf8')).replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '').replace(/^import .*$/gm, '')
/** The file with what says whether the focus is lost: what the shell remembers of a dialog that opened (`noteOpened`) has its own tests. */
const CODE = `const noteOpened = () => {}
${own('../../../../../packages/ui/src/lib/focus-soon.ts')}
${own('../components/show-dialog.ts')}`

const PAGE = `<!doctype html><html><body><dialog><div data-dialog-body tabindex="0">
  <label><input type="radio" name="place" id="top"> At the top</label>
  <label><input type="radio" name="place" id="folder"> In a folder</label>
  <label><input type="radio" name="place" id="end"> At the end</label>
  <label><input type="radio" name="other" id="other" checked> Another question</label>
</div><button id="save">Save</button></dialog><script>${CODE}</script></body></html>`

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
if (typeof browser === 'string') console.warn(`[show-dialog.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('where a dialog with a choice starts', () => {
  /** Opens the dialog after `before` and answers what has the focus. `first`: the browser starts on the first field, as Safari does. */
  async function start(before: string, first: boolean): Promise<string> {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      return await page.evaluate(`(() => {
        const dialog = document.querySelector('dialog')
        ${first ? "dialog.showModal = () => { HTMLDialogElement.prototype.showModal.call(dialog); dialog.querySelector('input, button').focus() }" : ''}
        ${before}
        showDialog(dialog)
        return document.activeElement.id
      })()`)
    } finally {
      await page.close()
    }
  }

  for (const first of [false, true]) {
    const who = first ? 'a browser that starts on the first field' : 'Chromium'
    test(`${who}: on the chosen option`, async () => {
      expect(await start("document.querySelector('#folder').checked = true", first)).toBe('folder')
    })

    test(`${who}: on the first option when none is chosen yet`, async () => {
      expect(await start('', first)).toBe('top')
    })

    test(`${who}: on a field before the options, and it stays there`, async () => {
      expect(await start("document.querySelector('#folder').checked = true; document.querySelector('[data-dialog-body]').insertAdjacentHTML('afterbegin', '<input id=name>')", first)).toBe('name')
    })
  }
})

describe.skipIf(typeof browser === 'string')('Tab in a dialog whose last button is gone', () => {
  const BUTTONS = `<!doctype html><html><body><button id="behind">Behind</button><dialog id="one"><a id="link" href="#x">A link</a><button id="off" disabled>Off</button><button id="close">Close</button><button id="create">Create</button></dialog>
    <dialog id="two"><button id="yes">Yes</button><button id="no">No</button></dialog><script>${CODE}
    const by = (id) => document.getElementById(id)
    // Safari: from where nothing follows, no Tab leads anywhere
    const asSafari = () => addEventListener('keydown', (event) => { if (event.key === 'Tab' && document.activeElement === document.body) event.preventDefault() })
    </script></body></html>`

  /** What has the focus after each of the keys. */
  async function walk(before: string, keys: readonly string[]): Promise<string[]> {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(BUTTONS)
      await page.evaluate(before)
      const seen: string[] = []
      for (const key of keys) {
        await page.keyboard.press(key)
        seen.push(await page.evaluate(() => new Promise<string>((resolve) => setTimeout(() => resolve(document.activeElement?.id || document.activeElement?.tagName || '')))))
      }
      return seen
    } finally {
      await page.close()
    }
  }
  const made = "showDialog(by('one')); by('create').focus(); by('create').remove();"

  test('Safari: it begins again with the first one, or backwards with the last, and goes on from there', async () => {
    expect(await walk(`asSafari(); ${made}`, ['Tab', 'Tab'])).toEqual(['link', 'close'])
    expect(await walk(`asSafari(); ${made}`, ['Shift+Tab', 'Shift+Tab'])).toEqual(['close', 'link'])
  })

  test('a choice between options: it begins on the one that is chosen, from both sides', async () => {
    const choice = `<label><input type="radio" name="way" id="a">A</label><label><input type="radio" name="way" id="b" checked>B</label><label><input type="radio" name="way" id="c">C</label>`
    const only = (rest: string) => `asSafari(); by('one').innerHTML = '${choice}${rest}<button id="create">Create</button>'; ${made}`
    expect(await walk(only('<button id="close">Close</button>'), ['Tab', 'ArrowDown'])).toEqual(['b', 'c'])
    expect(await walk(only(''), ['Shift+Tab'])).toEqual(['b'])
  })

  test('a browser that finds the next one by itself is left alone', async () => {
    // here it goes on behind the place of the button, and the link, the first of the dialog, comes after that
    expect(await walk(`${made} by('close').insertAdjacentHTML('afterend', '<button id="next">Next</button>')`, ['Tab'])).not.toEqual(['BODY'])
    expect(await walk("showDialog(by('one')); by('close').focus()", ['Tab', 'Tab'])).toEqual(['create', 'BODY'])
  })

  test('of two dialogs the one on top; once both are closed the page has its Tab again', async () => {
    const both = `asSafari(); ${made} showDialog(by('two')); by('no').focus(); by('no').remove();`
    expect(await walk(both, ['Tab'])).toEqual(['yes'])
    expect(await walk(`${both} by('two').close(); document.activeElement.blur()`, ['Tab'])).toEqual(['link'])
    expect(await walk(`${both} by('two').close(); by('one').close(); document.activeElement.blur()`, ['Tab', 'Tab'])).toEqual(['BODY', 'BODY'])
  })

  test('keys that go to another tab of the browser are left alone', async () => {
    expect(await walk(`asSafari(); ${made}`, ['Control+Tab'])).toEqual(['BODY'])
  })
})
