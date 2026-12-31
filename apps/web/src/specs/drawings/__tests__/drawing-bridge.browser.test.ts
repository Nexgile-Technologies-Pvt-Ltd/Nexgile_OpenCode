/**
 * KNW-5: our script inside the page of a drawing, in Chromium: what a press says, the parts of a criterion, comments on a place and their
 * numbers, slides by the keys, and a page that fails. The frame is a plain sandbox here; the frames origin, which keeps the page from the
 * network and from us, is tested in e2e/specs/specs-clickable-design.e2e.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { FrameLocator, Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { DrawingMessage, DrawingWish } from '../bridge'
import type { BridgePage } from './fixtures/drawing-bridge-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/drawing-bridge-entry.ts'))

const DESIGN = `<!doctype html><html><head><title>Sign in</title><style>body{margin:0;font:16px sans-serif}main{padding:20px}.tall{height:1500px}</style></head><body>
<main id="one"><h1>Sign in</h1><form action="https://evil.example.test/take" id="form"><label>Email <input id="email" data-criterion="4.1"></label><button id="send" data-criterion="4.1 4.2">Send code</button></form>
<a id="out" href="https://evil.example.test/">Terms</a> <a id="in" href="#low">Below</a><div class="tall"></div><p id="low" data-criterion="4.3">A code is good for 10 minutes</p></main>
<main id="two" hidden><p id="wrong" data-criterion="4.4">This code is wrong</p></main>
<script>
  let sent = 0
  document.getElementById('send').addEventListener('click', () => { document.title = 'Sent ' + ++sent })
  document.addEventListener('drawing-show', (event) => { const two = event.detail.criterion === '4.4'; document.getElementById('one').hidden = two; document.getElementById('two').hidden = !two })
</script></body></html>`
const SLIDES = `<!doctype html><html><head><title>Why</title></head><body><section data-slide><h1>First</h1></section><section data-slide><h1>Second</h1><input id="note"></section><section data-slide><h1>Third</h1></section><script>document.title='ran'</script></body></html>`

describe.skipIf(fixture.isMissing)('a drawing in its frame', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (html: string, work: (page: Page, inside: FrameLocator) => Promise<void>, of: Parameters<BridgePage['show']>[1] = {}) =>
    fixture.open(async (page) => {
      await page.waitForFunction(() => 'drawing' in window)
      await page.evaluate(([text, how]) => (window as unknown as { drawing: BridgePage }).drawing.show(text, how), [html, of] as const)
      await heard(page, 'ready')
      await work(page, page.frameLocator('iframe'))
    })
  const all = (page: Page) => page.evaluate(() => (window as unknown as { drawing: BridgePage }).drawing.said)
  /** Waits for a message of the kind, takes all that were said until then away, and answers the last one. */
  async function heard<Op extends DrawingMessage['op']>(page: Page, op: Op): Promise<Extract<DrawingMessage, { op: Op }>> {
    await page.waitForFunction((wanted) => (window as unknown as { drawing: BridgePage }).drawing.said.some((one) => one.op === wanted), op, { timeout: 5_000 }).catch(() => undefined)
    const said = await page.evaluate(() => (window as unknown as { drawing: BridgePage }).drawing.said.splice(0))
    const found = said.findLast((one) => one.op === op)
    if (!found) throw new Error(`no ${op}, but ${JSON.stringify(said)}`)
    return found as Extract<DrawingMessage, { op: Op }>
  }
  const wish = (page: Page, change: Partial<DrawingWish>, isAsked = false) => page.evaluate(([to, asked]) => (window as unknown as { drawing: BridgePage }).drawing.wish(to, asked), [change, isAsked] as const)
  const settled = (page: Page) => page.waitForTimeout(150)

  test('it says which criteria its parts carry, and which part was pressed; what the page does with the press happens too', async () => {
    await open(DESIGN, async (page, inside) => {
      await page.evaluate((html) => (window as unknown as { drawing: BridgePage }).drawing.show(html), DESIGN)
      expect(await heard(page, 'ready')).toEqual({ op: 'ready', marks: ['4.1', '4.2', '4.3', '4.4'], slides: 0 })
      await inside.locator('#send').click()
      expect(await heard(page, 'pressed')).toEqual({ op: 'pressed', ids: ['4.1', '4.2'] })
      expect(await inside.locator('html').evaluate(() => document.title)).toBe('Sent 1')
      // the words beside a part say nothing
      await inside.locator('h1').click()
      await settled(page)
      expect(await all(page)).toEqual([])
    })
  })

  test('no link leads out and no form is sent; a link inside the page works', async () => {
    await open(DESIGN, async (page, inside) => {
      const asked: string[] = []
      page.on('request', (request) => asked.push(request.url()))
      await inside.locator('#out').click()
      await inside.locator('#email').press('Enter')
      await settled(page)
      expect(asked.filter((url) => url.includes('evil'))).toEqual([])
      expect(await inside.locator('#out').count()).toBe(1)
      await inside.locator('#in').click()
      await settled(page)
      expect(await inside.locator('html').evaluate(() => [window.scrollY > 500, location.hash, document.querySelector(':target')?.id])).toEqual([true, '#low', 'low'])
      expect((await all(page)).filter((one) => one.op === 'begun')).toEqual([])
    })
    // a design that does something else with the press has its way
    await open(DESIGN.replace('let sent = 0', "document.getElementById('in').addEventListener('click', (event) => { event.preventDefault(); document.title = 'Its own' }); let sent = 0"), async (page, inside) => {
      await inside.locator('#in').click()
      await settled(page)
      expect(await inside.locator('html').evaluate(() => [window.scrollY, location.hash, document.title])).toEqual([0, '', 'Its own'])
    })
  })

  test('a criterion marks its parts and brings the first one into sight; one on a screen that is closed is asked for', async () => {
    await open(DESIGN, async (page, inside) => {
      const marked = () => inside.locator('[data-ng-marked]').evaluateAll((parts) => parts.map((part) => part.id))
      await wish(page, { marked: '4.1' }, true)
      expect(await heard(page, 'marked')).toEqual({ op: 'marked', id: '4.1', found: 'shown' })
      expect(await marked()).toEqual(['email', 'send'])
      await wish(page, { marked: '4.3' }, true)
      expect(await heard(page, 'marked')).toMatchObject({ found: 'shown' })
      expect(await marked()).toEqual(['low'])
      expect(await inside.locator('html').evaluate(() => window.scrollY)).toBeGreaterThan(500)
      // the design opens the screen that has it
      await wish(page, { marked: '4.4' }, true)
      expect(await heard(page, 'marked')).toEqual({ op: 'marked', id: '4.4', found: 'shown' })
      expect(await inside.locator('#two').isVisible()).toBe(true)
      await wish(page, { marked: '9.9' }, true)
      expect(await heard(page, 'marked')).toEqual({ op: 'marked', id: '9.9', found: 'none' })
      expect(await marked()).toEqual([])
      // drawn again without being asked for: nothing moves and nothing is said
      await wish(page, { marked: '4.4' })
      await settled(page)
      expect(await all(page)).toEqual([])
      await wish(page, { marked: null })
      await settled(page)
      expect(await marked()).toEqual([])
    })
    // a design that cannot open its other screen says that the part is not in sight
    await open(DESIGN.replace("document.addEventListener('drawing-show'", "document.addEventListener('nothing'"), async (page) => {
      await wish(page, { marked: '4.4' }, true)
      expect(await heard(page, 'marked')).toEqual({ op: 'marked', id: '4.4', found: 'hidden' })
    })
  })

  test('while a comment is placed, a press says where, and the page does nothing with it', async () => {
    await open(DESIGN, async (page, inside) => {
      await wish(page, { isCommenting: true })
      await settled(page)
      await inside.locator('#send').click()
      const { place } = await heard(page, 'place')
      expect(place).toMatchObject({ words: 'Send code', criterion: '4.1', slide: null })
      expect(place.x > 0 && place.x < 1 && place.y > 0 && place.y < 0.2).toBe(true)
      expect(await inside.locator('html').evaluate(() => document.title)).toBe('Sign in')
      // with the keyboard: the middle of what has the focus
      await inside.locator('#send').focus()
      await page.keyboard.press('Enter')
      const byKey = (await heard(page, 'place')).place
      expect([byKey.words, Math.abs(byKey.x - place.x) < 0.1]).toEqual(['Send code', true])
      // beside every part, and far down: a share of the whole page
      await inside.locator('.tall').click({ position: { x: 100, y: 1400 } })
      expect((await heard(page, 'place')).place).toMatchObject({ criterion: null, words: '' })
      await wish(page, { isCommenting: false })
      await settled(page)
      await inside.locator('#send').click()
      expect((await heard(page, 'pressed')).ids).toEqual(['4.1', '4.2'])
    })
  })

  test('the numbers of comments stand at their places, say which one was pressed, and stay when the page is drawn anew', async () => {
    const [first, second] = ['01a2273d-97a2-7000-9e62-918f72541ca0', '01a2273d-97a2-7000-9e62-918f72541ca1']
    const pin = (id: string, number: number, y: number) => ({ id, number, label: `Comment ${number}`, x: 0.5, y, slide: null, isOpen: true })
    await open(DESIGN, async (page, inside) => {
      await wish(page, { pins: [pin(first!, 1, 0.01), pin(second!, 2, 0.9)] })
      await settled(page)
      const holder = inside.locator('[data-ng-pins]')
      const at = await holder.evaluate((element) => { const box = element.getBoundingClientRect(); return [box.left, box.top] })
      expect(at).toEqual([0, 0])
      // the first number is at the top in the middle of the page
      const box = (await page.locator('iframe').boundingBox())!
      const width = await inside.locator('html').evaluate((root) => root.scrollWidth)
      await page.mouse.click(box.x + width / 2, box.y + 16)
      expect(await heard(page, 'pin')).toEqual({ op: 'pin', id: first! })
      // a press on a number is no press on the page
      expect(await all(page)).toEqual([])
      // the one that the person looks at comes into sight
      await wish(page, { pin: second! }, true)
      await settled(page)
      expect(await inside.locator('html').evaluate(() => window.scrollY)).toBeGreaterThan(300)
      // the page cannot reach them: they are closed away from its script
      expect(await holder.evaluate((element) => element.shadowRoot)).toBeNull()
    })
  })

  test('slides: one at a time, by the keys and when asked; a key in a field stays there, and their own script does not run', async () => {
    await open(SLIDES, async (page, inside) => {
      const seen = () => inside.locator('section[data-slide]').evaluateAll((slides) => slides.map((slide) => (slide.getClientRects().length > 0 ? slide.querySelector('h1')!.textContent : '')).filter(Boolean))
      expect(await seen()).toEqual(['First'])
      expect(await inside.locator('html').evaluate(() => document.title)).toBe('Why')
      await inside.locator('h1').first().click()
      for (const [key, slide, words] of [['ArrowRight', 2, 'Second'], ['PageDown', 3, 'Third'], ['End', 3, 'Third'], ['ArrowRight', 3, 'Third'], ['Home', 1, 'First'], ['ArrowLeft', 1, 'First'], [' ', 2, 'Second']] as const) {
        await page.keyboard.press(key)
        expect(await heard(page, 'slide')).toEqual({ op: 'slide', slide })
        expect(await seen()).toEqual([words])
      }
      await inside.locator('#note').press('ArrowRight')
      await settled(page)
      expect(await seen()).toEqual(['Second'])
      // our page asks, and hears no echo
      await page.evaluate(() => (window as unknown as { drawing: BridgePage }).drawing.said.splice(0))
      await wish(page, { slide: 3 })
      await settled(page)
      expect([await seen(), await all(page)]).toEqual([['Third'], []])
    }, { kind: 'slides' })
  })

  test('a slide with too much on it is shown smaller as a whole, on the screen and on paper; one that has room stays as it was written', async () => {
    const line = '<li style="font-size:24px">The customer fills a basket, signs in at the checkout and pays by card.</li>'
    const slides = [
      '<section data-slide style="min-height:50vh"><h1>Short</h1></section>',
      `<section data-slide style="height:100vh;overflow:hidden"><h1>Narrow</h1><ul style="max-width:20ch">${line.repeat(16)}</ul></section>`,
      '<section data-slide><h1>Wide</h1><div style="width:900px;height:40px">A table</div></section>',
    ]
    const sizes = (inside: FrameLocator) =>
      inside.locator('section[data-slide]').evaluateAll((all) =>
        all.map((slide) => {
          const [box, last] = [slide.getBoundingClientRect(), slide.lastElementChild!.getBoundingClientRect()]
          return { isThere: box.height > 0, isSmaller: slide.hasAttribute('data-ng-smaller'), fills: Math.abs(box.height - innerHeight) <= 1, isWhole: last.bottom <= innerHeight + 1 && last.right <= innerWidth + 1, isAllOfPage: document.documentElement.scrollHeight <= innerHeight + 1 }
        }).filter((slide) => slide.isThere),
      )
    const whole = { isThere: true, fills: true, isWhole: true, isAllOfPage: true }
    await open(`<!doctype html><title>x</title>${slides.join('')}`, async (page, inside) => {
      expect(await sizes(inside)).toEqual([{ ...whole, isSmaller: false, fills: false }])
      expect(await inside.locator('section').first().evaluate((slide) => (slide as HTMLElement).style.minHeight)).toBe('50vh')
      for (const slide of [2, 3]) {
        await wish(page, { slide })
        await settled(page)
        expect([slide, await sizes(inside)]).toEqual([slide, [{ ...whole, isSmaller: true }]])
      }
      // full screen gives it room, and it is as large as it was written
      await page.locator('iframe').evaluate((frame) => { (frame as HTMLElement).style.cssText = 'width:1280px;height:720px;border:0' })
      await settled(page)
      expect(await sizes(inside)).toEqual([{ ...whole, isSmaller: false }])
      // text in a narrow column gets the whole width first, and is as large as it was written
      const column = () => inside.locator('section[data-ng-now] ul').evaluate((list) => Math.round((list.getBoundingClientRect().width / list.parentElement!.getBoundingClientRect().width) * 10) / 10)
      await wish(page, { slide: 2 })
      await settled(page)
      expect([await sizes(inside), await column()]).toEqual([[{ ...whole, isSmaller: false }], 1])
      // and smaller again when the window gets lower
      await page.locator('iframe').evaluate((frame) => { (frame as HTMLElement).style.height = '260px' })
      await settled(page)
      expect(await sizes(inside)).toEqual([{ ...whole, isSmaller: true }])
      // with room for the column it stays as it was written
      await page.locator('iframe').evaluate((frame) => { (frame as HTMLElement).style.height = '5000px' })
      await settled(page)
      expect([await sizes(inside), (await column()) < 0.5]).toEqual([[{ ...whole, isSmaller: false }], true])
    }, { kind: 'slides' })
    await open(`<!doctype html><title>x</title>${slides.join('')}`, async (_page, inside) => {
      expect(await inside.locator('section').evaluateAll((all) => all.map((slide) => slide.hasAttribute('data-ng-smaller')))).toEqual([false, true, true])
      expect(await inside.locator('[data-ng-now]').count()).toBe(0)
    }, { kind: 'slides', isPrint: true })
  })

  test('a page that fails says so in words, one that ends says nothing any more, and Escape comes out of it', async () => {
    await open('<!doctype html><title>x</title><button id="b">Go</button><script>document.getElementById("b").onclick=()=>{missing.thing()};</script>', async (page, inside) => {
      await inside.locator('#b').click()
      expect((await heard(page, 'failed')).words).toContain('missing is not defined')
      await inside.locator('html').evaluate(() => { void Promise.reject(new Error('no answer')) })
      expect((await heard(page, 'failed')).words).toContain('no answer')
      // what Safari tells a page of no origin about its own error
      await inside.locator('html').evaluate(() => { window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' })) })
      expect((await heard(page, 'failed')).words).toBe('')
      await page.keyboard.press('Escape')
      expect<unknown>(await heard(page, 'escape')).toEqual({ op: 'escape' })
      await page.evaluate(() => (window as unknown as { drawing: BridgePage }).drawing.ping())
      expect<unknown>(await heard(page, 'alive')).toEqual({ op: 'alive' })
    })
  })

  test('another window has no say: only the page around the frame does', async () => {
    await open(`${DESIGN}<iframe id="nested" srcdoc="<script>parent.postMessage({type:'nexgile-drawing/v1',op:'wish',isAsked:true,wish:{isCommenting:true,pins:[],marked:'4.1',slide:1,pin:null}},'*')</script>"></iframe>`, async (page, inside) => {
      await page.waitForTimeout(400)
      expect(await inside.locator('[data-ng-marked]').count()).toBe(0)
      expect(await inside.locator('html').getAttribute('data-ng-commenting')).toBeNull()
    })
  })

  test('a page that goes to another page says so at once, and a jump inside it is none', async () => {
    const leaves = (script: string) => `<!doctype html><html><body><p id="low">Low</p><button id="go">Go</button><script>document.getElementById('go').onclick = () => { ${script} }</script></body></html>`
    for (const script of [`location.href = 'about:blank'`, `location.replace('data:text/plain,away')`, `document.head.insertAdjacentHTML('beforeend', '<meta http-equiv="refresh" content="0;url=about:blank">')`]) {
      await open(leaves(script), async (page, inside) => {
        await inside.locator('#go').click()
        await heard(page, 'gone')
      })
    }
    await open(leaves(`location.hash = 'low'`), async (page, inside) => {
      await inside.locator('#go').click()
      await page.waitForTimeout(300)
      expect((await all(page)).map((one) => one.op)).not.toContain('gone')
    })
  }, 60_000)

  test('a loop without an end is ended and said, also in a try and after a press; one that waits in between goes on', async () => {
    const endless = (script: string) => `<!doctype html><html><body><button id="go">Go</button><script>${script}</script></body></html>`
    for (const script of ['for (;;) {}', 'let n = 0; while (true) n++', 'for (;;) { try { for (;;) {} } catch {} }', 'void (async () => { for (;;) await null })()', 'do { [1].map(() => { for (const a of [1]) a }) } while (1)']) {
      await fixture.open(async (page) => {
        await page.waitForFunction(() => 'drawing' in window)
        await page.evaluate((html) => (window as unknown as { drawing: BridgePage }).drawing.show(html), endless(script))
        await page.waitForFunction(() => (window as unknown as { drawing: BridgePage }).drawing.said.some((one) => one.op === 'endless'), undefined, { timeout: 15_000 })
      })
    }
    await open(endless(`document.getElementById('go').onclick = () => { for (;;); }`), async (page, inside) => {
      await inside.locator('#go').click({ noWaitAfter: true })
      await page.waitForFunction(() => (window as unknown as { drawing: BridgePage }).drawing.said.some((one) => one.op === 'endless'), undefined, { timeout: 15_000 })
    })
    await open(endless(`const wait = () => new Promise((done) => setTimeout(done, 5)); void (async () => { for (;;) { await wait(); for (let i = 0; i < 1000; i++); document.title = String(Number(document.title || 0) + 1) } })()`), async (page, inside) => {
      await page.waitForTimeout(4000)
      expect(Number(await inside.locator('html').evaluate(() => document.title))).toBeGreaterThan(50)
      expect((await all(page)).map((one) => one.op)).not.toContain('endless')
    })
  }, 90_000)
})
