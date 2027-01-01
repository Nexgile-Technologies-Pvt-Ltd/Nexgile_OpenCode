/**
 * What is read out to a person who does not see the page, and when (voice.ts), in Chromium. What a screen reader makes of it, a test with
 * Orca listens to (e2e/by-ear).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

const plain = (path: string) => new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, path), 'utf8')).replace(/^import .*;$/gm, '').replace(/^export \{[^}]*\};?$/gm, '').replace(/^export /gm, '')
const CODE = ['../../../../../packages/ui/src/lib/focus-soon.ts', '../../../../../packages/ui/src/lib/silence-behind.ts', '../voice.ts'].map(plain).join('')

const PAGE = `<!doctype html><html><body>
<main id="main"><h2 id="heading" tabindex="-1">Refund allowed</h2>
  <p id="done" role="status"></p><p id="total" role="status" data-aside>7 entries</p><p id="other" role="status"></p>
  <button id="one">Approve</button><button id="two">Reject</button><section id="slot"></section>
  <p id="streams" role="status" aria-live="polite"></p><div contenteditable="true"><p id="written" role="status"></p></div>
</main><p id="outside" role="status"></p><dialog id="dialog"><p id="in-dialog" role="status"></p><button>Close</button></dialog>
<script>${CODE}
  // The box is closed for the page. This is what the browser gives to a screen reader
  const attach = Element.prototype.attachShadow
  let box
  Element.prototype.attachShadow = function (options) { return (box = attach.call(this, options)) }
  const by = (id) => document.getElementById(id)
  const said = []
  new MutationObserver((records) => { for (const { target, attributeName } of records) if (attributeName === 'data-voice' && target.dataset.voice) said.push(target.dataset.voice) }).observe(document.body, { attributes: true, subtree: true })
  const end = speakFor(by('main'))
</script></body></html>`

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
if (typeof browser === 'string') console.warn(`[voice.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

/** The dialog closes, and the page has been told: that comes by itself, and not with the time that goes by for the test. */
const closed = `new Promise((done) => { by('dialog').addEventListener('close', () => done(), { once: true }); by('dialog').close() })`

