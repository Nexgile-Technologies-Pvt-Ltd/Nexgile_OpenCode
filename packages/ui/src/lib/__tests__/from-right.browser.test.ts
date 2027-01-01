/**
 * A name in Arabic or Hebrew inside a sentence (from-right.ts): where a browser lays what stands beside it, and what somebody copies (plain-copy.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests of the page are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { inItsPlace, outOfItsPlace, sentenceInPlace } from '../from-right'

const ARABIC = 'شركة النور'
const HEBREW = 'חברת אור'

describe('a text that somebody wrote', () => {
  test('is held together when it has letters that run from right to left, and left alone otherwise', () => {
    expect(inItsPlace(ARABIC)).toBe(`\u2068${ARABIC}\u2069`)
    expect(inItsPlace(`Müller & ${HEBREW}`)).toBe(`\u2068Müller & ${HEBREW}\u2069`)
    for (const same of ['', 'Müller & Söhne', '株式会社', '12.50', 'Ωμέγα', '📎']) expect(inItsPlace(same)).toBe(same)
  })

  test('has each of its lines for itself', () => {
    expect(inItsPlace(`${ARABIC}\n\n4711`)).toBe(`\u2068${ARABIC}\u2069\n\n\u20684711\u2069`)
  })

  test('is held once: a sentence with such a name goes into another sentence as it is', () => {
    const sentence = `Anna pays ${inItsPlace(ARABIC)} 12.50 EUR`
    expect(inItsPlace(sentence)).toBe(sentence)
  })

  test('is the same again without the signs', () => {
    for (const text of [ARABIC, `${HEBREW}\n4711`, 'Anna']) expect(outOfItsPlace(inItsPlace(text))).toBe(text)
  })
})

describe('a finished sentence', () => {
  const held = (name: string) => `\u2068${name}\u2069`
  const first = (name: string) => `\u200e${held(name)}`

  test('holds a name when a number or another such name stands right behind it', () => {
    expect(sentenceInPlace(`Of ${ARABIC}, 3 Jan 2027`, [ARABIC, '3 Jan 2027'])).toBe(`Of ${held(ARABIC)}, 3 Jan 2027`)
    expect(sentenceInPlace(`In “${ARABIC}” (${HEBREW})`, [ARABIC, HEBREW])).toBe(`In “${held(ARABIC)}” (${held(HEBREW)})`)
    expect(sentenceInPlace(`For ${ARABIC}: €12.50`, [ARABIC])).toBe(`For ${held(ARABIC)}: €12.50`)
    // the page can put a number behind the sentence
    expect(sentenceInPlace(`Released by ${ARABIC}.`, [ARABIC])).toBe(`Released by ${held(ARABIC)}.`)
    // the same name twice, once with a word of ours behind it
    expect(sentenceInPlace(`Was ${ARABIC} (2) and is ${ARABIC} now`, [ARABIC])).toBe(`Was ${held(ARABIC)} (2) and is ${ARABIC} now`)
  })

  test('that begins with a name says that it is ours, and a name alone does not', () => {
    expect(sentenceInPlace(`${ARABIC} opened it.`, [ARABIC])).toBe(`${first(ARABIC)} opened it.`)
    expect(sentenceInPlace(`3. “${ARABIC}” (${HEBREW})`, [ARABIC, HEBREW])).toBe(`3. “${first(ARABIC)}” (${held(HEBREW)})`)
    expect(sentenceInPlace(`“${ARABIC}”.`, [ARABIC])).toBe(`“${held(ARABIC)}”.`)
    expect(sentenceInPlace(`Müller ${ARABIC} opened it.`, [`Müller ${ARABIC}`])).toBe(`Müller ${ARABIC} opened it.`)
    expect(outOfItsPlace(`${first(ARABIC)} opened it.`)).toBe(`${ARABIC} opened it.`)
    // in another sentence, and a second time
    expect(sentenceInPlace(`${first(ARABIC)} opened it: ${HEBREW} (2)`, [`${first(ARABIC)} opened it`, HEBREW])).toBe(`${first(ARABIC)} opened it: ${held(HEBREW)} (2)`)
  })

  test('that begins with two names put together before says that it is ours, and the two alone do not', () => {
    const both = `${held(ARABIC)}: Requirements`
    expect(sentenceInPlace(`“${both}”, 2 parts`, [both, 2])).toBe(`“${first(ARABIC)}: Requirements”, 2 parts`)
    expect(sentenceInPlace(`Share “${both}”`, [both])).toBe(`Share “${both}”`)
    expect(sentenceInPlace(`“${both}”.`, [both])).toBe(`“${both}”.`)
    expect(outOfItsPlace(`“${first(ARABIC)}: Requirements”, 2 parts`)).toBe(`“${ARABIC}: Requirements”, 2 parts`)
  })

  test('stays letter for letter as it is when nothing in it changes places', () => {
    for (const same of [`From “${ARABIC}” in the app store`, `3 rows of ${ARABIC} (the large one)`, 'Anna, 3 Jan 2027', ARABIC.slice(0, 3)]) expect(sentenceInPlace(same, [ARABIC, 'Anna', 3])).toBe(same)
  })

  test('holds the longer of two names whole, and nothing that is held already', () => {
    const long = `${ARABIC} ${HEBREW}`
    expect(sentenceInPlace(`In ${long} 7, ${ARABIC} 8`, [ARABIC, long])).toBe(`In ${held(long)} 7, ${held(ARABIC)} 8`)
    expect(sentenceInPlace(`In ${held(ARABIC)}: ${HEBREW} (4)`, [held(ARABIC), HEBREW])).toBe(`In ${held(ARABIC)}: ${held(HEBREW)} (4)`)
    // what is held stands between a name and its number
    expect(sentenceInPlace(`In ${HEBREW} ${held(ARABIC)} 4`, [HEBREW, held(ARABIC)])).toBe(`In ${held(HEBREW)} ${held(ARABIC)} 4`)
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
if (typeof browser === 'string') console.warn(`[from-right.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

describe.skipIf(typeof browser === 'string')('in a page', () => {
  const made = Bun.build({ entrypoints: [join(import.meta.dir, '../plain-copy.ts')], format: 'esm', target: 'browser' }).then(({ outputs }) => outputs[0]!.text())

  async function inPage<T>(text: string, look: (page: Awaited<ReturnType<Browser['newPage']>>) => Promise<T>): Promise<T> {
    const page = await (browser as Browser).newPage()
    try {
      // a module runs when the page is there
      const code = (await made).replace(/export \{[^}]*\};?/, 'installPlainCopy()')
      await page.setContent(`<!doctype html><html><body><p id="said"></p><textarea id="field"></textarea><script type="module">${code}</script></body></html>`)
      await page.evaluate((one) => (document.getElementById('said')!.textContent = one), text)
      return await look(page)
    } finally {
      await page.close()
    }
  }

  /** Whether the first of the two stands on the left of the second one. */
  const isLeftOf = (text: string, first: string, second: string): Promise<boolean> =>
    inPage(text, (page) =>
      page.evaluate(([one, other]) => {
        const words = document.getElementById('said')!.firstChild!
        const at = (part: string) => {
          const range = document.createRange()
          const from = words.nodeValue!.indexOf(part)
          range.setStart(words, from)
          range.setEnd(words, from + part.length)
          return range.getBoundingClientRect()
        }
        return at(one).right <= at(other).left + 1
      }, [first, second] as const),
    )

  test('an amount behind a name stays behind it', async () => {
    for (const name of [ARABIC, HEBREW]) {
      // what a browser does by itself: the amount stands before the name
      expect(await isLeftOf(`Anna pays ${name} 12.50 EUR`, '12.50', name)).toBe(true)
      expect(await isLeftOf(`Anna pays ${inItsPlace(name)} 12.50 EUR`, name, '12.50')).toBe(true)
      expect(await isLeftOf(`${inItsPlace(name)}: 2 of 5`, name, ': 2')).toBe(true)
      expect(await isLeftOf(`${inItsPlace(name)} · 4711 · 3 steps`, name, '4711')).toBe(true)
    }
  })

  test('what somebody copies has none of the signs, and any other text is copied as ever', async () => {
    for (const text of [`Anna pays ${ARABIC} 12.50 EUR`, 'Anna pays Müller 12.50 EUR']) {
      const copied = await inPage(text.replace(ARABIC, inItsPlace), async (page) => {
        await page.evaluate(() => getSelection()!.selectAllChildren(document.getElementById('said')!))
        await page.keyboard.press('ControlOrMeta+c')
        await page.focus('#field')
        await page.keyboard.press('ControlOrMeta+v')
        return await page.inputValue('#field')
      })
      expect(copied.trim()).toBe(text)
    }
  })

  test('a table stays a table for the program that gets it, and the page has its signs back', async () => {
    const copied = await inPage('', async (page) => {
      await page.evaluate((name) => {
        document.getElementById('said')!.outerHTML = `<table id="said"><tr><td><b>${name}</b></td><td>12.50</td></tr><tr><td>${name}</td><td>3</td></tr></table>`
        document.getElementById('field')!.addEventListener('paste', (event) => (document.body.dataset.got = `${event.clipboardData!.getData('text/html')}|${event.clipboardData!.getData('text/plain')}`))
      }, inItsPlace(ARABIC))
      await page.evaluate(() => getSelection()!.selectAllChildren(document.getElementById('said')!))
      await page.keyboard.press('ControlOrMeta+c')
      await page.focus('#field')
      await page.keyboard.press('ControlOrMeta+v')
      return { got: await page.evaluate(() => document.body.dataset.got), stays: await page.locator('td').first().textContent(), last: await page.locator('td').nth(2).textContent() }
    })
    expect(copied.got).toMatch(/<table[^]*<b[^]*<\/table>/)
    expect(copied.got).toContain(`${ARABIC}\t12.50`)
    expect(copied.got).not.toMatch(/[\u2068\u2069]/)
    expect([copied.stays, copied.last]).toEqual([inItsPlace(ARABIC), inItsPlace(ARABIC)])
  })

  test('what stands in an editor is the text of whoever writes there: it is copied with its signs, and the editor sees no change', async () => {
    const changes = await inPage(`Anna pays ${inItsPlace(ARABIC)} 12.50 EUR`, async (page) => {
      await page.evaluate(() => {
        const said = document.getElementById('said')!
        said.contentEditable = 'true'
        document.body.dataset.changes = '0'
        new MutationObserver((all) => (document.body.dataset.changes = String(all.length))).observe(said, { characterData: true, subtree: true })
        getSelection()!.selectAllChildren(said)
      })
      await page.keyboard.press('ControlOrMeta+c')
      await page.waitForTimeout(50)
      return await page.evaluate(() => document.body.dataset.changes)
    })
    expect(changes).toBe('0')
  })

  test('half a name is copied as half a name', async () => {
    const copied = await inPage(`Anna pays ${inItsPlace(ARABIC)} 12.50 EUR`, async (page) => {
      await page.evaluate((length) => {
        const words = document.getElementById('said')!.firstChild!
        const range = document.createRange()
        range.setStart(words, 5)
        range.setEnd(words, 11 + length)
        getSelection()!.addRange(range)
      }, ARABIC.length - 2)
      await page.keyboard.press('ControlOrMeta+c')
      await page.focus('#field')
      await page.keyboard.press('ControlOrMeta+v')
      return await page.inputValue('#field')
    })
    expect(copied).toBe(`pays ${ARABIC.slice(0, -2)}`)
  })
})
