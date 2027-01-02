/** In Chromium: the words of a form that closes without its person are given back, and none of a form that they closed themselves (`closed-typing.ts`, WLK-6). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { BrowserContextOptions, Page } from '@playwright/test'
import { join } from 'node:path'
import { LEFT_MS, SETTLED_MS } from '../closed-typing'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/closed-typing-entry.tsx'))
const WORDS = 'We decided this in May already.'
const GONE = { page: '/o/acme/specs/SHOP/differences?sheet=difference:4', fields: [{ dialog: '', label: 'Reason of first', text: WORDS }] }

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }

const atForms = (work: (page: Page) => Promise<void>, options: BrowserContextOptions = {}) => fixture.open(async (page) => {
  await page.locator('#first-text').waitFor()
  await work(page)
}, options)
async function type(page: Page, field: string, words = WORDS): Promise<void> {
  await page.locator(field).click()
  await page.keyboard.type(words)
}
/** What somebody else did: the form goes. */
const from = (page: Page, what: 'close' | 'tell', name: string) => page.evaluate(([what, name]) => (window as unknown as Record<string, (name: string) => void>)[what!]!(name!), [what, name])
/** What was given back, once the page had the time to settle. */
async function given(page: Page): Promise<unknown> {
  await page.evaluate((ms) => new Promise((done) => setTimeout(done, ms)), SETTLED_MS + 200)
  return page.evaluate(() => (window as unknown as { gone: unknown[] }).gone)
}