describe.skipIf(typeof browser === 'string')('what is read out', () => {
  /** Runs pieces of code in the page, and lets the milliseconds go by that stand between them. What was read out by then. */
  async function heard(...steps: (string | number)[]): Promise<string[]> {
    const page = await (browser as Browser).newPage()
    try {
      await page.clock.install({ time: 0 })
      await page.setContent(PAGE)
      // From here on time goes by only where a step says so, also on a busy computer
      await page.clock.pauseAt(60_000)
      for (const step of steps) await (typeof step === 'number' ? page.clock.runFor(step) : page.evaluate(step))
      return await page.evaluate('said')
    } finally {
      await page.close()
    }
  }
  const say = (place: string, words: string) => `by('${place}').textContent = '${words}'`

  test('a sentence comes when the focus has rested, and after two seconds in any case', async () => {
    expect(await heard(say('done', 'Approved.'), 340)).toEqual([])
    expect(await heard(say('done', 'Approved.'), 360)).toEqual(['Approved.'])
    expect(await heard(say('done', 'Approved.'), 200, `by('heading').focus()`, 200)).toEqual([])
    expect(await heard(say('done', 'Approved.'), 200, `by('heading').focus()`, 360)).toEqual(['Approved.'])
    const onAndOn = Array.from({ length: 10 }, (_, index) => [`by('${index % 2 ? 'one' : 'two'}').focus()`, 200]).flat()
    expect(await heard(say('done', 'Approved.'), ...onAndOn.slice(0, 18))).toEqual([])
    expect(await heard(say('done', 'Approved.'), ...onAndOn, 10)).toEqual(['Approved.'])
  }, 30_000)

  test('a sentence that the page cuts off, because it moves the focus only then, comes once more; one that the person cuts off does not', async () => {
    const asked = [say('done', 'Asked for it.'), 400]
    const toHeading = `by('heading').focus()`
    expect(await heard(...asked, 600, toHeading, 340)).toEqual(['Asked for it.'])
    expect(await heard(...asked, 600, toHeading, 360)).toEqual(['Asked for it.', 'Asked for it.'])
    // It was heard to its end by then: 13 letters
    expect(await heard(...asked, 2_000, toHeading, 1_000)).toEqual(['Asked for it.'])
    for (const press of ['keydown', 'pointerdown']) expect(await heard(...asked, 600, `by('one').dispatchEvent(new Event('${press}', { bubbles: true }))`, toHeading, 1_000)).toEqual(['Asked for it.'])
    // Whoever reads with a screen reader goes on without a key that the page sees. What had the focus is still there then
    expect(await heard(`by('one').focus()`, ...asked, 600, toHeading, 1_000)).toEqual(['Asked for it.'])
    expect(await heard(...asked, 600, `by('dialog').showModal()`, 100, `by('dialog').close()`, 1_000)).toEqual(['Asked for it.'])
    // What the page says by then counts
    expect(await heard(...asked, 600, say('done', 'Approved.'), toHeading, 1_000)).toEqual(['Asked for it.', 'Approved.'])
    expect(await heard(...asked, 600, `by('done').remove()`, toHeading, 1_000)).toEqual(['Asked for it.'])
    expect(await heard(...asked, 600, `by('done').innerHTML = '<span id="saved" tabindex="-1">Asked for it.</span>'; by('saved').focus()`, 1_000)).toEqual(['Asked for it.'])
  }, 30_000)

  test('what is no news any more is not read out: a newer sentence, none at all, and a page that is gone', async () => {
    expect(await heard(say('done', 'Saving…'), 100, say('done', 'Saved.'), 400)).toEqual(['Saved.'])
    expect(await heard(say('done', 'Saving…'), 100, say('done', ''), 400)).toEqual([])
    expect(await heard(say('done', 'Saving…'), 100, `by('done').remove()`, 400)).toEqual([])
    expect(await heard(say('done', 'Saving…'), 100, `by('main').style.display = 'none'`, 400)).toEqual([])
    expect(await heard(say('total', '7 entries'), 400)).toEqual([])
    // the same words for the second time are news
    expect(await heard(say('done', 'Saved.'), 400, say('done', ''), 400, say('done', 'Saved.'), 400)).toEqual(['Saved.', 'Saved.'])
  }, 30_000)

  test('a place that comes with its sentence is read out, and a page that comes with one in it is not', async () => {
    expect(await heard(`by('slot').innerHTML = '<div><p role="status">Loading…</p></div>'`, 400)).toEqual(['Loading…'])
    const page = `by('slot').innerHTML = '<h3>Tests</h3><div><p id="count" role="status">3 cases</p><input></div>'`
    expect(await heard(page, 400)).toEqual([])
    expect(await heard(page, 400, say('count', '2 cases'), 400)).toEqual(['2 cases'])
    expect(await heard(`by('slot').innerHTML = '<h3>Tests</h3><p id="late" role="status"></p>'`, 400, say('late', 'Added.'), 400)).toEqual(['Added.'])
    expect(await heard(`by('done').append('Appr', 'oved.')`, 10, `by('done').firstChild.data = 'Not appr'`, 400)).toEqual(['Not approved.'])
  }, 30_000)

  test('what the focus has read out is not said again, but a message whose button has the focus is', async () => {
    expect(await heard(`by('done').innerHTML = '<span id="saved" tabindex="-1">Saved as version 2.</span>'; by('saved').focus()`, 400)).toEqual([])
    expect(await heard(`by('done').innerHTML = 'Deleted. <button id="undo">Undo</button>'; by('undo').focus()`, 400)).toEqual(['Deleted. Undo.'])
    expect(await heard(`by('main').tabIndex = -1; by('main').focus()`, say('done', 'Saved.'), 400)).toEqual(['Saved.'])
  }, 30_000)

  test('a place that has the focus itself is read out, because the screen reader says only what it is, and what comes while the focus is there is news', async () => {
    const onPlace = (html: string) => `by('done').tabIndex = -1; by('done').innerHTML = '${html}'; by('done').focus()`
    expect(await heard(onPlace('<p>Approved.</p><p>It was merged.</p>'), 400)).toEqual(['Approved. It was merged.'])
    expect(await heard(onPlace('Approved.'), 400)).toEqual(['Approved.'])
    // this is what it reads by itself
    expect(await heard(onPlace('<p>Approved.</p>'), 400)).toEqual([])
    expect(await heard(onPlace('<p>On its way.</p>'), 400, `by('done').innerHTML = '<p>Approved.</p>'`, 400)).toEqual(['Approved.'])
    expect(await heard(`by('done').innerHTML = '<span id="saved" tabindex="-1">Saving…</span>'; by('saved').focus()`, 400, `by('saved').textContent = 'Saved.'`, 400)).toEqual(['Saved.'])
  }, 30_000)

  test('in Firefox, a message that takes the focus over from a button that is gone is read out: the screen reader goes there without a word', async () => {
    const press = (how: string) => `by('one').focus(); ${how}; by('one').remove(); by('done').innerHTML = '<span id="saved" tabindex="-1">Saved as version 2.</span>'; by('saved').focus()`
    const inFirefox = `CSS.supports = (what) => what === '-moz-appearance'`
    expect(await heard(inFirefox, press(''), 400)).toEqual(['Saved as version 2.'])
    expect(await heard(press(''), 400)).toEqual([])
    // This one had lost the focus before it went away
    expect(await heard(inFirefox, press(`by('one').disabled = true`), 400)).toEqual([])
    // The button is still there
    expect(await heard(inFirefox, `by('one').focus(); by('done').innerHTML = '<span id="saved" tabindex="-1">Saved as version 2.</span>'; by('saved').focus()`, 400)).toEqual([])
  }, 30_000)

  test('several sentences are one, each once, and a count is left out beside what the person did', async () => {
    expect(await heard(say('done', 'Approved'), say('other', 'It is new.'), 400)).toEqual(['Approved It is new.'])
    expect(await heard(say('done', 'Saved.'), say('other', 'Saved.'), 400)).toEqual(['Saved.'])
    expect(await heard(say('total', '6 entries'), 100, say('done', 'You approved “Order”.'), 400)).toEqual(['You approved “Order”.'])
    expect(await heard(say('total', '6 entries'), 400)).toEqual(['6 entries'])
  }, 30_000)

  test('a dialog reads out its own places, and what is behind it comes after it', async () => {
    expect(await heard(`by('dialog').showModal()`, say('in-dialog', 'Checked.'), say('done', 'Saved.'), 5_000)).toEqual([])
    expect(await heard(`by('dialog').showModal()`, say('done', 'Saved.'), 5_000, closed, 400)).toEqual(['Saved.'])
    // what was said before it opens does not come again when it closes
    const wordsLeft = `said.push('left: ' + box.textContent.trim())`
    expect(await heard(say('done', 'Saved.'), 400, wordsLeft)).toEqual(['Saved.', 'left: Saved.'])
    expect(await heard(say('done', 'Saved.'), 400, `by('dialog').showModal()`, wordsLeft)).toEqual(['Saved.', 'left: '])
    // outside of the area nothing is ours, and in it neither a place that the browser reads out sentence by sentence nor what is in an editor
    expect(await heard(say('outside', 'You are offline.'), say('streams', 'The first sentence.'), say('written', 'Saved.'), 400)).toEqual([])
  }, 30_000)

  test('after a dialog the box is a new one, for a screen reader that still knows the old one as gone, and it is there before its first sentence', async () => {
    const isNew = `said.push(document.querySelector('[data-voice]') === before ? 'the old box' : 'a new box')`
    const remember = `var before = document.querySelector('[data-voice]')`
    const open = [remember, `by('dialog').showModal()`]
    // it closes, and a moment later the sentence comes
    expect(await heard(...open, 1_000, closed, isNew, say('done', 'Saved.'), 300, 100)).toEqual(['a new box', 'Saved.'])
    // it is taken off the page with its sentence waiting: the box is there first, and nothing is said for a moment
    expect(await heard(...open, say('done', 'Saved.'), 1_000, `by('dialog').remove()`, 100, isNew, 290, `said.push('now')`, 20)).toEqual(['a new box', 'now', 'Saved.'])
    // one that stands over another one has closed: the first is still there
    expect(await heard(...open, `document.body.append(document.createElement('dialog')); document.body.lastChild.showModal()`, say('done', 'Saved.'), 100, `document.body.lastChild.close()`, 2_000, isNew)).toEqual(['the old box'])
    // without a dialog it stays
    expect(await heard(remember, say('done', 'Saved.'), 400, `by('one').focus()`, isNew)).toEqual(['Saved.', 'the old box'])
  }, 30_000)

  test('a menu that hides the page around it is a dialog too', async () => {
    const hide = `document.querySelector('[data-voice]').setAttribute('aria-hidden', 'true')`
    const back = `document.querySelector('[data-voice]').removeAttribute('aria-hidden')`
    const wordsLeft = `said.push('left: ' + box.textContent.trim())`
    expect(await heard(say('done', 'Saved.'), 400, hide, wordsLeft)).toEqual(['Saved.', 'left: '])
    expect(await heard(hide, say('done', 'Saved.'), 5_000)).toEqual([])
    expect(await heard(hide, say('done', 'Saved.'), 5_000, back, 400)).toEqual(['Saved.'])
  }, 30_000)

  test('what `silenceBehind` has silenced and given back is not read out twice', async () => {
    const setUp = `silenceBehind(); by('streams').textContent = 'One.'`
    const over = [`by('main').setAttribute('aria-hidden', 'true')`, 10, `by('main').removeAttribute('aria-hidden')`]
    expect(await heard(setUp, 10, ...over, say('streams', 'Two.'), 1_000, ...over, say('streams', 'Three.'), 1_000, `said.push(by('streams').getAttribute('aria-live'))`)).toEqual(['polite'])
  }, 30_000)

  test('the browser is silent about our places, and nobody finds the sentence twice on the page', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      const live = () => page.evaluate(`['done', 'total', 'outside', 'in-dialog', 'streams', 'written'].map((id) => by(id).getAttribute('aria-live'))`)
      expect(await live()).toEqual(['off', 'off', null, null, 'polite', null])
      await page.evaluate(say('done', 'Approved.'))
      await page.waitForFunction(`said.length === 1`)
      expect(await page.getByText('Approved.').count()).toBe(1)
      expect(await page.getByRole('status').filter({ hasText: 'Approved.' }).count()).toBe(1)
      expect(await page.locator('[data-voice]').count()).toBe(1)
      await page.evaluate('end()')
      expect(await live()).toEqual([null, null, null, null, 'polite', null])
      expect(await page.locator('[data-voice]').count()).toBe(0)
    } finally {
      await page.close()
    }
  }, 30_000)

  test('a screen reader that was just given a sentence is given another one, which sounds the same', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      const given: string[] = []
      for (const count of [1, 2, 3]) {
        await page.evaluate(say('done', ''))
        await page.evaluate(say('done', 'Sent.'))
        await page.waitForFunction(`said.length === ${count}`)
        given.push(await page.evaluate('box.textContent'))
      }
      expect(given.map((words) => words.trim())).toEqual(['Sent.', 'Sent.', 'Sent.'])
      expect(given.every((words, index) => words !== 'Sent.' && words !== given[index - 1])).toBe(true)
    } finally {
      await page.close()
    }
  }, 30_000)

  test('a sentence still stands when the next one comes, for a screen reader that is busy: each in a place of its own', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      const stand = () => page.evaluate<string[]>(`[...box.querySelectorAll('[role="status"]')].map((place) => place.textContent.trim())`)
      expect(await stand()).toEqual(['', ''])
      const stood: string[][] = []
      for (const [index, words] of ['Approved.', '2 criteria have no test', 'Saved.', 'Saved.'].entries()) {
        await page.evaluate(say('done', ''))
        await page.evaluate(say('done', words))
        await page.waitForFunction(`said.length === ${index + 1}`)
        stood.push((await stand()).sort())
      }
      // The same words are in one place, or they would be read out twice
      expect(stood).toEqual([['', 'Approved.'], ['2 criteria have no test', 'Approved.'], ['2 criteria have no test', 'Saved.'], ['', 'Saved.']])
    } finally {
      await page.close()
    }
  }, 30_000)

  test('the words: each line is a sentence, what nobody sees is not read, and what is in line stays in line', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(PAGE)
      const words = (html: string) => page.evaluate(`{ const box = document.createElement('div'); box.innerHTML = ${JSON.stringify(html)}; wordsOf(box) }`)
      expect(await words('You approved <b>“Order”</b>.<a href="#">Open it again</a>')).toBe('You approved “Order”. Open it again.')
      expect(await words('<p>Berlin\n  takes it</p><p>Is it paid?</p><svg aria-hidden="true"><title>x</title></svg>')).toBe('Berlin takes it. Is it paid?')
      expect(await words('<span>7</span> entries')).toBe('7 entries')
      expect(await words('<p>هل هو مدفوع؟</p><p>نعم</p>')).toBe('هل هو مدفوع؟ نعم.')
      expect(await words(' ')).toBe('')
    } finally {
      await page.close()
    }
  }, 30_000)
})
