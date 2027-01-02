/**
 * Where the sentence that answers a press stands after it (answer-in-sight.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const CODE = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '..', 'answer-in-sight.ts'), 'utf8')).replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '')

const STYLE = `* { box-sizing: border-box } body { margin: 0; font: 16px/20px sans-serif } button, input { display: block; height: 30px; margin: 0; width: 120px }
  .far { height: 1000px } .box { height: 300px; overflow: auto } .heard { position: absolute; width: 1px; height: 1px; overflow: hidden }`
/** `#go` fails: a moment later, `#why` says so. */
const SAYS = `const say = (id, words, after = 50) => setTimeout(() => { document.getElementById(id).textContent = words }, after)
  document.getElementById('go')?.addEventListener('click', () => say('why', 'It was not done.'))`
const page = (body: string, script = SAYS, isThere = true) => `<!doctype html><html><head><style>${STYLE}</style></head><body>${body}<script>${CODE}\n${isThere ? 'window.over = installAnswerInSight()' : ''}\n${script}</script></body></html>`
/** The button stands at the lower edge of the window of 400 pixels, and the sentence below it. */
const FORM = '<div style="height: 370px"><input id="name"></div><button id="go">Go</button><div id="why" role="alert"></div><div class="far">Much more</div>'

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
if (typeof browser === 'string') console.warn(`[answer-in-sight.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const at = (tab: Page, id = 'why') =>
  tab.evaluate((one) => {
    const { top, bottom, height } = document.getElementById(one)!.getBoundingClientRect()
    return { isSeen: height > 1 && top >= 0 && bottom <= innerHeight, moved: Math.round(scrollY) }
  }, id)
const rest = (tab: Page) => tab.waitForTimeout(200)

describe.skipIf(typeof browser === 'string')('the sentence that answers a press', () => {
  async function on(html: string, does: (tab: Page) => Promise<void>): Promise<void> {
    const tab = await (browser as Browser).newPage({ viewport: { width: 500, height: 400 } })
    try {
      await tab.route('http://made-up.test/**', (route) => route.fulfill({ contentType: 'text/html', body: html }))
      await tab.goto('http://made-up.test/form')
      await does(tab)
    } finally {
      await tab.close()
    }
  }

  test('without it the sentence stays below the window, which is what this is for', async () => {
    await on(page(FORM, SAYS, false), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect(await at(tab)).toEqual({ isSeen: false, moved: 0 })
    })
  }, 30_000)

  test('comes into sight after a click, by no more than it takes', async () => {
    await on(page(FORM), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect(await at(tab)).toEqual({ isSeen: true, moved: 20 })
    })
  }, 30_000)

  /** The sentence and its field stand at the top, where the form leads to, and the button far below. */
  const LONG = '<div id="why" role="alert"></div><input id="name"><div class="far">Much more</div><button id="go">Go</button>'
  const LEADS = `${SAYS}; window.clicks = 0
    document.getElementById('go').addEventListener('click', () => { window.clicks++; setTimeout(() => document.getElementById('name').focus(), 50) })`
  test('the page holds still while the same button is pressed again, so that the press counts', async () => {
    await on(page(LONG, LEADS), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect((await at(tab)).isSeen).toBe(true)
      // `click` brings the button into the window without the wheel, as a bar at the side does
      await tab.click('#go')
      expect(await tab.evaluate(() => (window as unknown as { clicks: number }).clicks)).toBe(2)
    })
  }, 30_000)

  test('whoever fills in the field without a key has gone on', async () => {
    await on(page(LONG, LEADS), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      await tab.fill('#name', 'Ana')
      await tab.focus('#go')
      await rest(tab)
      expect((await at(tab)).isSeen).toBe(false)
    })
  }, 30_000)

  test('and after Enter on the button, and Enter in a field without any button', async () => {
    await on(page(FORM), async (tab) => {
      await tab.focus('#go')
      await tab.keyboard.press('Enter')
      await rest(tab)
      expect((await at(tab)).isSeen).toBe(true)
    })
    await on(page(FORM, `${SAYS}\ndocument.getElementById('name').addEventListener('keydown', ({ key }) => key === 'Enter' && say('why', 'It was not sent.'))`), async (tab) => {
      await tab.focus('#name')
      await tab.keyboard.press('Enter')
      await rest(tab)
      expect((await at(tab)).isSeen).toBe(true)
    })
  }, 30_000)

  test('when it stands above the list, in a box that scrolls, or in a box that comes with it', async () => {
    await on(page('<div id="why" role="alert"></div><div class="far"></div><button id="go">Go</button>'), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect(await at(tab)).toEqual({ isSeen: true, moved: 0 })
    })
    await on(page('<div class="box"><button id="go">Go</button><div style="height: 280px"></div><div id="why" role="alert"></div></div>'), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect(await tab.evaluate(() => document.querySelector('.box')!.scrollTop)).toBeGreaterThan(0)
      expect(await at(tab)).toEqual({ isSeen: true, moved: 0 })
    })
    await on(page('<button id="go">Go</button><div class="far"></div><div id="late"></div>', `document.getElementById('go').onclick = () => setTimeout(() => { document.getElementById('late').innerHTML = '<p id="why" role="alert">No.</p>' }, 50)`), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect((await at(tab)).isSeen).toBe(true)
    })
  }, 30_000)

  test('each time: when it says something else after a second press, and when a sentence becomes another one', async () => {
    await on(page(FORM, `let n = 0; ${SAYS.replace("'It was not done.'", '`No, ${++n}.`')}`), async (tab) => {
      for (const _ of [1, 2]) {
        await tab.click('#go')
        await rest(tab)
        expect((await at(tab)).isSeen).toBe(true)
        await tab.evaluate(() => scrollTo(0, 0))
      }
    })
    await on(page(FORM, `${SAYS}\ndocument.getElementById('go').addEventListener('click', () => say('why', 'Now it is known: it was not done.', 300))`), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      await tab.evaluate(() => scrollTo(0, 0))
      await tab.waitForTimeout(300)
      expect((await at(tab)).isSeen).toBe(true)
    })
  }, 30_000)

  test('of two sentences that have no room together, the first one is seen', async () => {
    const two = '<button id="go">Go</button><div style="height: 600px"></div><p id="why" role="alert"></p><div style="height: 600px"></div><p id="other" role="alert"></p>'
    await on(page(two, `${SAYS}\ndocument.getElementById('go').addEventListener('click', () => { say('other', 'And this.') })`), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect((await at(tab)).isSeen).toBe(true)
    })
  }, 30_000)

  test('the field to which the form has led stays in sight', async () => {
    await on(page('<input id="name"><div class="far"></div><button id="go">Go</button><div id="why" role="alert"></div>', `${SAYS}\ndocument.getElementById('go').addEventListener('click', () => document.getElementById('name').focus())`), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect((await at(tab, 'name')).isSeen).toBe(true)
    })
  }, 30_000)

  test('what came out of a try comes into sight too, also when it is long or comes in a large part of its own', async () => {
    const result = `document.getElementById('go').addEventListener('click', () => setTimeout(() => {
      const part = document.createElement('section')
      part.innerHTML = '<p>' + 'What was sent. '.repeat(60) + '</p><div id="why" data-press-result><span>200</span></div>'
      document.getElementById('place').append(part)
      setTimeout(() => { const line = document.createElement('div'); line.style.height = '300px'; line.textContent = 'The answer'; document.getElementById('why').append(line) }, 100)
    }, 50))`
    const body = '<div style="height: 370px"></div><button id="go">Try it</button><div id="place"></div><div class="far">Much more</div>'
    await on(page(body, result, false), async (tab) => {
      await tab.click('#go')
      await tab.waitForTimeout(400)
      expect(await at(tab)).toEqual({ isSeen: false, moved: 0 })
    })
    await on(page(body, result), async (tab) => {
      await tab.click('#go')
      await tab.waitForTimeout(400)
      expect((await at(tab)).isSeen).toBe(true)
    })
    // whoever reads something else meanwhile stays there: the answer comes late enough for that, also on a busy machine
    await on(page(body, result.replace('}, 50))', '}, 600))')), async (tab) => {
      await tab.click('#go')
      await tab.mouse.wheel(0, 40)
      await tab.waitForTimeout(1_000)
      expect(await at(tab)).toEqual({ isSeen: false, moved: 40 })
    })
  }, 30_000)

  test('also in a box that has no shape of its own, only its content', async () => {
    for (const kind of ['role="alert"', 'data-press-result']) {
      const body = FORM.replace('<div id="why" role="alert"></div>', `<div ${kind} style="display: contents"><p id="why" style="margin: 0"></p></div>`)
      await on(page(body), async (tab) => {
        await tab.click('#go')
        await rest(tab)
        expect(await at(tab)).toEqual({ isSeen: true, moved: 20 })
      })
    }
  }, 30_000)

  test('what came out moves nobody away from the button: whoever goes down a long list keeps their place', async () => {
    const list = (rows: number, kind: string, goes = '') =>
      page(`<div id="why" ${kind}></div>${'<div style="height: 30px">An entry</div>'.repeat(rows)}<button id="go">Take back</button><div class="far">More entries</div>`, `${SAYS}
        ${goes}; document.getElementById('go')?.scrollIntoView({ block: 'end' })`)
    const removed = "document.getElementById('go').addEventListener('click', ({ target }) => target.remove())"
    for (const [rows, kind, goes, moves] of [
      [12, 'data-press-result', '', false],
      [13, 'data-press-result', '', false],
      [11, 'data-press-result', '', true],
      [40, 'data-press-result', '', false],
      [40, 'data-press-result', removed, false],
      // the sentence is seen from where the button was
      [11, 'data-press-result', removed, true],
      [40, 'role="alert"', '', true],
    ] as const) {
      await on(list(rows, kind, goes), async (tab) => {
        // the entries above have gone up a little
        const from = await tab.evaluate(() => { scrollBy(0, 30); return scrollY })
        await tab.click('#go')
        await rest(tab)
        expect([rows, kind, (await at(tab)).isSeen, (await at(tab)).moved < from]).toEqual([rows, kind, moves, moves])
      })
    }
  }, 30_000)

  test('stays in sight when the page gives the keyboard back to the button; whoever goes back to it by themselves is not moved', async () => {
    const question = `<dialog id="in">Sign in</dialog><div id="why" role="alert"></div><div style="height: 900px"></div><button id="go">Go</button>${'<button>Other</button>'.repeat(3)}`
    const gives = `const go = document.getElementById('go')
      go.addEventListener('click', () => {
        go.disabled = true
        document.getElementById('in').showModal()
        setTimeout(() => { document.getElementById('in').close(); document.getElementById('why').textContent = 'It was not done.'; go.disabled = false; setTimeout(() => go.focus(), 30) }, 50)
      })`
    await on(page(question, gives, false), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect((await at(tab)).isSeen).toBe(false)
    })
    await on(page(question, gives), async (tab) => {
      await tab.click('#go')
      await rest(tab)
      expect([await at(tab), await tab.evaluate(() => document.activeElement?.id)]).toEqual([{ isSeen: true, moved: 0 }, 'go'])
      await tab.keyboard.press('Tab')
      await tab.keyboard.press('Shift+Tab')
      await rest(tab)
      expect([await at(tab, 'go'), (await at(tab)).isSeen]).toEqual([{ isSeen: true, moved: expect.any(Number) }, false])
    })
  }, 30_000)

  test('whoever presses the same button again while it is at work still sees the answer', async () => {
    const works = `const go = document.getElementById('go')
      go.addEventListener('click', () => { AT_WORK; setTimeout(() => { document.getElementById('why').textContent = 'It was not done.' }, 400) }, { once: true })`
    const ways: [string, (tab: Page) => Promise<unknown>][] = [
      ['go.disabled = true', (tab) => tab.mouse.click(60, 385)],
      ['go.disabled = true', (tab) => tab.keyboard.press('Enter')],
      ["go.setAttribute('aria-disabled', 'true')", (tab) => tab.mouse.click(60, 385)],
      ["go.setAttribute('aria-disabled', 'true')", (tab) => tab.keyboard.press('Space')],
    ]
    for (const [atWork, again] of ways) {
      await on(page(FORM, works.replace('AT_WORK', atWork)), async (tab) => {
        await tab.focus('#go')
        await tab.mouse.click(60, 385)
        for (const _ of [1, 2]) await again(tab)
        expect(await at(tab)).toEqual({ isSeen: false, moved: 0 })
        await tab.waitForTimeout(600)
        expect((await at(tab)).isSeen).toBe(true)
      })
    }
  }, 30_000)

  test('a button in a text that is written in is a button', async () => {
    for (const is of ['', ' contenteditable="false"']) {
      await on(page(FORM.replace('<button id="go">', `<div contenteditable="true"><button id="go"${is}>`).replace('</button>', '</button></div>')), async (tab) => {
        await tab.click('#go')
        await rest(tab)
        expect((await at(tab)).isSeen).toBe(true)
      })
    }
  }, 30_000)

  test('nothing moves for whoever has gone on: with a key, the wheel, or a click into a field', async () => {
    const slow = SAYS.replace("'It was not done.'", "'It was not done.', 400")
    for (const goOn of [
      (tab: Page) => tab.keyboard.press('Shift'),
      (tab: Page) => tab.mouse.wheel(0, 1),
      (tab: Page) => tab.click('#name'),
      (tab: Page) => tab.evaluate(() => history.pushState(null, '', '/other')),
    ]) {
      await on(page(FORM, slow), async (tab) => {
        await tab.click('#go')
        await goOn(tab)
        await tab.waitForTimeout(600)
        expect((await at(tab)).moved).toBeLessThanOrEqual(1)
      })
    }
    // Enter in a field has sent it, and the next word is written there
    const sends = slow.replace("getElementById('go')?.addEventListener('click'", "getElementById('name').addEventListener('change'")
    await on(page(FORM, sends), async (tab) => {
      await tab.focus('#name')
      await tab.keyboard.type('a')
      await tab.keyboard.press('Enter')
      await tab.keyboard.press('Space')
      await tab.waitForTimeout(600)
      expect(await at(tab)).toEqual({ isSeen: false, moved: 0 })
    })
  }, 30_000)

  test('nothing moves for a sentence that answers no press', async () => {
    const quiet: Record<string, string> = {
      'nobody has pressed': page(FORM, `${SAYS}\nsay('why', 'It does not answer.')`),
      'a link': page(FORM.replace('<button id="go">Go</button>', '<a id="go" href="#there">Go</a>')),
      'it says that it is none': page(FORM.replace('role="alert"', 'role="alert" data-not-yet')),
      'only a screen reader has it': page(FORM.replace('id="why"', 'id="why" class="heard"')),
      'it stood there before': page(FORM.replace('role="alert">', 'role="alert">It was not done.')),
    }
    for (const [why, html] of Object.entries(quiet)) {
      await on(html, async (tab) => {
        if (why !== 'nobody has pressed') await tab.click('#go')
        await rest(tab)
        expect({ why, moved: (await at(tab)).moved }).toEqual({ why, moved: 0 })
      })
    }
  }, 60_000)

  test('nothing moves for a sentence in what the press has opened, also when it comes there later', async () => {
    const open = `const open = (why) => '<h2>A long document</h2><p>' + 'Much to read. '.repeat(60) + '</p><div class="far"></div><p id="why" role="alert">' + why + '</p>'`
    for (const [why, script] of [
      ['with it', `${open}\ndocument.getElementById('go').onclick = () => setTimeout(() => { document.getElementById('late').innerHTML = '<div>' + open('The picture cannot be shown.') + '</div>' }, 50)`],
      ['later', `${open}\ndocument.getElementById('go').onclick = () => { document.getElementById('late').innerHTML = '<div>' + open('') + '</div>'; setTimeout(() => { document.getElementById('why').textContent = 'The picture cannot be shown.' }, 50) }`],
    ] as const) {
      await on(page('<button id="go">Open</button><div id="late"></div>', script), async (tab) => {
        await tab.click('#go')
        await rest(tab)
        expect({ why, moved: (await at(tab)).moved, says: await tab.textContent('#why') }).toEqual({ why, moved: 0, says: 'The picture cannot be shown.' })
      })
    }
  }, 30_000)

  test('a dialog that the press has opened begins at its top, whatever a list in it says; a press in it brings what came out into sight', async () => {
    const opens = `document.getElementById('open').onclick = () => {
      const dialog = document.createElement('dialog')
      dialog.innerHTML = '<div id="body" style="height: 200px; overflow: auto"><p>What this is for</p><div style="height: 220px"><input></div><p id="why" role="status" data-press-result>Loading…</p></div><button id="go">Look again</button>'
      document.body.append(dialog)
      dialog.showModal()
      const says = (words) => setTimeout(() => { document.getElementById('why').textContent = words }, 50)
      says('25 files')
      document.getElementById('go').onclick = () => says('26 files')
    }`
    const top = (tab: Page) => tab.evaluate(() => Math.round(document.getElementById('body')!.scrollTop))
    await on(page('<button id="open">Add a source</button>', opens), async (tab) => {
      await tab.click('#open')
      await rest(tab)
      expect([await tab.textContent('#why'), await top(tab)]).toEqual(['25 files', 0])
      await tab.click('#go')
      await rest(tab)
      expect(await tab.textContent('#why')).toBe('26 files')
      expect(await top(tab)).toBeGreaterThan(50)
    })
  }, 30_000)

  test('it can be taken out again', async () => {
    await on(page(FORM), async (tab) => {
      await tab.evaluate(() => (window as unknown as { over: () => void }).over())
      await tab.click('#go')
      await rest(tab)
      expect((await at(tab)).moved).toBe(0)
    })
  }, 30_000)
})
