/**
 * A day that is typed half is not sent as "no day" (half-dates.ts), in the three engines where they are there.
 *
 * Needs a browser (`npx playwright install`), or those of a container at `NEXGILE_BROWSER_AT=ws://…`; without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const AT = process.env.NEXGILE_BROWSER_AT
const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/half-dates-entry.ts')], target: 'browser', format: 'iife' })
const CODE = await built.outputs[0]!.text()

const FORM = `<form id="form" novalidate>
  <label>Day <input type="date" name="day" id="day" value="2027-02-11" aria-describedby="hint"></label><p id="hint">Any day.</p>
  <label>Time <input type="time" name="time" id="time"></label>
  <label>Start <input type="datetime-local" name="start" id="start"></label>
  <label>Note <input name="note" id="note"></label>
  <button id="save">Save</button><button id="cancel" type="button">Cancel</button>
</form>
<label>Alone <input type="date" id="alone"></label><button id="other">Other</button>
<div style="overflow: hidden; height: 30px"><div role="gridcell"><input type="date" id="cell"></div></div>`

async function launch(engine: 'chromium' | 'firefox' | 'webkit'): Promise<Browser | string> {
  if (process.platform === 'win32' && !AT) return "Playwright's launch never connects under Bun on Windows"
  try {
    const playwright = await import('@playwright/test')
    return await (AT ? playwright[engine].connect(AT) : playwright[engine].launch())
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

for (const engine of ['chromium', 'firefox', 'webkit'] as const) {
  const browser = await launch(engine)
  if (typeof browser === 'string') console.warn(`[half-dates.browser.test] ${engine} skipped: ${browser}`)

  afterAll(async () => {
    if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
  })

  describe.skipIf(typeof browser === 'string')(`a day that is typed half, ${engine}`, () => {
    async function withForm(use: (page: Page) => Promise<void>): Promise<void> {
      const page = await (browser as Browser).newPage({ locale: 'en-US' })
      try {
        await page.setContent(`<!doctype html><html lang="en"><body>${FORM}</body></html>`)
        await page.addScriptTag({ content: CODE })
        await use(page)
      } finally {
        await page.close()
      }
    }
    /** From its first part on, as somebody does who comes with Tab. */
    const type = async (page: Page, id: string, keys: string) => {
      await page.evaluate((to) => { (document.activeElement as HTMLElement | null)?.blur(); document.getElementById(to)!.focus() }, id)
      if (engine !== 'webkit') return page.keyboard.type(keys)
      // the WebKit of Playwright has no parts to type into, as Safari on a Mac has them: what Safari says of such a field is put there by hand
      await page.evaluate(([of, whole]) => {
        const field = document.getElementById(of!) as HTMLInputElement
        const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!
        own.set!.call(field, whole)
        let badInput = whole === ''
        Object.defineProperty(field, 'validity', { configurable: true, get: () => ({ badInput }) })
        // a page that writes the field takes the parts away
        Object.defineProperty(field, 'value', { configurable: true, get: () => own.get!.call(field), set: (next: string) => { badInput = false; own.set!.call(field, next) } })
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }, [id, keys === '02282027' ? '2027-02-28' : ''])
    }
    const sent = (page: Page) => page.evaluate(() => (window as unknown as { sent: string[] }).sent)
    const now = (page: Page, id: string) =>
      page.evaluate((of) => {
        const field = document.getElementById(of) as HTMLInputElement
        return { value: field.value, wrong: field.getAttribute('aria-invalid'), by: field.getAttribute('aria-describedby'), words: [...document.querySelectorAll('.said')].map((one) => one.textContent), at: document.activeElement?.id }
      }, id)
    /** What the page does a drawing later. */
    const settled = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 20)))))

    test('a 31 February, and a day without its year, are not sent: the field says why and has the keyboard', async () => {
      for (const keys of ['02312027', '02']) {
        await withForm(async (page) => {
          await type(page, 'day', keys)
          // over a day that is there, a part that is emptied makes it half
          if (keys === '02' && engine !== 'webkit') await page.keyboard.press('Backspace')
          expect((await now(page, 'day')).value).toBe('')
          await page.click('#save')
          await settled(page)
          expect((await now(page, 'day')).at).toBe('day')
          const { wrong, by, words } = await now(page, 'day')
          expect({ wrong, words }).toEqual({ wrong: 'true', words: ['Not whole: day.'] })
          expect(by).toMatch(/^hint half-date-\d+-fault$/)
          expect(await sent(page)).toEqual([])
        })
      }
    }, 60_000)

    test('a form that the browser looks at first says it in the same words, and another fault of it stays with the browser', async () => {
      await withForm(async (page) => {
        await page.evaluate(() => { (document.getElementById('form') as HTMLFormElement).noValidate = false; (document.getElementById('day') as HTMLInputElement).min = '2000-01-01' })
        await type(page, 'day', '02312027')
        await page.click('#save')
        await settled(page)
        expect(await now(page, 'day')).toMatchObject({ wrong: 'true', words: ['Not whole: day.'], at: 'day' })
        // the year 27 lies before the first day that the form takes
        await page.evaluate(() => { (document.getElementById('day') as HTMLInputElement).value = '0027-02-03' })
        await page.click('#save')
        await settled(page)
        expect(await now(page, 'day')).toMatchObject({ wrong: 'true', words: ['Not whole: day.'], at: 'day' })
        await page.fill('#day', '1999-02-03')
        await page.click('#save')
        await settled(page)
        expect(await now(page, 'day')).toMatchObject({ wrong: null, words: [] })
        expect(await sent(page)).toEqual([])
        await page.fill('#day', '2027-02-28')
        await page.click('#save')
        expect(await sent(page)).toHaveLength(1)
      })
    }, 60_000)

    test('the sentence goes once the day is whole, and the form is sent with it', async () => {
      await withForm(async (page) => {
        await type(page, 'day', '02312027')
        await page.keyboard.press('Enter')
        await settled(page)
        expect((await now(page, 'day')).words).toEqual(['Not whole: day.'])
        await type(page, 'day', '02282027')
        expect(await now(page, 'day')).toMatchObject({ value: '2027-02-28', wrong: null, by: 'hint', words: [] })
        await page.click('#save')
        expect(await sent(page)).toEqual(['day=2027-02-28&time=&start=&note='])
      })
    }, 60_000)

    test.skipIf(engine === 'webkit')('what was typed stays in the field, and only the part that is wrong has to be typed again', async () => {
      await withForm(async (page) => {
        await type(page, 'day', '0231')
        await page.evaluate(() => (document.activeElement as HTMLElement).blur())
        expect(await page.evaluate(() => (window as unknown as { saysHalfDate(at: Element | null): boolean }).saysHalfDate(document.getElementById('day')))).toBe(true)
        await type(page, 'day', '')
        await page.keyboard.press('ArrowRight')
        await page.keyboard.type('28')
        expect(await now(page, 'day')).toMatchObject({ value: '2027-02-28', wrong: null, words: [] })
      })
    }, 60_000)

    test('a day that is emptied is no day, as ever', async () => {
      await withForm(async (page) => {
        await page.fill('#day', '')
        await page.click('#save')
        expect(await sent(page)).toEqual(['day=&time=&start=&note='])
      })
    }, 60_000)

    test('a year of two digits is refused, and one of five', async () => {
      for (const day of ['0027-02-03', '20271-02-03']) {
        await withForm(async (page) => {
          await page.evaluate((value) => { (document.getElementById('day') as HTMLInputElement).value = value }, day)
          await page.click('#save')
          expect(await now(page, 'day')).toMatchObject({ value: day, wrong: 'true', words: ['Not whole: day.'] })
          expect(await sent(page)).toEqual([])
        })
      }
    }, 60_000)

    test('a time, and a day with its time, say what they need', async () => {
      await withForm(async (page) => {
        await type(page, 'time', '08')
        await type(page, 'start', '02032027')
        await page.click('#save')
        expect((await now(page, 'time')).words).toEqual(['Not whole: time.', 'Not whole: both.'])
        await settled(page)
        expect((await now(page, 'time')).at).toBe('time')
        expect(await sent(page)).toEqual([])
      })
    }, 60_000)

    test('a field that nobody can write in, or sees, holds nothing up, and another button works', async () => {
      await withForm(async (page) => {
        await type(page, 'day', '02312027')
        await page.click('#cancel')
        expect((await now(page, 'day')).words).toEqual([])
        for (const off of ['day.disabled = true', 'day.disabled = false; day.readOnly = true', 'day.readOnly = false; day.parentElement.hidden = true']) {
          await page.evaluate(`{ const day = document.getElementById('day'); ${off} }`)
          await page.click('#save')
        }
        expect(await sent(page)).toHaveLength(3)
      })
    }, 60_000)

    test('a field that was folded away after somebody typed in it is unfolded', async () => {
      await withForm(async (page) => {
        await page.evaluate(() => {
          const line = document.getElementById('day')!.parentElement!
          line.insertAdjacentHTML('beforebegin', '<details id="fold" open><summary id="summary">When</summary></details>')
          document.getElementById('fold')!.append(line)
        })
        await type(page, 'day', '02312027')
        await page.click('#summary')
        expect(await page.evaluate(() => (document.getElementById('fold') as HTMLDetailsElement).open)).toBe(false)
        await page.click('#save')
        await settled(page)
        expect(await now(page, 'day')).toMatchObject({ wrong: 'true', words: ['Not whole: day.'], at: 'day' })
        expect(await page.locator('.said').isVisible()).toBe(true)
        expect(await sent(page)).toEqual([])
        // what the page hides together with its fold holds nothing up
        await page.evaluate(() => { const fold = document.getElementById('fold') as HTMLDetailsElement; fold.open = false; fold.hidden = true })
        await page.click('#save')
        expect(await sent(page)).toHaveLength(1)
      })
    }, 60_000)

    test('the mark of the form itself stays, and the sentence goes with its field', async () => {
      await withForm(async (page) => {
        await type(page, 'day', '02312027')
        await page.click('#save')
        await page.evaluate(() => document.getElementById('day')!.setAttribute('aria-invalid', 'true'))
        await type(page, 'day', '02282027')
        expect(await now(page, 'day')).toMatchObject({ wrong: 'true', words: [] })
        await type(page, 'day', '02312027')
        await page.click('#save')
        expect((await now(page, 'day')).words).toHaveLength(1)
        await page.evaluate(() => document.getElementById('day')!.remove())
        await settled(page)
        expect(await page.locator('.said').count()).toBe(0)
      })
    }, 60_000)

    test('what the form says of the empty text it was given is not said beside it, and comes back once the field is empty', async () => {
      await withForm(async (page) => {
        // as React does: the words come and go with the text, and the attributes are written only when they change
        await page.evaluate(() => {
          const field = document.getElementById('day') as HTMLInputElement
          const draw = () => {
            const isWrong = field.value === ''
            document.getElementById('day-error')?.remove()
            if (isWrong) document.getElementById('hint')!.insertAdjacentHTML('afterend', '<p id="day-error">Choose a day.</p>')
            if (field.dataset.wrong === String(isWrong)) return
            field.dataset.wrong = String(isWrong)
            field.setAttribute('aria-describedby', isWrong ? 'hint day-error' : 'hint')
            if (isWrong) field.setAttribute('aria-invalid', 'true')
            else field.removeAttribute('aria-invalid')
          }
          field.addEventListener('input', draw)
          field.addEventListener('blur', draw)
        })
        const seen = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('p:not([data-fault-said])')].filter((one) => one.checkVisibility()).map((one) => one.textContent))
        await type(page, 'day', '02312027')
        await page.click('#save')
        await settled(page)
        expect(await seen()).toEqual(['Not whole: day.', 'Any day.'])
        expect((await now(page, 'day')).by).toMatch(/^hint half-date-\d+-fault$/)
        await type(page, 'day', '02282027')
        await settled(page)
        expect(await seen()).toEqual(['Any day.'])
        expect(await now(page, 'day')).toMatchObject({ wrong: null, by: 'hint' })

        await type(page, 'day', '02312027')
        await page.click('#save')
        await settled(page)
        expect(await seen()).toEqual(['Not whole: day.', 'Any day.'])
        await page.fill('#day', '')
        await settled(page)
        expect(await seen()).toEqual(['Any day.', 'Choose a day.'])
        expect(await now(page, 'day')).toMatchObject({ wrong: 'true', by: 'hint day-error' })
      })
    }, 60_000)

    test('a form whose button is off says it when the field is left', async () => {
      await withForm(async (page) => {
        await page.evaluate(() => { (document.getElementById('save') as HTMLButtonElement).disabled = true })
        await type(page, 'day', '02312027')
        expect((await now(page, 'day')).words).toEqual([])
        await page.focus('#note')
        await settled(page)
        expect(await now(page, 'day')).toMatchObject({ wrong: 'true', words: ['Not whole: day.'], at: 'note' })
      })
    }, 60_000)

    test('in the cell of a table the sentence lies over the rows, below its field, and goes with the cell', async () => {
      await withForm(async (page) => {
        await type(page, 'cell', '0231')
        await page.evaluate(`saysHalfDate(document.getElementById('cell'))`)
        const places = await page.evaluate(() => ['#cell', '.over'].map((one) => { const { left, top, bottom, height } = document.querySelector(one)!.getBoundingClientRect(); return { left, top, bottom, height } }))
        expect(places[1]!.top - places[0]!.bottom).toBe(6)
        expect(places[1]!.left).toBe(places[0]!.left)
        expect(await page.evaluate(() => { const box = document.querySelector('.over')!.getBoundingClientRect(); return document.elementFromPoint(box.left + 5, box.bottom - 3)?.className })).toBe('said over')
        await page.evaluate(() => document.getElementById('cell')!.parentElement!.remove())
        expect(await page.locator('.said').count()).toBe(0)
      })
    }, 60_000)

    test('without a form the field says it when it is left, and whoever saves can ask; Escape empties it', async () => {
      await withForm(async (page) => {
        await type(page, 'alone', '0231')
        await page.focus('#other')
        await settled(page)
        expect((await now(page, 'alone')).words).toEqual(['Not whole: day.'])
        const ask = (what: string) => page.evaluate(`${what}(document.getElementById('alone'))`)
        expect(await ask('saysHalfDate')).toBe(true)
        expect((await now(page, 'alone')).words).toHaveLength(1)
        await ask('dropHalfDate')
        expect(await now(page, 'alone')).toMatchObject({ wrong: null, by: null, words: [] })
        expect(await page.evaluate(() => (document.getElementById('alone') as HTMLInputElement).validity.badInput)).toBe(false)
        expect(await ask('saysHalfDate')).toBe(false)
      })
    }, 60_000)
  })
}
