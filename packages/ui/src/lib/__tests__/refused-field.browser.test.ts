/**
 * Where the keyboard stands after a press that is refused (refused-field.ts), in the three engines where they are there.
 *
 * Needs a browser (`npx playwright install`), or those of a container at `NEXGILE_BROWSER_AT=ws://…`; without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const AT = process.env.NEXGILE_BROWSER_AT
const built = await Bun.build({ entrypoints: [join(import.meta.dir, 'fixtures/refused-field-entry.ts')], target: 'browser', format: 'iife' })
const CODE = await built.outputs[0]!.text()

const STYLE = '* { box-sizing: border-box } body { margin: 0; font: 16px/20px sans-serif } button, input, select, textarea { display: block; height: 30px; margin: 0; width: 160px } .far { height: 900px }'
/** `mark(name, words)`: the field is refused, as a form of ours draws it. `later`: the service answers after 60 ms. */
const HELPS = `const by = (id) => document.getElementById(id)
  const mark = (id, words) => { by(id).setAttribute('aria-invalid', 'true'); by(id + '-error').textContent = words }
  const clear = (id) => { by(id).removeAttribute('aria-invalid'); by(id + '-error').textContent = '' }
  const later = (does, after = 60) => setTimeout(does, after)
  const sent = (does) => by('form').addEventListener('submit', (event) => { event.preventDefault(); does() })`
