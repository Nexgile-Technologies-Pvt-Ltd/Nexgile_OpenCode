/** In Chromium: a press hits nothing that came to that place by itself a moment before (`@nexgile/ui/moved-under`). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { BrowserContextOptions, Page } from '@playwright/test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/moved-under-entry.tsx'))

const IN_TIME = 700
const TOO_LATE = 60

describe.skipIf(fixture.isMissing)('a page that changes under the hand', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  interface Hand {
    page: Page
    /** The part changes by itself. */
    change(part: string): Promise<void>
    /** Presses with the mouse what stands at the place where the first button of the part was at the beginning, or so many pixels below. */
    press(below?: number): Promise<void>
    wait(ms: number): Promise<void>
  }
  /** What was pressed. */
  async function with_(part: string, work: (hand: Hand) => Promise<void>, { search = '', ...options }: BrowserContextOptions & { search?: string } = {}): Promise<string[]> {
    let pressed: string[] = []
    await fixture.open(async (page) => {
      if (search) await page.goto(page.url() + search)
      const box = (await page.locator(`#${part}`).boundingBox())!
      /** The page is looked at again, and then this time has passed for it. */
      const wait = (ms: number) => page.evaluate(async (passes) => {
        await new Promise((done) => setTimeout(done, 100))
        ;(window as unknown as { pass(ms: number): void }).pass(passes)
      }, ms)
      await wait(IN_TIME)
      await work({
        page,
        wait,
        // until it is drawn
        change: (name) => page.evaluate((one) => new Promise<void>((drawn) => {
          new MutationObserver(() => drawn()).observe(document.getElementById(one)!, { subtree: true, childList: true, characterData: true, attributes: true })
          ;(window as unknown as { change(part: string): void }).change(one)
        }), name),
        press: async (below = 0) => (options.hasTouch ? page.touchscreen.tap(box.x + 20, box.y + 20 + below) : page.mouse.click(box.x + 20, box.y + 20 + below)),
      })
      await wait(0)
      pressed = await page.evaluate(() => (window as unknown as { heard: string[] }).heard)
    }, { viewport: { width: 800, height: 1_600 }, ...options })
    return pressed
  }
  /** One press, so long after the part has changed by itself. */
  const pressed = (part: string, after: number, options?: BrowserContextOptions & { search?: string }) =>
    with_(part, async ({ change, press, wait }) => {
      await change(part)
      await wait(after)
      await press()
    }, options)

  test.concurrent('a line comes in above: the press hits nothing, and a moment later what stands there', async () => {
    expect(await pressed('comes', TOO_LATE)).toEqual([])
    expect(await pressed('comes', IN_TIME)).toEqual(['Right: a new one'])
  }, 60_000)

  test.concurrent('so it is with a finger', async () => {
    const phone = { hasTouch: true, viewport: { width: 390, height: 1_600 } }
    expect(await pressed('comes', TOO_LATE, phone)).toEqual([])
    expect(await pressed('comes', IN_TIME, phone)).toEqual(['Right: a new one'])
  }, 60_000)

  test.concurrent('somebody else takes a line away, and the next one moves up', async () => {
    expect(await pressed('goes', TOO_LATE)).toEqual([])
    expect(await pressed('goes', IN_TIME)).toEqual(['Take theirs'])
  }, 60_000)

  test.concurrent('a button becomes another one', async () => {
    expect(await pressed('turns', TOO_LATE)).toEqual([])
    expect(await pressed('turns', IN_TIME)).toEqual(['Go on'])
    expect(await pressed('adds', TOO_LATE)).toEqual([])
  }, 60_000)

  test.concurrent('a button that has only a picture becomes another one; the own press may change what it is called', async () => {
    expect(await pressed('picture', TOO_LATE)).toEqual([])
    expect(await pressed('picture', IN_TIME)).toEqual(['Go on'])
    expect(await with_('arrow', async ({ press, wait }) => {
      await press()
      await wait(TOO_LATE)
      await press()
    })).toEqual(['arrow 1', 'arrow 2'])
  }, 60_000)

  test.concurrent('a style moves the page without a word: nobody knows when that was, so the press counts', async () => {
    for (const wait of [TOO_LATE, IN_TIME]) expect(await with_('unseen', async (hand) => {
      await hand.page.evaluate(() => (window as unknown as { change(part: string): void }).change('unseen'))
      await hand.wait(wait)
      await hand.press(40)
    })).toEqual(['Stays'])
  }, 60_000)

  test.concurrent('the choices of a list come: it takes the focus and opens, for nothing is done with that', async () => {
    await with_('choices', async ({ page, change, press, wait }) => {
      await change('choices')
      await wait(TOO_LATE)
      await press()
      expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Limit')
    })
  }, 60_000)

  test.concurrent('another number in its words, its first number, the same button drawn anew, a small move, and a place where nothing was: all pressed at once', async () => {
    for (const [part, says] of [['counts', 'Stop'], ['rings', 'Waits'], ['tab', 'Comments'], ['anew', 'Save'], ['a-little', 'Keep'], ['empty', 'Open']] as const) expect([part, await pressed(part, TOO_LATE)]).toEqual([part, [says]])
  }, 60_000)

  test.concurrent('a button that moves to where nothing was is pressed at once, and a field takes the caret', async () => {
    expect(await with_('moves', async ({ change, press, wait }) => {
      await change('moves')
      await wait(TOO_LATE)
      await press(40)
    })).toEqual(['Mark'])
    await with_('field', async ({ page, change, press, wait }) => {
      await change('field')
      await wait(TOO_LATE)
      await press()
      expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Name')
    })
  }, 60_000)

  test.concurrent('a dialog goes by itself: what lay under it is not pressed in that moment', async () => {
    expect(await pressed('closes', TOO_LATE)).toEqual([])
    expect(await pressed('closes', IN_TIME)).toEqual(['Publish'])
  }, 60_000)

  test.concurrent('a busy page is looked at late, or not at all: what has stood there for long enough is pressed', async () => {
    for (const isLooked of [true, false]) expect(await with_('comes', async ({ page, press }) => {
      await page.evaluate(async ({ passes, isLooked }) => {
        const { change, pass } = window as unknown as { change(part: string): void; pass(ms: number): void }
        if (!isLooked) window.requestAnimationFrame = () => 0
        const told = new Promise<void>((done) => new MutationObserver(() => done()).observe(document.getElementById('comes')!, { childList: true }))
        change('comes')
        await told
        pass(passes)
        if (isLooked) await new Promise((looked) => setTimeout(looked, 200))
      }, { passes: IN_TIME, isLooked })
      await press()
    })).toEqual(['Right: a new one'])
  }, 60_000)

  test.concurrent('after a press that hit nothing, the keyboard presses at once', async () => {
    expect(await with_('comes', async ({ page, change, press, wait }) => {
      await change('comes')
      await wait(TOO_LATE)
      await press()
      await page.getByRole('button', { name: 'Keep' }).focus()
      await page.keyboard.press('Enter')
    })).toEqual(['Keep'])
  }, 60_000)

  test.concurrent('a screen reader moves the keyboard to a button that has just come, and presses it', async () => {
    expect(await with_('empty', async ({ page, change }) => {
      await change('empty')
      await page.getByRole('button', { name: 'Open' }).focus()
      await page.keyboard.press('Enter')
    })).toEqual(['Open'])
  }, 60_000)

  test.concurrent('the next step comes after a press: its button is there for them at once', async () => {
    expect(await with_('steps', async ({ page, press, wait }) => {
      await press()
      await page.getByRole('button', { name: 'Go to step 3' }).waitFor()
      await wait(TOO_LATE)
      await press()
    })).toEqual(['Begin', 'Go to step 3'])
  }, 60_000)

  test.concurrent('what the person calls by a press is there for them at once', async () => {
    expect(await with_('menu', async ({ page, press, wait }) => {
      await press()
      await page.getByRole('menuitem').waitFor()
      await wait(TOO_LATE)
      await press(40)
    })).toEqual(['More', 'Copy'])
  }, 60_000)

  test.concurrent('a line shows its buttons when the pointer comes to it: they are pressed at once', async () => {
    expect(await with_('line', async ({ page, press, wait }) => {
      await page.locator('#line').hover()
      await page.getByRole('button', { name: 'Rename' }).waitFor()
      await wait(TOO_LATE)
      await press()
    })).toEqual(['Rename'])
  }, 60_000)

  test.concurrent('the answer to a press comes late and takes its line away: the next press hits nothing that has moved up in that moment', async () => {
    const two = (after: number) => with_('late', async ({ change, press, wait }) => {
      await press()
      await wait(IN_TIME)
      await change('late')
      await wait(after)
      await press(40)
    })
    expect(await two(TOO_LATE)).toEqual(['Right: one'])
    expect(await two(IN_TIME)).toEqual(['Right: one', 'Right: three'])
  }, 60_000)

  test.concurrent('a question that nobody has called lies down over a button and takes the keyboard: neither the mouse nor Enter answers it in that moment', async () => {
    expect(await pressed('asks', TOO_LATE)).toEqual([])
    expect(await pressed('asks', IN_TIME)).toEqual(['Leave without saving'])
    const enter = (after: number) => with_('asks', async ({ page, change, wait }) => {
      await page.getByLabel('Title').fill('Two words')
      await wait(IN_TIME)
      await page.keyboard.type(' an')
      await change('asks')
      await wait(after)
      await page.keyboard.press('Space')
    })
    expect(await enter(TOO_LATE)).toEqual([])
    expect(await enter(IN_TIME)).toEqual(['Leave without saving'])
  }, 60_000)

  test.concurrent('the keyboard is on a button that becomes another one', async () => {
    const enter = (after: number) => with_('turns', async ({ page, change, wait }) => {
      await page.getByRole('button', { name: 'Pause' }).focus()
      await wait(IN_TIME)
      await change('turns')
      await wait(after)
      await page.keyboard.press('Enter')
    })
    expect(await enter(TOO_LATE)).toEqual([])
    expect(await enter(IN_TIME)).toEqual(['Go on'])
  }, 60_000)

  test.concurrent('whoever scrolls presses what they have scrolled to, and a field takes the caret', async () => {
    expect(await with_('long', async ({ page, press, wait }) => {
      await page.locator('#long').evaluate((list) => list.scrollTo(0, 80))
      await wait(TOO_LATE)
      await press()
    })).toEqual(['c'])
  }, 60_000)

  test.concurrent('a program presses at once what it has found', async () => {
    expect(await pressed('comes', TOO_LATE, { search: '?program' })).toEqual(['Right: a new one'])
  }, 60_000)
})