describe.skipIf(fixture.isMissing)('a form that closes', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test('while somebody types in it: its words are given back once, with their field and their page', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([GONE])
      await type(page, '#second-text', 'Something else')
      expect(await given(page)).toEqual([GONE])
    })
  }, 60_000)

  test('because it was sent, or with Escape: nothing, also not when its person types in another form right after', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.locator('#first-send').click()
      await type(page, '#second-text')
      await page.locator('#first').waitFor({ state: 'detached' })
      expect(await given(page)).toEqual([])
      await page.keyboard.press('Escape')
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('because the server refused what was sent, since somebody was faster: its words are given back', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.locator('#first-late').click()
      await page.locator('#first').waitFor({ state: 'detached' })
      expect(await given(page)).toEqual([GONE])
    })
  }, 60_000)

  test('before the answer to what was sent is there, since somebody was faster: its words are given back when the answer is no, and only then', async () => {
    const answer = (page: Page, status: number) => page.evaluate((status) => (window as unknown as { answerLate(status: number): void }).answerLate(status), status)
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.locator('#first-slowly').click()
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([])
      await answer(page, 409)
      expect(await given(page)).toEqual([GONE])
    })
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.locator('#first-slowly').click()
      await from(page, 'close', 'first')
      await answer(page, 200)
      expect(await given(page)).toEqual([])
    })
    // closed with Cancel while something from before is still on its way
    await atForms(async (page) => {
      await type(page, '#second-text', 'This one is sent.')
      await page.locator('#second-slowly').click()
      await type(page, '#first-text')
      await page.locator('#first-cancel').click()
      await answer(page, 409)
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('before the answer, and it keeps its words for the next visit: they are given back only when there is no next visit', async () => {
    const window_ = (page: Page, name: string, value: unknown) => page.evaluate(([name, value]) => (window as unknown as Record<string, (value: unknown) => void>)[name as string]!(value), [name, value] as const)
    const after = async (status: number) => {
      let back: unknown = null
      await atForms(async (page) => {
        await window_(page, 'setKeeps', true)
        await type(page, '#first-text')
        await page.locator('#first-slowly').click()
        await from(page, 'close', 'first')
        expect(await given(page)).toEqual([])
        await window_(page, 'answerLate', status)
        back = await given(page)
      })
      return back
    }
    // it could not be stored now, or has to be written in another way: it stands there again
    for (const status of [503, 429, 400]) expect([status, await after(status)]).toEqual([status, []])
    // what it was about is gone, or no longer theirs
    for (const status of [404, 403, 409]) expect([status, await after(status)]).toEqual([status, [GONE]])
  }, 60_000)

  test('with words in it that its person typed before and that the form kept for them: they are given back as well, and never what stood there without them', async () => {
    const withKept = (kept: { was: string; is: string }, work: (page: Page) => Promise<void>) => atForms(async (page) => {
      await page.evaluate((kept) => sessionStorage.setItem('nexgile.studio.unsent.olivia.first', JSON.stringify(kept)), kept)
      await page.reload()
      await page.locator('#first-text').waitFor()
      await work(page)
    })
    const own = { was: '', is: WORDS }
    await withKept(own, async (page) => {
      await page.locator('#first-late').click()
      await page.locator('#first').waitFor({ state: 'detached' })
      expect(await given(page)).toEqual([GONE])
    })
    await withKept(own, async (page) => {
      await page.locator('#first-text').focus()
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([GONE])
    })
    await withKept(own, async (page) => {
      await page.locator('#first-text').focus()
      await page.locator('#first-cancel').click()
      expect(await given(page)).toEqual([])
    })
    await withKept({ was: WORDS, is: WORDS }, async (page) => {
      await page.locator('#first-late').click()
      await page.locator('#first').waitFor({ state: 'detached' })
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('because it was sent, while its person typed on: all words are given back, with what of them is stored', async () => {
    const answer = (page: Page, status: number) => page.evaluate((status) => (window as unknown as { answer(status: number): void }).answer(status), status)
    const LATER = { ...GONE.fields[0], text: `${WORDS} And in June.` }
    for (const [status, field] of [[200, { ...LATER, saved: WORDS }], [409, LATER]] as const) {
      await atForms(async (page) => {
        await type(page, '#first-text')
        await page.locator('#first-open').click()
        await page.locator('#first-text').press('End')
        await page.keyboard.type(' And in June.')
        // the button still waits for the first press: a second one sends nothing
        await page.locator('#first-open').click({ force: true })
        await answer(page, status)
        expect(await given(page)).toEqual([{ ...GONE, fields: [field] }])
      })
    }
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.locator('#first-open').click()
      await answer(page, 200)
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('a few letters, a key, and words that the page shows itself are not given back', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text', 'Yes')
      await type(page, '#first-key', 'not-a-real-key-0123456789')
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([])
      await type(page, '#second-text')
      await from(page, 'tell', 'second')
      expect(await page.locator('#told').textContent()).toBe(WORDS)
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('into a card that says itself what was not sent: nothing is said twice', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.evaluate((words) => {
        const card = document.createElement('p')
        card.setAttribute('data-typed-words', '')
        card.textContent = words
        document.body.append(card)
      }, WORDS)
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('because it was left, with Tab or for another window, as a title is that is stored then: nothing', async () => {
    for (const leave of ['Tab', 'window'] as const) {
      await atForms(async (page) => {
        await page.evaluate(() => (window as unknown as { setTitle(how: string): void }).setTitle('waits'))
        await type(page, '#title')
        if (leave === 'Tab') await page.keyboard.press('Tab')
        else await page.evaluate(() => { document.hasFocus = () => false; (document.activeElement as HTMLElement).blur() })
        await page.locator('#title-shown').waitFor()
        expect(await given(page)).toEqual([])
      })
    }
  }, 60_000)

  test('on a phone: nothing after the "Done" of its keyboard, which is no key for the page; the words when somebody else closes it', async () => {
    await atForms(async (page) => {
      await page.evaluate(() => (window as unknown as { setTitle(how: string): void }).setTitle('waits'))
      await type(page, '#title')
      await page.evaluate(() => (document.activeElement as HTMLElement).blur())
      await page.locator('#title-shown').waitFor()
      expect(await given(page)).toEqual([])
      await type(page, '#first-text')
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([GONE])
    }, PHONE)
  }, 60_000)

  test('a moment after it was left, by somebody else: its words are given back', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.keyboard.press('Tab')
      await page.evaluate((ms) => new Promise((done) => setTimeout(done, ms)), LEFT_MS + 50)
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([GONE])
    })
  }, 60_000)

  test('and its words stand on the page now: nothing was lost', async () => {
    await atForms(async (page) => {
      await page.evaluate(() => (window as unknown as { setTitle(how: string): void }).setTitle('shown'))
      await type(page, '#title')
      await page.evaluate(() => (document.activeElement as HTMLElement).blur())
      await page.locator('#title-shown').waitFor()
      expect(await given(page)).toEqual([])
    })
  }, 60_000)

  test('by the person, who went on to another page before it was refused: the form gives its words back itself, but no few letters and nothing that stands on the page', async () => {
    await atForms(async (page) => {
      const give = (text: string) => page.evaluate((text) => (window as unknown as { giveBack(page: string, fields: unknown[]): void }).giveBack('/o/acme/specs/SHOP/cart/requirements', [{ dialog: 'Reopen Requirements', label: 'Reason', text }]), text)
      await give('Too late.')
      await type(page, '#first-text', 'The law asks for ten days.')
      await give('The law asks for ten days.')
      expect(await given(page)).toEqual([])
      await give(WORDS)
      expect(await given(page)).toEqual([{ page: '/o/acme/specs/SHOP/cart/requirements', fields: [{ dialog: 'Reopen Requirements', label: 'Reason', text: WORDS }] }])
    })
  }, 60_000)

  test('by the person, before the answer, and the form gives its words back itself: once, also when they are removed at once', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.locator('#first-slowly').click()
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([])
      const field = { dialog: 'Reopen Requirements', label: 'Reason', text: WORDS }
      await page.evaluate((field) => {
        const at = window as unknown as { answerLate(status: number): void; giveBack(page: string, fields: unknown[]): void }
        at.answerLate(503)
        at.giveBack('/o/acme/specs/SHOP/cart/requirements', [field])
      }, field)
      expect(await given(page)).toEqual([{ page: '/o/acme/specs/SHOP/cart/requirements', fields: [field] }])
    })
  }, 60_000)

  test('and is drawn again with the same words: nothing was lost', async () => {
    await atForms(async (page) => {
      await type(page, '#first-text')
      await page.evaluate((words) => {
        const now = document.createElement('textarea')
        now.value = words
        document.body.append(now)
      }, WORDS)
      await from(page, 'close', 'first')
      expect(await given(page)).toEqual([])
    })
  }, 60_000)
})