const field = (id: string, tag = 'input', more = '') => `<label for="${id}">${id}</label><${tag} id="${id}" aria-describedby="${id}-hint ${id}-error" ${more}>${tag === 'input' ? '' : `</${tag}>`}<p id="${id}-hint">Short.</p><p id="${id}-error"></p>`
/** The button stands far below the two fields: neither they nor their words are in the window of 400 pixels when it is pressed. */
const FORM = `<form id="form" novalidate>${field('title')}${field('name')}<div class="far"></div><button id="save">Save</button><button id="other" type="button">Other</button></form>`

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
  if (typeof browser === 'string') console.warn(`[refused-field.browser.test] ${engine} skipped: ${browser}`)

  afterAll(async () => {
    if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
  })

  describe.skipIf(typeof browser === 'string')(`a press that is refused, ${engine}`, () => {
    async function on(body: string, script: string, does: (page: Page) => Promise<void>, isThere = true): Promise<void> {
      const page = await (browser as Browser).newPage({ viewport: { width: 500, height: 400 } })
      const html = `<!doctype html><html><head><style>${STYLE}</style></head><body>${body}<script>${isThere ? CODE : ''}\n${HELPS}\n${script}</script></body></html>`
      try {
        await page.route('http://made-up.test/**', (route) => route.fulfill({ contentType: 'text/html', body: html }))
        await page.goto('http://made-up.test/form')
        await does(page)
      } finally {
        await page.close()
      }
    }
    /** Once the answer of the service is there, and what follows it is drawn. */
    const standsAt = async (page: Page, after = 250): Promise<string> => {
      await page.waitForTimeout(after)
      return page.evaluate(() => document.activeElement?.id ?? '')
    }
    const isSeen = (page: Page, id: string) => page.evaluate((one) => {
      const { top, bottom } = document.getElementById(one)!.getBoundingClientRect()
      // a browser scrolls by whole pixels
      return bottom > top && top > -1 && bottom < innerHeight + 1
    }, id)
    const TAKEN = `sent(() => { clear('name'); later(() => mark('name', 'That name is taken.')) })`

    test('without it the keyboard stays on the button, and the words are outside the window: which is what this is for', async () => {
      await on(FORM, TAKEN, async (page) => {
        await page.focus('#save')
        await page.keyboard.press('Enter')
        expect(await standsAt(page)).toBe('save')
        expect(await isSeen(page, 'name-error')).toBe(false)
      }, false)
    })

    test('what the service refuses a moment later gets the keyboard, and its words come into view', async () => {
      await on(FORM, TAKEN, async (page) => {
        await page.focus('#save')
        for (const how of ['Enter', 'Space'] as const) {
          await page.focus('#save')
          await page.keyboard.press(how)
          expect([how, await standsAt(page)]).toEqual([how, 'name'])
          expect(await isSeen(page, 'name-error')).toBe(true)
        }
        await page.click('#save')
        expect(await standsAt(page)).toBe('name')
        // Enter in the field before it
        await page.focus('#title')
        await page.keyboard.press('Enter')
        expect(await standsAt(page)).toBe('name')
      })
    })

    test('of several the first one on the page, whichever is found first; and again when it is pressed again with nothing changed', async () => {
      await on(FORM, `sent(() => { mark('name', 'Write a name.'); mark('title', 'Write a title.') })`, async (page) => {
        for (let press = 0; press < 2; press++) {
          await page.click('#save')
          expect(await standsAt(page)).toBe('title')
        }
      })
    })

    test('the words stand above the bar with Save that stays at the foot of the window', async () => {
      const bar = `<form id="form" novalidate><div style="height: 300px"></div>${field('name')}<div class="far"></div><div style="position: sticky; bottom: 0; background: white; height: 60px"><button id="save">Save</button></div></form>`
      await on(bar, TAKEN, async (page) => {
        await page.focus('#save')
        await page.keyboard.press('Enter')
        expect(await standsAt(page)).toBe('name')
        const { words, above } = await page.evaluate(() => ({ words: document.getElementById('name-error')!.getBoundingClientRect().bottom, above: document.getElementById('save')!.getBoundingClientRect().top }))
        expect(words).toBeLessThanOrEqual(above)
      })
    })

    test('Enter in the field that is wrong: the keyboard stays, and the words are read out once, each time', async () => {
      await on(FORM, TAKEN, async (page) => {
        await page.evaluate(() => {
          const heard: string[] = []
          Object.assign(window, { heard })
          new MutationObserver(() => {
            const words = [...document.querySelectorAll('[data-fault-said]')].map((one) => one.textContent).join('')
            if (words !== '') heard.push(words)
          }).observe(document.body, { subtree: true, childList: true, characterData: true })
        })
        await page.focus('#name')
        for (let press = 1; press <= 2; press++) {
          await page.keyboard.press('Enter')
          expect(await standsAt(page, 1_300)).toBe('name')
          expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard.filter((one) => one === 'That name is taken.').length)).toBe(press)
          expect(await page.evaluate(() => document.querySelector('[data-fault-said]')!.textContent)).toBe('')
        }
      })
    })

    test('a box to tick, or one of two amounts: the words stand under its group, and they come into view and are read out like those of a field', async () => {
      const group = `<form id="form" novalidate><fieldset aria-describedby="price-error"><legend>Price</legend><input id="reads" aria-label="Reads"><input id="writes" aria-label="Writes"><div style="height: 250px"></div><p id="price-error"></p></fieldset><div class="far"></div><button id="save">Save</button></form>`
      await on(group, `sent(() => { by('reads').setAttribute('aria-invalid', 'true'); by('price-error').textContent = 'Write both amounts.' })`, async (page) => {
        await page.focus('#save')
        await page.keyboard.press('Enter')
        expect(await standsAt(page)).toBe('reads')
        expect([await isSeen(page, 'reads'), await isSeen(page, 'price-error')]).toEqual([true, true])
        await page.keyboard.press('Enter')
        expect(await page.evaluate(() => new Promise((heard) => { setTimeout(() => heard(document.querySelector('[data-fault-said]')!.textContent), 200) }))).toBe('Write both amounts.')
      })
    })

    test('a group higher than the window: the place of the keyboard is seen, and not the words without it', async () => {
      const group = `<form id="form" novalidate><div class="far"></div><fieldset id="roles" aria-describedby="roles-error"><legend>Who</legend><input id="one" type="checkbox" aria-label="One"><div class="far"></div><p id="roles-error"></p></fieldset><button id="save">Save</button></form>`
      await on(group, `sent(() => { by('roles').setAttribute('aria-invalid', 'true'); by('roles-error').textContent = 'Choose somebody.' })`, async (page) => {
        await page.focus('#save')
        await page.keyboard.press('Enter')
        expect(await standsAt(page)).toBe('one')
        expect(await isSeen(page, 'one')).toBe(true)
      })
    })

    test('a hint that turns into the fault is read out too, when Enter is pressed in the field', async () => {
      const own = `<form id="form" novalidate><input id="name" aria-label="Name" aria-describedby="name-hint"><p id="name-hint">At most 80 letters.</p></form>`
      await on(own, `sent(() => { by('name').setAttribute('aria-invalid', 'true'); by('name-hint').textContent = 'Write a name.' })`, async (page) => {
        await page.focus('#name')
        await page.keyboard.press('Enter')
        expect(await page.evaluate(() => new Promise((heard) => { setTimeout(() => heard(document.querySelector('[data-fault-said]')!.textContent), 200) }))).toBe('Write a name.')
      })
    })

    test('a form that locks its fields while it is sent: once they are unlocked, also when that is drawn later', async () => {
      const locks = (after: number) => `const lock = (is) => { for (const id of ['title', 'name', 'save']) by(id).disabled = is }
        sent(() => { clear('name'); lock(true); later(() => { mark('name', 'That name is taken.'); setTimeout(() => lock(false), ${after}) }) })`
      for (const after of [0, 120]) {
        await on(FORM, locks(after), async (page) => {
          await page.focus('#title')
          await page.keyboard.press('Enter')
          expect(await standsAt(page, 450)).toBe('name')
        })
      }
    })

    test('whoever has gone on is left alone: typing, a tick, the wheel, another page', async () => {
      const slow = TAKEN.replace("taken.'))", "taken.'), 300)")
      const goesOn: Array<[string, (page: Page) => Promise<void>, string]> = [
        ['types', async (page) => { await page.focus('#title'); await page.keyboard.type('x') }, 'title'],
        ['ticks a box', (page) => page.click('#box'), 'box'],
        ['turns the wheel', (page) => page.mouse.wheel(0, -50), 'save'],
        ['leaves', (page) => page.evaluate(() => history.pushState(null, '', '/elsewhere')), 'save'],
      ]
      for (const [what, does, stays] of goesOn) {
        await on(`<input type="checkbox" id="box">${FORM}`, slow, async (page) => {
          await page.focus('#save')
          await page.keyboard.press('Enter')
          await does(page)
          expect([what, await standsAt(page, 600)]).toEqual([what, stays])
        })
      }
    })

    test('where the page has led itself it stays: to a notice, or to a field that is not the first one', async () => {
      await on(`<div id="notice" tabindex="-1">Choose who decides.</div>${FORM}`, `sent(() => later(() => { mark('name', 'That name is taken.'); by('notice').focus() }))`, async (page) => {
        await page.click('#save')
        expect(await standsAt(page)).toBe('notice')
      })
      await on(FORM, `sent(() => later(() => { mark('title', 'Too long.'); mark('name', 'That name is taken.'); by('name').focus({ preventScroll: true }) }))`, async (page) => {
        await page.click('#save')
        expect(await standsAt(page)).toBe('name')
        expect(await isSeen(page, 'name-error')).toBe(true)
      })
    })

    test('what was not refused moves nothing: a new line that is still empty, a part that opens, a field of another form, Enter in a long text', async () => {
      await on(`${FORM}${field('beside')}<button id="opens" aria-expanded="false">More</button>${field('text', 'textarea')}`, `
        by('other').addEventListener('click', () => { const line = document.createElement('input'); line.setAttribute('aria-invalid', 'true'); by('form').append(line) })
        by('opens').addEventListener('click', () => mark('beside', 'Write something.'))
        by('text').addEventListener('keydown', () => later(() => mark('beside', 'Write something.')))`, async (page) => {
        for (const button of ['#other', '#opens']) {
          await page.click(button)
          expect(`#${await standsAt(page)}`).toBe(button)
        }
        await page.evaluate('clear("beside")')
        await page.focus('#text')
        await page.keyboard.press('Enter')
        expect(await standsAt(page)).toBe('text')
        await page.evaluate('clear("beside")')
        // that is how a long text is sent
        await page.keyboard.press('Control+Enter')
        expect(await standsAt(page)).toBe('beside')
      })
      await on(`${FORM}${field('beside')}`, `sent(() => later(() => mark('beside', 'Write something.')))`, async (page) => {
        await page.click('#save')
        expect(await standsAt(page)).toBe('save')
      })
    })

    test('a form that is at work keeps the mark of the press before, and nothing moves until it is answered', async () => {
      await on(FORM, `sent(() => { by('save').setAttribute('aria-disabled', 'true'); later(() => { clear('name'); by('save').removeAttribute('aria-disabled') }, 300) }); mark('name', 'That name is taken.')`, async (page) => {
        await page.click('#save')
        expect(await standsAt(page, 150)).toBe('save')
        expect(await standsAt(page, 400)).toBe('save')
      })
    })

    test('a window over the page: only its own fields, and it reads the words out itself. A group of choices leads to its first one', async () => {
      const over = `<dialog id="window"><form id="form" novalidate>${field('reason')}<fieldset id="places"><button type="button" id="place">A place</button></fieldset><button id="save">Save</button></form></dialog>`
      await on(`${field('title')}${over}`, `by('window').showModal(); mark('title', 'Write a title.'); sent(() => later(() => mark('reason', 'Say why.')))`, async (page) => {
        await page.click('#save')
        expect(await standsAt(page)).toBe('reason')
        await page.evaluate('clear("reason")')
        await page.focus('#reason')
        await page.keyboard.press('Enter')
        await page.waitForFunction(() => document.querySelector('#window > [data-fault-said]')?.textContent === 'Say why.')
        expect(await page.evaluate(() => document.querySelector('body > [data-fault-said]'))).toBeNull()
      })
      await on(`${field('title')}${over}`, `by('window').showModal(); sent(() => later(() => by('places').setAttribute('aria-invalid', 'true')))`, async (page) => {
        await page.click('#save')
        expect(await standsAt(page)).toBe('place')
      })
    })

    test('gone is gone', async () => {
      await on(FORM, TAKEN, async (page) => {
        await page.evaluate('over()')
        await page.click('#save')
        expect(await standsAt(page)).toBe('save')
      })
    })
  })
}
